import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireStaff } from '@/lib/auth';
import { getAppraisal, responsesOf, templateItems, STATE_STEP } from '@/lib/data';
import { isManager } from '@/lib/me';
import { BEHAVIOUR_SCALE } from '@/lib/rules';
import { fmtDateTime } from '@/lib/util';
import { Shell, Head, Flash, Steps, Kpi } from '@/components/ui';
import { respondToRating } from '@/app/actions/staff';

export const dynamic = 'force-dynamic';

export default async function Confirm({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; err?: string }> }) {
  const s = await requireStaff();
  const { id } = await params; const sp = await searchParams;
  const a = await getAppraisal(Number(id));
  if (!a || a.staff_pk !== s.pk) notFound();
  const single = !a.second_line_id || a.second_line_id === a.first_line_id;
  const waiting = a.state === 'confirm1' || a.state === 'confirm2';
  const due = new Date(a.state === 'confirm2' ? a.confirm2_due : a.confirm1_due);
  const hoursLeft = Math.max(0, Math.round((due.getTime() - Date.now()) / 3600000));
  const items = await templateItems(a.template_id);
  const resp = await responsesOf(a.id);
  const eff = (i: number) => (a.state === 'confirm2' ? resp[i]?.second_rating ?? resp[i]?.first_rating : resp[i]?.first_rating);
  const diffs = items.filter((i) => i.section === 'B' && resp[i.id]?.self_rating !== null && eff(i.id) !== null && eff(i.id) !== undefined && Math.abs((resp[i.id]?.self_rating ?? 0) - (eff(i.id) ?? 0)) >= 1)
    .sort((x, y) => Math.abs((resp[y.id].self_rating ?? 0) - (eff(y.id) ?? 0)) - Math.abs((resp[x.id].self_rating ?? 0) - (eff(x.id) ?? 0))).slice(0, 4);
  const who = a.state === 'confirm2' ? 'second-line' : 'first-line';
  return (
    <Shell session={s} active="/me" who={`${a.name} · ${a.staff_id}`} isManager={await isManager(s.pk)}>
      <Head kicker={<><Link href="/me">← My appraisals</Link> · {a.cycle_name}</>} title={waiting ? `Your ${who} manager has rated you` : 'Your rating'}
        sub={waiting ? `Rated on ${fmtDateTime(a.state === 'confirm2' ? a.second_rated_at : a.first_rated_at)}` : undefined} />
      <Flash ok={sp.ok} err={sp.err} />
      {waiting && <div className="msg go"><b style={{ fontSize: 18 }}>{hoursLeft} hours left</b> to respond (by {fmtDateTime(due)}). If you don’t respond, {a.state === 'confirm1' && !single ? 'your appraisal moves to your second-line manager' : 'the appraisal becomes final'} automatically.</div>}
      <section className="card"><Steps step={STATE_STEP[a.state]} /></section>
      <div className="row">
        <section className="card" style={{ flex: '3 1 440px' }}>
          <h2>Your rating</h2>
          <div className="grid g3" style={{ marginTop: 8 }}>
            <Kpi v={<>{Number(a.a_score ?? 0).toFixed(1)}<span className="small muted">/{a.kpi_weight}</span></>} label="KPI objectives" />
            <Kpi v={<>{Number(a.b_score ?? 0).toFixed(1)}<span className="small muted">/{a.comp_weight}</span></>} label="Competencies" />
            <Kpi v={`${Number(a.total ?? 0).toFixed(2)}%`} label="Overall" />
          </div>
          {a.mgr_feedback && <><div className="small muted" style={{ marginTop: 16 }}>Manager’s feedback</div><p>“{a.mgr_feedback}”</p></>}
          {a.second_reason && <><div className="small muted">Second-line manager’s note</div><p>“{a.second_reason}”</p></>}
          {diffs.length > 0 && <><div className="small muted" style={{ marginTop: 12 }}>Biggest differences from your self-rating</div>
            <ul style={{ margin: '6px 0 0', paddingLeft: 18, lineHeight: 1.7 }}>{diffs.map((i) => <li key={i.id}>{i.text}: you <b>{BEHAVIOUR_SCALE[resp[i.id].self_rating!]}</b>, manager <b>{BEHAVIOUR_SCALE[eff(i.id)!]}</b></li>)}</ul></>}
          <div style={{ marginTop: 14 }}><Link href={`/print/${a.id}`}>See every score and comment</Link></div>
        </section>
        {waiting && <form className="card" action={respondToRating.bind(null, 'disagree')} style={{ flex: '2 1 300px' }}>
          <input type="hidden" name="id" value={a.id} />
          <h2>Your response</h2><p className="sub">Accepting or disagreeing does not change the score by itself.</p>
          <button className="btn" type="submit" formAction={respondToRating.bind(null, 'accept')} style={{ width: '100%' }}>I accept this rating</button>
          <div style={{ borderTop: '1px solid var(--ln)', paddingTop: 12, marginTop: 14 }}>
            <label className="f">Or disagree and give your reason<textarea name="reason" rows={4} placeholder="What do you disagree with, and why?" /></label>
          </div>
          <button className="btn o" type="submit" style={{ width: '100%', marginTop: 10 }}>Disagree and send</button>
          <p className="small muted" style={{ marginTop: 10 }}>{a.state === 'confirm1' ? (single ? 'Your manager reviews it once: they may change the rating or keep it, and that review is final.' : 'Your manager may change the rating or keep it. Either way it then goes to your second-line manager, with your comment attached.') : 'Your disagreement is recorded on the final appraisal for HR to see.'}</p>
        </form>}
      </div>
    </Shell>
  );
}
