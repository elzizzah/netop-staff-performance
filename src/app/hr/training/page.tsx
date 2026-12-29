import { requireHRorDirector } from '@/lib/auth';
import TableSearch from '@/components/TableSearch';
import { Shell, Head, Kpi, Tag } from '@/components/ui';
import { trainingSources, trainingNeeds } from '@/lib/training-data';
import { TRAININGS } from '@/lib/training';

export const dynamic = 'force-dynamic';

const FROM_TONE = { Manager: 'p', Staff: 'go', 'Low rating': 'bad' } as const;

export default async function Training({ searchParams }: { searchParams: Promise<{ src?: string; unit?: string }> }) {
  const s = await requireHRorDirector();
  const sp = await searchParams;
  const sources = await trainingSources();
  // default: the latest finished appraisal or results year (a running appraisal is still filling in)
  const src = sources.find((x) => x.key === sp.src)?.key || sources.find((x) => !x.open)?.key || sources[0]?.key;
  const data = src ? await trainingNeeds(src) : null;
  const isHR = s.role === 'hr_manager';
  const units = data ? [...new Set(data.people.map((p) => p.unit))].sort() : [];
  const unit = units.includes(sp.unit || '') ? sp.unit! : '';
  const people = data ? data.people.filter((p) => !unit || p.unit === unit) : [];
  const groups = data ? data.byTraining.map((g) => ({ ...g, who: g.who.filter((p) => !unit || p.unit === unit) })).filter((g) => g.who.length).sort((a, b) => b.who.length - a.who.length) : [];
  const assessed = data?.assessed || 0;
  const priority = (n: number) => (n >= Math.max(3, assessed * 0.15) ? ['High', 'bad'] : n >= Math.max(2, assessed * 0.07) ? ['Medium', 'go'] : ['Low', undefined]) as [string, 'bad' | 'go' | undefined];
  const title = (id: string) => TRAININGS.find((t) => t.id === id)!.title;
  const link = (u: string) => `/hr/training?src=${src}${u ? `&unit=${encodeURIComponent(u)}` : ''}`;

  return (
    <Shell session={s} active="/hr/training">
      <Head kicker="Who needs training, in what, and why — read from managers’ comments, staff comments and low competency ratings" title="Training needs"
        right={sources.length > 0 && <form className="actions"><label className="small muted" htmlFor="src">Based on</label>
          <select id="src" name="src" defaultValue={src}>{sources.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</select>
          <button className="btn o" type="submit">Show</button></form>} />

      {!data && <div className="msg go">There is nothing to read yet. Import past results in <b>Manage</b>, or wait until managers rate their teams in an appraisal.</div>}

      {data && <>
        <div className="grid g4">
          <Kpi v={unit ? people.length : assessed} label={unit ? `Staff in ${unit} with a need` : 'Staff assessed'} />
          <Kpi v={unit ? groups.length : data.people.length} label={unit ? 'Trainings needed here' : 'Staff who need training'} tone="warn" />
          <Kpi v={groups.length} label="Trainings recommended" tone="ok" />
          <Kpi v={unit ? '—' : Math.max(0, assessed - data.people.length)} label="No training need written" />
        </div>

        <div className="tabs" aria-label="Filter by unit">
          <a href={link('')} className={!unit ? 'on' : ''}>Whole company</a>
          {units.map((u) => <a key={u} href={link(u)} className={u === unit ? 'on' : ''}>{u}</a>)}
        </div>

        <section className="card">
          <div className="between">
            <div><h2>Recommended trainings{unit ? ` · ${unit}` : ''}</h2><p className="sub">Most needed first. Open a training to see who should attend and why.</p></div>
            <div className="actions">{isHR && <TableSearch scope="page" placeholder="Find a person: which trainings?" />}
            {isHR && <a className="btn o" href={`/api/export/training?src=${src}${unit ? `&unit=${encodeURIComponent(unit)}` : ''}`}>Download invite lists (CSV)</a>}</div>
          </div>
          <div className="grid" style={{ gap: 10 }}>
            {groups.map(({ t, who, where }, i) => {
              const [pl, tone] = priority(who.length);
              return (
                <details key={t.id} className="trn" data-search-group>
                  <summary>
                    <span className="trn-n">{i + 1}</span>
                    <span className="trn-t"><b>{t.title}</b><span className="small muted">{t.covers}</span></span>
                    <span className="trn-c"><b>{who.length}</b><span className="small muted">staff</span></span>
                    <Tag tone={tone}>{pl}</Tag>
                  </summary>
                  <div className="trn-body">
                    <p className="small"><b>Suggested format:</b> {t.format}.{!unit && where.length > 0 && <> <b>Mainly in:</b> {where.slice(0, 4).map(([u, n]) => `${u} (${n})`).join(', ')}.</>}</p>
                    {isHR ? <div className="tw"><table className="t">
                      <thead><tr><th>Staff</th><th>Unit / region</th><th>Why (evidence)</th></tr></thead>
                      <tbody>{who.map((p) => <tr key={p.pk}>
                        <td><b>{p.name}</b><div className="small muted">{p.staff_id}</div></td><td className="small">{p.unit}</td>
                        <td>{p.needs.get(t.id)!.map((e, k) => <div key={k} className="small" style={{ marginBottom: 4 }}><Tag tone={FROM_TONE[e.from]}>{e.from}</Tag> {e.text}</div>)}</td>
                      </tr>)}</tbody></table></div>
                      : <p className="small muted">Names are visible to HR only.</p>}
                  </div>
                </details>
              );
            })}
            {!groups.length && <p className="muted">No training needs recorded{unit ? ` in ${unit}` : ''}.</p>}
          </div>
        </section>

        {!unit && units.length > 1 && <section className="card">
          <h2>Top needs by unit / region</h2><p className="sub">The three trainings most needed in each place. Click a name to see only that unit.</p>
          <div className="tw"><table className="t">
            <thead><tr><th>Unit / region</th><th>Staff with a need</th><th>1st</th><th>2nd</th><th>3rd</th></tr></thead>
            <tbody>{units.map((u) => {
              const top = data.byTraining.map((g) => ({ id: g.t.id, n: g.who.filter((p) => p.unit === u).length })).filter((x) => x.n).sort((a, b) => b.n - a.n).slice(0, 3);
              return <tr key={u}><td><a href={link(u)}><b>{u}</b></a></td><td>{data.people.filter((p) => p.unit === u).length}</td>
                {[0, 1, 2].map((k) => <td key={k} className="small">{top[k] ? <>{title(top[k].id)} <b>({top[k].n})</b></> : '—'}</td>)}</tr>;
            })}</tbody></table></div>
        </section>}

        {isHR && <section className="card">
          <details>
            <summary style={{ cursor: 'pointer' }}><h2 style={{ display: 'inline' }}>Every person and their trainings ({people.length})</h2></summary>
            <div style={{ marginTop: 10 }}><TableSearch placeholder="Search name, unit or training" /></div>
            <div className="tw" style={{ marginTop: 12 }}><table className="t">
              <thead><tr><th>Staff</th><th>Unit / region</th><th>Recommended trainings</th></tr></thead>
              <tbody>{people.map((p) => <tr key={p.pk}><td><b>{p.name}</b><div className="small muted">{p.staff_id}</div></td><td className="small">{p.unit}</td>
                <td><div className="actions" style={{ gap: 4 }}>{[...p.needs.keys()].map((id) => <Tag key={id}>{title(id)}</Tag>)}</div></td></tr>)}</tbody></table></div>
          </details>
        </section>}

        <p className="small muted">How this works: each comment is matched to a training by its words (for example “Excel” → Excel training, “follow-up” → Time management). A competency rated “Sometimes” or lower by the manager also counts. Always check the evidence column before inviting someone.</p>
      </>}
    </Shell>
  );
}
