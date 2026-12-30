import { cycleSignoff, isSigner } from '@/lib/signoff';
import { parseAspects } from '@/lib/aspects';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getSession } from '@/lib/auth';
import { getAppraisal, responsesOf, templateItems, STATE_LABEL } from '@/lib/data';
import { BEHAVIOUR_SCALE, LABELS } from '@/lib/rules';
import { fmtDateTime } from '@/lib/util';
import { PrintButton } from '@/components/PrintButton';

export const dynamic = 'force-dynamic';

export default async function PrintAppraisal({ params }: { params: Promise<{ id: string }> }) {
  const s = await getSession();
  if (!s) redirect('/');
  const a = await getAppraisal(Number((await params).id));
  if (!a) notFound();
  const allowed = s.role === 'hr_manager' || s.role === 'director' || (s.role === 'staff' && [a.staff_pk, a.first_line_id, a.second_line_id, a.co_reviewer_id, a.dotted_line_id, a.director_id].includes(s.pk));
  const signer = s.role === 'staff' && (await isSigner(s.pk!));
  if (!allowed && !signer) notFound();
  const so = await cycleSignoff(a.cycle_id);
  const items = await templateItems(a.template_id);
  const resp = await responsesOf(a.id);
  const A = items.filter((i) => i.section === 'A'); const B = items.filter((i) => i.section === 'B');
  const b = (v: number | null | undefined) => (v === null || v === undefined ? '—' : BEHAVIOUR_SCALE[v]);
  const n = (v: number | null | undefined) => (v === null || v === undefined ? '—' : String(v));
  const back = s.role === 'staff' ? (a.staff_pk === s.pk ? '/me' : signer ? '/signoff' : '/team') : s.role === 'director' ? '/signoff' : `/hr/cycles/${a.cycle_id}`;
  const conf = (c: string | null) => (c === 'accepted' ? 'Accepted' : c === 'disagreed' ? 'Disagreed' : c === 'timeout' ? 'No response in time (moved on)' : '—');
  return (
    <div style={{ maxWidth: 960, margin: '0 auto', padding: 24 }}>
      <div className="between no-print" style={{ marginBottom: 14 }}><Link href={back}>← Back</Link><PrintButton /></div>
      <section className="card" style={{ padding: 28 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, borderBottom: '4px solid var(--g)', paddingBottom: 12 }}>
          <img src="/logo.png" alt="NETOP logo" style={{ height: 60 }} />
          <div><h2 style={{ fontSize: 20, color: 'var(--p)', margin: 0 }}>Performance Appraisal · {a.cycle_name}</h2>
            <div className="kicker">{a.name} · Staff ID {a.staff_id} · {a.job_title || ''} · {a.unit || a.region}</div></div>
        </div>
        <div className="grid g4" style={{ marginTop: 16 }}>
          <div><div className="small muted">Status</div><b>{STATE_LABEL[a.state]}</b></div>
          <div><div className="small muted">KPI objectives</div><b>{Number(a.a_score ?? 0).toFixed(2)} / {a.kpi_weight}</b></div>
          <div><div className="small muted">Competencies</div><b>{Number(a.b_score ?? 0).toFixed(2)} / {a.comp_weight}</b></div>
          <div><div className="small muted">Overall</div><b style={{ color: 'var(--p)' }}>{a.total !== null ? `${Number(a.total).toFixed(2)}%` : '—'}{a.rating ? ` · ${a.rating} (${LABELS[a.rating]})` : ''}</b></div>
        </div>
        <h3>Section A · KPI objectives</h3>
        <div className="tw"><table className="t"><thead><tr><th>Objective / measure</th><th>Weight</th><th>First-line</th><th>Second-line</th><th>Comment</th></tr></thead>
          <tbody>{A.map((i) => <tr key={i.id}><td><b>{i.grp}</b><div className="small">{i.text}</div></td><td>{i.weight}%</td><td>{n(resp[i.id]?.first_rating)}</td><td>{n(resp[i.id]?.second_rating)}</td><td className="small">{resp[i.id]?.comment || ''}</td></tr>)}</tbody></table></div>
        <h3>Section B · Competencies</h3>
        <div className="tw"><table className="t"><thead><tr><th>Competency / behaviour</th><th>Employee</th><th>First-line</th><th>Second-line</th><th>Comment</th></tr></thead>
          <tbody>{B.map((i) => <tr key={i.id}><td><b>{i.grp}</b><div className="small">{i.text}</div></td><td>{b(resp[i.id]?.self_rating)}</td><td>{b(resp[i.id]?.first_rating)}</td><td>{b(resp[i.id]?.second_rating)}</td><td className="small">{resp[i.id]?.comment || ''}</td></tr>)}</tbody></table></div>
        {parseAspects(a.own_aspects).length > 0 && <><h3>Employee’s own aspects (for discussion, not scored)</h3>
        <div className="tw"><table className="t"><thead><tr><th>Aspect</th><th>Employee</th><th>First-line</th><th>Second-line</th><th>Comment</th></tr></thead>
          <tbody>{parseAspects(a.own_aspects).map((o, i) => <tr key={i}><td><b>{o.text}</b>{o.why && <div className="small">{o.why}</div>}</td><td>{b(o.self)}</td><td>{b(o.first)}</td><td>{b(o.second)}</td><td className="small">{o.mgr}</td></tr>)}</tbody></table></div></>}
        <h3>Comments</h3>
        <div className="grid g2">
          <div><div className="small muted">Employee’s strengths</div><p>{a.strengths || '—'}</p><div className="small muted">Skill shortages</div><p>{a.skill_gaps || '—'}</p></div>
          <div><div className="small muted">Manager feedback</div><p>{a.mgr_feedback || '—'}</p><div className="small muted">Development areas</div><p>{a.dev_areas || '—'}</p></div>
        </div>
        {(a.disagree1 || a.disagree2 || a.second_reason) && <><h3>Disagreements and reasons</h3>
          {a.disagree1 && <p><b>Employee (after first-line):</b> “{a.disagree1}”</p>}
          {a.reply1 && <p><b>First-line reply ({a.reply1_kept ? 'kept the rating' : 'changed the rating'}):</b> “{a.reply1}”</p>}
          {a.second_reason && <p><b>Second-line reason for changes:</b> “{a.second_reason}”</p>}
          {a.disagree2 && <p><b>Employee (after second-line):</b> “{a.disagree2}”</p>}</>}
        <h3>Sign-off record</h3>
        <div className="tw"><table className="t"><tbody>
          <tr><td>Self-assessment submitted</td><td>{a.name}</td><td>{fmtDateTime(a.self_submitted_at)}</td></tr>
          {a.dotted_line_id && <tr><td>Dotted-line input</td><td>{a.dotted_name}{a.dotted_note ? `: “${a.dotted_note}”` : ''}</td><td>{fmtDateTime(a.dotted_at)}</td></tr>}
          <tr><td>First-line rating</td><td>{a.first_name || '—'}</td><td>{fmtDateTime(a.first_rated_at)}</td></tr>
          {a.co_reviewer_id && <tr><td>Joint review (agreed)</td><td>{a.co_name}{a.co_note ? `: “${a.co_note}”` : ''}</td><td>{fmtDateTime(a.co_agreed_at)}</td></tr>}
          <tr><td>Employee response (first-line)</td><td>{conf(a.confirm1)}</td><td>{fmtDateTime(a.confirm1_due)}</td></tr>
          <tr><td>Second-line rating</td><td>{a.second_name || '—'}</td><td>{fmtDateTime(a.second_rated_at)}</td></tr>
          <tr><td>Employee response (second-line)</td><td>{conf(a.confirm2)}</td><td>{fmtDateTime(a.confirm2_due)}</td></tr>
          <tr><td>Final</td><td colSpan={2}>{fmtDateTime(a.final_at)}</td></tr>
          {so && <><tr><td>Appraisal signed off by HR Manager</td><td>{so.hr_signed_at ? 'HR Manager' : '—'}</td><td>{fmtDateTime(so.hr_signed_at)}</td></tr>
          <tr><td>Signed off by Executive Director</td><td>{so.ed_by || '—'}</td><td>{fmtDateTime(so.ed_signed_at)}</td></tr>
          <tr><td>Signed off by Managing Director</td><td>{so.md_by || '—'}</td><td>{fmtDateTime(so.md_signed_at)}</td></tr></>}
        </tbody></table></div>
        <p className="small muted" style={{ marginTop: 14 }}>Accepting a rating means the employee has seen and discussed it, not necessarily that they agree. Disagreements are kept on record.</p>
      </section>
    </div>
  );
}
