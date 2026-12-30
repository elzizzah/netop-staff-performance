import { cycleSignoff } from '@/lib/signoff';
import { finishOldSignoffs } from '@/lib/workflow';
import Link from 'next/link';
import { requireHRorDirector, ROLE_NAMES } from '@/lib/auth';
import { q } from '@/lib/db';
import { allPeople, stats, byRegion, currentCycle, latestCycle } from '@/lib/data';
import { LABELS, pct } from '@/lib/rules';
import { fmtDate } from '@/lib/util';
import { Shell, Kpi, Bar, Head } from '@/components/ui';

export const dynamic = 'force-dynamic';

export default async function Overview() {
  const s = await requireHRorDirector();
  const people = await allPeople({ activeOnly: true });
  const st = stats(people);
  const reg = byRegion(people);
  await finishOldSignoffs();
  const c = (await currentCycle()) || (await latestCycle());
  const so = c ? await cycleSignoff(c.id) : null;
  const counts = c ? Object.fromEntries((await q<{ state: string; n: number }>('SELECT state, COUNT(*)::int AS n FROM appraisals WHERE cycle_id=$1 GROUP BY state', [c.id])).map((r) => [r.state, r.n])) : {};
  const total = Object.values(counts).reduce((a: number, b) => a + (b as number), 0);
  const selfIn = total - (counts.self || 0);
  const firstDone = ['handshake', 'confirm1', 'reply1', 'second', 'confirm2', 'hr_signoff', 'dir_signoff', 'final'].reduce((n, k) => n + (counts[k] || 0), 0);
  const timeouts = c ? (await q<{ n: number }>("SELECT COUNT(*)::int AS n FROM appraisals WHERE cycle_id=$1 AND (confirm1='timeout' OR confirm2='timeout')", [c.id]))[0].n : 0;
  const regionProg = c ? await q<{ region: string; n: number; selfin: number; first: number; fin: number }>(
    `SELECT s.region, COUNT(*)::int AS n, SUM(CASE WHEN a.state<>'self' THEN 1 ELSE 0 END)::int AS selfin,
            SUM(CASE WHEN a.state IN ('handshake','confirm1','reply1','second','confirm2','hr_signoff','dir_signoff','final') THEN 1 ELSE 0 END)::int AS first,
            SUM(CASE WHEN a.state='final' THEN 1 ELSE 0 END)::int AS fin
       FROM appraisals a JOIN staff s ON s.id=a.staff_pk WHERE a.cycle_id=$1 GROUP BY s.region ORDER BY s.region`, [c.id]) : [];
  const today = (await q<{ template: string; n: number }>("SELECT template, COUNT(*)::int AS n FROM email_log WHERE ts > now() - interval '24 hours' GROUP BY template")).reduce<Record<string, number>>((m, r) => ({ ...m, [r.template]: r.n }), {});
  const sum = (pre: string) => Object.entries(today).filter(([k]) => k.startsWith(pre)).reduce((a, [, n]) => a + n, 0);
  const maxR = Math.max(1, ...Object.values(st.ratings));
  const latestYear = Math.max(0, ...people.map((p) => p.st?.year || 0));

  return (
    <Shell session={s} active="/hr">
      <Head kicker={c ? `${c.name} · ${fmtDate(c.opens_on)} – ${fmtDate(c.closes_on)} · ${c.status}` : 'No appraisal running'} title="Overview"
        sub={<>Signed in: <b>{ROLE_NAMES[s.role]}</b> ({s.role === 'hr_manager' ? 'full access' : 'view-only access'})</>}
        right={s.role === 'hr_manager' && <>{c && <Link className="btn o" href={`/hr/cycles/${c.id}`}>Open appraisal</Link>}<Link className="btn" href="/hr/cycles">Create appraisal</Link></>} />

      {c && <>
        <h2>Where every form is now</h2>
        <div className="grid g6">
          <Kpi v={total} label="Staff in this appraisal" />
          <Kpi v={selfIn} label="Self-assessments in" />
          <Kpi v={firstDone} label="First-line rated" />
          <Kpi v={(counts.confirm1 || 0) + (counts.confirm2 || 0)} label="Waiting on employee (48h)" tone="warn" />
          <Kpi v={so ? `${[so.hr_signed_at, so.ed_signed_at, so.md_signed_at].filter(Boolean).length} / 3` : '—'} label="Sign-off (HR · ED · MD)" tone={so?.next === 'done' ? 'ok' : 'warn'} />
          <Kpi v={counts.final || 0} label="Final" tone="ok" />
          <Kpi v={timeouts} label="Moved on after 48h" tone="bad" />
        </div>
        <div className="row">
          <section className="card" style={{ flex: '3 1 560px' }}>
            <h2>Progress by region</h2><p className="sub">Self-assessments, ratings and finished forms</p>
            <div className="tw"><table className="t"><thead><tr><th>Region</th><th>Staff</th><th>Self-assessed</th><th>First-line rated</th><th>Final</th><th style={{ minWidth: 160 }}>Progress</th></tr></thead>
              <tbody>{regionProg.map((r) => <tr key={r.region}><td><b>{r.region}</b></td><td>{r.n}</td><td>{r.selfin}</td><td>{r.first}</td><td>{r.fin}</td>
                <td><Bar label="" value={r.selfin} max={r.n} text={`${Math.round((r.selfin / r.n) * 100)}%`} /></td></tr>)}</tbody></table></div>
          </section>
          <section className="card" style={{ flex: '1 1 260px' }}>
            <h2>Last 24 hours</h2>
            <div className="grid" style={{ gap: 10, fontSize: 14 }}>
              <div className="between"><span>Reminder emails</span><b>{sum('self_') + sum('mgr_') + (today.confirm_reminder || 0)}</b></div>
              <div className="between"><span>&quot;Your turn&quot; to managers</span><b>{(today.your_turn || 0) + (today.second_turn || 0)}</b></div>
              <div className="between"><span>Moved on (no reply in 48h)</span><b style={{ color: 'var(--bad)' }}>{today.moved_after_timeout || 0}</b></div>
              <div className="between"><span>Employees who disagreed</span><b>{today.disagreed || 0}</b></div>
            </div>
            {s.role === 'hr_manager' && <div style={{ marginTop: 14 }}><Link className="btn o sm" href="/hr/emails">See email log</Link></div>}
          </section>
        </div>
      </>}

      <div className="between"><h2 style={{ fontSize: 18, margin: 0 }}>Results{latestYear ? ` · Year-end ${latestYear}` : ''}</h2><span className="kicker">Latest year-end result per staff member</span></div>
      <div className="grid g6">
        <Kpi v={st.total} label="Staff on record" />
        <Kpi v={st.scored} label="With year-end score" />
        <Kpi v={st.prob} label="On probation (year-end < 70%)" tone="bad" />
        <Kpi v={st.elig} label="Promotion eligible" tone="ok" />
        <Kpi v={st.due} label="Due for confirmation (new staff)" />
        <Kpi v={st.none} label="No year-end score" />
      </div>
      <div className="row">
        <section className="card" style={{ flex: '1 1 340px' }}>
          <h2>Year-end rating distribution</h2><p className="sub">Latest year-end rating per staff member</p>
          {Object.entries(st.ratings).map(([k, n]) => <Bar key={k} label={`${k} ${LABELS[k]}`} value={n} max={maxR} />)}
        </section>
        <section className="card" style={{ flex: '2 1 520px' }}>
          <h2>By region</h2>
          <div className="tw"><table className="t"><thead><tr><th>Region</th><th>Staff</th><th>Avg mid-year</th><th>Avg year-end</th><th>On probation</th><th>Promotion eligible</th></tr></thead>
            <tbody>{reg.map((r) => <tr key={r.name}><td><b>{r.name}</b></td><td>{r.n}</td><td className="num">{pct(r.mid)}</td><td className="num">{pct(r.end)}</td><td>{r.prob}</td><td>{r.elig}</td></tr>)}</tbody></table></div>
        </section>
      </div>
    </Shell>
  );
}
