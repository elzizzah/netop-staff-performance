import { requireHR } from '@/lib/auth';
import { q } from '@/lib/db';
import { fmtDateTime } from '@/lib/util';
import TableSearch from '@/components/TableSearch';
import { Shell, Head, Tag } from '@/components/ui';

export const dynamic = 'force-dynamic';

export default async function Audit() {
  const s = await requireHR();
  const logs = await q("SELECT * FROM audit WHERE action <> 'scheduler_run' OR detail <> 'nothing to do' ORDER BY id DESC LIMIT 300");
  return (
    <Shell session={s} active="/hr/audit">
      <Head kicker="Signed in: HR Manager (full access) · not shown to Directors" title="Activity log" />
      <section className="card">
        <div className="between"><h2>Activity log</h2><TableSearch placeholder="Search who, action or details" /></div><p className="sub">The last 300 sign-ins and actions. Repeated “failed” lines for one Staff ID may mean someone is guessing. Automatic emails, scheduler runs and 48-hour moves are logged too.</p>
        <div className="tw"><table className="t"><thead><tr><th>Time</th><th>Who</th><th>Action</th><th>Details</th><th>IP address</th></tr></thead>
          <tbody>{logs.map((l) => <tr key={l.id}><td className="num" style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(l.ts)}</td><td>{l.actor}</td>
            <td>{l.action.includes('failed') ? <Tag tone="bad">{l.action}</Tag> : l.actor === 'system' ? <Tag tone="p">{l.action}</Tag> : l.action}</td><td className="small">{l.detail}</td><td className="small muted">{l.ip || '—'}</td></tr>)}</tbody></table></div>
      </section>
    </Shell>
  );
}
