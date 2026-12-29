import 'server-only';
import { q, one, Row } from './db';
import { send } from './mail';
import { getSettings, templateItems, getAppraisal, responsesOf } from './data';
import { score, ratingFor } from './rules';
import { fmtDate, fmtDateTime } from './util';
import { resolveForms } from './forms';

// The appraisal moves through these steps (HR-approved flow):
//   self → first → confirm1 → (reply1 if the employee disagrees) → second → confirm2 → final
// "confirm" steps give the employee 48 hours (cycle setting). No reply in time => it moves on automatically.

const hrEmails = () => (process.env.HR_EMAILS || '').split(',').map((s) => s.trim()).filter(Boolean);
const first = (n?: string | null) => (n || '').split(' ')[0] || 'there';

async function staffEmail(pk: number | null | undefined) {
  if (!pk) return null;
  return one<{ name: string; email: string | null }>('SELECT name, email FROM staff WHERE id=$1', [pk]);
}

// ---------- opening a cycle ----------
export async function openCycle(cycleId: number) {
  const c = await one<Row>('SELECT * FROM cycles WHERE id=$1', [cycleId]);
  if (!c || c.status === 'open' || c.status === 'closed') return 0;
  // each person gets their own form, else the form for their job title, else the default form
  const formOf = new Map((await resolveForms()).map((f) => [f.pk, f.template_id]));
  const staff = await q<Row>('SELECT * FROM staff WHERE active ORDER BY id');
  let n = 0;
  for (const s of staff) {
    const tpl = formOf.get(s.id);
    if (!tpl) continue; // HR is warned before opening; nobody is given a wrong form
    const r = await one(
      `INSERT INTO appraisals(cycle_id,staff_pk,first_line_id,second_line_id,template_id,co_reviewer_id,dotted_line_id,director_id)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (cycle_id,staff_pk) DO NOTHING RETURNING id`,
      [cycleId, s.id, s.first_line_id, s.second_line_id, tpl, s.co_reviewer_id, s.dotted_line_id, s.director_id]);
    if (r) n++;
  }
  await q("UPDATE cycles SET status='open' WHERE id=$1", [cycleId]);
  await q("INSERT INTO audit(actor,action,detail) VALUES('system','appraisal_opened',$1)", [`${c.name} · ${n} forms created`]);
  await sendInvites(cycleId);
  return n;
}

/** Invitations and team summaries for an open appraisal. Safe to call again: emails already sent are skipped. */
export async function sendInvites(cycleId: number) {
  const c = await one<Row>('SELECT * FROM cycles WHERE id=$1', [cycleId]);
  if (!c) return;
  const list = await q<Row>(
    `SELECT a.id, s.name, s.email FROM appraisals a JOIN staff s ON s.id=a.staff_pk WHERE a.cycle_id=$1 AND a.state='self'`, [cycleId]);
  for (const a of list) {
    const r = await send({
      bulk: true, to: a.email, template: 'cycle_open', appraisalId: a.id, dedupe: `open:${a.id}`,
      subject: `${c.name} appraisal is open — please complete your self-assessment`,
      greeting: `Hi ${first(a.name)},`,
      lines: [
        `The <b>${c.name}</b> appraisal is now open.`,
        `Please complete your self-assessment by <b>${fmtDate(c.self_due)}</b>. Your first-line manager will then rate you, and you will have ${c.response_hours} hours to accept or disagree.`,
      ],
      cta: { label: 'Start my self-assessment', path: `/me/appraisal/${a.id}` },
      foot: `Key dates: self-assessment ${fmtDate(c.self_due)} · first-line rating ${fmtDate(c.first_due)} · second-line rating ${fmtDate(c.second_due)} · closes ${fmtDate(c.closes_on)}.`,
    });
    if (r === 'deferred') return;
  }
  const mgrs = await q<Row>(
    `SELECT f.id, f.name, f.email, COUNT(*)::int AS n FROM appraisals a JOIN staff f ON f.id=a.first_line_id
      WHERE a.cycle_id=$1 GROUP BY f.id, f.name, f.email`, [cycleId]);
  for (const m of mgrs) {
    const r = await send({
      bulk: true, to: m.email, template: 'team_overview', dedupe: `overview:${cycleId}:${m.id}`,
      subject: `${c.name} appraisal: ${m.n} team member(s) to rate`,
      greeting: `Hello ${first(m.name)},`,
      lines: [
        `The <b>${c.name}</b> appraisal has opened. <b>${m.n}</b> team member(s) will send you their self-assessment.`,
        `You will get an email the moment each one submits. Please complete your ratings by <b>${fmtDate(c.first_due)}</b>.`,
      ],
      cta: { label: 'Open my team', path: '/team' },
    });
    if (r === 'deferred') return;
  }
}

// ---------- helpers ----------
async function compute(a: Row, which: 'first' | 'final') {
  const items = await templateItems(a.template_id);
  const resp = await responsesOf(a.id);
  const ratings: Record<number, number | null> = {};
  for (const i of items) {
    const r = resp[i.id];
    ratings[i.id] = which === 'first' ? r?.first_rating ?? null : r?.second_rating ?? r?.first_rating ?? null;
  }
  return score(items, ratings, a.kpi_weight, a.comp_weight);
}

/** Managers have finished. With sign-off switched on, the form waits for HR (then the director); otherwise it is final. */
async function managersDone(id: number, how: string) {
  const a = await getAppraisal(id);
  if (!a || ['final', 'hr_signoff', 'dir_signoff'].includes(a.state)) return;
  const mode = (await getSettings()).signoff;
  if (mode === 'none') return finalize(id, how);
  const s = await compute(a, 'final');
  const rating = ratingFor(s.total, (await getSettings()).bands);
  await q("UPDATE appraisals SET state='hr_signoff', managers_done_at=now(), a_score=$2, b_score=$3, total=$4, rating=$5, signoff_returned=NULL WHERE id=$1",
    [id, s.a, s.b, s.total, rating]);
  await q("INSERT INTO audit(actor,action,detail) VALUES('system','ready_for_signoff',$1)", [`${a.staff_id} · ${a.cycle_name} · ${s.total.toFixed(2)}% (${how})`]);
}

/** HR Manager signs off. Next: the line director (when that step is on), else final. */
export async function hrSignoff(id: number, note: string | null) {
  const a = await getAppraisal(id);
  if (!a || a.state !== 'hr_signoff') return false;
  const mode = (await getSettings()).signoff;
  await q("UPDATE appraisals SET hr_signoff_at=now(), hr_signoff_note=$2 WHERE id=$1", [id, note]);
  if (mode === 'hr+director') { await q("UPDATE appraisals SET state='dir_signoff' WHERE id=$1", [id]); return true; }
  await finalize(id, 'signed off by HR');
  return true;
}
/** The director signs off: the appraisal becomes final. */
export async function dirSignoff(id: number, by: string, note: string | null) {
  const a = await getAppraisal(id);
  if (!a || a.state !== 'dir_signoff') return false;
  await q("UPDATE appraisals SET dir_signoff_at=now(), dir_signoff_by=$2, dir_signoff_note=$3 WHERE id=$1", [id, by, note]);
  await finalize(id, `signed off by HR and ${by}`);
  return true;
}
/** HR or a director sends a form back to the managers with a note. */
export async function sendBackFromSignoff(id: number, note: string, by: string) {
  const a = await getAppraisal(id);
  if (!a || !['hr_signoff', 'dir_signoff'].includes(a.state)) return false;
  const to = a.second_line_id ? 'second' : 'first';
  await q("UPDATE appraisals SET state=$2, signoff_returned=$3, hr_signoff_at=NULL, dir_signoff_at=NULL WHERE id=$1", [id, to, `${by}: ${note}`]);
  const who = to === 'second' ? { email: a.second_email, name: a.second_name } : { email: a.first_email, name: a.first_name };
  await send({
    to: who.email, template: 'signoff_returned', appraisalId: id, dedupe: `sbreturn:${id}:${Date.now()}`,
    subject: `${a.name}'s appraisal was sent back for a change`, greeting: `Hello ${first(who.name)},`,
    lines: [`${by} sent <b>${a.name}</b>'s ${a.cycle_name} appraisal back to you with this note:`, `“${note}”`, 'Please review it and submit again.'],
    cta: { label: 'Open the appraisal', path: `/team/review/${id}` },
  });
  return true;
}

async function finalize(id: number, how: string) {
  const a = await getAppraisal(id);
  if (!a || a.state === 'final') return;
  const s = await compute(a, 'final');
  const settings = await getSettings();
  const rating = ratingFor(s.total, settings.bands);
  await q("UPDATE appraisals SET state='final', final_at=now(), a_score=$2, b_score=$3, total=$4, rating=$5 WHERE id=$1",
    [id, s.a, s.b, s.total, rating]);
  // write into the person's results history (used by Staff records, probation, promotion and reports)
  const frac = s.total / 100;
  const today = new Date().toISOString().slice(0, 10);
  if (a.kind === 'mid') {
    await q(`INSERT INTO results(staff_pk,year,mid,source) VALUES($1,$2,$3,'portal')
             ON CONFLICT (staff_pk,year) DO UPDATE SET mid=excluded.mid`, [a.staff_pk, a.year, frac]);
  } else {
    await q(`INSERT INTO results(staff_pk,year,year_end,rating,date,feedback,dev,source) VALUES($1,$2,$3,$4,$5,$6,$7,'portal')
             ON CONFLICT (staff_pk,year) DO UPDATE SET year_end=excluded.year_end, rating=excluded.rating, date=excluded.date,
               feedback=excluded.feedback, dev=excluded.dev`,
      [a.staff_pk, a.year, frac, rating, today, a.mgr_feedback, a.dev_areas]);
  }
  await q("INSERT INTO audit(actor,action,detail) VALUES('system','appraisal_final',$1)", [`${a.staff_id} · ${a.cycle_name} · ${s.total.toFixed(2)}% ${rating} (${how})`]);
  await send({
    to: a.email, cc: [a.first_email], template: 'final_result', appraisalId: id, dedupe: `final:${id}`,
    subject: `Your ${a.cycle_name} appraisal is final: ${s.total.toFixed(2)}% · ${rating}`,
    greeting: `Hi ${first(a.name)},`,
    lines: [`Your <b>${a.cycle_name}</b> appraisal is now final: <b>${s.total.toFixed(2)}% · rating ${rating}</b>.`, 'You can view and print the signed form at any time.'],
    cta: { label: 'View my appraisal', path: `/print/${id}` },
  });
}

// ---------- employee ----------
export async function submitSelf(id: number) {
  const a = await getAppraisal(id);
  if (!a || a.state !== 'self') return;
  await q("UPDATE appraisals SET state='first', self_submitted_at=now(), returned_note=NULL WHERE id=$1", [id]);
  const pending = await one<{ n: number }>("SELECT COUNT(*)::int AS n FROM appraisals WHERE first_line_id=$1 AND cycle_id=$2 AND state='first'", [a.first_line_id, a.cycle_id]);
  if (!a.first_line_id) {
    for (const hr of hrEmails()) await send({ to: hr, template: 'no_manager', appraisalId: id, dedupe: `nomgr:${id}:${hr}`,
      subject: `No first-line manager set for ${a.name}`, greeting: 'Hello HR,',
      lines: [`<b>${a.name}</b> (${a.staff_id}) submitted their self-assessment, but no first-line manager is set. Please set one in Staff records.`],
      cta: { label: 'Open Staff records', path: '/hr/staff' } });
    return;
  }
  if (a.dotted_line_id && a.dotted_email) await send({
    to: a.dotted_email, template: 'dotted_input', appraisalId: id, dedupe: `dotted:${id}`,
    subject: `${a.name}'s appraisal — your dotted-line input`, greeting: `Hello ${first(a.dotted_name)},`,
    lines: [`<b>${a.name}</b> has submitted the ${a.cycle_name} self-assessment. You are their dotted-line manager.`,
      `You can add your input for <b>${a.first_name || 'the first-line manager'}</b> before they rate. It stays on the record.`],
    cta: { label: 'Add my input', path: `/team/joint/${id}` },
  });
  await send({
    to: a.first_email, template: 'your_turn', appraisalId: id, dedupe: `yourturn:${id}:${Date.now()}`,
    subject: `${a.name} has submitted — your turn to rate`,
    greeting: `Hello ${first(a.first_name)},`,
    lines: [`<b>${a.name}</b> has completed the ${a.cycle_name} self-assessment.`, `Please score the KPI objectives, rate the competencies and add your comments by <b>${fmtDate(a.first_due)}</b>.`],
    cta: { label: `Rate ${first(a.name)}`, path: `/team/review/${id}` },
    foot: `You have ${pending?.n || 1} form(s) waiting.`,
  });
}

export async function respond(id: number, stage: 1 | 2, accept: boolean, reason: string) {
  const a = await getAppraisal(id);
  if (!a) return;
  if (stage === 1 && a.state === 'confirm1') {
    if (accept) {
      await q("UPDATE appraisals SET confirm1='accepted' WHERE id=$1", [id]);
      await toSecond(id, 'accepted');
    } else {
      await q("UPDATE appraisals SET confirm1='disagreed', disagree1=$2, state='reply1' WHERE id=$1", [id, reason]);
      await send({
        to: a.first_email, template: 'disagreed', appraisalId: id, dedupe: `disagree1:${id}`,
        subject: `${a.name} disagreed with your rating — please reply`,
        greeting: `Hello ${first(a.first_name)},`,
        lines: [`<b>${a.name}</b> disagreed with your ${a.cycle_name} rating and wrote:`, `“${reason}”`,
          'You can change the rating or keep it. Either way, it then goes to the second-line manager with both comments attached.'],
        cta: { label: 'Reply to the disagreement', path: `/team/review/${id}` },
      });
    }
  } else if (stage === 2 && a.state === 'confirm2') {
    await q('UPDATE appraisals SET confirm2=$2, disagree2=$3 WHERE id=$1', [id, accept ? 'accepted' : 'disagreed', accept ? null : reason]);
    await managersDone(id, accept ? 'accepted by employee' : 'employee disagreed');
  }
}

async function toSecond(id: number, how: string) {
  const a = await getAppraisal(id);
  if (!a) return;
  if (!a.second_line_id) { await managersDone(id, `no second-line manager; ${how}`); return; }
  await q("UPDATE appraisals SET state='second' WHERE id=$1", [id]);
  await send({
    to: a.second_email, template: 'second_turn', appraisalId: id, dedupe: `second:${id}`,
    subject: `Second-line review: ${a.name}`,
    greeting: `Hello ${first(a.second_name)},`,
    lines: [`<b>${a.name}</b>'s ${a.cycle_name} appraisal is ready for your second-line review (first-line rating: <b>${Number(a.first_total ?? 0).toFixed(2)}%</b>; employee ${how}).`,
      `Please complete it by <b>${fmtDate(a.second_due)}</b>.`],
    cta: { label: 'Open the review', path: `/team/review/${id}` },
  });
}

// ---------- first-line manager ----------
export async function firstRated(id: number) {
  const a = await getAppraisal(id);
  if (!a || a.state !== 'first') return;
  const s = await compute(a, 'first');
  await q(`UPDATE appraisals SET first_rated_at=now(), first_a=$2, first_b=$3, first_total=$4, a_score=$2, b_score=$3, total=$4,
           signoff_returned=NULL, co_returned=NULL WHERE id=$1`, [id, s.a, s.b, s.total]);
  // joint review (handshake): e.g. for FSOs the Head of Support must agree the regional manager's rating first
  if (a.co_reviewer_id && a.co_reviewer_id !== a.first_line_id) {
    await q("UPDATE appraisals SET state='handshake', co_agreed_at=NULL WHERE id=$1", [id]);
    await send({
      to: a.co_email, cc: [a.first_email], template: 'handshake', appraisalId: id, dedupe: `handshake:${id}:${Date.now()}`,
      subject: `Please review ${a.name}'s rating — joint review`, greeting: `Hello ${first(a.co_name)},`,
      lines: [`<b>${a.first_name}</b> has rated <b>${a.name}</b> (${s.total.toFixed(2)}%) in the ${a.cycle_name} appraisal.`,
        'As joint reviewer, please agree the rating or send it back to the first-line manager with a note. The employee sees it after you agree.'],
      cta: { label: 'Review and agree', path: `/team/joint/${id}` },
    });
    return;
  }
  await toConfirm1(id, s.total);
}

/** The employee gets 48 hours (or the set window) to accept or disagree with the first-line rating. */
async function toConfirm1(id: number, total: number) {
  const a = await getAppraisal(id);
  if (!a) return;
  const due = new Date(Date.now() + a.response_hours * 3600_000);
  await q("UPDATE appraisals SET state='confirm1', confirm1_due=$2 WHERE id=$1", [id, due.toISOString()]);
  await send({
    to: a.email, template: 'confirm_request', appraisalId: id, dedupe: `confirm1:${id}`,
    subject: `Your manager has rated you — please respond within ${a.response_hours} hours`,
    greeting: `Hi ${first(a.name)},`,
    lines: [`Your first-line manager has rated your ${a.cycle_name} appraisal: <b>${total.toFixed(2)}%</b>.`,
      `Please accept it or tell us why you disagree by <b>${fmtDateTime(due)}</b>.`],
    cta: { label: 'Accept or disagree', path: `/me/confirm/${id}` },
    foot: `If you don't respond in time, it moves to your second-line manager automatically.`,
  });
}

/** Joint reviewer agrees: the employee is asked to confirm. */
export async function coAgreed(id: number, note: string | null) {
  const a = await getAppraisal(id);
  if (!a || a.state !== 'handshake') return false;
  await q('UPDATE appraisals SET co_agreed_at=now(), co_note=$2 WHERE id=$1', [id, note]);
  await toConfirm1(id, Number(a.first_total ?? 0));
  return true;
}
/** Joint reviewer does not agree: back to the first-line manager with a note. */
export async function coReturned(id: number, note: string) {
  const a = await getAppraisal(id);
  if (!a || a.state !== 'handshake') return false;
  await q("UPDATE appraisals SET state='first', co_returned=$2 WHERE id=$1", [id, note]);
  await send({
    to: a.first_email, cc: [a.co_email], template: 'handshake_returned', appraisalId: id, dedupe: `hsreturn:${id}:${Date.now()}`,
    subject: `${a.co_name} asked you to look again at ${a.name}'s rating`, greeting: `Hello ${first(a.first_name)},`,
    lines: [`${a.co_name} (joint reviewer) did not agree with the rating yet and wrote:`, `“${note}”`, 'Please review the rating and submit it again.'],
    cta: { label: 'Open the rating', path: `/team/review/${id}` },
  });
  return true;
}

/** Dotted-line manager adds input; first-line and second-line managers see it. */
export async function dottedInput(id: number, note: string) {
  await q('UPDATE appraisals SET dotted_note=$2, dotted_at=now() WHERE id=$1', [id, note]);
}

export async function returnToEmployee(id: number, note: string) {
  const a = await getAppraisal(id);
  if (!a || a.state !== 'first') return;
  await q("UPDATE appraisals SET state='self', returned_note=$2, self_submitted_at=NULL WHERE id=$1", [id, note]);
  await send({
    to: a.email, template: 'returned', appraisalId: id, dedupe: `returned:${id}:${Date.now()}`,
    subject: 'Your self-assessment was returned with a note', greeting: `Hi ${first(a.name)},`,
    lines: ['Your first-line manager returned your self-assessment with this note:', `“${note}”`, 'Please update it and submit again.'],
    cta: { label: 'Update my self-assessment', path: `/me/appraisal/${id}` },
  });
}
export async function firstReplied(id: number, kept: boolean, reply: string) {
  const a = await getAppraisal(id);
  if (!a || a.state !== 'reply1') return;
  const s = await compute(a, 'first');
  await q('UPDATE appraisals SET reply1=$2, reply1_kept=$3, reply1_at=now(), first_a=$4, first_b=$5, first_total=$6, a_score=$4, b_score=$5, total=$6 WHERE id=$1',
    [id, reply, kept, s.a, s.b, s.total]);
  await toSecond(id, kept ? 'disagreed; first-line kept the rating' : 'disagreed; first-line changed the rating');
}

// ---------- second-line manager ----------
export async function secondRated(id: number, reason: string) {
  const a = await getAppraisal(id);
  if (!a || a.state !== 'second') return;
  const s = await compute(a, 'final');
  const due = new Date(Date.now() + a.response_hours * 3600_000);
  await q(`UPDATE appraisals SET state='confirm2', second_rated_at=now(), second_reason=$2, confirm2_due=$3, a_score=$4, b_score=$5, total=$6 WHERE id=$1`,
    [id, reason || null, due.toISOString(), s.a, s.b, s.total]);
  await send({
    to: a.email, template: 'confirm_request_2', appraisalId: id, dedupe: `confirm2:${id}`,
    subject: `Your second-line manager has rated you — please respond within ${a.response_hours} hours`,
    greeting: `Hi ${first(a.name)},`,
    lines: [`Your second-line manager has completed your ${a.cycle_name} appraisal: <b>${s.total.toFixed(2)}%</b>.`,
      `Please accept it or record your disagreement by <b>${fmtDateTime(due)}</b>. After that, the appraisal becomes final.`],
    cta: { label: 'Accept or disagree', path: `/me/confirm/${id}` },
  });
}

// ---------- 48-hour rule (run by the scheduler) ----------
export async function processTimeouts() {
  const t1 = await q<{ id: number }>("SELECT id FROM appraisals WHERE state='confirm1' AND confirm1_due < now()");
  for (const { id } of t1) {
    const a = await getAppraisal(id);
    await q("UPDATE appraisals SET confirm1='timeout' WHERE id=$1", [id]);
    await q("INSERT INTO audit(actor,action,detail) VALUES('system','moved_after_48h',$1)", [`${a?.staff_id} → second-line review (no reply in ${a?.response_hours}h)`]);
    await send({
      to: a?.email, cc: [a?.second_email], template: 'moved_after_timeout', appraisalId: id, dedupe: `timeout1:${id}`,
      subject: `No response in ${a?.response_hours} hours — moved to second-line review`, greeting: `Hi ${first(a?.name)},`,
      lines: [`We didn't receive your response to your first-line rating within ${a?.response_hours} hours, so your appraisal has moved to your second-line manager. It is marked <b>not confirmed by employee</b>.`],
      cta: { label: 'View my appraisal', path: '/me' }, foot: `You'll get ${a?.response_hours} hours again after the second-line rating.`,
    });
    await toSecond(id, 'did not respond in time');
  }
  const t2 = await q<{ id: number }>("SELECT id FROM appraisals WHERE state='confirm2' AND confirm2_due < now()");
  for (const { id } of t2) {
    await q("UPDATE appraisals SET confirm2='timeout' WHERE id=$1", [id]);
    await managersDone(id, 'no employee response in time');
  }
  return t1.length + t2.length;
}

export async function closeCycle(cycleId: number) {
  const c = await one<Row>('SELECT * FROM cycles WHERE id=$1', [cycleId]);
  if (!c || c.status === 'closed') return;
  // anything still waiting only on the employee's response is finalised as it stands; the rest is marked not completed
  for (const { id } of await q<{ id: number }>("SELECT id FROM appraisals WHERE cycle_id=$1 AND state='confirm2'", [cycleId])) await managersDone(id, 'closed with appraisal');
  // forms waiting for HR or director sign-off stay open for sign-off after the appraisal closes
  const DONE = "('final','hr_signoff','dir_signoff')";
  const open = await q<Row>(`SELECT a.id, a.state, s.name, s.staff_id FROM appraisals a JOIN staff s ON s.id=a.staff_pk WHERE a.cycle_id=$1 AND a.state NOT IN ${DONE}`, [cycleId]);
  await q(`UPDATE appraisals SET state='incomplete' WHERE cycle_id=$1 AND state NOT IN ${DONE}`, [cycleId]);
  await q("UPDATE cycles SET status='closed' WHERE id=$1", [cycleId]);
  await q("INSERT INTO audit(actor,action,detail) VALUES('system','appraisal_closed',$1)", [`${c.name} · ${open.length} not completed`]);
  const done = await one<{ n: number }>("SELECT COUNT(*)::int AS n FROM appraisals WHERE cycle_id=$1 AND state='final'", [cycleId]);
  for (const hr of hrEmails()) await send({
    to: hr, template: 'close_report', dedupe: `close:${cycleId}:${hr}`,
    subject: `${c.name} appraisal closed: ${done?.n} final, ${open.length} not completed`, greeting: 'Hello HR,',
    lines: [`The <b>${c.name}</b> appraisal has closed.`, `<b>${done?.n}</b> appraisals are final and have been added to Staff records. <b>${open.length}</b> were not completed.`,
      'The summary report and the training needs report are ready in the portal.'],
    cta: { label: 'Open reports', path: `/hr/reports/${c.year}` },
  });
}
