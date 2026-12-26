import Link from 'next/link';
import { requireHRorDirector, audit } from '@/lib/auth';
import { yearReport } from '@/lib/data';
import { LABELS, pct } from '@/lib/rules';
import { fmtDate } from '@/lib/util';
import { Shell, Kpi } from '@/components/ui';
import { PrintButton } from '@/components/PrintButton';

export const dynamic = 'force-dynamic';

export default async function Report({ params }: { params: Promise<{ year: string }> }) {
  const s = await requireHRorDirector();
  const Y = Number((await params).year);
  const r = await yearReport(Y);
  await audit(s.role, 'report_view', String(Y));
  const T = ({ head, rows }: { head: string[]; rows: (string | number | null | undefined)[][] }) => (
    <div className="tw"><table className="t"><thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((row, i) => <tr key={i}>{row.map((c, j) => <td key={j}>{c ?? ''}</td>)}</tr>)}{!rows.length && <tr><td colSpan={head.length} className="muted">None.</td></tr>}</tbody></table></div>
  );
  return (
    <Shell session={s} active="/hr/reports">
      <div className="between no-print"><Link href="/hr/reports">← Reports</Link><div className="actions"><PrintButton /><a className="btn o" href={`/api/export/year/${Y}`}>Download details (CSV)</a></div></div>
      <section className="card" style={{ padding: 28 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, borderBottom: '4px solid var(--g)', paddingBottom: 12 }}>
          <img src="/logo.png" alt="NETOP logo" style={{ height: 70 }} />
          <div><h2 style={{ fontSize: 22, color: 'var(--p)', margin: 0 }}>Appraisal Summary Report {Y}</h2><div className="kicker">Confidential – prepared by HR on {fmtDate(new Date())}</div></div>
        </div>
        <h3>At a glance</h3>
        <div className="grid g4">
          <Kpi v={r.d.length} label="Staff on record" /><Kpi v={r.sc.length} label="With year-end score" /><Kpi v={pct(r.avgEnd)} label="Average year-end" />
          <Kpi v={r.prob.length} label="On probation (year-end < 70%)" tone="bad" /><Kpi v={r.el.length} label="Promotion eligible" tone="ok" />
          <Kpi v={r.imp.length} label="Improved to 70%+ since mid-year" /><Kpi v={r.cn.filter((x) => x.cf!.status === 'due').length} label="Due for confirmation" />
        </div>
        <h3>Rating distribution (year-end)</h3>
        <T head={['Rating', 'Staff']} rows={Object.entries(r.rt).map(([k, n]) => [`${k} – ${LABELS[k]}`, n])} />
        <h3>By region</h3>
        <T head={['Region', 'Staff', 'Avg mid-year', 'Avg year-end', 'Probation', 'Promotion eligible']} rows={r.reg.map((g) => [g.name, g.n, pct(g.mid), pct(g.end), g.prob, g.elig])} />
        <h3>Staff on probation (year-end below 70%)</h3>
        <T head={['Staff ID', 'Name', 'Region', 'Mid-year', 'Year-end']} rows={r.prob.map((x) => [x.p.s.staff_id, x.p.s.name, x.p.s.region, pct(x.rec.mid), pct(x.rec.year_end)])} />
        <h3>Improved: mid-year below 70% but year-end 70% or above</h3>
        <T head={['Staff ID', 'Name', 'Region', 'Mid-year', 'Year-end', 'Rating']} rows={r.imp.map((x) => [x.p.s.staff_id, x.p.s.name, x.p.s.region, pct(x.rec.mid), pct(x.rec.year_end), x.rec.rating])} />
        <h3>New staff – probation confirmation review</h3>
        <T head={['Staff ID', 'Name', 'Region', 'Year-end', 'Rating', 'Outcome']} rows={r.cn.map((x) => [x.p.s.staff_id, x.p.s.name, x.p.s.region, x.rec.year_end !== null ? pct(x.rec.year_end) : '', x.rec.rating,
          x.cf!.status === 'due' ? 'Passed 70% – due for confirmation' : x.cf!.status === 'notpassed' ? 'Below 70% – not yet passed' : 'Awaiting scores'])} />
        <h3>Promotion eligible (year-end ratings)</h3>
        <T head={['Staff ID', 'Name', 'Region', 'Year-end', 'Rating', 'Criteria met']} rows={r.el.map((x) => [x.p.s.staff_id, x.p.s.name, x.p.s.region, pct(x.rec.year_end), x.rec.rating, x.st!.paths.filter((p) => p.status === 'met').map((p) => p.label).join('; ')])} />
        <p className="small muted" style={{ marginTop: 18 }}>Criteria: A* for 1 year · A or better for 2 years · 1 A + 2 B (or better) over 3 years. Probation: year-end score below 70% (the mid-year score is a progress check). Staff without a year-end score are not included in averages.</p>
      </section>
    </Shell>
  );
}
