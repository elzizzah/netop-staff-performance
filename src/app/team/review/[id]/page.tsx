import Link from 'next/link';
import GapCheck from '@/components/GapCheck';
import { notFound } from 'next/navigation';
import { requireStaff } from '@/lib/auth';
import { getAppraisal, responsesOf, templateItems, STATE_STEP } from '@/lib/data';
import { parseAspects } from '@/lib/aspects';
import { BEHAVIOUR_SCALE, KPI_SCORES, score } from '@/lib/rules';
import { fmtDate, fmtDateTime } from '@/lib/util';
import { Shell, Head, Flash, Steps, Tag } from '@/components/ui';
import { saveManagerReview } from '@/app/actions/staff';

export const dynamic = 'force-dynamic';

export default async function Review({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; err?: string }> }) {
  const s = await requireStaff();
  const { id } = await params; const sp = await searchParams;
  const a = await getAppraisal(Number(id));
  if (!a) notFound();
  const isFirst = a.first_line_id === s.pk && (a.state === 'first' || a.state === 'reply1');
  const isSecond = a.second_line_id === s.pk && a.state === 'second';
  if (!isFirst && !isSecond) notFound();
  const items = await templateItems(a.template_id);
  const resp = await responsesOf(a.id);
  const col = isSecond ? 'second_rating' : 'first_rating';
  const val = (i: number) => (isSecond ? resp[i]?.second_rating ?? resp[i]?.first_rating : resp[i]?.first_rating);
  const live = score(items, Object.fromEntries(items.map((i) => [i.id, val(i.id) ?? null])), a.kpi_weight, a.comp_weight);
  const own = parseAspects(a.own_aspects);
  const A = items.filter((i) => i.section === 'A'); const B = items.filter((i) => i.section === 'B');
  const objectives = [...new Set(A.map((i) => i.grp))]; const comps = [...new Set(B.map((i) => i.grp))];
  const stage = isSecond ? 'Second-line rating' : a.state === 'reply1' ? 'Reply to disagreement' : 'First-line rating';
  return (
    <Shell session={s} active="/team" who={a.first_name} isManager>
      <form action={saveManagerReview.bind(null, 'save')} className="row" style={{ alignItems: 'flex-start' }}>
        <input type="hidden" name="id" value={a.id} />
        <div style={{ flex: '999 1 560px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Head kicker={<><Link href="/team">← My team</Link> · {a.cycle_name} · {stage}</>} title={a.name}
            sub={`${a.job_title || 'Staff'} · ${a.unit || a.region} · self-assessment submitted ${fmtDateTime(a.self_submitted_at)}`} />
          <Flash ok={sp.ok} err={sp.err} />
          <section className="card" style={{ padding: 16 }}><Steps step={STATE_STEP[a.state]} /></section>
          {a.signoff_returned && <div className="msg bad"><b>Sent back at sign-off</b> — {a.signoff_returned}</div>}
          {a.co_returned && isFirst && <div className="msg bad"><b>Joint reviewer ({a.co_name}) asked you to look again:</b> “{a.co_returned}”</div>}
          {a.dotted_note && <div className="msg go"><b>Dotted-line input from {a.dotted_name}:</b> “{a.dotted_note}”</div>}
          {a.co_agreed_at && isSecond && <div className="msg ok"><b>Joint reviewer {a.co_name} agreed the first-line rating</b>{a.co_note ? `: “${a.co_note}”` : '.'}</div>}
          {isFirst && a.co_reviewer_id && a.state === 'first' && <p className="small muted">After you submit, <b>{a.co_name}</b> (joint reviewer) must agree your rating before the employee sees it.</p>}

          {(a.state === 'reply1' || isSecond) && a.disagree1 && <section className="card">
            <h2>Employee’s disagreement</h2><div className="msg bad" style={{ marginTop: 6 }}>“{a.disagree1}”</div>
            {isSecond && a.reply1 && <><div className="small muted" style={{ marginTop: 12 }}>First-line manager’s reply ({a.reply1_kept ? 'kept the rating' : 'changed the rating'})</div><div className="msg" style={{ background: 'var(--bg)' }}>“{a.reply1}”</div></>}
            {a.state === 'reply1' && <>
              {(!a.second_line_id || a.second_line_id === a.first_line_id) && <p className="small" style={{ marginTop: 10 }}><b>You are the only rater for this person.</b> Review the rating once; when you submit, the appraisal is final.</p>}
              <label className="f" style={{ marginTop: 12 }}>Your reply to the employee<textarea name="reply1" rows={3} required /></label>
              <div className="actions" style={{ marginTop: 8 }}><label className="check"><input type="radio" name="kept" value="1" defaultChecked /> Keep my rating</label>
                <label className="check"><input type="radio" name="kept" value="0" /> I changed some scores below</label></div></>}
          </section>}
          {isSecond && <section className="card"><h2>What happened so far</h2>
            <ol style={{ margin: '8px 0 0', paddingLeft: 18, lineHeight: 1.8 }}><li>Self-assessment submitted {fmtDate(a.self_submitted_at)}</li><li>First-line rating: <b>{Number(a.first_total ?? 0).toFixed(2)}%</b> by {a.first_name} on {fmtDate(a.first_rated_at)}</li>
              <li>Employee: <b>{a.confirm1 === 'accepted' ? 'accepted' : a.confirm1 === 'disagreed' ? 'disagreed' : 'did not respond in time'}</b></li></ol>
            <p className="small muted" style={{ marginTop: 8 }}>The first-line scores are filled in below. Keep them or change any of them, and give a reason for changes.</p></section>}

          <section className="card">
            <h2>Section A · KPI objectives ({a.kpi_weight}%)</h2>
            <p className="sub">Score each measure: 0 = below 40% · 1 = 41–64.9% · 3 = 65–80% · 5 = above 80% of target.</p>
            {objectives.map((g) => <div key={g} style={{ marginTop: 10 }}>
              <h3 style={{ marginTop: 6 }}>{g}</h3>
              {A.filter((i) => i.grp === g).map((i) => <div key={i.id} style={{ padding: '10px 0', borderTop: '1px solid var(--ln)' }}>
                <div className="between"><span style={{ fontSize: 14, flex: '1 1 300px' }}>{i.text}</span><span className="small muted">Weight {i.weight}%</span></div>
                <div className="actions" style={{ marginTop: 8 }}>
                  <fieldset style={{ border: 0, padding: 0, margin: 0 }}><legend className="small muted">Score</legend><div className="pills">
                    {KPI_SCORES.map((v) => <label key={v}><input type="radio" name={`r_${i.id}`} value={v} defaultChecked={val(i.id) === v} /><span>{v}</span></label>)}</div></fieldset>
                  {isSecond && resp[i.id]?.first_rating !== undefined && <span className="small muted">First-line: {resp[i.id]?.first_rating}</span>}
                </div>
                {isFirst && <input name={`c_${i.id}`} defaultValue={resp[i.id]?.comment || ''} placeholder="Comment / evidence (optional)" style={{ width: '100%', marginTop: 8 }} />}
              </div>)}</div>)}
          </section>

          <section className="card">
            <h2>Section B · Competencies ({a.comp_weight}%)</h2>
            <p className="sub">The employee’s own rating is shown beside yours. {isFirst && 'A comment is required when yours is 2 or more steps away.'}</p>
            {comps.map((g) => <div key={g}><h3>{g}</h3>
              {B.filter((i) => i.grp === g).map((i) => { const self = resp[i.id]?.self_rating; return <div key={i.id} className="beh" data-self={isFirst && self !== null && self !== undefined ? self : undefined}>
                <span>{i.text}</span>
                <span className="small muted" style={{ flex: '0 0 auto' }}>Employee: <b style={{ color: 'var(--tx)' }}>{self !== null && self !== undefined ? BEHAVIOUR_SCALE[self] : '—'}</b>{isSecond && <> · First-line: <b style={{ color: 'var(--tx)' }}>{resp[i.id]?.first_rating !== null && resp[i.id]?.first_rating !== undefined ? BEHAVIOUR_SCALE[resp[i.id].first_rating!] : '—'}</b></>}</span>
                <select name={`r_${i.id}`} defaultValue={val(i.id) ?? ''} aria-label={`Your rating: ${i.text}`} style={{ minWidth: 160 }}><option value="">Choose</option>{BEHAVIOUR_SCALE.map((l, v) => <option key={l} value={v}>{l}</option>)}</select>
                {isFirst && <input name={`c_${i.id}`} defaultValue={resp[i.id]?.comment || ''} placeholder="Comment" style={{ flex: '1 1 100%' }} />}
              </div>; })}</div>)}
          </section>

          {own.length > 0 && <section className="card" id="own-aspects">
            <h2>Employee’s own aspects</h2>
            <p className="sub">Extra competencies the employee added in their own words. Please rate them; they are for discussion and are not part of the score.</p>
            {own.map((o, i) => { const mine = isSecond ? o.second : o.first; return <div key={i} className="beh" style={{ flexWrap: 'wrap' }}>
              <span><b>{o.text}</b>{o.why && <span className="small muted"> — “{o.why}”</span>}</span>
              <span className="small muted" style={{ flex: '0 0 auto' }}>Employee: <b style={{ color: 'var(--tx)' }}>{o.self !== null ? BEHAVIOUR_SCALE[o.self] : '—'}</b>{isSecond && <> · First-line: <b style={{ color: 'var(--tx)' }}>{o.first !== null ? BEHAVIOUR_SCALE[o.first] : '—'}</b></>}</span>
              <select name={`asp_m_${i}`} defaultValue={mine ?? ''} aria-label={`Your rating: ${o.text}`} style={{ minWidth: 160 }}><option value="">Choose</option>{BEHAVIOUR_SCALE.map((l, v) => <option key={l} value={v}>{l}</option>)}</select>
              {isFirst && <input name={`asp_c_${i}`} defaultValue={o.mgr} placeholder="Comment" style={{ flex: '1 1 100%' }} />}
            </div>; })}
          </section>}

          {isFirst && <section className="card">
            <h2>Feedback &amp; development</h2>
            {(a.strengths || a.skill_gaps || a.self_comment) && <div className="msg" style={{ background: 'var(--bg)', marginTop: 6 }}>
              {a.strengths && <p><b>Employee’s strengths:</b> {a.strengths}</p>}{a.skill_gaps && <p><b>Skill shortages they listed:</b> {a.skill_gaps}</p>}{a.self_comment && <p style={{ margin: 0 }}><b>Comment:</b> {a.self_comment}</p>}</div>}
            <label className="f" style={{ marginTop: 10 }}>Manager feedback (shown to the employee and kept in Staff records)<textarea name="mgr_feedback" rows={3} defaultValue={a.mgr_feedback || ''} /></label>
            <label className="f" style={{ marginTop: 10 }}>Development areas / training needs<textarea name="dev_areas" rows={2} defaultValue={a.dev_areas || ''} /></label>
            {a.state === 'first' && <label className="f" style={{ marginTop: 10 }}>Note if you return the form to the employee<textarea name="return_note" rows={2} /></label>}
          </section>}
          {isSecond && <section className="card"><label className="f">Reason for any change you made<textarea name="second_reason" rows={3} defaultValue={a.second_reason || ''} /></label></section>}
        </div>
        <aside style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14, position: 'sticky', top: 16 }}>
          <section className="card">
            <h2>Score (as saved)</h2>
            <div className="between" style={{ fontSize: 14, marginTop: 8 }}><span>KPI objectives</span><b>{live.aDone} / {live.aCount}</b></div>
            <div className="bar"><span className="tk"><i style={{ width: `${(live.aDone / Math.max(1, live.aCount)) * 100}%` }} /></span></div>
            <div className="between" style={{ fontSize: 14 }}><span>Competencies</span><b>{live.bDone} / {live.bCount}</b></div>
            <div className="bar"><span className="tk"><i style={{ width: `${(live.bDone / Math.max(1, live.bCount)) * 100}%` }} /></span></div>
            <p style={{ margin: '10px 0 0' }}><b style={{ fontSize: 22, color: 'var(--p)' }}>{live.total.toFixed(2)}%</b> <span className="small muted">({live.a.toFixed(1)}/{a.kpi_weight} + {live.b.toFixed(1)}/{a.comp_weight})</span></p>
            <p className="small muted">Click “Save” to update. Calculated by the system.</p>
          </section>
          <div className="msg go">{isSecond ? `Due ${fmtDate(a.second_due)}. The employee then gets ${a.response_hours} hours to respond, and the appraisal becomes final.` : `Due ${fmtDate(a.first_due)}. The employee then gets ${a.response_hours} hours to accept or disagree.`}</div>
          {isFirst && <GapCheck />}
          <button className="btn" type="submit" formAction={saveManagerReview.bind(null, 'submit')}>{isSecond ? 'Submit final rating' : a.state === 'reply1' ? 'Send reply to second-line' : 'Submit rating to employee'}</button>
          <button className="btn o" type="submit">Save</button>
          {a.state === 'first' && <button className="btn o" type="submit" formAction={saveManagerReview.bind(null, 'return')}>Return to employee with a note</button>}
          {isSecond && <Tag>Your scores start as the first-line scores</Tag>}
        </aside>
        <div className="mbar" aria-label="Quick actions"><span className="small">Last saved score <b>{live.total.toFixed(1)}%</b></span><button className="btn o" type="submit">Save</button></div>
      </form>
    </Shell>
  );
}
