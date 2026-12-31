'use server';
import { parseAspects, aspectsFromEmployee, aspectsFromManager } from '@/lib/aspects';
import { redirect } from 'next/navigation';
import { q, one } from '@/lib/db';
import { requireStaff, audit } from '@/lib/auth';
import { templateItems } from '@/lib/data';
import { submitSelf, respond, firstRated, returnToEmployee, firstReplied, secondRated, coAgreed, coReturned, dottedInput } from '@/lib/workflow';
import { KPI_SCORES } from '@/lib/rules';

const go = (p: string, ok?: string, err?: string): never =>
  redirect(p + (ok ? `?ok=${encodeURIComponent(ok)}` : err ? `?err=${encodeURIComponent(err)}` : ''));
const txt = (fd: FormData, k: string) => { const v = String(fd.get(k) ?? '').trim(); return v ? v.slice(0, 4000) : null; };

async function saveRatings(appraisalId: number, fd: FormData, col: 'self_rating' | 'first_rating' | 'second_rating', sections: ('A' | 'B')[], templateId: number) {
  const items = (await templateItems(templateId)).filter((i) => sections.includes(i.section));
  for (const i of items) {
    const raw = fd.get(`r_${i.id}`);
    const v = raw === null || raw === '' ? null : Number(raw);
    const ok = v === null || (i.section === 'A' ? KPI_SCORES.includes(v) : Number.isInteger(v) && v >= 0 && v <= 5);
    const comment = fd.has(`c_${i.id}`) ? txt(fd, `c_${i.id}`) : undefined;
    await q(`INSERT INTO responses(appraisal_id,item_id,${col}${comment !== undefined ? ',comment' : ''}) VALUES($1,$2,$3${comment !== undefined ? ',$4' : ''})
             ON CONFLICT (appraisal_id,item_id) DO UPDATE SET ${col}=excluded.${col}${comment !== undefined ? ', comment=excluded.comment' : ''}`,
      comment !== undefined ? [appraisalId, i.id, ok ? v : null, comment] : [appraisalId, i.id, ok ? v : null]);
  }
  return items;
}
async function missing(appraisalId: number, col: string, items: { id: number }[]) {
  const r = await q<{ item_id: number }>(`SELECT item_id FROM responses WHERE appraisal_id=$1 AND ${col} IS NOT NULL`, [appraisalId]);
  const done = new Set(r.map((x) => x.item_id));
  return items.filter((i) => !done.has(i.id)).length;
}

// ---------- employee ----------
export async function saveSelfAssessment(intent: string, fd: FormData) {
  const s = await requireStaff();
  const id = Number(fd.get('id'));
  const a = await one('SELECT * FROM appraisals WHERE id=$1 AND staff_pk=$2', [id, s.pk]);
  if (!a || a.state !== 'self') go('/me', undefined, 'This form can no longer be changed.');
  const items = await saveRatings(id, fd, 'self_rating', ['B'], a!.template_id);
  const own = aspectsFromEmployee(fd, parseAspects(a!.own_aspects));
  await q('UPDATE appraisals SET strengths=$2, skill_gaps=$3, self_comment=$4, own_aspects=$5 WHERE id=$1', [id, txt(fd, 'strengths'), txt(fd, 'skill_gaps'), txt(fd, 'self_comment'), JSON.stringify(own)]);
  if (intent === 'submit') {
    const left = await missing(id, 'self_rating', items);
    if (own.some((o) => o.self === null)) go(`/me/appraisal/${id}`, undefined, 'Please choose a rating for each aspect you added (or clear its text). Your answers are saved.');
    if (left) go(`/me/appraisal/${id}`, undefined, `Please rate every behaviour before submitting (${left} left). Your answers are saved.`);
    await submitSelf(id);
    await audit(`staff:${s.pk}`, 'self_submitted', String(id));
    go('/me', 'Submitted. Your first-line manager has been emailed to rate you.');
  }
  go(`/me/appraisal/${id}`, 'Draft saved.');
}
export async function respondToRating(choice: string, fd: FormData) {
  const s = await requireStaff();
  const id = Number(fd.get('id'));
  const a = await one('SELECT * FROM appraisals WHERE id=$1 AND staff_pk=$2', [id, s.pk]);
  if (!a || !['confirm1', 'confirm2'].includes(a.state)) go('/me', undefined, 'There is nothing to respond to on this appraisal.');
  const accept = choice === 'accept';
  const reason = txt(fd, 'reason') || '';
  if (!accept && reason.length < 5) go(`/me/confirm/${id}`, undefined, 'Please write why you disagree.');
  await respond(id, a!.state === 'confirm1' ? 1 : 2, accept, reason);
  await audit(`staff:${s.pk}`, accept ? 'rating_accepted' : 'rating_disagreed', String(id));
  go('/me', accept ? 'Thank you — you accepted the rating.' : 'Your disagreement has been recorded and sent on.');
}

// ---------- managers ----------
export async function saveManagerReview(intent: string, fd: FormData) {
  const s = await requireStaff();
  const id = Number(fd.get('id'));
  const a = await one('SELECT * FROM appraisals WHERE id=$1', [id]);
  if (!a) go('/team');
  const isFirst = a!.first_line_id === s.pk && (a!.state === 'first' || a!.state === 'reply1');
  const isSecond = a!.second_line_id === s.pk && a!.state === 'second';
  if (!isFirst && !isSecond) go('/team', undefined, 'This form is not waiting for you.');
  const action = intent;
  if (isFirst) {
    const items = await saveRatings(id, fd, 'first_rating', ['A', 'B'], a!.template_id);
    await q('UPDATE appraisals SET mgr_feedback=$2, dev_areas=$3, own_aspects=$4 WHERE id=$1', [id, txt(fd, 'mgr_feedback'), txt(fd, 'dev_areas'), JSON.stringify(aspectsFromManager(fd, parseAspects(a!.own_aspects), 'first'))]);
    if (action === 'return' && a!.state === 'first') {
      const note = txt(fd, 'return_note');
      if (!note) go(`/team/review/${id}`, undefined, 'Please write a note for the employee.');
      await returnToEmployee(id, note!);
      await audit(`staff:${s.pk}`, 'returned_to_employee', String(id));
      go('/team', 'Returned to the employee with your note.');
    }
    if (action === 'submit') {
      const left = await missing(id, 'first_rating', items);
      if (left) go(`/team/review/${id}`, undefined, `Please score every item before submitting (${left} left). Your answers are saved.`);
      // a comment is required where the manager differs from the employee by 2+ steps on a behaviour
      const gaps = await q<{ n: number }>(`SELECT COUNT(*)::int AS n FROM responses r JOIN template_items i ON i.id=r.item_id AND i.section='B'
        WHERE r.appraisal_id=$1 AND r.self_rating IS NOT NULL AND ABS(r.first_rating - r.self_rating) >= 2 AND (r.comment IS NULL OR r.comment='')`, [id]);
      if (gaps[0].n) go(`/team/review/${id}`, undefined, `Please add a comment where your rating is 2 or more steps from the employee’s (${gaps[0].n} item(s)). They are marked in red in Section B. Your ratings are saved.`);
      if (a!.state === 'first') { await firstRated(id); await audit(`staff:${s.pk}`, 'first_rated', String(id)); go('/team', 'Rating sent. The employee has 48 hours to accept or disagree.'); }
      const reply = txt(fd, 'reply1');
      if (!reply) go(`/team/review/${id}`, undefined, 'Please reply to the employee’s disagreement.');
      await firstReplied(id, fd.get('kept') === '1', reply!);
      await audit(`staff:${s.pk}`, 'first_replied', String(id));
      go('/team', !a!.second_line_id || a!.second_line_id === a!.first_line_id ? 'Review saved. The appraisal is now final.' : 'Reply saved. The appraisal has gone to the second-line manager.');
    }
    go(`/team/review/${id}`, 'Saved.');
  }
  // second-line
  await saveRatings(id, fd, 'second_rating', ['A', 'B'], a!.template_id);
  const reason = txt(fd, 'second_reason');
  await q('UPDATE appraisals SET second_reason=$2, own_aspects=$3 WHERE id=$1', [id, reason, JSON.stringify(aspectsFromManager(fd, parseAspects(a!.own_aspects), 'second'))]);
  if (action === 'submit') {
    const changed = await one<{ n: number }>('SELECT COUNT(*)::int AS n FROM responses WHERE appraisal_id=$1 AND second_rating IS NOT NULL AND second_rating <> first_rating', [id]);
    if (changed!.n && !reason) go(`/team/review/${id}`, undefined, 'You changed some scores. Please give the reason for your change.');
    await secondRated(id, reason || '');
    await audit(`staff:${s.pk}`, 'second_rated', String(id));
    go('/team', 'Final rating sent. The employee has 48 hours to accept or disagree, then it is final.');
  }
  go(`/team/review/${id}`, 'Saved.');
}

// ---------- joint reviewer (handshake) and dotted-line manager ----------
export async function jointReview(intent: 'agree' | 'return', fd: FormData) {
  const s = await requireStaff();
  const id = Number(fd.get('id'));
  const a = await one('SELECT * FROM appraisals WHERE id=$1', [id]);
  if (!a || a.co_reviewer_id !== s.pk || a.state !== 'handshake') go('/team', undefined, 'This form is not waiting for your joint review.');
  const note = txt(fd, 'co_note');
  if (intent === 'return') {
    if (!note) go(`/team/joint/${id}`, undefined, 'Please write a note for the first-line manager.');
    await coReturned(id, note!);
    await audit(`staff:${s.pk}`, 'joint_review_returned', String(id));
    go('/team', 'Sent back to the first-line manager with your note.');
  }
  await coAgreed(id, note);
  await audit(`staff:${s.pk}`, 'joint_review_agreed', String(id));
  go('/team', 'Agreed. The employee has been asked to confirm the rating.');
}
export async function saveDottedInput(fd: FormData) {
  const s = await requireStaff();
  const id = Number(fd.get('id'));
  const a = await one('SELECT * FROM appraisals WHERE id=$1', [id]);
  if (!a || a.dotted_line_id !== s.pk || ['final', 'incomplete'].includes(a.state)) go('/team', undefined, 'You cannot add input to this form.');
  const note = txt(fd, 'dotted_note');
  if (!note) go(`/team/joint/${id}`, undefined, 'Please write your input first.');
  await dottedInput(id, note!);
  await audit(`staff:${s.pk}`, 'dotted_input', String(id));
  go(`/team/joint/${id}`, 'Your input is saved. The managers can see it.');
}
