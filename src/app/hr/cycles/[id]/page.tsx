import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireHR } from '@/lib/auth';
import { q, one } from '@/lib/db';
import { STATE_LABEL } from '@/lib/data';
import { fmtDate } from '@/lib/util';
import TableSearch from '@/components/TableSearch';
import { Shell, Head, Tag, Flash } from '@/components/ui';
import { publishCycle, openNow, closeNow, updateCycleDates, setStaffActive, deleteDraft, reopenAppraisal } from '@/app/actions/hr';

export const dynamic = 'force-dynamic';

export default async function CycleDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; err?: string }> }) {
  const s = await requireHR();
  const { id } = await params; const sp = await searchParams;
  const c = await one('SELECT * FROM cycles WHERE id=$1', [Number(id)]);
  if (!c) notFound();
  const iso = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
  const staff = await q(`SELECT s.*, f.name AS f_name, sl.name AS s_name FROM staff s LEFT JOIN staff f ON f.id=s.first_line_id
                          LEFT JOIN staff sl ON sl.id=s.second_line_id ORDER BY s.active DESC, s.region, lower(s.name)`);
  const forms = c.status === 'draft' || c.status === 'scheduled' ? [] : await q(
    `SELECT a.id, a.state, a.total, a.rating, a.confirm1, s.name, s.staff_id, s.region, f.name AS f_name FROM appraisals a JOIN staff s ON s.id=a.staff_pk
       LEFT JOIN staff f ON f.id=a.first_line_id WHERE a.cycle_id=$1 ORDER BY a.state, s.region, lower(s.name)`, [c.id]);
  const active = staff.filter((x) => x.active);
  const noMgr = active.filter((x) => !x.first_line_id).length;
  const noEmail = active.filter((x) => !x.email).length;
  const editable = c.status !== 'closed';
  const D = ({ n, l }: { n: string; l: string }) => <label className="f">{l}<input type="date" name={n} defaultValue={iso(c[n])} required disabled={!editable} /></label>;
  return (
    <Shell session={s} active="/hr/cycles">
      <Head kicker={<Link href="/hr/cycles">← Appraisals</Link>} title={c.name}
        sub={<><Tag tone={c.status === 'open' ? 'p' : c.status === 'scheduled' ? 'go' : c.status === 'closed' ? 'ok' : undefined}>{c.status}</Tag> · opens {fmtDate(c.opens_on)} · closes {fmtDate(c.closes_on)}</>}
        right={<>
          {c.status === 'draft' && <form action={publishCycle}><input type="hidden" name="id" value={c.id} /><button className="btn" type="submit">Publish (opens automatically on {fmtDate(c.opens_on)})</button></form>}
          {(c.status === 'draft' || c.status === 'scheduled') && <form action={openNow}><input type="hidden" name="id" value={c.id} /><button className="btn o" type="submit">Open now</button></form>}
          {c.status === 'open' && <form action={closeNow}><input type="hidden" name="id" value={c.id} /><button className="btn o" type="submit">Close now</button></form>}
          {c.status === 'draft' && <form action={deleteDraft}><input type="hidden" name="id" value={c.id} /><button className="btn o" type="submit">Delete draft</button></form>}
        </>} />
      <Flash ok={sp.ok} err={sp.err} />
      <form className="card" action={updateCycleDates}>
        <input type="hidden" name="id" value={c.id} />
        <h2>Dates</h2><p className="sub">Changing a date while the appraisal is open extends it for everyone. Reminders follow the new dates.</p>
        <div className="grid g3"><D n="opens_on" l="Opens" /><D n="self_due" l="Self-assessment due" /><D n="first_due" l="First-line rating due" />
          <D n="second_due" l="Second-line rating due" /><D n="closes_on" l="Closes" />
          <label className="f">Employee response window (hours)<input type="number" name="response_hours" min={12} max={168} defaultValue={c.response_hours} disabled={!editable} /></label></div>
        {editable && <div className="actions" style={{ marginTop: 12 }}><button className="btn o" type="submit">Save dates</button></div>}
      </form>

      {forms.length > 0 && <section className="card">
        <div className="between"><h2>Forms ({forms.length})</h2><TableSearch placeholder="Search name, region, manager or stage" /></div>
        <div className="tw"><table className="t"><thead><tr><th>Name</th><th>Region</th><th>First-line manager</th><th>Stage</th><th>Score</th><th></th></tr></thead>
          <tbody>{forms.map((f) => <tr key={f.id}><td><b>{f.name}</b><div className="small muted">{f.staff_id}</div></td><td>{f.region}</td><td>{f.f_name || <Tag tone="bad">Not set</Tag>}</td>
            <td><Tag tone={f.state === 'final' ? 'ok' : f.state === 'incomplete' ? 'bad' : f.state.startsWith('confirm') ? 'go' : 'p'}>{STATE_LABEL[f.state]}</Tag>{f.confirm1 === 'timeout' && <div className="small muted">moved on after 48h</div>}</td>
            <td className="num">{f.total !== null ? `${Number(f.total).toFixed(2)}%${f.rating ? ' · ' + f.rating : ''}` : '—'}</td>
            <td className="actions"><Link className="btn o sm" href={`/print/${f.id}`}>View</Link>
              {(f.state === 'final' || f.state === 'incomplete') && c.status !== 'closed' && <form action={reopenAppraisal}><input type="hidden" name="id" value={f.id} /><input type="hidden" name="cycle" value={c.id} /><button className="btn o sm" type="submit">Reopen</button></form>}</td></tr>)}</tbody></table></div>
      </section>}

      <section className="card">
        <div className="between" style={{ marginBottom: 12 }}>
          <TableSearch placeholder="Search the staff list" /><div><h2>Confirm staff list</h2><p className="sub" style={{ margin: 0 }}>Everyone active gets a form when the appraisal opens. Mark leavers, add new staff and check managers first.</p></div>
          <div className="actions"><Link className="btn o" href="/hr/manage#directory">Import from Excel</Link><Link className="btn" href="/hr/staff/new">+ Add employee</Link></div>
        </div>
        <div className="actions" style={{ marginBottom: 12 }}>
          <Tag tone="p">{active.length} active</Tag><Tag>{staff.length - active.length} left</Tag>
          {noMgr > 0 && <Tag tone="bad">{noMgr} without a first-line manager</Tag>}{noEmail > 0 && <Tag tone="go">{noEmail} without an email</Tag>}
        </div>
        <div className="tw"><table className="t"><thead><tr><th>Name</th><th>Unit · region</th><th>First-line manager</th><th>Second-line manager</th><th>Email</th><th>Status</th><th></th></tr></thead>
          <tbody>{staff.map((x) => <tr key={x.id} style={x.active ? undefined : { background: '#fff7f6' }}>
            <td><b style={x.active ? undefined : { textDecoration: 'line-through', color: '#8a8096' }}>{x.name}</b><div className="small muted">{x.staff_id}</div></td>
            <td>{x.unit || '—'}<div className="small muted">{x.region}</div></td>
            <td>{x.f_name || <Tag tone="bad">Not set</Tag>}</td><td>{x.s_name || <span className="muted">—</span>}</td>
            <td className="small">{x.email || <Tag tone="go">Missing</Tag>}</td>
            <td>{x.active ? <Tag>Active</Tag> : <Tag tone="bad">Left</Tag>}</td>
            <td className="actions"><Link className="btn o sm" href={`/hr/staff/${x.id}`}>Edit</Link>
              <form action={setStaffActive}><input type="hidden" name="id" value={x.id} /><input type="hidden" name="active" value={x.active ? '0' : '1'} /><input type="hidden" name="back" value={`/hr/cycles/${c.id}`} />
                <button className="btn o sm" type="submit">{x.active ? 'Mark as left' : 'Undo'}</button></form></td></tr>)}</tbody></table></div>
      </section>
    </Shell>
  );
}
