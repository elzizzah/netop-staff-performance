import 'server-only';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { SignJWT, jwtVerify } from 'jose';
import bcrypt from 'bcryptjs';
import { timingSafeEqual } from 'node:crypto';
import { q, one } from './db';

export type Role = 'staff' | 'hr_manager' | 'director';
export type Session = { role: Role; pk?: number; name?: string };
export const ROLE_NAMES: Record<string, string> = { hr_manager: 'HR Manager', director: 'Director' };

const COOKIE = 'netop_session';
const MAX_FAILS = 5, IP_MAX_FAILS = 25, LOCK_MINUTES = 15;

function key() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error('SESSION_SECRET must be set (32+ characters). See README.');
  return new TextEncoder().encode(s);
}

export async function getSession(): Promise<Session | null> {
  const c = (await cookies()).get(COOKIE)?.value;
  if (!c) return null;
  try {
    const { payload } = await jwtVerify(c, key());
    return payload as unknown as Session;
  } catch { return null; }
}

export async function setSession(s: Session) {
  const token = await new SignJWT(s as any).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('8h').sign(key());
  (await cookies()).set(COOKIE, token, {
    httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 60 * 60 * 8,
  });
}
export async function clearSession() { (await cookies()).delete(COOKIE); }

/** Use at the top of a page or action. Sends people without the right role to the login page. */
export async function requireRole(...roles: Role[]): Promise<Session> {
  const s = await getSession();
  if (!s || (roles.length && !roles.includes(s.role))) redirect('/');
  return s;
}
export async function requireHR() { return requireRole('hr_manager'); }
export async function requireHRorDirector() { return requireRole('hr_manager', 'director'); }
export async function requireStaff() {
  const s = await requireRole('staff');
  const st = await one('SELECT id, active FROM staff WHERE id=$1', [s.pk]);
  if (!st || !st.active) { await clearSession(); redirect('/'); }
  return s as Session & { pk: number };
}

export async function clientIp() {
  const h = await headers();
  return (h.get('x-forwarded-for') || '').split(',')[0].trim() || h.get('x-real-ip') || '?';
}

export async function audit(actor: string, action: string, detail = '') {
  await q('INSERT INTO audit(actor,action,detail,ip) VALUES($1,$2,$3,$4)', [actor, action, detail.slice(0, 300), await clientIp()]);
}

// ---------- lock-out after repeated wrong tries ----------
export async function isLocked(...keys: string[]) {
  await q(`DELETE FROM login_fail WHERE ts < now() - interval '${LOCK_MINUTES} minutes'`);
  for (const k of keys) {
    const r = await one<{ n: number }>('SELECT COUNT(*)::int AS n FROM login_fail WHERE key=$1', [k]);
    if ((r?.n || 0) >= (k.startsWith('ip:') ? IP_MAX_FAILS : MAX_FAILS)) return true;
  }
  return false;
}
export async function addFail(...keys: string[]) { for (const k of keys) await q('INSERT INTO login_fail(key) VALUES($1)', [k]); }
export async function clearFail(k: string) { await q('DELETE FROM login_fail WHERE key=$1', [k]); }

// ---------- access codes (HR Manager = full access, Director = view-only) ----------
function envCode(role: string) {
  return role === 'hr_manager' ? process.env.HR_MANAGER_CODE : process.env.DIRECTOR_CODE;
}
function safeEq(a: string, b: string) {
  const A = Buffer.from(a), B = Buffer.from(b);
  return A.length === B.length && timingSafeEqual(A, B);
}
/** Returns the role whose code matches, or null. A code changed on the Manage page overrides the one in the environment. */
export async function matchCode(code: string): Promise<Role | null> {
  for (const role of ['hr_manager', 'director'] as const) {
    const row = await one<{ hash: string }>('SELECT hash FROM access_codes WHERE role=$1', [role]);
    if (row) { if (await bcrypt.compare(code, row.hash)) return role; continue; }
    const e = envCode(role);
    if (e && e.length >= 12 && safeEq(code, e)) return role;
  }
  return null;
}
export async function setCode(role: 'hr_manager' | 'director', code: string) {
  const hash = await bcrypt.hash(code, 12);
  await q(
    'INSERT INTO access_codes(role,hash) VALUES($1,$2) ON CONFLICT (role) DO UPDATE SET hash=excluded.hash, updated_at=now()',
    [role, hash],
  );
}
export async function anyCodeSet() {
  const r = await one<{ n: number }>('SELECT COUNT(*)::int AS n FROM access_codes');
  return (r?.n || 0) > 0 || !!(process.env.HR_MANAGER_CODE || process.env.DIRECTOR_CODE);
}
