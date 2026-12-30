import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireHR } from '@/lib/auth';
import { q, one } from '@/lib/db';
import { pct, REGIONS, standing } from '@/lib/rules';
import { Shell, Head, Tag, Flash, FrameworkCheck } from '@/components/ui';
import { saveStaff } from '@/app/actions/hr';

export const dynamic = 'force-dynamic';

export default async function EditStaff({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; err?: string }> }) {
  const s = await requireHR();
  const { id } = await params; const sp = await searchParams;
  const isNew = id === 'new';
  const x = isNew ? null : await one('SELECT * FROM staff WHERE id=$1', [Number(id)]);
  if (!isNew && !x) notFound();
  const people = await q<{ id: number; name: string; staff_id: string; job_title: string | null }>('SELECT id, name, staff_id, job_title FROM staff WHERE active ORDER BY lower(name)');
  const templates = await q<{ id: number; name: string }>('SELECT id, name FROM templates WHERE active ORDER BY id');
  const results = x ? await q('SELECT * FROM results WHERE staff_pk=$1 ORDER BY year DESC', [x.id]) : [];
  const st = standing(Object.fromEntries(results.map((r) => [r.year, r])));
  const history = x ? await q(`SELECT a.id, a.state, a.total, a.rating, c.name FROM appraisals a JOIN cycles c ON c.id=a.cycle_id WHERE a.staff_pk=$1 ORDER BY c.opens_on DESC`, [x.id]) : [];
  const Opt = ({ v }: { v: number | null }) => <>
    <option value="">— none —</option>
    {people.filter((p) => p.id !== x?.id).map((p) => <option key={p.id} value={p.id}>{p.name} ({p.staff_id}){p.job_title ? ` · ${p.job_title}` : ''}</option>)}
  </>;
  return (
    <Shell session={s} active="/hr/staff">
      <Head kicker={<Link href="/hr/staff">← Staff records</Link>} title={isNew ? 'Add employee' : `Edit staff record · ${x!.name}`} />
      <Flash ok={sp.ok} err={sp.err} />
      <form className="card" action={saveStaff}>
        {x && <input type="hidden" name="id" value={x.id} />}
        <p className="sub">Correct the spelling of a name, the region or the Staff ID. Untick “Active” if the person has left (they will no longer be able to log in).</p>
        <div className="grid g3">
          <label className="f">Full name<input name="name" defaultValue={x?.name} required /></label>
          <label className="f">Region<select name="region" defaultValue={x?.region || 'Head Office'}>{REGIONS.map((r) => <option key={r}>{r}</option>)}</select></label>
          <label className="f">Staff ID<input name="staff_id" defaultValue={x?.staff_id} required={isNew} /></label>
          <label className="f">Unit<input name="unit" defaultValue={x?.unit || ''} placeholder="e.g. Configuration" /></label>
          <label className="f">Job title<input name="job_title" defaultValue={x?.job_title || ''} /></label>
          <label className="f">Email<input name="email" type="email" defaultValue={x?.email || ''} placeholder="name@netopng.com" /></label>
          <label className="f">First-line manager — team lead (rates this person)<select name="first_line_id" defaultValue={x?.first_line_id ?? ''}><Opt v={x?.first_line_id} /></select></label>
          <label className="f">Second-line manager (reviews)<select name="second_line_id" defaultValue={x?.second_line_id ?? ''}><Opt v={x?.second_line_id} /></select></label>
          <label className="f">Joint reviewer (must agree the first-line rating)<select name="co_reviewer_id" defaultValue={x?.co_reviewer_id ?? ''}><Opt v={x?.co_reviewer_id} /></select></label>
          <label className="f">Dotted-line manager (gives input)<select name="dotted_line_id" defaultValue={x?.dotted_line_id ?? ''}><Opt v={x?.dotted_line_id} /></select></label>
          <label className="f">Line director (for records)<select name="director_id" defaultValue={x?.director_id ?? ''}><Opt v={x?.director_id} /></select></label>
          <label className="f">Date joined<input name="joined" type="date" defaultValue={x?.joined || ''} /></label>
          <label className="f">Appraisal form<select name="template_id" defaultValue={x?.template_id ?? ''}><option value="">Auto (by job title)</option>{templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        </div>
        <div className="grid" style={{ gap: 10, marginTop: 14 }}>
          {x?.id_guess === 1 && <label className="check"><input type="checkbox" name="confirm_guess" /> I have checked that this Staff ID belongs to this person (best-guess ID)</label>}
          <label className="check"><input type="checkbox" name="active" defaultChecked={isNew || x?.active} /> Active</label>
        </div>
        <div className="actions" style={{ marginTop: 16 }}><button className="btn" type="submit">{isNew ? 'Add employee' : 'Save changes'}</button><Link className="btn o" href="/hr/staff">Cancel</Link></div>
      </form>
      {x && <div className="row">
        <section className="card" style={{ flex: '2 1 460px' }}>
          <h2>Appraisal history</h2>
          <div className="tw"><table className="t"><thead><tr><th>Year</th><th>Mid-year</th><th>Year-end</th><th>Rating</th><th>Source</th></tr></thead>
            <tbody>{results.map((r) => <tr key={r.id}><td>{r.year}</td><td className="num">{pct(r.mid)}</td><td className="num">{pct(r.year_end)}</td><td><b>{r.rating || '—'}</b></td><td className="small muted">{r.source}</td></tr>)}
              {!results.length && <tr><td colSpan={5} className="muted">No results yet.</td></tr>}</tbody></table></div>
          {history.length > 0 && <><h3>Online appraisals</h3>{history.map((h) => <div key={h.id} className="between" style={{ padding: '6px 0', borderTop: '1px solid var(--ln)' }}><span>{h.name}</span><span className="actions"><Tag tone={h.state === 'final' ? 'ok' : 'p'}>{h.state}</Tag>{h.total !== null && <span className="num">{Number(h.total).toFixed(2)}%</span>}<Link className="btn o sm" href={`/print/${h.id}`}>View</Link></span></div>)}</>}
        </section>
        <section className="card" style={{ flex: '1 1 300px' }}>
          <h2>Promotion check</h2><p className="sub">Eligible when any one path is met, using year-end ratings</p>
          {st?.paths.length ? <>{st.eligible ? <Tag tone="go">ELIGIBLE</Tag> : <Tag>Not eligible</Tag>}<FrameworkCheck paths={st.paths} open /></> : <p className="muted">No year-end rating yet.</p>}
        </section>
      </div>}
    </Shell>
  );
}
