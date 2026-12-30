import TickAll from '@/components/TickAll';
import Link from 'next/link';
import { requireHR } from '@/lib/auth';
import { one, q } from '@/lib/db';
import { getSettings } from '@/lib/data';
import { idSuggestions } from '@/lib/imports';
import { Shell, Head, Flash } from '@/components/ui';
import { demoOn, demoPeople, DEMO_ROLES } from '@/lib/demo';
import { loadDemo, demoLogin } from '@/app/actions/demo';
import { uploadWorkbook, uploadIdLog, confirmIds, uploadLegacy, uploadDirectory, changeCode, saveRules, saveApprovals , addRouteRule, deleteRouteRule , markLeft } from '@/app/actions/hr';

export const dynamic = 'force-dynamic';
export const maxDuration = 60; // imports can take a while on the hosted database

export default async function Manage({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string }> }) {
  const s = await requireHR();
  const sp = await searchParams;
  const prov = (await one<{ n: number }>('SELECT COUNT(*)::int AS n FROM staff WHERE provisional AND active'))?.n || 0;
  const sug = prov ? await idSuggestions() : [];
  const st = await getSettings();
  const rep = await one<{ value: string }>("SELECT value FROM settings WHERE key='directory_report'");
  const seenIds: number[] | null = (() => { try { const r = rep ? JSON.parse(rep.value) : null; return Array.isArray(r?.seen) ? r.seen : null; } catch { return null; } })();
  // active staff not in the last headcount (older uploads did not record who was in them: then, staff with no job title)
  const notInHeadcount = rep ? await q<{ id: number; name: string; staff_id: string; region: string; last_year: number | null }>(
    `SELECT s.id, s.name, s.staff_id, s.region, (SELECT MAX(year) FROM results r WHERE r.staff_pk=s.id) AS last_year FROM staff s
      WHERE s.active AND ${seenIds ? 'NOT (s.id = ANY($1::int[]))' : 's.job_title IS NULL'} AND s.staff_id NOT LIKE 'DEMO-%' ORDER BY lower(s.name)`, seenIds ? [seenIds] : []) : [];
  const report = rep ? (JSON.parse(rep.value) as { at: string; updated: number; added: number; missing: string[]; unclear: string[]; fuzzy: string[] }) : null;
  const allStaff = await q<{ id: number; name: string; job_title: string | null }>('SELECT id, name, job_title FROM staff WHERE active ORDER BY lower(name)');
  const nameOf = (id: number | null) => (id ? allStaff.find((x) => x.id === id)?.name || '—' : '—');
  const managers = await q<{ id: number; name: string; job_title: string | null }>(
    "SELECT id, name, job_title FROM staff WHERE active AND (job_title ~* '(manager|head|director|lead|chief)' OR id IN (SELECT first_line_id FROM staff WHERE first_line_id IS NOT NULL)) ORDER BY lower(name)");
  const fsoCount = (await one<{ n: number }>("SELECT COUNT(*)::int AS n FROM staff WHERE active AND (job_title ILIKE '%field support%' OR job_title ILIKE '%fso%')"))?.n || 0;
  const File = ({ accept }: { accept: string }) => <input type="file" name="file" accept={accept} required style={{ border: '1px dashed #b79bd6', background: 'var(--bg)' }} />;
  return (
    <Shell session={s} active="/hr/manage">
      <Head kicker="Signed in: HR Manager (full access) · not shown to Directors" title="Manage" />
      <Flash ok={sp.ok} err={sp.err} />

      {demoOn() && <section className="card demo">
        <h2>Demo (test site only)</h2>
        <p className="sub">Loads 9 fictional people and 3 forms that show the whole process: the FSO joint review and a dotted line to HR. It also makes the demo ED and MD the sign-off people. To try sign-off, finish the demo forms (or close the appraisal), then sign off as HR, Dayo (ED) and Ifeoma (MD). Loading again resets the demo.</p>
        <form action={loadDemo}><button className="btn" type="submit">Load / reset the demo team</button></form>
        {(await demoPeople()).length > 0 && <div className="demo-grid" style={{ marginTop: 12 }}>
          {(await demoPeople()).map((p) => <form key={p.id} action={demoLogin.bind(null, p.staff_id)}><button className="btn o sm" type="submit">Log in as {p.name}</button><span className="small muted">{DEMO_ROLES[p.staff_id]}</span></form>)}
          <form action={demoLogin.bind(null, 'director')}><button className="btn o sm" type="submit">Log in as Director</button><span className="small muted">Sign-off step 2</span></form>
        </div>}
      </section>}

      <form className="card" action={uploadLegacy}>
        <h2>Move data from the old HR portal</h2>
        <p className="sub">One-time step: upload the old portal’s database file (<code>portal\data\appraisal.db</code>). All staff, Staff IDs and yearly results are copied in. Running it again updates them.</p>
        <div className="actions"><File accept=".db,.sqlite" /><button className="btn" type="submit">Import old portal data</button></div>
      </form>

      <form className="card" action={uploadWorkbook}>
        <h2>1. Add a past appraisal year</h2>
        <p className="sub">Upload a year’s workbook (same 3 sheets as before: Back-End Staff, Field Service Officers, Agency Banking). Scores are added to each person’s history; earlier years are kept. Re-uploading a year replaces that year. New appraisals come straight from the online forms.</p>
        <div className="actions"><input type="number" name="year" placeholder="Year, e.g. 2026" min={2000} max={2100} required style={{ width: 170 }} /><File accept=".xlsx" /><button className="btn" type="submit">Upload</button></div>
        <p className="small muted" style={{ marginTop: 10 }}>The “STAFF TO BE CONFIRMED” names on the ANALYSIS sheet are read too, for the confirmation review.</p>
      </form>

      <section className="card">
        <h2>2. Staff IDs</h2>
        <p className="sub">Staff log in with their Staff ID and full name. Upload the staff ID card list (.xlsx or .csv) to tie each ID to the right person. Clear matches are applied automatically and you confirm the rest.</p>
        <p style={{ fontSize: 14 }}><b>{prov ? `${prov} active staff still have a provisional ID (NET-xxxx).` : 'All active staff have official IDs.'}</b></p>
        <form className="actions" action={uploadIdLog}><File accept=".xlsx,.csv" /><button className="btn" type="submit">Upload ID card list</button></form>
        <div className="actions" style={{ marginTop: 12 }}><a className="btn o" href="/api/export/ids">Download current ID list (CSV)</a></div>
        <p className="small muted" style={{ marginTop: 10 }}>To correct one person’s name, region or Staff ID (or deactivate someone who has left): go to <Link href="/hr/staff">Staff records</Link> and click Edit.</p>
      </section>

      {sug.length > 0 && <form className="card" action={confirmIds} id="ids">
        <h2>Review Staff ID matches</h2>
        <p className="sub">These staff could not be matched automatically (usually spelling differences). The best suggestions from the ID card list are shown. Likely matches are pre-selected – check them, change if needed, and click Confirm. Leave “not sure” to keep the provisional ID.</p>
        <div className="tw"><table className="t"><thead><tr><th>Name in appraisal</th><th>Region</th><th>Suggested ID card entry</th><th>Or type the ID</th></tr></thead>
          <tbody>{sug.map(({ s: x, sug: list }) => <tr key={x.id}><td><b>{x.name}</b><div className="small muted">{x.staff_id}</div></td><td>{x.region}</td>
            <td><select name={`pick_${x.id}`} defaultValue={list[0] && list[0].pct >= 85 ? list[0].l.sid : 'none'} style={{ maxWidth: 360 }}>
              <option value="none">— not sure / leave provisional —</option>{list.map((o) => <option key={o.l.sid} value={o.l.sid}>{o.l.sid} · {o.l.name} ({o.pct}% similar)</option>)}</select></td>
            <td><input name={`type_${x.id}`} placeholder="optional" style={{ width: 120 }} /></td></tr>)}</tbody></table></div>
        <div className="actions" style={{ marginTop: 12 }}><button className="btn" type="submit">Confirm</button></div>
      </form>}

      <form className="card" action={uploadDirectory} id="directory">
        <h2>3. Staff directory: emails, units and managers</h2>
        <p className="sub">This is how each person gets their email address, unit, job title (which decides their form) and their first-line and second-line managers.</p>
        <ol className="small" style={{ margin: '4px 0 12px 18px', lineHeight: 1.7 }}>
          <li><b>Download the list</b> — every staff member is already in it with Staff ID, name and region. Or upload <b>HR’s headcount report</b> as it is (Employee Name, Designation, Supervisor/Team Lead, Line Manager, Line Director, Email).</li>
          <li>Fill the empty cells: <b>Email, Unit, Job title, managers</b>. Managers can be typed by Staff ID or full name. Two names like “Okafor/Bello” as line manager mean the second person is a dotted line.</li>
          <li><b>Upload it here.</b> Only filled cells are changed, so you can do it in parts.</li>
        </ol>
        <label className="check small" style={{ marginBottom: 10 }}><input type="checkbox" name="add_missing" /> Add people who are not found as new staff (they get a provisional Staff ID that you confirm later)</label>
        <div className="actions"><a className="btn g" href="/api/export/directory">Download the staff list (Excel, pre-filled)</a><File accept=".xlsx,.xls,.xlt,.csv" /><button className="btn" type="submit">Upload staff directory</button></div>
        {report && <details style={{ marginTop: 14 }} open={report.missing.length + report.unclear.length + report.fuzzy.length > 0}>
          <summary style={{ cursor: 'pointer' }}><b>Last import report</b> <span className="small muted">({new Date(report.at).toLocaleString('en-GB', { timeZone: 'Africa/Lagos' })}): {report.updated} updated, {report.added} added, {report.missing.length} not found</span></summary>
          {report.fuzzy.length > 0 && <div className="msg go" style={{ marginTop: 8 }}><b>Matched by close spelling — please check these are the same person:</b> {report.fuzzy.join(' · ')}</div>}
          {report.missing.length > 0 && <div className="msg bad" style={{ marginTop: 8 }}><b>Not found in the portal ({report.missing.length}):</b> {report.missing.join(' · ')}. Fix the spelling, add them in Staff records, or upload again with “Add people who are not found” ticked.</div>}
          {report.unclear.length > 0 && <div className="msg bad" style={{ marginTop: 8 }}><b>Managers not recognised:</b> {report.unclear.join(' · ')}. Use the full name or Staff ID.</div>}
        </details>}
      </form>
      {notInHeadcount.length > 0 && <form className="card" action={markLeft} id="not-in-headcount">
        <h2>Not in the headcount ({notInHeadcount.length})</h2>
        <p className="sub">These active staff are in the portal (mostly from the old HR portal) but not in HR’s last headcount upload. Untick anyone who still works at NETOP, then mark the rest as left. They will not get an appraisal form; their past results are kept, and HR can make them active again in Staff records.</p>
        <div className="tw"><table className="t"><thead><tr><th style={{ width: 40 }}><input type="checkbox" data-tickall="left" defaultChecked aria-label="Tick all" /></th><th>Name</th><th>Staff ID</th><th>Region</th><th>Last year-end</th></tr></thead>
          <tbody>{notInHeadcount.map((p) => <tr key={p.id}><td><input type="checkbox" name="left" value={p.id} defaultChecked data-tick="left" aria-label={`${p.name} has left`} /></td><td><b>{p.name}</b></td><td>{p.staff_id}</td><td>{p.region}</td><td>{p.last_year || '—'}</td></tr>)}</tbody></table></div>
        <div className="actions" style={{ marginTop: 10 }}><button className="btn" type="submit">Mark ticked staff as left</button></div>
        <TickAll />
      </form>}

      <section className="card" id="routes">
        <h2>Routing rules</h2>
        <p className="sub">Use a rule when the headcount report does not show the right team lead or reviewer. Example: everyone whose job title contains “Repairs” is rated first by the repairs team lead, then reviewed by the Head of Operations. Rules run again after every headcount upload. The person named in a rule keeps their own route.</p>
        {st.routeRules.length > 0 && <div className="tw"><table className="t">
          <thead><tr><th>Job title contains</th><th>Where</th><th>Rates first</th><th>Agrees</th><th>Second review</th><th></th></tr></thead>
          <tbody>{st.routeRules.map((r) => <tr key={r.id}><td><b>{r.title}</b></td><td>{r.region === 'lagos' ? 'Lagos only' : r.region === 'outside' ? 'Outside Lagos' : 'Everywhere'}</td>
            <td>{nameOf(r.first)}</td><td>{nameOf(r.co)}</td><td>{nameOf(r.second)}</td>
            <td><form action={deleteRouteRule}><input type="hidden" name="id" value={r.id} /><button className="btn o sm" type="submit">Remove</button></form></td></tr>)}</tbody></table></div>}
        <form action={addRouteRule} className="grid g3" style={{ marginTop: 12 }}>
          <label className="f">Job title contains<input name="title" placeholder="e.g. Repairs, Driver, Front Desk" /></label>
          <label className="f">Where<select name="region" defaultValue="any"><option value="any">Everywhere</option><option value="lagos">Lagos only</option><option value="outside">Outside Lagos</option></select></label>
          <label className="f">Rates first<select name="first" defaultValue=""><option value="">— keep from headcount —</option>{allStaff.map((m) => <option key={m.id} value={m.id}>{m.name}{m.job_title ? ` · ${m.job_title}` : ''}</option>)}</select></label>
          <label className="f">Agrees (joint review)<select name="co" defaultValue=""><option value="">— none / keep —</option>{allStaff.map((m) => <option key={m.id} value={m.id}>{m.name}{m.job_title ? ` · ${m.job_title}` : ''}</option>)}</select></label>
          <label className="f">Second review<select name="second" defaultValue=""><option value="">— keep from headcount —</option>{allStaff.map((m) => <option key={m.id} value={m.id}>{m.name}{m.job_title ? ` · ${m.job_title}` : ''}</option>)}</select></label>
          <div className="actions" style={{ alignSelf: 'end' }}><button className="btn" type="submit">Add rule</button></div>
        </form>
      </section>

      <form className="card" action={saveApprovals} id="approvals">
        <h2>Approvals and joint reviews</h2>
        <p className="sub">When every form in an appraisal is finished, the HR Manager signs off the whole exercise, then the Executive Director, then the Managing Director. The ED and MD log in with their own Staff ID and name, and see a “Sign-off” menu.</p>
        <div className="grid g2">
          <label className="f">Executive Director (signs after HR)<select name="edStaff" defaultValue={st.edStaff ?? ''}>
            <option value="">— not set —</option>{managers.map((m) => <option key={m.id} value={m.id}>{m.name}{m.job_title ? ` · ${m.job_title}` : ''}</option>)}</select></label>
          <label className="f">Managing Director (signs last)<select name="mdStaff" defaultValue={st.mdStaff ?? ''}>
            <option value="">— not set —</option>{managers.map((m) => <option key={m.id} value={m.id}>{m.name}{m.job_title ? ` · ${m.job_title}` : ''}</option>)}</select></label>
          <label className="f">Head of Support (joint reviewer for FSO appraisals)<select name="headOfSupport" defaultValue={st.headOfSupport ?? ''}>
            <option value="">— not set —</option>{managers.map((m) => <option key={m.id} value={m.id}>{m.name}{m.job_title ? ` · ${m.job_title}` : ''}</option>)}</select></label>
          <label className="f">Lagos FSO team lead (rates Lagos FSOs first)<select name="lagosFsoLead" defaultValue={st.lagosFsoLead ?? ''}>
            <option value="">— not set —</option>{allStaff.map((m) => <option key={m.id} value={m.id}>{m.name}{m.job_title ? ` · ${m.job_title}` : ''}</option>)}</select></label>
          <label className="f">Head of Operations (HOO)<select name="headOfOps" defaultValue={st.headOfOps ?? ''}>
            <option value="">— not set —</option>{allStaff.map((m) => <option key={m.id} value={m.id}>{m.name}{m.job_title ? ` · ${m.job_title}` : ''}</option>)}</select></label>
          <label className="f">HR Manager (as staff; rates front desk)<select name="hrManagerStaff" defaultValue={st.hrManagerStaff ?? ''}>
            <option value="">— not set —</option>{allStaff.map((m) => <option key={m.id} value={m.id}>{m.name}{m.job_title ? ` · ${m.job_title}` : ''}</option>)}</select></label>
          <label className="f">Head of Business Development (rates BDMs)<select name="headOfBD" defaultValue={st.headOfBD ?? ''}>
            <option value="">— not set —</option>{allStaff.map((m) => <option key={m.id} value={m.id}>{m.name}{m.job_title ? ` · ${m.job_title}` : ''}</option>)}</select></label>
          <label className="f">Head of Finance (rates everyone in finance)<select name="headOfFinance" defaultValue={st.headOfFinance ?? ''}>
            <option value="">— not set —</option>{allStaff.map((m) => <option key={m.id} value={m.id}>{m.name}{m.job_title ? ` · ${m.job_title}` : ''}</option>)}</select></label>
          <label className="f">Repairs team lead<select name="repairsLead" defaultValue={st.repairsLead ?? ''}>
            <option value="">— not set —</option>{allStaff.map((m) => <option key={m.id} value={m.id}>{m.name}{m.job_title ? ` · ${m.job_title}` : ''}</option>)}</select></label>
        </div>
        <p className="small muted" style={{ marginTop: 10 }}>Saving sets the routes for all {fsoCount} Field Support staff, and they are set again after every headcount upload:<br />
          Upcountry FSOs: regional manager → Head of Support agrees → Head of Operations.<br />
          Lagos FSOs: Lagos FSO team lead → Head of Support agrees → Head of Operations.<br />
          Support officers and the Lagos FSO team lead: Head of Support → Head of Operations.<br />
          Repairs officers: repairs team lead → HOO. Call centre and configuration officers: their team lead → HOO.<br />
          Team leads (call centre, configuration, repairs) and the Head of Support: HOO. Drivers and admin officers: HOO.<br />
          Lagos front desk: HR Manager. Upcountry front desk: regional manager → HR Manager.<br />
          Finance staff: Head of Finance. BDMs and BDOs: Head of Business Development. Managers and heads: Executive Director.<br />
          Where one person rates, they do both steps (team lead and line manager).</p>
        <div className="actions" style={{ marginTop: 12 }}><button className="btn" type="submit">Save approvals</button></div>
      </form>

      <form className="card" action={saveRules}>
        <h2>4. Rating bands and automatic appraisals</h2>
        <p className="sub">The overall score (KPIs out of 70 + competencies out of 30) is turned into a rating with these bands. They match HR’s 2026 results; change them if HR’s policy differs.</p>
        <div className="grid g4">
          <label className="f">A* (Exceptional) from %<input type="number" step="0.01" name="band_astar" defaultValue={st.bands['A*'] * 100} /></label>
          <label className="f">A (Exceed Expectations) from %<input type="number" step="0.01" name="band_a" defaultValue={st.bands.A * 100} /></label>
          <label className="f">B (Meets Expectation) from %<input type="number" step="0.01" name="band_b" defaultValue={st.bands.B * 100} /></label>
          <label className="f">C (Needs Improvement) from %<input type="number" step="0.01" name="band_c" defaultValue={st.bands.C * 100} /></label>
        </div>
        <p className="small muted">Below the C band = D (Unsatisfactory).</p>
        <label className="check" style={{ marginTop: 10 }}><input type="checkbox" name="autoCreate" defaultChecked={st.autoCreate} /> Create the mid-year and year-end appraisals automatically (HR is emailed 7 days before to check the staff list)</label>
        <div className="grid g4" style={{ marginTop: 10 }}>
          <label className="f">Mid-year opens on (MM-DD)<input name="midStart" defaultValue={st.midStart} pattern="\d{2}-\d{2}" /></label>
          <label className="f">Year-end opens on (MM-DD)<input name="yearEndStart" defaultValue={st.yearEndStart} pattern="\d{2}-\d{2}" /></label>
        </div>
        <div className="actions" style={{ marginTop: 12 }}><button className="btn o" type="submit">Save</button></div>
      </form>

      <section className="card">
        <h2>5. Change the access codes</h2>
        <p className="sub">The HR Manager code has full access. The Director code is view-only. At least 12 characters (for example four random words). Write it down: it cannot be recovered.</p>
        {(['hr_manager', 'director'] as const).map((role) => <form key={role} action={changeCode} className="actions" style={{ marginTop: 8 }}>
          <input type="hidden" name="role" value={role} /><b style={{ width: 120 }}>{role === 'hr_manager' ? 'HR Manager' : 'Director'}</b>
          <input type="password" name="pw1" placeholder="New access code" required minLength={12} /><input type="password" name="pw2" placeholder="Repeat access code" required minLength={12} />
          <button className="btn" type="submit">Save</button></form>)}
      </section>
    </Shell>
  );
}
