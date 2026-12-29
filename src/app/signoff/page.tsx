import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getSession } from '@/lib/auth';
import { q } from '@/lib/db';
import { getSettings, STATE_LABEL } from '@/lib/data';
import { fmtDateTime } from '@/lib/util';
import { Shell, Head, Kpi, Tag, Flash } from '@/components/ui';
import TableSearch from '@/components/TableSearch';
import TickAll from '@/components/TickAll';
import { approveSelected, sendBack } from '@/app/actions/signoff';

export const dynamic = 'force-dynamic';

/** Sign-off after the managers: HR Manager first, then the director. */
export default async function Signoff({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string }> }) {
  const s = await getSession();
  if (!s) redirect('/');
  const sp = await searchParams;
  const settings = await getSettings();
  const isHR = s.role === 'hr_manager';
  const step = isHR ? 'hr_signoff' : 'dir_signoff';
  const mineOnly = s.role === 'staff';
  const rows = await q(`SELECT a.id, a.state, a.total, a.rating, a.managers_done_at, a.hr_signoff_at, a.confirm2, a.disagree1, a.disagree2,
       st.name, st.staff_id, st.unit, st.region, c.name AS cycle, f.name AS first_name, sl.name AS second_name, d.name AS director_name
     FROM appraisals a JOIN staff st ON st.id=a.staff_pk JOIN cycles c ON c.id=a.cycle_id
     LEFT JOIN staff f ON f.id=a.first_line_id LEFT JOIN staff sl ON sl.id=a.second_line_id LEFT JOIN staff d ON d.id=a.director_id
    WHERE a.state IN ('hr_signoff','dir_signoff') ${mineOnly ? 'AND a.director_id=$1' : ''}
    ORDER BY c.opens_on DESC, lower(st.name)`, mineOnly ? [s.pk] : []);
  const mine = rows.filter((r) => r.state === step);
  const other = isHR ? rows.filter((r) => r.state === 'dir_signoff') : [];
  const modeText = settings.signoff === 'none' ? 'Sign-off is switched off: appraisals become final when the managers finish.'
    : settings.signoff === 'hr' ? 'One step: the HR Manager signs off, then the appraisal is final.'
    : 'Two steps: the HR Manager signs off first, then the line director (or a director). Then the appraisal is final.';
  return (
    <Shell session={s} active="/signoff">
      <Head kicker={modeText} title="Sign-off" />
      <Flash ok={sp.ok} err={sp.err} />
      <div className="grid g4">
        <Kpi v={mine.length} label={isHR ? 'Waiting for HR sign-off' : 'Waiting for my sign-off'} tone={mine.length ? 'warn' : 'ok'} />
        {isHR && <Kpi v={other.length} label="With directors" />}
        <Kpi v={mine.filter((r) => r.disagree1 || r.disagree2).length} label="Employee disagreed (check first)" tone="bad" />
      </div>
      <form className="card" action={approveSelected}>
        <div className="between"><h2>{isHR ? 'Ready for HR sign-off' : 'Ready for your sign-off'}</h2><TableSearch placeholder="Search name, Staff ID, unit, manager" /></div>
        <p className="sub">Open a form to check it, tick the ones you approve, then click Approve. To ask for a change, use “Send back”.</p>
        <div className="tw"><table className="t">
          <thead><tr><th><input type="checkbox" aria-label="Tick all" data-tickall /></th><th>Staff</th><th>Appraisal</th><th>Managers</th><th className="num">Score</th><th>Employee</th><th></th></tr></thead>
          <tbody>{mine.map((r) => <tr key={r.id}>
            <td><input type="checkbox" name="pick" value={r.id} aria-label={`Approve ${r.name}`} /></td>
            <td><b>{r.name}</b><div className="small muted">{r.staff_id} · {r.unit || r.region}</div></td>
            <td className="small">{r.cycle}<div className="muted">ready {fmtDateTime(r.managers_done_at)}</div></td>
            <td className="small">{r.first_name || '—'}{r.second_name ? ` → ${r.second_name}` : ''}{!isHR && r.hr_signoff_at ? <div className="muted">HR signed {fmtDateTime(r.hr_signoff_at)}</div> : null}</td>
            <td className="num"><b>{r.total !== null ? `${Number(r.total).toFixed(2)}%` : '—'}</b>{r.rating ? ` · ${r.rating}` : ''}</td>
            <td>{r.disagree1 || r.disagree2 ? <Tag tone="bad">Disagreed</Tag> : r.confirm2 === 'accepted' ? <Tag tone="ok">Accepted</Tag> : <Tag>{r.confirm2 === 'timeout' ? 'No reply' : '—'}</Tag>}</td>
            <td><div className="actions" style={{ gap: 6 }}><Link className="btn o sm" href={`/print/${r.id}`}>Open</Link>
              <details><summary className="btn o sm">Send back</summary>
                <div style={{ marginTop: 8, minWidth: 240 }}>
                  <textarea name={`note_${r.id}`} rows={2} placeholder="What should the manager change?" form={`sb-${r.id}`} />
                  <button className="btn sm" type="submit" form={`sb-${r.id}`}>Send back</button></div></details></div></td>
          </tr>)}
          {!mine.length && <tr><td colSpan={7} className="muted">Nothing is waiting for you.</td></tr>}</tbody></table></div>
        {mine.length > 0 && <div className="actions" style={{ marginTop: 14 }}>
          <input name="note" placeholder="Optional note for the record" style={{ flex: '1 1 260px' }} />
          <button className="btn" type="submit">Approve ticked</button></div>}
      </form>
      {mine.map((r) => <form key={r.id} id={`sb-${r.id}`} action={sendBack} hidden><input type="hidden" name="id" value={r.id} /></form>)}
      {isHR && other.length > 0 && <section className="card">
        <div className="between"><h2>Signed by HR, waiting for a director</h2><TableSearch /></div>
        <div className="tw"><table className="t"><thead><tr><th>Staff</th><th>Appraisal</th><th>Director</th><th className="num">Score</th><th>Status</th></tr></thead>
          <tbody>{other.map((r) => <tr key={r.id}><td><b>{r.name}</b><div className="small muted">{r.staff_id}</div></td><td className="small">{r.cycle}</td>
            <td className="small">{r.director_name || 'Any director (Director login)'}</td><td className="num">{r.total !== null ? `${Number(r.total).toFixed(2)}%` : '—'}</td><td><Tag tone="go">{STATE_LABEL[r.state]}</Tag></td></tr>)}</tbody></table></div>
      </section>}
      <TickAll />
    </Shell>
  );
}
