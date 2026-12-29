import 'server-only';
import { q, one, Row } from './db';
import { send, setBudget } from './mail';
import { formProblems, problemText } from './forms';
import { getSettings } from './data';
import { openCycle, processTimeouts, closeCycle, sendInvites } from './workflow';
import { fmtDate, fmtDateTime } from './util';

// Called every hour by the free scheduler (cron-job.org) → GET /api/cron with the CRON_SECRET.
// Every step is safe to run again: each email has a once-per-day key, so an extra run never sends twice.

const TZ = 'Africa/Lagos';
export function lagosToday(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
const lagosHour = (d = new Date()) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hour12: false }).format(d));
const lagosWeekday = (d = new Date()) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short' }).format(d);
const iso = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
const days = (a: string, b: string) => Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86400000);
export function addDays(dateIso: string, n: number) {
  const d = new Date(dateIso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
}
/** Default stage dates for a 2-week appraisal (HR can change them): days 1–5 self, 6–9 first-line, 10–13 second-line, 14 closes. */
export function defaultDates(opens: string) {
  return { opens_on: opens, self_due: addDays(opens, 4), first_due: addDays(opens, 8), second_due: addDays(opens, 12), closes_on: addDays(opens, 13) };
}
const hrEmails = () => (process.env.HR_EMAILS || '').split(',').map((s) => s.trim()).filter(Boolean);
const firstName = (n?: string | null) => (n || '').split(' ')[0] || 'there';

export async function tick(now = new Date()) {
  setBudget(18_000); // stay well inside the scheduler's 30-second wait; the rest goes out on the next run
  const log: string[] = [];
  const today = lagosToday(now);
  const hour = lagosHour(now);
  const settings = await getSettings();

  // 1. Create the April / November appraisal automatically, 7 days before it opens, and ask HR to check the staff list.
  if (settings.autoCreate) {
    const y = Number(today.slice(0, 4));
    for (const [kind, mmdd, label] of [['mid', settings.midStart, 'Mid-year'], ['year_end', settings.yearEndStart, 'Year-end']] as const) {
      const opens = `${y}-${mmdd}`;
      const lead = days(opens, today);
      if (lead >= 0 && lead <= 7) {
        const exists = await one('SELECT id FROM cycles WHERE kind=$1 AND year=$2', [kind, y]);
        if (!exists) {
          const d = defaultDates(opens);
          const c = await one<{ id: number }>(
            `INSERT INTO cycles(name,kind,year,opens_on,self_due,first_due,second_due,closes_on,status,auto)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8,'scheduled',TRUE) RETURNING id`,
            [`${label} ${y}`, kind, y, d.opens_on, d.self_due, d.first_due, d.second_due, d.closes_on]);
          log.push(`created ${label} ${y}`);
          await q("INSERT INTO audit(actor,action,detail) VALUES('system','appraisal_scheduled',$1)", [`${label} ${y} · opens ${opens}`]);
          for (const hr of hrEmails()) await send({
            to: hr, template: 'hr_check_roster', dedupe: `roster:${c!.id}:${hr}`,
            subject: `${label} ${y} appraisal opens on ${fmtDate(opens)} — please check the staff list`, greeting: 'Hello HR,',
            lines: [`The system has scheduled the <b>${label} ${y}</b> appraisal. It opens on <b>${fmtDate(opens)}</b> and closes on <b>${fmtDate(d.closes_on)}</b>.`,
              'Before it opens, please mark anyone who has left, add new staff, and check each person’s first-line and second-line manager and appraisal form (Appraisal forms → Who gets which form). Everything after that is automatic.'],
            cta: { label: 'Check the staff list', path: `/hr/cycles/${c!.id}` },
          });
        }
      }
    }
  }

  // 2. Open scheduled appraisals on their opening day.
  //    If a form is not ready (weights not 100%, or staff with no form), wait and tell HR once a day.
  for (const c of await q<Row>("SELECT id, name FROM cycles WHERE status='scheduled' AND opens_on <= $1::date", [today])) {
    const problem = problemText(await formProblems());
    if (problem) {
      log.push(`waiting to open ${c.name}: forms not ready`);
      for (const hr of hrEmails()) await send({
        to: hr, template: 'forms_not_ready', dedupe: `formsnotready:${c.id}:${today}:${hr}`,
        subject: `${c.name} appraisal cannot open yet — forms need attention`, greeting: 'Hello HR,',
        lines: [`The <b>${c.name}</b> appraisal is due to open, but it is on hold so nobody gets a wrong form.`, problem,
          'It opens automatically within the hour after this is fixed.'],
        cta: { label: 'Fix the forms', path: '/hr/templates?tab=who' },
      });
      continue;
    }
    const n = await openCycle(c.id); log.push(`opened ${c.name} (${n} forms)`);
  }

  // 2b. Finish sending invitations for appraisals opened in the last 3 days (large teams take more than one run).
  for (const c of await q<Row>("SELECT id FROM cycles WHERE status='open' AND opens_on >= $1::date", [addDays(today, -3)])) await sendInvites(c.id);

  // 3. The 48-hour rule.
  const moved = await processTimeouts();
  if (moved) log.push(`${moved} moved on after the response window`);

  // 4. Reminders — once a day, from 08:00 Lagos time.
  if (hour >= 8 && !(settings.skipWeekends && ['Sat', 'Sun'].includes(lagosWeekday(now)))) {
    const sent = await reminders(today, settings.gentleEveryDays, settings.dailyLastDays);
    const so = await signoffDigest(today);
    if (so) log.push(`sign-off reminders: ${so}`);
    if (sent) log.push(`${sent} reminder emails`);
  }

  // 5. Close appraisals after their closing day.
  for (const c of await q<Row>("SELECT id, name FROM cycles WHERE status='open' AND closes_on < $1::date", [today])) {
    await closeCycle(c.id); log.push(`closed ${c.name}`);
  }

  // 6. Weekly summary to HR (Mondays) while an appraisal is open.
  if (settings.weeklyHrSummary && hour >= 8 && lagosWeekday(now) === 'Mon') await weeklySummary(today);

  await q('INSERT INTO audit(actor,action,detail) VALUES($1,$2,$3)', ['system', 'scheduler_run', log.join('; ') || 'nothing to do']);
  return log;
}

function stageMail(daysLeft: number, sinceOpen: number, gentle: number, daily: number): 'overdue' | 'final_days' | 'gentle' | null {
  if (daysLeft < 0) return 'overdue';
  if (daysLeft < daily) return 'final_days';
  if (sinceOpen > 0 && sinceOpen % gentle === 0) return 'gentle';
  return null;
}

async function reminders(today: string, gentle: number, daily: number) {
  let n = 0;
  const rows = await q<Row>(
    `SELECT a.id, a.state, a.cycle_id, a.confirm1_due, a.confirm2_due, c.name AS cycle, c.opens_on, c.self_due, c.first_due, c.second_due,
            s.name, s.email, a.first_line_id, a.second_line_id,
            f.name AS f_name, f.email AS f_email, f.first_line_id AS f_boss,
            sl.name AS s_name, sl.email AS s_email, a.co_reviewer_id, co.name AS co_name, co.email AS co_email
       FROM appraisals a JOIN cycles c ON c.id=a.cycle_id AND c.status='open'
       JOIN staff s ON s.id=a.staff_pk LEFT JOIN staff f ON f.id=a.first_line_id LEFT JOIN staff sl ON sl.id=a.second_line_id
       LEFT JOIN staff co ON co.id=a.co_reviewer_id
      WHERE a.state IN ('self','first','reply1','handshake','second','confirm1','confirm2')`);
  const sinceOpen = (r: Row) => days(today, iso(r.opens_on));

  // employees who haven't submitted
  for (const r of rows.filter((x) => x.state === 'self')) {
    const left = days(iso(r.self_due), today);
    const kind = stageMail(left, sinceOpen(r), gentle, daily);
    if (!kind) continue;
    const res = await send({
      bulk: true, to: r.email, cc: kind === 'overdue' ? [r.f_email] : [], template: `self_${kind}`, appraisalId: r.id, dedupe: `self:${kind}:${r.id}:${today}`,
      subject: kind === 'overdue' ? `Overdue: ${r.cycle} self-assessment` : left === 0 ? `Due today: your ${r.cycle} self-assessment` : `${left + 1} day(s) left: your ${r.cycle} self-assessment`,
      greeting: `Hi ${firstName(r.name)},`,
      lines: kind === 'overdue'
        ? [`Your self-assessment was due on <b>${fmtDate(r.self_due)}</b> and hasn't been submitted. Your manager has been copied. Please complete it today.`]
        : [`Your ${r.cycle} self-assessment is due on <b>${fmtDate(r.self_due)}</b>. Your draft is saved — you can continue where you stopped.`],
      cta: { label: kind === 'overdue' ? 'Complete it now' : 'Continue my form', path: `/me/appraisal/${r.id}`, danger: kind === 'overdue' },
      foot: kind === 'final_days' ? "You'll get this reminder each day until you submit." : undefined,
    });
    if (res === 'sent' || res === 'not configured') n++;
  }

  // employees who haven't responded to a rating — one reminder when less than a day is left
  for (const r of rows.filter((x) => x.state === 'confirm1' || x.state === 'confirm2')) {
    const due = new Date(r.state === 'confirm1' ? r.confirm1_due : r.confirm2_due);
    if (due.getTime() - Date.now() > 24 * 3600_000) continue;
    const res = await send({
      bulk: true, to: r.email, template: 'confirm_reminder', appraisalId: r.id, dedupe: `confirmrem:${r.state}:${r.id}`,
      subject: 'Reminder: please accept or disagree with your rating', greeting: `Hi ${firstName(r.name)},`,
      lines: [`Please respond to your rating by <b>${fmtDateTime(due)}</b>. If you don't, it moves on automatically.`],
      cta: { label: 'Accept or disagree', path: `/me/confirm/${r.id}` },
    });
    if (res === 'sent' || res === 'not configured') n++;
  }

  // managers: one digest each, listing everyone waiting for them
  const groups: Record<string, { to: string | null; name: string; boss: number | null; due: string; stage: 'first' | 'second'; people: Row[]; cycle: string; opens: string }> = {};
  for (const r of rows) {
    if (r.state === 'first' || r.state === 'reply1') {
      const k = `first:${r.first_line_id}`;
      (groups[k] ||= { to: r.f_email, name: r.f_name, boss: r.f_boss, due: iso(r.first_due), stage: 'first', people: [], cycle: r.cycle, opens: iso(r.opens_on) }).people.push(r);
    } else if (r.state === 'handshake') {
      // joint reviewers share the first-line deadline
      const k = `joint:${r.co_reviewer_id}`;
      (groups[k] ||= { to: r.co_email, name: r.co_name, boss: null, due: iso(r.first_due), stage: 'first', people: [], cycle: r.cycle, opens: iso(r.opens_on) }).people.push(r);
    } else if (r.state === 'second') {
      const k = `second:${r.second_line_id}`;
      (groups[k] ||= { to: r.s_email, name: r.s_name, boss: null, due: iso(r.second_due), stage: 'second', people: [], cycle: r.cycle, opens: iso(r.opens_on) }).people.push(r);
    }
  }
  for (const [k, g] of Object.entries(groups)) {
    if (k.endsWith(':null')) continue;
    const left = days(g.due, today);
    const kind = stageMail(left, days(today, g.opens), gentle, daily);
    if (!kind) continue;
    let boss: string | null = null;
    if (kind === 'overdue' && g.boss) boss = (await one<{ email: string | null }>('SELECT email FROM staff WHERE id=$1', [g.boss]))?.email || null;
    const names = g.people.map((p) => p.name + (p.state === 'reply1' ? ' (disagreed — needs your reply)' : p.state === 'handshake' ? ' (joint review — please agree the rating)' : '')).join(', ');
    const res = await send({
      bulk: true, to: g.to, cc: kind === 'overdue' ? [boss, ...hrEmails()] : [], template: `mgr_${g.stage}_${kind}`, dedupe: `mgr:${k}:${kind}:${today}`,
      subject: kind === 'overdue' ? `Overdue: ${g.people.length} appraisal(s) waiting for your rating` : `${g.people.length} appraisal(s) waiting for your ${g.stage === 'first' ? 'rating' : 'second-line review'}`,
      greeting: `Hello ${firstName(g.name)},`,
      lines: [`Waiting for you: <b>${names}</b>.`, kind === 'overdue'
        ? `These were due on <b>${fmtDate(g.due)}</b>. Your manager and HR have been copied.`
        : `Please complete them by <b>${fmtDate(g.due)}</b>.`],
      cta: { label: 'Open my team', path: '/team', danger: kind === 'overdue' },
    });
    if (res === 'sent' || res === 'not configured') n++;
  }

  // HR: one daily summary of everything overdue
  const overdue = rows.filter((r) => (r.state === 'self' && days(iso(r.self_due), today) < 0)
    || ((r.state === 'first' || r.state === 'reply1') && days(iso(r.first_due), today) < 0)
    || (r.state === 'second' && days(iso(r.second_due), today) < 0));
  if (overdue.length) for (const hr of hrEmails()) {
    await send({
      bulk: true, to: hr, template: 'hr_digest', dedupe: `hrdigest:${today}:${hr}`, subject: `Appraisal daily summary: ${overdue.length} overdue`, greeting: 'Hello HR,',
      lines: [`<b>${overdue.length}</b> appraisal step(s) are overdue today. Reminders have been sent and managers copied where needed.`],
      cta: { label: 'Open the overview', path: '/hr' },
    });
  }
  return n;
}

/** One email a day to HR and to each director while appraisals wait for their sign-off. */
async function signoffDigest(today: string) {
  let n = 0;
  const hrWait = (await one<{ n: number }>("SELECT COUNT(*)::int AS n FROM appraisals WHERE state='hr_signoff'"))?.n || 0;
  if (hrWait) for (const hr of hrEmails()) {
    const r = await send({ bulk: true, to: hr, template: 'signoff_hr', dedupe: `sohr:${today}:${hr}`,
      subject: `${hrWait} appraisal(s) waiting for HR sign-off`, greeting: 'Hello HR,',
      lines: [`<b>${hrWait}</b> appraisal(s) have been completed by the managers and are waiting for your sign-off.`],
      cta: { label: 'Open sign-off', path: '/signoff' } });
    if (r === 'sent' || r === 'not configured') n++;
  }
  const dirs = await q<{ id: number | null; email: string | null; name: string | null; n: number }>(
    `SELECT d.id, d.email, d.name, COUNT(*)::int AS n FROM appraisals a LEFT JOIN staff d ON d.id=a.director_id
      WHERE a.state='dir_signoff' GROUP BY d.id, d.email, d.name`);
  const general = (process.env.DIRECTOR_EMAILS || '').split(',').map((x) => x.trim()).filter(Boolean);
  for (const d of dirs) for (const to of d.email ? [d.email] : general) {
    const r = await send({ bulk: true, to, template: 'signoff_director', dedupe: `sodir:${today}:${to}`,
      subject: `${d.n} appraisal(s) waiting for your sign-off`, greeting: `Hello ${d.name ? firstName(d.name) : 'Director'},`,
      lines: [`<b>${d.n}</b> appraisal(s) have been signed off by HR and now need your approval.`],
      cta: { label: 'Open sign-off', path: '/signoff' } });
    if (r === 'sent' || r === 'not configured') n++;
  }
  return n;
}

async function weeklySummary(today: string) {
  const c = await one<Row>("SELECT * FROM cycles WHERE status='open' ORDER BY opens_on DESC LIMIT 1");
  if (!c) return;
  const r = await q<{ state: string; n: number }>('SELECT state, COUNT(*)::int AS n FROM appraisals WHERE cycle_id=$1 GROUP BY state', [c.id]);
  const m = Object.fromEntries(r.map((x) => [x.state, x.n]));
  const total = r.reduce((s, x) => s + x.n, 0);
  for (const hr of hrEmails()) await send({
    bulk: true, to: hr, template: 'weekly_summary', dedupe: `weekly:${today}:${hr}`, subject: `Weekly appraisal summary — ${c.name}`, greeting: 'Hello HR,',
    lines: [`<b>${c.name}</b>: ${total} forms.`,
      `Self-assessment: <b>${m.self || 0}</b> · First-line: <b>${(m.first || 0) + (m.reply1 || 0)}</b> · Waiting on employees: <b>${(m.confirm1 || 0) + (m.confirm2 || 0)}</b> · Second-line: <b>${m.second || 0}</b> · Final: <b>${m.final || 0}</b>.`],
    cta: { label: 'Open the overview', path: '/hr' },
  });
}
