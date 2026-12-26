import Link from 'next/link';
import { requireHRorDirector } from '@/lib/auth';
import { resultYears } from '@/lib/data';
import { Shell, Head } from '@/components/ui';

export const dynamic = 'force-dynamic';

export default async function Reports() {
  const s = await requireHRorDirector();
  const years = await resultYears();
  return (
    <Shell session={s} active="/hr/reports">
      <Head kicker={`Signed in: ${s.role === 'hr_manager' ? 'HR Manager (full access)' : 'Director (view-only access)'}`} title="Reports" />
      <section className="card">
        <h2>Reports</h2><p className="sub">Choose an appraisal year. Open the summary report and use “Print / Save as PDF” to share it with management.</p>
        {years.map((y) => <div key={y} className="actions" style={{ padding: '10px 0', borderTop: '1px solid var(--ln)' }}>
          <b style={{ width: 140 }}>{y}</b><Link className="btn" href={`/hr/reports/${y}`}>View summary report</Link><a className="btn o" href={`/api/export/year/${y}`}>Download details (CSV)</a></div>)}
        {!years.length && <p className="muted">No results yet. Import a past year on the Manage page, or finish an appraisal.</p>}
      </section>
    </Shell>
  );
}
