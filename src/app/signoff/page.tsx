import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getSession } from '@/lib/auth';
import { q } from '@/lib/db';
import { getSettings } from '@/lib/data';
import { RATINGS, LABELS } from '@/lib/rules';
import { fmtDateTime } from '@/lib/util';
import { cycleSignoff, stepsFor, STEP_NAME, Step } from '@/lib/signoff';
import { finishOldSignoffs } from '@/lib/workflow';
import { Shell, Head, Kpi, Tag, Flash } from '@/components/ui';
import TableSearch from '@/components/TableSearch';
import { approveCycle, sendBackCycle } from '@/app/actions/signoff';

export const dynamic = 'force-dynamic';

/** Sign-off of the whole appraisal, after every form is finished: HR Manager → Executive Director → Managing Director. */
export default async function Signoff({ searchParams }: { searchParams: Promise<{ c?: string; ok?: string; err?: string }> }) {
  const s = await getSession();
  if (!s) redirect('/');
  const steps = await stepsFor(s);
  if (s.role === 'staff' && !steps.length) redirect('/me');
  const sp = await searchParams;
  await finishOldSignoffs();
  const st = await getSettings();
  const cycles = await q<{ id: number; name: string; status: string }>("SELECT id, name, status FROM cycles WHERE status IN ('open','closed') ORDER BY opens_on DESC LIMIT 20");
  const cid = Number(sp.c) || cycles[0]?.id;
  const so = cid ? await cycleSignoff(cid) : null;
  const names = await q<{ id: number; name: string }>('SELECT id, name FROM staff WHERE id = ANY($1::int[])', [[st.edStaff, st.mdStaff].filter(Boolean)]);
  const nm = (id: number | null) => names.find((n) => n.id === id)?.name;
  const rows = so ? await q(`SELECT a.id, a.state, a.total, a.rating, a.confirm2, a.disagree1, a.disagree2, st.name, st.staff_id, st.unit, st.region,
       f.name AS first_name, sl.name AS second_name
     FROM appraisals a JOIN staff st ON st.id=a.staff_pk LEFT JOIN staff f ON f.id=a.first_line_id LEFT JOIN staff sl ON sl.id=a.second_line_id
    WHERE a.cycle_id=$1 ORDER BY lower(st.name)`, [so.id]) : [];
  const fin = rows.filter((r) => r.state === 'final');
  const avg = fin.length ? fin.reduce((t, r) => t + Number(r.total), 0) / fin.length : null;
  const dist = Object.fromEntries(RATINGS.map((r) => [r, fin.filter((x) => x.rating === r).length]));
  const myStep = so && steps.includes(so.next as Step) ? (so.next as Step) : null;
  const trail: { step: Step; who: string; at: string | null; note: string | null }[] = so ? [
    { step: 'hr', who: 'HR Manager', at: so.hr_signed_at, note: so.hr_note },
    { step: 'ed', who: so.ed_by || nm(st.edStaff) || 'not set yet', at: so.ed_signed_at, note: so.ed_note },
    { step: 'md', who: so.md_by || nm(st.mdStaff) || 'not set yet', at: so.md_signed_at, note: so.md_note },
  ] : [];
  return (
    <Shell session={s} active="/signoff">
      <Head kicker="When every appraisal form is finished, the HR Manager signs off the whole exercise, then the Executive Director, then the Managing Director." title="Sign-off"
        right={cycles.length > 1 ? <form className="actions"><select name="c" defaultValue={cid} aria-label="Appraisal">{cycles.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select><button className="btn o sm" type="submit">Show</button></form> : undefined} />
      <Flash ok={sp.ok} err={sp.err} />
      {!so && <section className="card"><p className="muted">No appraisal has been opened yet.</p></section>}
      {so && <>
        {s.role === 'hr_manager' && (!st.edStaff || !st.mdStaff) && <div className="msg bad">Choose the Executive Director and Managing Director in <Link href="/hr/manage#approvals">Manage → Approvals</Link>, so they can sign off.</div>}
        {so.back_note && !so.hr_signed_at && <div className="msg bad"><b>Sent back by {so.back_by}</b> ({fmtDateTime(so.back_at)}): “{so.back_note}”. Make the change, then HR signs off again.</div>}
        <section className="card">
          <div className="between"><h2>{so.name}</h2>
            {so.next === 'done' ? <Tag tone="ok">Fully signed off</Tag> : so.next === 'not_ready' ? <Tag tone="go">{so.inProgress} form(s) still in progress</Tag> : <Tag tone="p">Waiting for {STEP_NAME[so.next]}</Tag>}</div>
          <ol className="steps" style={{ marginTop: 12 }}>
            <li className={so.ready ? 'done' : 'now'}>1. All forms finished</li>
            {trail.map((t, i) => <li key={t.step} className={t.at ? 'done' : so.next === t.step ? 'now' : ''}>{i + 2}. {STEP_NAME[t.step]}</li>)}
          </ol>
          <div className="tw" style={{ marginTop: 12 }}><table className="t"><tbody>
            {trail.map((t) => <tr key={t.step}><td>{STEP_NAME[t.step]}</td><td>{t.who}</td><td>{t.at ? <>Approved {fmtDateTime(t.at)}{t.note ? ` — “${t.note}”` : ''}</> : <span className="muted">not yet</span>}</td></tr>)}
          </tbody></table></div>
          {so.next === 'not_ready' && <p className="small muted" style={{ marginTop: 10 }}>Sign-off opens when every form is final. Forms not finished by the closing day are marked “not completed” when the appraisal closes.</p>}
        </section>
        <div className="grid g4">
          <Kpi v={so.staff} label="Staff in this appraisal" />
          <Kpi v={so.final} label="Final" tone="ok" />
          <Kpi v={so.incomplete} label="Not completed" tone={so.incomplete ? 'bad' : undefined} />
          <Kpi v={avg !== null ? `${avg.toFixed(1)}%` : '—'} label="Average score" />
        </div>
        <section className="card">
          <h2>Ratings</h2>
          <div className="grid g4" style={{ marginTop: 8 }}>{RATINGS.map((r) => <div key={r}><b style={{ fontSize: 20, color: 'var(--p)' }}>{dist[r]}</b><div className="small muted">{r} · {LABELS[r]}</div></div>)}</div>
        </section>
        {myStep && <form className="card" action={approveCycle} id="approve">
          <input type="hidden" name="cycle" value={so.id} /><input type="hidden" name="step" value={myStep} />
          <h2>Your sign-off as {STEP_NAME[myStep]}</h2>
          <p className="sub">Check the results below. Approving signs off all {so.staff} appraisals in {so.name}.</p>
          <label className="f">Note for the record (optional)<textarea name="note" rows={2} /></label>
          <div className="actions" style={{ marginTop: 10 }}><button className="btn" type="submit">Approve {so.name}</button></div>
        </form>}
        {myStep && myStep !== 'hr' && <form className="card" action={sendBackCycle}>
          <input type="hidden" name="cycle" value={so.id} />
          <h2>Not ready? Send it back to HR</h2>
          <label className="f">What should HR change?<textarea name="note" rows={2} /></label>
          <div className="actions" style={{ marginTop: 10 }}><button className="btn o" type="submit">Send back to HR</button></div>
        </form>}
        <section className="card">
          <div className="between"><h2>All appraisals</h2><TableSearch placeholder="Search name, Staff ID, unit, manager" /></div>
          <div className="tw"><table className="t">
            <thead><tr><th>Staff</th><th>Managers</th><th className="num">Score</th><th>Employee</th><th>Status</th><th></th></tr></thead>
            <tbody>{rows.map((r) => <tr key={r.id}>
              <td><b>{r.name}</b><div className="small muted">{r.staff_id} · {r.unit || r.region}</div></td>
              <td className="small">{r.first_name || '—'}{r.second_name ? ` → ${r.second_name}` : ''}</td>
              <td className="num"><b>{r.total !== null && r.state === 'final' ? `${Number(r.total).toFixed(2)}%` : '—'}</b>{r.rating && r.state === 'final' ? ` · ${r.rating}` : ''}</td>
              <td>{r.disagree1 || r.disagree2 ? <Tag tone="bad">Disagreed</Tag> : r.confirm2 === 'accepted' ? <Tag tone="ok">Accepted</Tag> : <Tag>{r.confirm2 === 'timeout' ? 'No reply' : '—'}</Tag>}</td>
              <td>{r.state === 'final' ? <Tag tone="ok">Final</Tag> : r.state === 'incomplete' ? <Tag tone="bad">Not completed</Tag> : <Tag tone="go">In progress</Tag>}</td>
              <td><Link className="btn o sm" href={`/print/${r.id}`}>Open</Link></td>
            </tr>)}</tbody></table></div>
        </section>
      </>}
    </Shell>
  );
}
