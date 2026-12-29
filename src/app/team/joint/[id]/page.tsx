import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireStaff } from '@/lib/auth';
import { getAppraisal, responsesOf, templateItems, STATE_STEP, STATE_LABEL } from '@/lib/data';
import { BEHAVIOUR_SCALE } from '@/lib/rules';
import { fmtDateTime } from '@/lib/util';
import { Shell, Head, Flash, Steps, Tag } from '@/components/ui';
import { jointReview, saveDottedInput } from '@/app/actions/staff';

export const dynamic = 'force-dynamic';

/** Joint reviewer (agrees the first-line rating) and dotted-line manager (gives input) work here. */
export default async function Joint({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; err?: string }> }) {
  const s = await requireStaff();
  const { id } = await params; const sp = await searchParams;
  const a = await getAppraisal(Number(id));
  if (!a) notFound();
  const isCo = a.co_reviewer_id === s.pk;
  const isDotted = a.dotted_line_id === s.pk;
  if (!isCo && !isDotted) notFound();
  const canAgree = isCo && a.state === 'handshake';
  const canInput = isDotted && !['final', 'incomplete'].includes(a.state);
  const items = await templateItems(a.template_id);
  const resp = await responsesOf(a.id);
  const A = items.filter((i) => i.section === 'A'); const B = items.filter((i) => i.section === 'B');
  const lab = (v: number | null | undefined) => (v === null || v === undefined ? '—' : BEHAVIOUR_SCALE[v]);
  const rated = a.first_rated_at !== null;
  return (
    <Shell session={s} active="/team" isManager>
      <Head kicker={<><Link href="/team">← My team</Link> · {a.cycle_name} · {isCo ? 'Joint review' : 'Dotted-line input'}</>} title={a.name}
        sub={`${a.job_title || 'Staff'} · ${a.unit || a.region} · first-line manager: ${a.first_name || 'not set'} · second-line: ${a.second_name || 'not set'}`} />
      <Flash ok={sp.ok} err={sp.err} />
      <section className="card" style={{ padding: 16 }}><Steps step={STATE_STEP[a.state]} /><p className="small muted" style={{ marginTop: 8 }}>Now: <b>{STATE_LABEL[a.state]}</b></p></section>

      {canAgree && <form className="card" action={jointReview.bind(null, 'agree')}>
        <input type="hidden" name="id" value={a.id} />
        <h2>Do you agree with {a.first_name}’s rating?</h2>
        <p className="sub">First-line total: <b>{Number(a.first_total ?? 0).toFixed(2)}%</b>. When you agree, the employee is asked to confirm. If not, it goes back to {a.first_name} with your note.</p>
        <label className="f">Your note (needed when you send it back)<textarea name="co_note" rows={3} /></label>
        <div className="actions" style={{ marginTop: 12 }}>
          <button className="btn" type="submit">Agree the rating</button>
          <button className="btn o" type="submit" formAction={jointReview.bind(null, 'return')}>Send back to {a.first_name}</button>
        </div>
      </form>}
      {isCo && !canAgree && a.co_agreed_at && <div className="msg ok">You agreed this rating on {fmtDateTime(a.co_agreed_at)}{a.co_note ? `: “${a.co_note}”` : '.'}</div>}

      {isDotted && <form className="card" action={saveDottedInput}>
        <input type="hidden" name="id" value={a.id} />
        <h2>Your dotted-line input</h2>
        <p className="sub">The first-line and second-line managers see this before they rate. It stays on the appraisal record.</p>
        <label className="f">Input for the managers<textarea name="dotted_note" rows={4} defaultValue={a.dotted_note || ''} disabled={!canInput} /></label>
        {canInput && <div className="actions" style={{ marginTop: 12 }}><button className="btn" type="submit">Save my input</button></div>}
        {a.dotted_at && <p className="small muted">Last saved {fmtDateTime(a.dotted_at)}.</p>}
      </form>}

      <section className="card">
        <h2>Section A · KPI objectives ({a.kpi_weight}%)</h2>
        {!rated && <p className="sub">The first-line manager has not rated yet.</p>}
        <div className="tw"><table className="t"><thead><tr><th>Objective</th><th>Measure</th><th className="num">Weight</th><th className="num">First-line score</th></tr></thead>
          <tbody>{A.map((i) => <tr key={i.id}><td className="small">{i.grp}</td><td>{i.text}</td><td className="num">{Number(i.weight)}%</td><td className="num">{resp[i.id]?.first_rating ?? '—'}</td></tr>)}</tbody></table></div>
      </section>
      <section className="card">
        <h2>Section B · Behaviours ({a.comp_weight}%)</h2>
        <div className="tw"><table className="t"><thead><tr><th>Competency</th><th>Behaviour</th><th>Employee</th><th>First-line</th><th>Comment</th></tr></thead>
          <tbody>{B.map((i) => <tr key={i.id}><td className="small">{i.grp}</td><td>{i.text}</td><td className="small">{lab(resp[i.id]?.self_rating)}</td><td className="small"><b>{lab(resp[i.id]?.first_rating)}</b></td><td className="small">{resp[i.id]?.comment || ''}</td></tr>)}</tbody></table></div>
      </section>
      {(a.mgr_feedback || a.dev_areas || a.strengths || a.skill_gaps) && <section className="card">
        <h2>Comments</h2>
        {a.strengths && <p><b>Employee’s strengths:</b> {a.strengths}</p>}
        {a.skill_gaps && <p><b>Skill shortages listed by the employee:</b> {a.skill_gaps}</p>}
        {a.mgr_feedback && <p><b>First-line feedback:</b> {a.mgr_feedback}</p>}
        {a.dev_areas && <p style={{ margin: 0 }}><b>Development areas:</b> {a.dev_areas}</p>}
      </section>}
      <Tag>Ratings are read-only here. Only the first-line and second-line managers change scores.</Tag>
    </Shell>
  );
}
