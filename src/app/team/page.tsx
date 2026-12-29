import Link from 'next/link';
import { requireStaff } from '@/lib/auth';
import { q } from '@/lib/db';
import { STATE_LABEL } from '@/lib/data';
import { me } from '@/lib/me';
import { fmtDate } from '@/lib/util';
import { Shell, Head, Kpi, Tag, Flash } from '@/components/ui';
import TableSearch from '@/components/TableSearch';

export const dynamic = 'force-dynamic';

export default async function MyTeam({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string }> }) {
  const s = await requireStaff();
  const sp = await searchParams;
  const p = (await me(s.pk))!;
  const rows = await q(`SELECT a.*, c.name AS cycle, c.first_due, c.second_due, c.status AS cstatus, st.name, st.staff_id, st.unit,
      (SELECT MAX(ts) FROM email_log e WHERE e.appraisal_id=a.id) AS last_mail
     FROM appraisals a JOIN cycles c ON c.id=a.cycle_id JOIN staff st ON st.id=a.staff_pk
    WHERE (a.first_line_id=$1 OR a.second_line_id=$1 OR a.co_reviewer_id=$1 OR a.dotted_line_id=$1) AND c.status IN ('open','closed') ORDER BY c.opens_on DESC, lower(st.name)`, [s.pk]);
  const open = rows.filter((r) => r.cstatus === 'open');
  const mine = (r: any) => (r.first_line_id === s.pk && (r.state === 'first' || r.state === 'reply1')) || (r.second_line_id === s.pk && r.state === 'second');
  const joint = (r: any) => r.co_reviewer_id === s.pk && r.state === 'handshake';
  const dotted = (r: any) => r.dotted_line_id === s.pk && r.first_line_id !== s.pk && r.second_line_id !== s.pk && !['final', 'incomplete'].includes(r.state);
  const role = (r: any) => [r.first_line_id === s.pk && 'First-line', r.second_line_id === s.pk && 'Second-line', r.co_reviewer_id === s.pk && 'Joint reviewer', r.dotted_line_id === s.pk && 'Dotted line'].filter(Boolean).join(' · ');
  const waiting = open.filter((r) => mine(r) || joint(r));
  const tone = (st: string) => (st === 'final' ? 'ok' : st === 'reply1' ? 'bad' : st.startsWith('confirm') ? 'go' : st === 'self' ? undefined : 'p');
  return (
    <Shell session={s} active="/team" who={`${p.name} · ${p.staff_id}`} isManager>
      <Head kicker={open[0] ? `${open[0].cycle} · first-line rating due ${fmtDate(open[0].first_due)} · second-line due ${fmtDate(open[0].second_due)}` : 'No appraisal open'} title="My team" />
      <Flash ok={sp.ok} err={sp.err} />
      <div className="grid g4">
        <Kpi v={waiting.length} label="Waiting for me" />
        <Kpi v={open.filter((r) => r.state === 'reply1' && r.first_line_id === s.pk).length} label="Disagreed · needs my reply" tone="bad" />
        <Kpi v={open.filter((r) => r.state === 'confirm1' || r.state === 'confirm2').length} label="Waiting for employee" />
        <Kpi v={open.filter((r) => r.state === 'final').length} label="Final" tone="ok" />
      </div>
      <section className="card">
        <div className="between"><h2>Team members</h2><TableSearch placeholder="Search name, Staff ID, unit or stage" /></div>
        <div className="tw"><table className="t"><thead><tr><th>Name</th><th>Appraisal</th><th>My role</th><th>Stage</th><th>Score</th><th></th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.id}><td><b>{r.name}</b><div className="small muted">{r.staff_id}{r.unit ? ` · ${r.unit}` : ''}</div></td><td>{r.cycle}</td>
            <td>{role(r)}</td>
            <td><Tag tone={tone(r.state)}>{r.state === 'reply1' ? 'Disagreed · needs reply' : STATE_LABEL[r.state]}</Tag></td>
            <td className="num">{r.total !== null && r.state !== 'self' && r.state !== 'first' ? `${Number(r.total).toFixed(2)}%` : '—'}</td>
            <td>{mine(r) && r.cstatus === 'open' ? <Link className="btn sm" href={`/team/review/${r.id}`}>{r.state === 'reply1' ? 'Reply' : 'Rate now'}</Link>
              : joint(r) && r.cstatus === 'open' ? <Link className="btn sm" href={`/team/joint/${r.id}`}>Review &amp; agree</Link>
              : dotted(r) ? <Link className="btn o sm" href={`/team/joint/${r.id}`}>Add my input</Link>
              : r.state !== 'self' ? <Link className="btn o sm" href={`/print/${r.id}`}>View</Link> : null}</td></tr>)}
            {!rows.length && <tr><td colSpan={6} className="muted">No team appraisals yet.</td></tr>}</tbody></table></div>
      </section>
    </Shell>
  );
}
