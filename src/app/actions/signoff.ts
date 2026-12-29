'use server';
import { redirect } from 'next/navigation';
import { q, one } from '@/lib/db';
import { getSession, audit } from '@/lib/auth';
import { hrSignoff, dirSignoff, sendBackFromSignoff } from '@/lib/workflow';

const go = (ok?: string, err?: string): never =>
  redirect('/signoff' + (ok ? `?ok=${encodeURIComponent(ok)}` : err ? `?err=${encodeURIComponent(err)}` : ''));

/** Who is signing, and which forms they may sign. HR signs the HR step; directors (code login, or the person's line director) the director step. */
async function signer() {
  const s = await getSession();
  if (!s) redirect('/');
  if (s.role === 'hr_manager') return { s, step: 'hr' as const, by: 'HR Manager', may: async (_id: number) => true };
  if (s.role === 'director') return { s, step: 'dir' as const, by: 'Director', may: async (_id: number) => true };
  const me = await one<{ name: string }>('SELECT name FROM staff WHERE id=$1 AND active', [s.pk]);
  if (!me) redirect('/');
  return { s, step: 'dir' as const, by: me.name, may: async (id: number) => !!(await one('SELECT 1 FROM appraisals WHERE id=$1 AND director_id=$2', [id, s.pk])) };
}

export async function approveSelected(fd: FormData) {
  const g = await signer();
  const ids = fd.getAll('pick').map(Number).filter(Boolean).slice(0, 500);
  if (!ids.length) go(undefined, 'Tick at least one appraisal to approve.');
  const note = String(fd.get('note') || '').trim().slice(0, 1000) || null;
  let n = 0;
  for (const id of ids) {
    if (!(await g.may(id))) continue;
    const ok = g.step === 'hr' ? await hrSignoff(id, note) : await dirSignoff(id, g.by, note);
    if (ok) n++;
  }
  await audit(g.s.role === 'staff' ? `staff:${g.s.pk}` : g.s.role, g.step === 'hr' ? 'hr_signoff' : 'director_signoff', `${n} appraisal(s)`);
  go(`${n} appraisal(s) signed off.`);
}

export async function sendBack(fd: FormData) {
  const g = await signer();
  const id = Number(fd.get('id'));
  // the note is typed in the table row (field note_<id>) and submitted with this form
  const note = String(fd.get(`note_${id}`) || fd.get('note') || '').trim().slice(0, 1000);
  if (!note) go(undefined, 'Please write why you are sending it back.');
  const a = await one<{ state: string }>('SELECT state FROM appraisals WHERE id=$1', [id]);
  const right = g.step === 'hr' ? a?.state === 'hr_signoff' : a?.state === 'dir_signoff';
  if (!right || !(await g.may(id))) go(undefined, 'This appraisal is not waiting for your sign-off.');
  await sendBackFromSignoff(id, note, g.by);
  await audit(g.s.role === 'staff' ? `staff:${g.s.pk}` : g.s.role, 'signoff_sent_back', String(id));
  go('Sent back to the manager with your note.');
}
