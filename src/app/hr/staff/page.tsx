import Link from 'next/link';
import { requireHRorDirector } from '@/lib/auth';
import { q } from '@/lib/db';
import { allPeople, currentCycle, STATE_LABEL } from '@/lib/data';
import { onProbation, pct, REGIONS } from '@/lib/rules';
import TableSearch from '@/components/TableSearch';
import { Shell, Head, Tag, FrameworkCheck, Flash } from '@/components/ui';
import { findDuplicates } from '@/lib/duplicates';
import { mergeDuplicate, notDuplicate } from '@/app/actions/hr';

export const dynamic = 'force-dynamic';
type SP = { q?: string; region?: string; conf?: string; status?: string; ok?: string; err?: string };

export default async function StaffRecords({ searchParams }: { searchParams: Promise<SP> }) {
  const s = await requireHRorDirector();
  const sp = await searchParams;
  const term = (sp.q || '').toLowerCase().trim();
  const people = await allPeople({ activeOnly: sp.status !== 'inactive' });
  const c = await currentCycle();
  const stages = c ? Object.fromEntries((await q<{ staff_pk: number; state: string }>('SELECT staff_pk, state FROM appraisals WHERE cycle_id=$1', [c.id])).map((r) => [r.staff_pk, r.state])) : {};
  const rows = people.filter((p) => {
    if (term && !p.s.name.toLowerCase().includes(term) && !p.s.staff_id.toLowerCase().includes(term)) return false;
    if (sp.region && p.s.region !== sp.region) return false;
    if (sp.conf && (!p.cf || (sp.conf === 'listed' ? !p.cf.listed : p.cf.status !== sp.conf))) return false;
    switch (sp.status) {
      case 'ids': return p.s.active && (p.s.provisional || p.s.id_guess > 0);
      case 'probation': return onProbation(p.st, p.cf);
      case 'eligible': return !!p.st?.eligible;
      case 'none': return !(p.st && p.st.year);
      case 'inactive': return !p.s.active;
      default: return p.s.active;
    }
  });
  const dups = s.role === 'hr_manager' && sp.status !== 'inactive' ? await findDuplicates() : [];
  const qs = new URLSearchParams(Object.entries(sp).filter(([, v]) => v) as [string, string][]).toString();
  return (
    <Shell session={s} active="/hr/staff">
      <Head kicker={`Signed in: ${s.role === 'hr_manager' ? 'HR Manager (full access)' : 'Director (view-only access)'}`} title="Staff records"
        right={<><a className="btn o" href={`/api/export/staff?${qs}`}>Download details (CSV)</a>{s.role === 'hr_manager' && <Link className="btn" href="/hr/staff/new">+ Add employee</Link>}</>} />
      <Flash ok={sp.ok} err={sp.err} />
      {dups.length > 0 && <section className="card" id="duplicates">
        <h2>Possible duplicates ({dups.length})</h2>
        <p className="sub">These look like the same person entered twice (for example a short name in the headcount and the full name from the ID card list). Merge keeps the record with the real Staff ID and results, and takes the job title, email and managers from the other one.</p>
        <div className="tw"><table className="t"><thead><tr><th>Keep</th><th>Merge into it</th><th></th></tr></thead><tbody>
          {dups.map((d) => <tr key={`${d.keep.id}-${d.drop.id}`}>
            <td><b>{d.keep.name}</b><div className="small muted">{d.keep.staff_id} · {d.keep.job_title || 'no job title'}</div></td>
            <td><b>{d.drop.name}</b><div className="small muted">{d.drop.staff_id} · {d.drop.job_title || 'no job title'}</div>{d.sure && <Tag tone="ok">likely the same</Tag>}</td>
            <td><div className="actions">
              <form action={mergeDuplicate}><input type="hidden" name="keep" value={d.keep.id} /><input type="hidden" name="drop" value={d.drop.id} /><button className="btn sm" type="submit">Merge</button></form>
              <form action={notDuplicate}><input type="hidden" name="a" value={d.keep.id} /><input type="hidden" name="b" value={d.drop.id} /><button className="btn o sm" type="submit">Not the same</button></form>
            </div></td></tr>)}
        </tbody></table></div>
      </section>}
      <form className="card" style={{ padding: 16 }}>
        <div className="actions" style={{ alignItems: 'flex-end', gap: 12 }}>
          <label className="f" style={{ flex: '1 1 200px' }}>Search<input type="search" name="q" defaultValue={sp.q} placeholder="Search name or Staff ID" /></label>
          <label className="f">Region<select name="region" defaultValue={sp.region || ''}><option value="">All regions</option>{REGIONS.map((r) => <option key={r}>{r}</option>)}</select></label>
          <label className="f">Confirmation<select name="conf" defaultValue={sp.conf || ''}>
            <option value="">Confirmation: all staff</option><option value="due">New staff – due for confirmation (passed 70%)</option>
            <option value="notpassed">New staff – not yet passed (below 70%)</option><option value="pending">New staff – awaiting scores</option>
            <option value="listed">On the Analysis-sheet confirmation list</option></select></label>
          <label className="f">Status<select name="status" defaultValue={sp.status || ''}>
            <option value="">All active staff</option><option value="probation">On probation (year-end &lt; 70%)</option><option value="eligible">Promotion eligible</option>
            <option value="none">No year-end score</option><option value="ids">IDs to check (provisional / best guess / two cards)</option><option value="inactive">Inactive staff</option></select></label>
          <button className="btn" type="submit">Filter</button>
        </div>
      </form>
      <section className="card" style={{ padding: 16 }}>
        <div className="between" style={{ marginBottom: 10 }}><h3 style={{ margin: 0, color: 'var(--tx)' }}>{rows.length} staff</h3><TableSearch placeholder="Search name, Staff ID, unit, job title…" /></div>
        <div className="tw"><table className="t" style={{ minWidth: 1650 }}>
          <thead><tr><th>Staff ID</th><th>Name</th><th>Region</th><th>Mid-year</th><th>Year-end</th><th>Rating</th><th>Probation</th><th>Confirmation</th><th>Promotion</th><th>Manager feedback</th><th>Development areas</th>{c && <th>{c.name} stage</th>}{s.role === 'hr_manager' && <th></th>}</tr></thead>
          <tbody>{rows.map((p) => {
            const st = p.st; const cf = p.cf; const cur = p.cur;
            const newStaff = cf && ['due', 'notpassed', 'pending'].includes(cf.status);
            return <tr key={p.s.id}>
              <td className="num">{p.s.staff_id}{p.s.extra.map((x) => <div key={x}>{x}</div>)}
                {p.s.provisional && <div className="small muted">(provisional – no ID found yet)</div>}
                {p.s.id_guess === 1 && <div className="small muted">(best guess – please confirm)</div>}
                {p.s.id_guess === 2 && <div className="small muted">(two ID cards – either works)</div>}</td>
              <td><b>{p.s.name}</b>{p.s.unit && <div className="small muted">{p.s.unit}</div>}</td>
              <td>{p.s.region}</td>
              <td className="num">{pct(st?.mid)}</td><td className="num">{pct(st?.year_end)}</td>
              <td><b style={{ color: 'var(--p)' }}>{st?.rating || '—'}</b></td>
              <td>{newStaff ? <Tag>New staff</Tag> : !st || st.probation === null ? <Tag>No mid-year score</Tag> : st.probation && st.basis === 'year' ? <Tag tone="bad">PROBATION</Tag> : st.probation ? <Tag tone="go">At risk (mid-year)</Tag> : <Tag tone="ok">Clear</Tag>}
                {cur?.probation && <div className="small muted">Sheet: {cur.probation}</div>}</td>
              <td>{!cf ? '—' : cf.status === 'due' ? <Tag tone="ok">DUE FOR CONFIRMATION</Tag> : cf.status === 'notpassed' ? <Tag tone="bad">NOT YET PASSED</Tag> : cf.status === 'pending' ? <Tag>Awaiting scores</Tag> : <Tag tone="go">On confirmation list</Tag>}
                {cf?.pct !== null && cf?.pct !== undefined && <div className="small muted">Year-end {pct(cf.pct)}</div>}
                {cf?.listed && newStaff && <div className="small muted">Also on the Analysis-sheet list</div>}</td>
              <td>{st?.paths.length ? <>{st.eligible ? <Tag tone="go">ELIGIBLE</Tag> : <Tag>Not eligible</Tag>}<FrameworkCheck paths={st.paths} /></> : '—'}</td>
              <td className="small" style={{ maxWidth: 220 }}>{cur?.feedback || ''}</td>
              <td className="small" style={{ maxWidth: 180 }}>{cur?.dev || ''}</td>
              {c && <td>{stages[p.s.id] ? <Tag tone={stages[p.s.id] === 'final' ? 'ok' : stages[p.s.id].startsWith('confirm') ? 'go' : 'p'}>{STATE_LABEL[stages[p.s.id]]}</Tag> : '—'}</td>}
              {s.role === 'hr_manager' && <td><Link className="btn o sm" href={`/hr/staff/${p.s.id}`}>Edit</Link></td>}
            </tr>;
          })}</tbody></table></div>
        <p className="small muted" style={{ marginTop: 12 }}><b style={{ color: 'var(--tx)' }}>Promotion rules (year-end ratings):</b> A* for 1 year · A or better for 2 years · 1 A + 2 B (or better) over 3 years. <b style={{ color: 'var(--tx)' }}>Probation:</b> year-end score below 70% (the mid-year score is a progress check).</p>
      </section>
    </Shell>
  );
}
