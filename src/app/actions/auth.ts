'use server';
import { redirect } from 'next/navigation';
import { one } from '@/lib/db';
import { setSession, clearSession, getSession, isLocked, addFail, clearFail, audit, clientIp, matchCode, anyCodeSet } from '@/lib/auth';
import { norm, normId } from '@/lib/util';

export async function staffLogin(fd: FormData) {
  const sid = normId(String(fd.get('staff_id') || ''));
  const name = String(fd.get('name') || '');
  const k1 = `staff:${sid}`, k2 = `ip:${await clientIp()}`;
  if (await isLocked(k1, k2)) redirect('/?err=' + encodeURIComponent('Too many unsuccessful attempts. Please try again in 15 minutes or contact HR.'));
  const s = await one<{ id: number; name: string; id_name: string | null }>(
    'SELECT id, name, id_name FROM staff WHERE active AND (staff_id=$1 OR id IN (SELECT staff_pk FROM staff_ids WHERE sid=$1))', [sid]);
  if (s && name.trim().split(/\s+/).length >= 2 && [norm(s.name), norm(s.id_name)].includes(norm(name))) {
    await clearFail(k1);
    await setSession({ role: 'staff', pk: s.id, name: s.name });
    await audit(`staff:${sid}`, 'staff_login_ok');
    redirect('/me');
  }
  await addFail(k1, k2);
  await audit(`staff:${sid || '-'}`, 'staff_login_failed');
  redirect('/?err=' + encodeURIComponent('We could not match that Staff ID and full name. Please check both and try again, or contact HR.'));
}

export async function adminLogin(fd: FormData) {
  const code = String(fd.get('code') || '');
  const k1 = 'admin:any', k2 = `ip:${await clientIp()}`;
  if (await isLocked(k1, k2)) redirect('/?aerr=' + encodeURIComponent('Too many unsuccessful attempts. Please try again in 15 minutes.'));
  const role = await matchCode(code);
  if (role) {
    await clearFail(k1);
    await setSession({ role });
    await audit(role, 'admin_login_ok');
    redirect('/hr');
  }
  await addFail(k1, k2);
  await audit('admin', 'admin_login_failed');
  redirect('/?aerr=' + encodeURIComponent((await anyCodeSet()) ? 'Incorrect access code.' : 'No access code has been set yet. Set HR_MANAGER_CODE in the hosting settings (see README).'));
}

export async function logout() {
  const s = await getSession();
  await audit(`${s?.role || '-'}${s?.pk ? ':' + s.pk : ''}`, 'logout');
  await clearSession();
  redirect('/');
}
