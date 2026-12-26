import Link from 'next/link';
import { requireHR } from '@/lib/auth';
import { one } from '@/lib/db';
import { getSettings } from '@/lib/data';
import { idSuggestions } from '@/lib/imports';
import { Shell, Head, Flash } from '@/components/ui';
import { uploadWorkbook, uploadIdLog, confirmIds, uploadLegacy, uploadDirectory, changeCode, saveRules } from '@/app/actions/hr';

export const dynamic = 'force-dynamic';
export const maxDuration = 60; // imports can take a while on the hosted database

export default async function Manage({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string }> }) {
  const s = await requireHR();
  const sp = await searchParams;
  const prov = (await one<{ n: number }>('SELECT COUNT(*)::int AS n FROM staff WHERE provisional AND active'))?.n || 0;
  const sug = prov ? await idSuggestions() : [];
  const st = await getSettings();
  const File = ({ accept }: { accept: string }) => <input type="file" name="file" accept={accept} required style={{ border: '1px dashed #b79bd6', background: 'var(--bg)' }} />;
  return (
    <Shell session={s} active="/hr/manage">
      <Head kicker="Signed in: HR Manager (full access) · not shown to Directors" title="Manage" />
      <Flash ok={sp.ok} err={sp.err} />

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
          <li><b>Download the list</b> — every staff member is already in it with Staff ID, name and region.</li>
          <li>Fill the empty cells: <b>Email, Unit, Job title, managers</b>. Managers can be typed by Staff ID or full name.</li>
          <li><b>Upload it here.</b> Only filled cells are changed, so you can do it in parts.</li>
        </ol>
        <div className="actions"><a className="btn g" href="/api/export/directory">Download the staff list (Excel, pre-filled)</a><File accept=".xlsx,.csv" /><button className="btn" type="submit">Upload staff directory</button></div>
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
