import { redirect } from 'next/navigation';
import { getSession } from '@/lib/auth';
import { staffLogin, adminLogin } from './actions/auth';

export const dynamic = 'force-dynamic';

export default async function Home({ searchParams }: { searchParams: Promise<{ err?: string; aerr?: string }> }) {
  const s = await getSession();
  if (s) redirect(s.role === 'staff' ? '/me' : '/hr');
  const { err, aerr } = await searchParams;
  return (
    <div className="login">
      <div className="head">
        <div className="logo"><img src="/logo.png" alt="NETOP logo" className="login-logo" /></div>
        <div><h1 className="login-title">Staff Performance Portal</h1><div style={{ color: '#d9c8ee' }}>NETOP Business Systems</div></div>
      </div>
      <div className="cards">
        <form className="card" action={staffLogin}>
          <h2 style={{ fontSize: 18 }}>Staff login</h2>
          <p className="sub" style={{ margin: 0 }}>Fill your appraisal, respond to ratings and see your results.</p>
          {err && <div className="msg bad">{err}</div>}
          <label className="f">Staff ID<input name="staff_id" required autoComplete="username" placeholder="e.g. 104218" /></label>
          <label className="f">Full name<input name="name" required placeholder="As on your ID card" /></label>
          <button className="btn" type="submit">Log in</button>
        </form>
        <form className="card" action={adminLogin}>
          <h2 style={{ fontSize: 18 }}>HR Manager / Director login</h2>
          <p className="sub" style={{ margin: 0 }}>HR has full access. Directors can view Overview, Staff records, Reports and Training needs.</p>
          {aerr && <div className="msg bad">{aerr}</div>}
          <label className="f">Access code<input name="code" type="password" required autoComplete="current-password" /></label>
          <button className="btn" type="submit" style={{ marginTop: 'auto' }}>Log in</button>
        </form>
      </div>
      <p style={{ color: '#d9c8ee', fontSize: 13, margin: 0 }}>After 5 wrong tries, logins pause for 15 minutes. Every sign-in is recorded in the activity log.</p>
    </div>
  );
}
