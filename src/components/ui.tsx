import Link from 'next/link';
import type { ReactNode } from 'react';
import SideNav from './SideNav';
import type { Session } from '@/lib/auth';
import { isManager as checkManager, isDirector } from '@/lib/me';

export const Kpi = ({ v, label, tone }: { v: ReactNode; label: string; tone?: 'bad' | 'ok' | 'warn' }) => (
  <div className={`kpi ${tone || ''}`}><b>{v}</b><span>{label}</span></div>
);
export const Tag = ({ children, tone }: { children: ReactNode; tone?: 'ok' | 'bad' | 'go' | 'p' }) => (
  <span className={`tag ${tone || ''}`}>{children}</span>
);
export function Bar({ label, value, max, text, color }: { label: string; value: number; max: number; text?: string; color?: string }) {
  const w = max ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className="bar"><span className="lb">{label}</span>
      <span className="tk"><i style={{ width: `${w}%`, background: color }} /></span>
      <span className="v">{text ?? value}</span></div>
  );
}
export const STEPS = ['Self-assessment', 'First-line rating', 'You confirm (48h)', 'Second-line rating', 'You confirm (48h)', 'HR & director sign-off', 'Final'];
export function Steps({ step }: { step: number }) {
  return (
    <ol className="steps">
      {STEPS.map((s, i) => <li key={s} className={i < step ? 'done' : i === step ? 'now' : ''}>{i + 1}. {s}</li>)}
    </ol>
  );
}
export function Head({ kicker, title, sub, right }: { kicker?: ReactNode; title: string; sub?: ReactNode; right?: ReactNode }) {
  return (
    <div className="between">
      <div>{kicker && <div className="kicker">{kicker}</div>}<h1>{title}</h1>{sub && <div className="kicker" style={{ marginTop: 6 }}>{sub}</div>}</div>
      {right && <div className="actions">{right}</div>}
    </div>
  );
}

type NavItem = [href: string, label: string];
const HR_NAV: NavItem[] = [
  ['/hr', 'Overview'], ['/hr/cycles', 'Appraisals'], ['/hr/staff', 'Staff records'], ['/hr/reports', 'Reports'],
  ['/hr/training', 'Training needs'], ['/hr/emails', 'Emails & reminders'], ['/hr/templates', 'Appraisal forms'],
  ['/signoff', 'Sign-off'], ['/hr/manage', 'Manage'], ['/hr/audit', 'Activity log'],
];
const DIRECTOR_NAV: NavItem[] = [['/hr', 'Overview'], ['/signoff', 'Sign-off'], ['/hr/staff', 'Staff records'], ['/hr/reports', 'Reports'], ['/hr/training', 'Training needs']];

export async function Shell({ session, active, who, isManager, children }: { session: Session; active: string; who?: string; isManager?: boolean; children: ReactNode }) {
  const staff = session.role !== 'hr_manager' && session.role !== 'director' && session.pk;
  const mgr = staff ? isManager ?? (await checkManager(session.pk!)) : false;
  const dir = staff ? await isDirector(session.pk!) : false;
  const nav: NavItem[] = session.role === 'hr_manager' ? HR_NAV : session.role === 'director' ? DIRECTOR_NAV
    : [['/me', 'My appraisals'], ...(mgr ? [['/team', 'My team'] as NavItem] : []), ...(dir ? [['/signoff', 'Sign-off'] as NavItem] : []), ['/me/results', 'My results']];
  const sub = session.role === 'hr_manager' ? 'HR Manager · full access' : session.role === 'director' ? 'Director · view + sign-off' : who || '';
  return (
    <div className="shell">
      <SideNav nav={nav} active={active} sub={sub} />
      <main className="main">{children}</main>
    </div>
  );
}

export function FrameworkCheck({ paths, open }: { paths: { label: string; status: string; detail: string }[]; open?: boolean }) {
  if (!paths.length) return null;
  return (
    <details className="fw" open={open}>
      <summary>Framework check</summary>
      {paths.map((p) => (
        <div key={p.label} style={{ marginTop: 6 }}>
          <b style={{ color: p.status === 'met' ? 'var(--ok)' : p.status === 'no' ? 'var(--bad)' : 'var(--mu)' }}>{p.status === 'met' ? '✓' : p.status === 'no' ? '✗' : '–'}</b> {p.label}
          <div className="muted" style={{ fontSize: 11 }}>{p.detail}</div>
        </div>
      ))}
    </details>
  );
}
export const Flash = ({ ok, err }: { ok?: string; err?: string }) => (
  <>{ok && <div className="msg ok">{ok}</div>}{err && <div className="msg bad">{err}</div>}</>
);
