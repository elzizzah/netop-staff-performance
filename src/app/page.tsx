import { redirect } from 'next/navigation';
import { getSession } from '@/lib/auth';
import { staffLogin, adminLogin } from './actions/auth';
import { demoLogin } from './actions/demo';
import { demoOn, demoPeople, DEMO_ROLES } from '@/lib/demo';

export const dynamic = 'force-dynamic';

export default async function Home({ searchParams }: { searchParams: Promise<{ err?: string; aerr?: string; ok?: string }> }) {
  const s = await getSession();
  if (s) redirect(s.role === 'staff' ? '/me' : '/hr');
  const { err, aerr, ok } = await searchParams;
  const demo = demoOn() ? await demoPeople() : null;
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
          <p className="sub" style={{ margin: 0 }}>HR has full access. Directors view the reports and sign off appraisals.</p>
          {aerr && <div className="msg bad">{aerr}</div>}
          <label className="f">Access code<input name="code" type="password" required autoComplete="current-password" /></label>
          <button className="btn" type="submit" style={{ marginTop: 'auto' }}>Log in</button>
        </form>
      </div>
      {demo && <section className="card demo">
        <h2 style={{ fontSize: 18 }}>Demo — test site only</h2>
        <p className="sub" style={{ margin: 0 }}>Log in as anyone in the demo team with one click. Try the FSO joint review: Ada (regional manager) rates Efe → Bayo (Head of Support) agrees → Chika (Operations Manager) reviews → HR and Dayo (director) sign off.</p>
        {ok && <div className="msg ok">{ok}</div>}
        {!demo.length && <div className="msg go">No demo team yet. Log in as HR and go to Manage → Demo to load it.</div>}
        <div className="demo-grid">
          <form action={demoLogin.bind(null, 'hr')}><button className="btn" type="submit">HR Manager</button><span className="small muted">Sign-off step 1, all settings</span></form>
          <form action={demoLogin.bind(null, 'director')}><button className="btn" type="submit">Director login</button><span className="small muted">Sign-off step 2</span></form>
          {demo.map((p) => <form key={p.id} action={demoLogin.bind(null, p.staff_id)}><button className="btn o" type="submit">{p.name}</button><span className="small muted">{DEMO_ROLES[p.staff_id] || p.job_title}</span></form>)}
        </div>
      </section>}
      <p style={{ color: '#d9c8ee', fontSize: 13, margin: 0 }}>After 5 wrong tries, logins pause for 15 minutes. Every sign-in is recorded in the activity log.</p>
    </div>
  );
}
