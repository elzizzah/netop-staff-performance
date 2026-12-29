import Link from 'next/link';
import { requireHR } from '@/lib/auth';
import { q } from '@/lib/db';
import { getSettings } from '@/lib/data';
import { defaultDates, lagosToday } from '@/lib/cron';
import { fmtDate } from '@/lib/util';
import TableSearch from '@/components/TableSearch';
import { Shell, Head, Tag, Flash } from '@/components/ui';
import { createCycle } from '@/app/actions/hr';

export const dynamic = 'force-dynamic';

export default async function Cycles({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string }> }) {
  const s = await requireHR();
  const sp = await searchParams;
  const cycles = await q(`SELECT c.*, (SELECT COUNT(*)::int FROM appraisals a WHERE a.cycle_id=c.id) AS n,
                                 (SELECT COUNT(*)::int FROM appraisals a WHERE a.cycle_id=c.id AND a.state='final') AS fin
                            FROM cycles c ORDER BY opens_on DESC`);
  const st = await getSettings();
  const y = Number(lagosToday().slice(0, 4));
  const nextMid = `${y}-${st.midStart}` >= lagosToday() ? `${y}-${st.midStart}` : `${y}-${st.yearEndStart}` >= lagosToday() ? `${y}-${st.yearEndStart}` : `${y + 1}-${st.midStart}`;
  const kind = nextMid.endsWith(st.midStart) ? 'mid' : 'year_end';
  const d = defaultDates(nextMid);
  const tone: Record<string, 'ok' | 'p' | 'go' | undefined> = { open: 'p', scheduled: 'go', closed: 'ok', draft: undefined };
  const Field = ({ name, label, value, type = 'date' }: { name: string; label: string; value: string | number; type?: string }) =>
    <label className="f">{label}<input type={type} name={name} defaultValue={value} required /></label>;
  return (
    <Shell session={s} active="/hr/cycles">
      <Head kicker="Mid-year runs in the last week of April; year-end in November. Each lasts 2 weeks." title="Appraisals" />
      <Flash ok={sp.ok} err={sp.err} />
      <section className="card">
        <div className="between"><h2>All appraisals</h2><TableSearch /></div>
        {cycles.length === 0 ? <p className="muted">None yet. Create the first one below{st.autoCreate ? ', or let the system create it automatically 7 days before it opens' : ''}.</p> :
          <div className="tw"><table className="t"><thead><tr><th>Appraisal</th><th>Opens</th><th>Closes</th><th>Forms</th><th>Final</th><th>Status</th><th></th></tr></thead>
            <tbody>{cycles.map((c) => <tr key={c.id}><td><b>{c.name}</b>{c.auto && <div className="small muted">created automatically</div>}</td><td>{fmtDate(c.opens_on)}</td><td>{fmtDate(c.closes_on)}</td>
              <td>{c.n}</td><td>{c.fin}</td><td><Tag tone={tone[c.status]}>{c.status}</Tag></td><td><Link className="btn o sm" href={`/hr/cycles/${c.id}`}>Open</Link></td></tr>)}</tbody></table></div>}
      </section>
      <form className="card" action={createCycle}>
        <h2>Create an appraisal</h2>
        <p className="sub">Step 1 of 2: the dates. Next you confirm the staff list, then publish. After that the system opens the forms and sends every email by itself.</p>
        <div className="grid g3">
          <label className="f">Appraisal<select name="kind" defaultValue={kind}><option value="mid">Mid-year</option><option value="year_end">Year-end</option></select></label>
          <Field name="year" label="Year" value={Number(nextMid.slice(0, 4))} type="number" />
          <Field name="opens_on" label="Opens" value={d.opens_on} />
          <Field name="self_due" label="Self-assessment due" value={d.self_due} />
          <Field name="first_due" label="First-line rating due" value={d.first_due} />
          <Field name="second_due" label="Second-line rating due" value={d.second_due} />
          <Field name="closes_on" label="Closes" value={d.closes_on} />
          <Field name="response_hours" label="Employee response window (hours)" value={48} type="number" />
        </div>
        <div className="actions" style={{ marginTop: 14 }}><button className="btn" type="submit">Continue to staff list</button></div>
      </form>
    </Shell>
  );
}
