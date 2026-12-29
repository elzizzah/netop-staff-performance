'use server';
import { redirect } from 'next/navigation';
import { one } from '@/lib/db';
import { setSession, requireHR, audit } from '@/lib/auth';
import { demoOn, seedDemo } from '@/lib/demo';

/** Test site only: one-click login as a demo person, HR or a director (no codes). */
export async function demoLogin(who: string) {
  if (!demoOn()) redirect('/');
  if (who === 'hr') { await setSession({ role: 'hr_manager' }); await audit('demo', 'demo_login', 'HR'); redirect('/hr'); }
  if (who === 'director') { await setSession({ role: 'director' }); await audit('demo', 'demo_login', 'Director'); redirect('/signoff'); }
  const s = await one<{ id: number; name: string }>("SELECT id, name FROM staff WHERE staff_id=$1 AND staff_id LIKE 'DEMO-%' AND active", [who]);
  if (!s) redirect('/?err=' + encodeURIComponent('Load the demo team first (HR → Manage → Demo).'));
  await setSession({ role: 'staff', pk: s!.id, name: s!.name });
  await audit('demo', 'demo_login', who);
  redirect('/team');
}
export async function loadDemo() {
  await requireHR();
  if (!demoOn()) redirect('/hr/manage');
  const r = await seedDemo();
  await audit('hr_manager', 'demo_loaded', JSON.stringify(r));
  redirect('/hr/manage?ok=' + encodeURIComponent('Demo team loaded. Use the buttons in the Demo card (or on the login page) to log in as each person.'));
}
