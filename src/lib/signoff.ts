import 'server-only';
// Sign-off of a whole appraisal exercise (not of each form): once every form is finished,
// the HR Manager approves, then the Executive Director, then the Managing Director.
import { q, one, Row } from './db';
import { send } from './mail';
import { getSettings } from './data';

export type Step = 'hr' | 'ed' | 'md';
export const STEP_NAME: Record<Step, string> = { hr: 'HR Manager', ed: 'Executive Director', md: 'Managing Director' };
const ACTIVE = "('self','first','handshake','reply1','confirm1','second','confirm2','hr_signoff','dir_signoff')";
const hrEmails = () => (process.env.HR_EMAILS || '').split(',').map((s) => s.trim()).filter(Boolean);
const firstName = (n: string | null | undefined) => (n || '').trim().split(/\s+/)[0] || 'there';

export type CycleSignoff = {
  id: number; name: string; status: string; year: number;
  staff: number; final: number; incomplete: number; inProgress: number; ready: boolean;
  hr_signed_at: string | null; hr_note: string | null;
  ed_signed_at: string | null; ed_by: string | null; ed_note: string | null;
  md_signed_at: string | null; md_by: string | null; md_note: string | null;
  back_note: string | null; back_by: string | null; back_at: string | null;
  next: Step | 'done' | 'not_ready';
};

export async function cycleSignoff(cycleId: number): Promise<CycleSignoff | null> {
  const c = await one<Row>('SELECT * FROM cycles WHERE id=$1', [cycleId]);
  if (!c) return null;
  const k = (await one<Row>(`SELECT COUNT(*)::int AS staff,
      SUM(CASE WHEN state='final' THEN 1 ELSE 0 END)::int AS final,
      SUM(CASE WHEN state='incomplete' THEN 1 ELSE 0 END)::int AS incomplete,
      SUM(CASE WHEN state IN ${ACTIVE} THEN 1 ELSE 0 END)::int AS active
      FROM appraisals WHERE cycle_id=$1`, [cycleId]))!;
  const ready = k.staff > 0 && !k.active;
  const next: CycleSignoff['next'] = c.md_signed_at ? 'done' : !ready ? 'not_ready' : !c.hr_signed_at ? 'hr' : !c.ed_signed_at ? 'ed' : 'md';
  return {
    id: c.id, name: c.name, status: c.status, year: c.year,
    staff: k.staff, final: k.final || 0, incomplete: k.incomplete || 0, inProgress: k.active || 0, ready,
    hr_signed_at: c.hr_signed_at, hr_note: c.hr_note, ed_signed_at: c.ed_signed_at, ed_by: c.ed_by, ed_note: c.ed_note,
    md_signed_at: c.md_signed_at, md_by: c.md_by, md_note: c.md_note, back_note: c.signoff_back_note, back_by: c.signoff_back_by, back_at: c.signoff_back_at,
    next,
  };
}

/** Who may sign which step. HR = HR login; ED and MD = the staff chosen in Manage → Approvals. */
export async function stepsFor(session: { role: string; pk?: number }): Promise<Step[]> {
  if (session.role === 'hr_manager') return ['hr'];
  if (session.role !== 'staff' || !session.pk) return [];
  const st = await getSettings();
  return [...(st.edStaff === session.pk ? ['ed' as Step] : []), ...(st.mdStaff === session.pk ? ['md' as Step] : [])];
}
export async function isSigner(pk: number) {
  const st = await getSettings();
  return pk === st.edStaff || pk === st.mdStaff;
}

async function person(id: number | null) {
  return id ? one<{ id: number; name: string; email: string | null }>('SELECT id, name, email FROM staff WHERE id=$1', [id]) : null;
}
async function notify(to: string[], name: string, subject: string, lines: string[], key: string) {
  for (const t of to) await send({ to: t, template: 'cycle_signoff', dedupe: `${key}:${t}`, subject, greeting: `Hello ${name},`, lines, cta: { label: 'Open sign-off', path: '/signoff' } });
}

/** Sign the next step. Returns an error message, or null when done. */
export async function signStep(cycleId: number, step: Step, by: string, note: string | null): Promise<string | null> {
  const s = await cycleSignoff(cycleId);
  if (!s) return 'Appraisal not found.';
  if (s.next === 'not_ready') return `Not ready: ${s.inProgress} form(s) are still in progress. Every form must be final (or closed as not completed) first.`;
  if (s.next !== step) return s.next === 'done' ? 'This appraisal is already fully signed off.' : `This step is not next. Waiting for: ${STEP_NAME[s.next as Step]}.`;
  const st = await getSettings();
  if (step === 'hr') {
    await q('UPDATE cycles SET hr_signed_at=now(), hr_note=$2, signoff_back_note=NULL, signoff_back_by=NULL, signoff_back_at=NULL WHERE id=$1', [cycleId, note]);
    const ed = await person(st.edStaff);
    if (ed?.email) await notify([ed.email], firstName(ed.name), `${s.name} appraisal is ready for your sign-off`,
      [`The HR Manager has signed off the <b>${s.name}</b> appraisal: ${s.final} final, ${s.incomplete} not completed.`, 'Please review the results and approve. The Managing Director signs after you.'], `cso-ed:${cycleId}:${Date.now()}`);
  } else if (step === 'ed') {
    await q('UPDATE cycles SET ed_signed_at=now(), ed_by=$2, ed_note=$3 WHERE id=$1', [cycleId, by, note]);
    const md = await person(st.mdStaff);
    if (md?.email) await notify([md.email], firstName(md.name), `${s.name} appraisal is ready for your sign-off`,
      [`The HR Manager and the Executive Director have signed off the <b>${s.name}</b> appraisal.`, 'Your approval is the last step.'], `cso-md:${cycleId}:${Date.now()}`);
  } else {
    await q('UPDATE cycles SET md_signed_at=now(), md_by=$2, md_note=$3 WHERE id=$1', [cycleId, by, note]);
    await notify(hrEmails(), 'HR', `${s.name} appraisal is fully signed off`,
      [`The Managing Director has signed off the <b>${s.name}</b> appraisal. HR, the Executive Director and the Managing Director have all approved.`], `cso-done:${cycleId}`);
  }
  await q("INSERT INTO audit(actor,action,detail) VALUES($1,'cycle_signoff',$2)", [by, `${s.name} · ${STEP_NAME[step]}`]);
  return null;
}

/** The ED or MD sends the exercise back to HR with a note. All approvals are cleared. */
export async function sendBackToHR(cycleId: number, by: string, note: string) {
  const s = await cycleSignoff(cycleId);
  if (!s || (s.next !== 'ed' && s.next !== 'md')) return 'There is nothing to send back.';
  await q('UPDATE cycles SET hr_signed_at=NULL, ed_signed_at=NULL, ed_by=NULL, md_signed_at=NULL, md_by=NULL, signoff_back_note=$2, signoff_back_by=$3, signoff_back_at=now() WHERE id=$1', [cycleId, note, by]);
  await notify(hrEmails(), 'HR', `${s.name} appraisal was sent back by ${by}`, [`${by} sent the <b>${s.name}</b> appraisal back with this note:`, `“${note}”`, 'Make the change, then sign off again.'], `cso-back:${cycleId}:${Date.now()}`);
  await q("INSERT INTO audit(actor,action,detail) VALUES($1,'cycle_signoff_sent_back',$2)", [by, `${s.name}: ${note}`]);
  return null;
}

/** Daily nudge to whoever is next, while an exercise waits. */
export async function signoffReminders(today: string) {
  const st = await getSettings();
  let n = 0;
  for (const c of await q<{ id: number }>('SELECT id FROM cycles WHERE md_signed_at IS NULL ORDER BY id')) {
    const s = await cycleSignoff(c.id);
    if (!s || !['hr', 'ed', 'md'].includes(s.next)) continue;
    const who = s.next === 'hr' ? null : await person(s.next === 'ed' ? st.edStaff : st.mdStaff);
    const to = s.next === 'hr' ? hrEmails() : who?.email ? [who.email] : [];
    for (const t of to) {
      const r = await send({ bulk: true, to: t, template: 'cycle_signoff_reminder', dedupe: `csorem:${today}:${c.id}:${t}`,
        subject: `Reminder: ${s.name} appraisal is waiting for your sign-off`, greeting: `Hello ${who ? firstName(who.name) : 'HR'},`,
        lines: [`All forms in the <b>${s.name}</b> appraisal are finished (${s.final} final, ${s.incomplete} not completed). It is waiting for the ${STEP_NAME[s.next as Step]}'s sign-off.`],
        cta: { label: 'Open sign-off', path: '/signoff' } });
      if (r === 'sent' || r === 'not configured') n++;
    }
  }
  return n;
}
