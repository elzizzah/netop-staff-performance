import Link from 'next/link';
import LiveCount from '@/components/LiveCount';
import { notFound } from 'next/navigation';
import { requireStaff } from '@/lib/auth';
import { getAppraisal, responsesOf, templateItems } from '@/lib/data';
import { isManager } from '@/lib/me';
import { BEHAVIOUR_SCALE } from '@/lib/rules';
import { fmtDate } from '@/lib/util';
import { Shell, Head, Flash, Tag } from '@/components/ui';
import { saveSelfAssessment } from '@/app/actions/staff';
import { parseAspects, MAX_ASPECTS } from '@/lib/aspects';

export const dynamic = 'force-dynamic';

export default async function SelfAssessment({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; err?: string }> }) {
  const s = await requireStaff();
  const { id } = await params; const sp = await searchParams;
  const a = await getAppraisal(Number(id));
  if (!a || a.staff_pk !== s.pk) notFound();
  const items = (await templateItems(a.template_id)).filter((i) => i.section === 'B');
  const resp = await responsesOf(a.id);
  const groups = [...new Set(items.map((i) => i.grp))];
  const done = items.filter((i) => resp[i.id]?.self_rating !== null && resp[i.id]?.self_rating !== undefined).length;
  const locked = a.state !== 'self';
  const own = parseAspects(a.own_aspects);
  return (
    <Shell session={s} active="/me" who={`${a.name} · ${a.staff_id}`} isManager={await isManager(s.pk)}>
      <form action={saveSelfAssessment.bind(null, 'save')} className="row" style={{ alignItems: 'flex-start' }}>
        <input type="hidden" name="id" value={a.id} />
        <div style={{ flex: '999 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Head kicker={<><Link href="/me">← My appraisals</Link> · {a.cycle_name} · Self-assessment</>} title="Competency self-assessment"
            sub={`${a.name} · ${a.job_title || 'Staff'} · Team lead (first-line manager): ${a.first_name || 'not set yet'}`} />
          <Flash ok={sp.ok} err={sp.err} />
          {a.returned_note && <div className="msg go"><b>Returned by your manager:</b> “{a.returned_note}”</div>}
          {locked && <div className="msg ok">You submitted this form. It is now with your manager, so it can no longer be changed.</div>}
          <div className="msg go"><b>How this works:</b> choose from each drop-down how often you showed the behaviour. Your managers see your choice beside theirs. As on the Excel form, your <b>score is calculated from your managers’ ratings</b>; your own rating is for discussion. The <b>KPI objectives (70%)</b> are scored by your manager only.</div>
          {groups.map((g) => {
            const gi = items.filter((i) => i.grp === g);
            const gd = gi.filter((i) => resp[i.id]?.self_rating !== null && resp[i.id]?.self_rating !== undefined).length;
            return <section key={g} className="card">
              <div className="between" style={{ marginBottom: 6 }}><h2 style={{ fontSize: 15 }}>{g}</h2><Tag tone={gd === gi.length ? 'ok' : 'go'}>{gd} of {gi.length} rated</Tag></div>
              {gi.map((i) => <div key={i.id} className="beh"><label htmlFor={`r_${i.id}`}>{i.text}</label>
                <select id={`r_${i.id}`} name={`r_${i.id}`} defaultValue={resp[i.id]?.self_rating ?? ''} disabled={locked} style={{ minWidth: 170 }}>
                  <option value="">Choose a rating</option>{BEHAVIOUR_SCALE.map((l, v) => <option key={l} value={v}>{l}</option>)}</select></div>)}
            </section>;
          })}
          <section className="card" id="own-aspects">
            <div className="between"><h2 style={{ fontSize: 15 }}>My own aspects (optional)</h2><Tag tone="go">up to {MAX_ASPECTS}</Tag></div>
            <p className="sub">Add any other competency you showed that is not on the list above, in your own words. Rate it from the drop-down and give an example. Your managers will rate it too; it is for discussion and does not change the score.</p>
            {Array.from({ length: MAX_ASPECTS }, (_, i) => { const o = own[i]; return <div key={i} className="beh" style={{ flexWrap: 'wrap' }}>
              <input name={`asp_t_${i}`} defaultValue={o?.text || ''} placeholder={`Aspect ${i + 1}, e.g. "Trains new merchants on POS use"`} aria-label={`Own aspect ${i + 1}`} disabled={locked} style={{ flex: '1 1 260px' }} />
              <select name={`asp_r_${i}`} defaultValue={o?.self ?? ''} aria-label={`My rating for aspect ${i + 1}`} disabled={locked} style={{ minWidth: 170 }}>
                <option value="">Choose a rating</option>{BEHAVIOUR_SCALE.map((l, v) => <option key={l} value={v}>{l}</option>)}</select>
              <input name={`asp_w_${i}`} defaultValue={o?.why || ''} placeholder="Example of when you did this" aria-label={`Example for aspect ${i + 1}`} disabled={locked} style={{ flex: '1 1 100%' }} />
            </div>; })}
          </section>
          <section className="card">
            <h2>About my work this period</h2>
            <label className="f" style={{ marginTop: 10 }}>My key strengths<textarea name="strengths" rows={3} defaultValue={a.strengths || ''} disabled={locked} /></label>
            <label className="f" style={{ marginTop: 10 }}>Skill shortages and areas I want to improve (used to plan company training)<textarea name="skill_gaps" rows={3} defaultValue={a.skill_gaps || ''} disabled={locked} /></label>
            <label className="f" style={{ marginTop: 10 }}>Any other comment<textarea name="self_comment" rows={2} defaultValue={a.self_comment || ''} disabled={locked} /></label>
          </section>
        </div>
        <aside style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14, position: 'sticky', top: 16 }}>
          <section className="card">
            <h2>My progress</h2>
            <div className="between" style={{ fontSize: 14, marginTop: 8 }}><span>Behaviours rated</span><b>{done} / {items.length}</b></div>
            <div className="bar"><span className="tk"><i style={{ width: `${(done / Math.max(1, items.length)) * 100}%` }} /></span></div>
            <p className="small muted">Scale: {BEHAVIOUR_SCALE.join(' · ')}</p>
          </section>
          <div className="msg go"><b>Due {fmtDate(a.self_due)}.</b> When you submit, your first-line manager is emailed right away.</div>
          {!locked && <><button className="btn" type="submit" formAction={saveSelfAssessment.bind(null, 'submit')}>Submit to my manager</button><button className="btn o" type="submit">Save draft</button></>}
        </aside>
        {!locked && <div className="mbar" aria-label="Quick actions"><LiveCount initial={done} total={items.length} /><button className="btn o" type="submit">Save draft</button></div>}
      </form>
    </Shell>
  );
}
