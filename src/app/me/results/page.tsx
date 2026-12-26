import { requireStaff } from '@/lib/auth';
import { q } from '@/lib/db';
import { isManager, me } from '@/lib/me';
import { pct, confirmation, standing, PASS_MARK } from '@/lib/rules';
import { Shell, Head } from '@/components/ui';
import Link from 'next/link';

export const dynamic = 'force-dynamic';

// Same page and messages as the HR portal's staff view.
export default async function MyResults({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const s = await requireStaff();
  const p = (await me(s.pk))!;
  const rows = await q('SELECT * FROM results WHERE staff_pk=$1 ORDER BY year DESC', [s.pk]);
  const yrs = Object.fromEntries(rows.map((r) => [r.year, r]));
  const ys = rows.map((r) => r.year as number);
  const want = Number((await searchParams).year);
  const sel = ys.includes(want) ? want : ys[0];
  const r = sel ? yrs[sel] : null;
  const st = standing(yrs);
  let cf = confirmation(yrs); cf = cf && ['due', 'notpassed'].includes(cf.status) ? cf : null;
  const Tile = ({ v, l, hl }: { v: string; l: string; hl?: boolean }) => <div style={{ borderRadius: 12, padding: 14, textAlign: 'center', background: hl ? 'var(--p)' : 'var(--bg)', color: hl ? '#fff' : 'var(--tx)' }}><div style={{ fontSize: 24, fontWeight: 700 }}>{v}</div><div className="small" style={{ opacity: 0.85 }}>{l}</div></div>;
  return (
    <Shell session={s} active="/me/results" who={`${p.name} · ${p.staff_id}`} isManager={await isManager(s.pk)}>
      <Head title="My results" />
      <section className="card" style={{ maxWidth: 760, padding: 24 }}>
        <h2 style={{ fontSize: 22 }}>{p.name}</h2><p className="sub">Staff ID <b>{p.staff_id}</b> · {p.region}</p>
        {!r ? <p className="muted">No results on record yet.</p> : <>
          <div className="actions" role="tablist" aria-label="Year">{ys.map((y) => <Link key={y} href={`?year=${y}`} className={`btn sm ${y === sel ? 'g' : 'o'}`} role="tab" aria-selected={y === sel}>{y}</Link>)}</div>
          <div className="grid g3" style={{ marginTop: 14 }}><Tile v={pct(r.mid)} l="Mid-year" /><Tile v={pct(r.year_end)} l="Year-end" hl /><Tile v={r.rating || '—'} l="Rating" /></div>
          <h3>Date appraised</h3><p>{r.date || '—'}</p>
          <h3>Manager feedback</h3><p>{r.feedback || '—'}</p>
          <h3>Development areas / training needs</h3><p>{r.dev || '—'}</p>
          {st && st.pr !== null && <><h3>Probation check</h3>
            {st.basis === 'year' ? (st.probation
              ? <div className="msg bad">Your {st.pr_year} year-end score of <b>{pct(st.pr)}</b> is below the 70% minimum acceptable score. Scores below 70% lead to probation. Please speak with your manager or HR.</div>
              : <div className="msg ok">Your {st.pr_year} year-end score of <b>{pct(st.pr)}</b> meets the 70% minimum acceptable score, so you are not on probation.</div>)
              : (st.probation
                ? <div className="msg go">Your {st.pr_year} mid-year score of <b>{pct(st.pr)}</b> is below 70%. This is a progress check: if your year-end score is also below 70% you will be placed on probation. Please speak with your manager or HR.</div>
                : <div className="msg ok">Your {st.pr_year} mid-year score of <b>{pct(st.pr)}</b> is at or above 70%. The year-end score decides probation.</div>)}
            <p className="small muted" style={{ marginTop: 8 }}>The mid-year score is a progress check; the year-end score decides probation ({PASS_MARK * 100}% minimum).</p></>}
          {cf && <><h3>Probation review (new staff)</h3>{cf.status === 'due'
            ? <div className="msg ok">Your {cf.year} year-end score of <b>{pct(cf.pct)}</b> meets the 70% minimum acceptable score. Your confirmation is subject to HR/management approval.</div>
            : <div className="msg bad">Your {cf.year} year-end score of <b>{pct(cf.pct)}</b> is below the 70% minimum acceptable score. HR will discuss the next steps with you.</div>}
            <p className="small muted" style={{ marginTop: 8 }}>For any queries, please contact HR.</p></>}
        </>}
      </section>
    </Shell>
  );
}
