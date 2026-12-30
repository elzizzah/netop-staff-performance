'use server';
import { redirect } from 'next/navigation';
import { one } from '@/lib/db';
import { getSession, audit } from '@/lib/auth';
import { signStep, sendBackToHR, stepsFor, Step, STEP_NAME } from '@/lib/signoff';

const go = (c: number, ok?: string, err?: string): never =>
  redirect(`/signoff?c=${c}` + (ok ? `&ok=${encodeURIComponent(ok)}` : err ? `&err=${encodeURIComponent(err)}` : ''));

async function who() {
  const s = await getSession();
  if (!s) redirect('/');
  const steps = await stepsFor(s);
  const name = s.role === 'hr_manager' ? 'HR Manager'
    : (await one<{ name: string }>('SELECT name FROM staff WHERE id=$1', [s.pk]))?.name || 'Director';
  return { s, steps, name };
}

/** Approve the whole appraisal (the signer's own step). */
export async function approveCycle(fd: FormData) {
  const { s, steps, name } = await who();
  const c = Number(fd.get('cycle'));
  const step = String(fd.get('step')) as Step;
  if (!steps.includes(step)) go(c, undefined, 'You cannot sign this step.');
  const note = String(fd.get('note') || '').trim().slice(0, 1000) || null;
  const err = await signStep(c, step, step === 'hr' ? 'HR Manager' : name, note);
  if (err) go(c, undefined, err);
  await audit(s.role === 'staff' ? `staff:${s.pk}` : s.role, 'cycle_signed', `${c} · ${step}`);
  go(c, `Signed off as ${STEP_NAME[step]}.${step === 'md' ? ' The appraisal is fully signed off.' : ''}`);
}

/** ED or MD sends it back to HR with a note. */
export async function sendBackCycle(fd: FormData) {
  const { steps, name } = await who();
  const c = Number(fd.get('cycle'));
  if (!steps.some((x) => x === 'ed' || x === 'md')) go(c, undefined, 'Only the Executive Director or Managing Director can send it back.');
  const note = String(fd.get('note') || '').trim().slice(0, 1000);
  if (note.length < 5) go(c, undefined, 'Please write what HR should change.');
  const err = await sendBackToHR(c, name, note);
  if (err) go(c, undefined, err);
  go(c, 'Sent back to HR with your note.');
}
