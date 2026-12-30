import Link from 'next/link';
import { requireHR } from '@/lib/auth';
import { q, one } from '@/lib/db';
import { BEHAVIOUR_SCALE, KPI_SCORES } from '@/lib/rules';
import TableSearch from '@/components/TableSearch';
import { Shell, Head, Tag, Flash, Kpi } from '@/components/ui';
import WeightTotal from '@/components/WeightTotal';
import { resolveForms, formProblems } from '@/lib/forms';
import { saveTemplate, createForm, removeForm, copyTemplate, setDefaultTemplate, uploadRoleForms, saveFormAssignments } from '@/app/actions/hr';

export const dynamic = 'force-dynamic';

type FormRow = { id: number; name: string; unit: string | null; k: number; w: number };
const NEW_ROWS = 3;

export default async function Templates({ searchParams }: { searchParams: Promise<{ t?: string; ok?: string; err?: string; tab?: string; show?: string; unit?: string; new?: string }> }) {
  const s = await requireHR();
  const sp = await searchParams;
  const list = await q<FormRow>(
    `SELECT t.id, t.name, t.unit, COUNT(i.id)::int AS k, COALESCE(SUM(i.weight),0)::float AS w FROM templates t
      LEFT JOIN template_items i ON i.template_id=t.id AND i.section='A' WHERE t.active GROUP BY t.id, t.name, t.unit ORDER BY t.name`);
  const def = Number((await one<{ value: string }>("SELECT value FROM settings WHERE key='default_template'"))?.value);
  const { bad, none, choices } = await formProblems();
  const usedBy = new Map<number, number>();
  for (const c of choices) if (c.template_id) usedBy.set(c.template_id, (usedBy.get(c.template_id) || 0) + 1);
  const units = [...new Set(list.map((f) => f.unit || 'No unit yet'))].sort((a, b) => (a === 'No unit yet' ? 1 : b === 'No unit yet' ? -1 : a.localeCompare(b)));
  const tabs = (
    <nav className="tabs" aria-label="Appraisal forms">
      <a href="/hr/templates" className={sp.tab !== 'who' ? 'on' : ''}>Forms ({list.length})</a>
      <a href="/hr/templates?tab=who" className={sp.tab === 'who' ? 'on' : ''}>Who gets which form{none.length ? ` · ${none.length} need a form` : ''}</a>
    </nav>
  );
  if (sp.tab === 'who') return <WhoGetsWhich session={s} sp={sp} tabs={tabs} list={list} def={def} choices={choices} bad={bad} />;
  // HR: every form counts as 100%. A total like 99.5% or 115% (as in HR's Excel files) is scaled to 100% when scoring.
  const okW = (w: number) => Math.abs(w - 100) < 0.01;
  const scaled = list.filter((f) => f.w > 0 && !okW(f.w));

  // ---------- create a new form ----------
  if (sp.new) return (
    <Shell session={s} active="/hr/templates">
      <Head kicker={<Link href="/hr/templates">← All forms</Link>} title="New appraisal form" />
      <Flash ok={sp.ok} err={sp.err} />
      <form className="card" action={createForm} style={{ maxWidth: 640 }}>
        <p className="sub">Make a form for a job role. You can then add or change its KPIs. The 44 NETOP behaviours are added for you.</p>
        <label className="f">Job role (form name)<input name="name" required placeholder="e.g. Regional Manager" /></label>
        <label className="f" style={{ marginTop: 12 }}>Unit<input name="unit" list="units" required placeholder="e.g. Support" defaultValue={sp.unit || ''} />
          <datalist id="units">{units.filter((u) => u !== 'No unit yet').map((u) => <option key={u} value={u} />)}</datalist></label>
        <label className="f" style={{ marginTop: 12 }}>Start from
          <select name="from" defaultValue="">
            <option value="">A blank form (I will type the KPIs)</option>
            {list.map((f) => <option key={f.id} value={f.id}>Copy the KPIs of: {f.name}</option>)}
          </select></label>
        <div className="actions" style={{ marginTop: 16 }}><button className="btn" type="submit">Create form</button><Link className="btn o" href="/hr/templates">Cancel</Link></div>
      </form>
    </Shell>
  );

  // ---------- edit one form ----------
  if (sp.t) {
    const tid = Number(sp.t);
    const t = await one('SELECT * FROM templates WHERE id=$1 AND active', [tid]);
    if (!t) return <Shell session={s} active="/hr/templates"><Head title="Form not found" kicker={<Link href="/hr/templates">← All forms</Link>} /></Shell>;
    const items = await q('SELECT * FROM template_items WHERE template_id=$1 ORDER BY ord, id', [tid]);
    const A = items.filter((i) => i.section === 'A'); const B = items.filter((i) => i.section === 'B');
    const used = new Set((await q<{ item_id: number }>('SELECT DISTINCT r.item_id FROM responses r JOIN template_items i ON i.id=r.item_id WHERE i.template_id=$1', [tid])).map((r) => r.item_id));
    const wsum = A.reduce((x, i) => x + Number(i.weight), 0);
    const bGroups = [...new Set(B.map((i) => i.grp))];
    return (
      <Shell session={s} active="/hr/templates">
        <Head kicker={<><Link href="/hr/templates">← All forms</Link> · {t.unit || 'No unit yet'}</>} title={t.name}
          right={<><Tag tone="p">{usedBy.get(tid) || 0} staff use this form</Tag><a className="btn o sm" href={`/hr/templates?tab=who&show=${tid}`}>See who</a></>} />
        <Flash ok={sp.ok} err={sp.err} />
        <form className="grid" action={saveTemplate} style={{ gap: 16 }}>
          <input type="hidden" name="id" value={t.id} />
          <section className="card">
            <h2>Details</h2>
            <div className="grid g2" style={{ marginTop: 10 }}>
              <label className="f">Job role (form name)<input name="name" defaultValue={t.name} required /></label>
              <label className="f">Unit<input name="unit" list="units" defaultValue={t.unit || ''} placeholder="e.g. Support" />
                <datalist id="units">{units.filter((u) => u !== 'No unit yet').map((u) => <option key={u} value={u} />)}</datalist></label>
            </div>
          </section>
          <section className="card">
            <h2>Section A · KPI objectives ({t.kpi_weight}% of the score)</h2>
            <p className="sub">Only the manager scores these: {KPI_SCORES.join(' / ')}. The weights must add up to exactly 100%.</p>
            <WeightTotal initial={wsum} />
            <div className="tw"><table className="t" style={{ marginTop: 10 }}>
              <thead><tr><th style={{ width: '24%' }}>Objective</th><th>What is measured</th><th style={{ width: 96 }}>Weight %</th><th style={{ width: 70 }}>Remove</th></tr></thead>
              <tbody>
                {A.map((i) => <tr key={i.id}>
                  <td><input name={`grp_${i.id}`} defaultValue={i.grp} style={{ width: '100%' }} aria-label="Objective" /></td>
                  <td><textarea name={`text_${i.id}`} defaultValue={i.text} rows={2} aria-label="What is measured" /></td>
                  <td><input name={`w_${i.id}`} type="number" step="0.5" min="0" max="100" defaultValue={i.weight} style={{ width: 80 }} aria-label="Weight %" /></td>
                  <td style={{ textAlign: 'center' }}>{used.has(i.id) ? <span className="small muted" title="Already used in an appraisal">in use</span> : <input type="checkbox" name={`del_${i.id}`} aria-label="Remove this KPI" />}</td>
                </tr>)}
                {Array.from({ length: NEW_ROWS }, (_, n) => <tr key={`n${n}`} className="newrow">
                  <td><input name={`new_grp_${n}`} placeholder={n === 0 ? 'Add a KPI…' : ''} style={{ width: '100%' }} aria-label="New objective" /></td>
                  <td><textarea name={`new_text_${n}`} rows={2} placeholder={n === 0 ? 'What is measured (leave empty to skip)' : ''} aria-label="New measure" /></td>
                  <td><input name={`new_w_${n}`} type="number" step="0.5" min="0" max="100" style={{ width: 80 }} aria-label="New weight %" /></td><td />
                </tr>)}
              </tbody></table></div>
          </section>
          <section className="card">
            <details>
              <summary style={{ cursor: 'pointer' }}><h2 style={{ display: 'inline' }}>Section B · Behaviours ({t.comp_weight}% of the score)</h2>
                <span className="small muted"> — {B.length} behaviours in {bGroups.length} competencies, the same on every NETOP form. Click to see or edit.</span></summary>
              <p className="sub" style={{ marginTop: 10 }}>Staff rate themselves, then managers rate them: {BEHAVIOUR_SCALE.join(' · ')}.</p>
              <div className="tw"><table className="t"><thead><tr><th style={{ width: '24%' }}>Competency</th><th>Behaviour</th></tr></thead>
                <tbody>{B.map((i) => <tr key={i.id}><td><input name={`grp_${i.id}`} defaultValue={i.grp} style={{ width: '100%' }} /></td><td><input name={`text_${i.id}`} defaultValue={i.text} style={{ width: '100%' }} /></td></tr>)}</tbody></table></div>
            </details>
          </section>
          <div className="savebar"><button className="btn" type="submit">Save form</button><Link className="btn o" href="/hr/templates">Back to all forms</Link></div>
        </form>
        <section className="card">
          <h2>More</h2>
          <div className="actions" style={{ marginTop: 8 }}>
            <form action={copyTemplate}><input type="hidden" name="id" value={t.id} /><button className="btn o" type="submit">Copy this form</button></form>
            {tid !== def
              ? <form action={setDefaultTemplate}><input type="hidden" name="id" value={t.id} /><button className="btn o" type="submit">Make this the default form</button></form>
              : <Tag tone="p">Default form — used for staff with no matching job title</Tag>}
            <form action={removeForm}><input type="hidden" name="id" value={t.id} /><button className="btn o danger" type="submit">Remove this form</button></form>
          </div>
          <p className="small muted" style={{ marginTop: 8 }}>Removing hides the form. Past appraisals that used it are kept.</p>
        </section>
      </Shell>
    );
  }

  // ---------- list of all forms ----------
  const unit = units.includes(sp.unit || '') ? sp.unit! : '';
  const shown = list.filter((f) => !unit || (f.unit || 'No unit yet') === unit);
  return (
    <Shell session={s} active="/hr/templates">
      <Head kicker="One form for each job role" title="Appraisal forms" right={<Link className="btn" href="/hr/templates?new=1">＋ New form</Link>} />
      <Flash ok={sp.ok} err={sp.err} />
      <div className="explain">
        <div><b>1</b><span>Every <b>job role</b> has its own form, grouped here by <b>unit</b>.</span></div>
        <div><b>2</b><span>A form = <b>KPIs</b> the manager scores (70%) + the <b>44 NETOP behaviours</b> (30%, same for everyone).</span></div>
        <div><b>3</b><span>Each person gets the form for their <b>job title</b> automatically. Check it in <a href="/hr/templates?tab=who">Who gets which form</a>.</span></div>
      </div>
      {tabs}
      {bad.length > 0 && <div className="msg bad">Fix before the next appraisal — these forms have no KPI weights: {bad.map((b, i) => <span key={b.id}>{i ? ', ' : ''}<a href={`/hr/templates?t=${b.id}`}>{b.name}</a></span>)}.</div>}
      {scaled.length > 0 && <div className="msg">Every form counts as 100%. These forms’ KPI weights add up to a different total in the Excel file, so the portal scales them to 100% when it works out the score (each KPI keeps its share): {scaled.map((f, i) => <span key={f.id}>{i ? ', ' : ''}<a href={`/hr/templates?t=${f.id}`}>{f.name}</a> ({Math.round(f.w * 100) / 100}%)</span>)}.</div>}
      <div className="grid g4">
        <Kpi v={list.length} label="Forms" />
        <Kpi v={units.length} label="Units" />
        <Kpi v={list.filter((f) => f.w <= 0).length} label="Forms to fix" tone={list.some((f) => f.w <= 0) ? 'bad' : 'ok'} />
        <Kpi v={none.length} label="Staff with no form" tone={none.length ? 'bad' : 'ok'} />
      </div>
      <div className="between"><span /><TableSearch scope="page" placeholder="Search forms (job role or unit)" /></div>
      <nav className="tabs" aria-label="Filter by unit">
        <a href="/hr/templates" className={!unit ? 'on' : ''}>All units</a>
        {units.map((u) => <a key={u} href={`/hr/templates?unit=${encodeURIComponent(u)}`} className={u === unit ? 'on' : ''}>{u} ({list.filter((f) => (f.unit || 'No unit yet') === u).length})</a>)}
      </nav>
      {units.filter((u) => !unit || u === unit).map((u) => {
        const forms = shown.filter((f) => (f.unit || 'No unit yet') === u);
        return <section key={u} className="card" data-search-group>
          <div className="between"><h2>{u}</h2><Link className="btn o sm" href={`/hr/templates?new=1&unit=${encodeURIComponent(u === 'No unit yet' ? '' : u)}`}>＋ Add a form to {u}</Link></div>
          <div className="tw"><table className="t" style={{ marginTop: 10 }}>
            <thead><tr><th>Job role (form)</th><th>KPIs</th><th>Weights</th><th>Staff using it</th><th /></tr></thead>
            <tbody>{forms.map((f) => <tr key={f.id}>
              <td><a className="form-link" href={`/hr/templates?t=${f.id}`}><b>{f.name}</b></a>{f.id === def && <div className="small muted">Default form</div>}</td>
              <td>{f.k}</td>
              <td>{okW(f.w) ? <Tag tone="ok">100% ✓</Tag> : f.w > 0 ? <Tag tone="go">{Math.round(f.w * 100) / 100}% → 100%</Tag> : <Tag tone="bad">no weights — fix</Tag>}</td>
              <td>{usedBy.get(f.id) || 0}</td>
              <td style={{ textAlign: 'right' }}><a className="btn o sm" href={`/hr/templates?t=${f.id}`}>Open & edit</a></td>
            </tr>)}</tbody></table></div>
        </section>;
      })}
      <section className="card">
        <details>
          <summary style={{ cursor: 'pointer' }}><h2 style={{ display: 'inline' }}>Import forms from Excel</h2><span className="small muted"> — for next year’s HR templates</span></summary>
          <form action={uploadRoleForms} style={{ marginTop: 12 }}>
            <p className="small muted">Select one or many files named like <i>2026 Appraisal Template (Driver).xlsx</i>. A form with the same name is updated. If it was already used in an appraisal, a new version is added and the old one is kept for history.</p>
            <input type="file" name="files" accept=".xlsx" multiple required aria-label="Role template files" />
            <div className="actions" style={{ marginTop: 10 }}><button className="btn" type="submit">Upload forms</button></div>
          </form>
        </details>
      </section>
    </Shell>
  );
}

const VIA = { own: ['Set by HR', 'p'], title: ['By job title', 'ok'], default: ['Default form', 'go'], none: ['No form', 'bad'], exempt: ['Not appraised (ED/MD)', 'go'] } as const;

async function WhoGetsWhich({ session, sp, tabs, list, def, choices, bad }: {
  session: Awaited<ReturnType<typeof requireHR>>; sp: { ok?: string; err?: string; show?: string }; tabs: React.ReactNode;
  list: FormRow[]; def: number; choices: Awaited<ReturnType<typeof resolveForms>>; bad: { id: number; name: string; w: number }[];
}) {
  const count = (v: string) => choices.filter((c) => c.via === v).length;
  const show = sp.show || '';
  const rows = choices.filter((c) => !show ? true : show === 'attention' ? c.via === 'none' || c.via === 'default' : show === 'none' ? c.via === 'none' : String(c.template_id) === show)
    .sort((a, b) => (a.via === 'none' ? -1 : 0) - (b.via === 'none' ? -1 : 0) || a.name.localeCompare(b.name));
  const badIds = new Set(bad.map((b) => b.id));
  return (
    <Shell session={session} active="/hr/templates">
      <Head kicker="Each person gets: the form HR sets for them, else the form for their job title, else the default form." title="Appraisal forms" />
      <Flash ok={sp.ok} err={sp.err} />
      {tabs}
      <div className="grid g4" style={{ marginBottom: 16 }}>
        <Kpi v={count('title')} label="Matched by job title" tone="ok" />
        <Kpi v={count('own')} label="Set by HR" />
        <Kpi v={count('default')} label="Using the default form" tone={count('default') ? 'warn' : undefined} />
        <Kpi v={count('none')} label="No form yet" tone={count('none') ? 'bad' : 'ok'} />
      </div>
      {count('none') > 0 && !sp.err && <div className="msg bad" style={{ marginBottom: 14 }}>{count('none')} staff have no job title that matches a form{def ? '' : ' and there is no default form'}. Pick a form for each, or add job titles with the staff directory upload (Manage). The appraisal cannot open until everyone has a form.</div>}
      <form className="card" action={saveFormAssignments}>
        <div className="between">
          <h2>Who gets which form</h2>
          <div className="actions">
            <a className={`btn o sm${!show ? ' on' : ''}`} href="/hr/templates?tab=who">Everyone ({choices.length})</a>
            <a className="btn o sm" href="/hr/templates?tab=who&show=attention">Needs a look ({count('none') + count('default')})</a>
          </div>
        </div>
        <div className="between"><p className="small muted" style={{ margin: 0 }}>“Auto” follows the job title, so it updates by itself when a job title changes. Choose a form only for exceptions.</p><TableSearch placeholder="Search name, job title, form" /></div>
        <div className="tw"><table className="t">
          <thead><tr><th>Staff</th><th>Job title</th><th>Region</th><th>Form</th><th>How</th></tr></thead>
          <tbody>{rows.map((c) => (
            <tr key={c.pk}>
              <td><b>{c.name}</b><div className="small muted">{c.staff_id}</div></td>
              <td>{c.job_title || <span className="muted">—</span>}</td>
              <td className="small">{c.region}</td>
              <td><select name={`tpl_${c.pk}`} defaultValue={c.own ?? ''} aria-label={`Form for ${c.name}`} style={{ maxWidth: 320 }}>
                <option value="">Auto{c.via !== 'own' && c.template ? ` → ${c.template}` : ''}</option>
                {list.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
                {c.template_id && badIds.has(c.template_id) ? <div className="small" style={{ color: 'var(--bad)' }}>This form’s weights are not 100%</div> : null}</td>
              <td><Tag tone={VIA[c.via][1]}>{VIA[c.via][0]}</Tag></td>
            </tr>))}
            {!rows.length && <tr><td colSpan={5} className="muted">Nobody here.</td></tr>}</tbody>
        </table></div>
        <div className="actions" style={{ marginTop: 14 }}><button className="btn" type="submit">Save forms</button></div>
      </form>
    </Shell>
  );
}
