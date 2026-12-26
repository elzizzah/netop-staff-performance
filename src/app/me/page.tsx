import Link from 'next/link';
import { requireStaff } from '@/lib/auth';
import { q } from '@/lib/db';
import { STATE_STEP } from '@/lib/data';
import { isManager, me } from '@/lib/me';
import { pct, standing } from '@/lib/rules';
import { fmtDate, fmtDateTime } from '@/lib/util';
import { Shell, Head, Steps, Flash, Tag } from '@/components/ui';

export const dynamic = 'force-dynamic';

export default async function MyHome({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string }> }) {
  const s = await requireStaff();
  const sp = await searchParams;
  const p = (await me(s.pk))!;
  const mgr = await isManager(s.pk);
  const forms = await q(`SELECT a.*, c.name AS cycle, c.self_due, c.status AS cstatus, f.name AS f_name FROM appraisals a JOIN cycles c ON c.id=a.cycle_id
                          LEFT JOIN staff f ON f.id=a.first_line_id WHERE a.staff_pk=$1 ORDER BY c.opens_on DESC`, [s.pk]);
  const cur = forms.find((f) => f.cstatus === 'open');
  const results = await q('SELECT * FROM results WHERE staff_pk=$1 ORDER BY year', [s.pk]);
  const st = standing(Object.fromEntries(results.map((r) => [r.year, r])));
  const last = results.filter((r) => r.year_end !== null).at(-1);
  const bars = results.flatMap((r) => [r.mid ? { l: `Mid-year ${r.year}`, v: r.mid, r: '' } : null, r.year_end !== null ? { l: `Year-end ${r.year}`, v: r.year_end, r: r.rating } : null]).filter(Boolean).slice(-6) as { l: string; v: number; r: string }[];
  const greeting = (() => { const h = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Africa/Lagos' }).format(new Date())); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; })();
  return (
    <Shell session={s} active="/me" who={`${p.name} · ${p.staff_id}`} isManager={mgr}>
      <Head kicker={[p.job_title, p.unit, p.region].filter(Boolean).join(' · ')} title={`${greeting}, ${p.name.split(' ')[0]}`} />
      <Flash ok={sp.ok} err={sp.err} />
      {cur && cur.state === 'self' && <section className="banner">
        <div style={{ minWidth: 0, flex: '1 1 320px' }}><div className="k">Action needed · due {fmtDate(cur.self_due)}</div><div className="t">Complete your {cur.cycle} self-assessment</div>
          {cur.returned_note && <div className="s">Returned by your manager: “{cur.returned_note}”</div>}</div>
        <Link className="btn g" href={`/me/appraisal/${cur.id}`}>{cur.returned_note ? 'Update my form' : 'Open my form'}</Link></section>}
      {cur && (cur.state === 'confirm1' || cur.state === 'confirm2') && <section className="banner">
        <div style={{ minWidth: 0, flex: '1 1 320px' }}><div className="k">Action needed · by {fmtDateTime(cur.state === 'confirm1' ? cur.confirm1_due : cur.confirm2_due)}</div>
          <div className="t">Your {cur.state === 'confirm1' ? 'first-line' : 'second-line'} manager has rated you</div><div className="s">Please accept or disagree. No reply in time → it moves on automatically.</div></div>
        <Link className="btn g" href={`/me/confirm/${cur.id}`}>Accept or disagree</Link></section>}
      {cur && <section className="card"><h2>Where my {cur.cycle} appraisal is</h2><div style={{ marginTop: 10 }}><Steps step={STATE_STEP[cur.state]} /></div>
        {cur.state === 'final' && <p style={{ marginTop: 12 }}>Final: <b>{Number(cur.total).toFixed(2)}% · {cur.rating}</b> · <Link href={`/print/${cur.id}`}>View / print</Link></p>}</section>}
      {!cur && <div className="msg go">There is no appraisal open right now. You will get an email when the next one opens.</div>}
      <div className="row">
        <section className="card" style={{ flex: '3 1 420px' }}>
          <h2>My results over time</h2><p className="sub">Overall score, mid-year and year-end</p>
          {bars.length ? <div style={{ display: 'flex', alignItems: 'flex-end', gap: 16, height: 190, borderBottom: '1px solid #ddd3e8', padding: '0 8px' }} role="img" aria-label={bars.map((b) => `${b.l} ${pct(b.v)}`).join(', ')}>
            {bars.map((b, i) => <div key={b.l} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-end', height: '100%', gap: 6 }}>
              <span className="small" style={{ fontWeight: 600 }}>{(b.v * 100).toFixed(1)}%{b.r ? ` · ${b.r}` : ''}</span>
              <div style={{ width: '100%', maxWidth: 64, height: `${b.v * 100}%`, background: i === bars.length - 1 ? 'var(--p)' : '#b79bd6', borderRadius: '6px 6px 0 0' }} /></div>)}
          </div> : <p className="muted">No results yet.</p>}
          {bars.length > 0 && <div style={{ display: 'flex', gap: 16, padding: '8px 8px 0' }}>{bars.map((b) => <span key={b.l} className="small muted" style={{ flex: 1, textAlign: 'center' }}>{b.l}</span>)}</div>}
        </section>
        <section className="card" style={{ flex: '2 1 300px' }}>
          <h2>{last ? `Year-end ${last.year}` : 'Latest result'}</h2>
          {last ? <>
            <div className="grid g3" style={{ marginTop: 8 }}>
              <div style={{ background: 'var(--bg)', borderRadius: 10, padding: 10 }}><div className="small muted">Score</div><b style={{ fontSize: 20, color: 'var(--p)' }}>{pct(last.year_end)}</b></div>
              <div style={{ background: 'var(--bg)', borderRadius: 10, padding: 10 }}><div className="small muted">Rating</div><b style={{ fontSize: 20, color: 'var(--p)' }}>{last.rating || '—'}</b></div>
              <div style={{ background: st?.probation ? 'var(--badbg)' : 'var(--okbg)', borderRadius: 10, padding: 10 }}><div className="small muted">Probation</div><b style={{ fontSize: 20, color: st?.probation ? 'var(--bad)' : 'var(--ok)' }}>{st?.probation ? 'Yes' : 'Clear'}</b></div>
            </div>
            {last.feedback && <><div className="small muted" style={{ marginTop: 12 }}>Manager feedback</div><p>{last.feedback}</p></>}
            {last.dev && <><div className="small muted">Development areas</div><p>{last.dev}</p></>}
            <Link href="/me/results">See all my results</Link>
          </> : <p className="muted">Your first year-end result will appear here.</p>}
        </section>
      </div>
      {forms.length > 1 && <section className="card"><h2>All my appraisals</h2>
        {forms.map((f) => <div key={f.id} className="between" style={{ padding: '8px 0', borderTop: '1px solid var(--ln)' }}><span>{f.cycle}</span>
          <span className="actions"><Tag tone={f.state === 'final' ? 'ok' : 'p'}>{f.state}</Tag>{f.total !== null && f.state === 'final' && <b className="num">{Number(f.total).toFixed(2)}% · {f.rating}</b>}{f.state === 'final' && <Link className="btn o sm" href={`/print/${f.id}`}>View</Link>}</span></div>)}</section>}
    </Shell>
  );
}
