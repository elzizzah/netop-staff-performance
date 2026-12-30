'use server';
import { mergeStaff, ignoreDuplicate } from '@/lib/duplicates';
import { applySupportRule, applyAllRoutes, applyRouteRules } from '@/lib/support-rule';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { q, one } from '@/lib/db';
import { requireHR, audit, setCode } from '@/lib/auth';
import { setSetting, getSettings, RouteRule } from '@/lib/data';
import { openCycle, closeCycle } from '@/lib/workflow';
import { setBudget } from '@/lib/mail';
import { formProblems, problemText, parseRoleForm, upsertForm } from '@/lib/forms';
import { parseWorkbook, importYear, parseIdLog, importIdLog, confirmIdMatch, importLegacyDb, parseDirectory, importDirectory } from '@/lib/imports';
import { normId } from '@/lib/util';
import { REGIONS } from '@/lib/rules';

const go = (path: string, ok?: string, err?: string): never => {
  const [base, hash] = path.split('#');
  const msg = ok ? `ok=${encodeURIComponent(ok)}` : err ? `err=${encodeURIComponent(err)}` : '';
  return redirect(base + (msg ? `${base.includes('?') ? '&' : '?'}${msg}` : '') + (hash ? `#${hash}` : ''));
};
const str = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim();
const int = (fd: FormData, k: string) => { const n = Number(fd.get(k)); return Number.isFinite(n) && fd.get(k) !== '' && fd.get(k) !== null ? n : null; };
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

function checkDates(d: Record<string, string>) {
  const order = ['opens_on', 'self_due', 'first_due', 'second_due', 'closes_on'];
  if (!order.every((k) => isDate(d[k]))) return 'Please fill in every date.';
  for (let i = 1; i < order.length; i++) if (d[order[i]] < d[order[i - 1]]) return 'Dates must be in order: opens → self-assessment → first-line → second-line → closes.';
  return null;
}

// ---------- appraisals ----------
export async function createCycle(fd: FormData) {
  await requireHR();
  const kind = str(fd, 'kind') === 'year_end' ? 'year_end' : 'mid';
  const year = int(fd, 'year') || new Date().getFullYear();
  const d = Object.fromEntries(['opens_on', 'self_due', 'first_due', 'second_due', 'closes_on'].map((k) => [k, str(fd, k)]));
  const err = checkDates(d);
  if (err) go('/hr/cycles', undefined, err);
  const hours = Math.min(168, Math.max(12, int(fd, 'response_hours') || 48));
  const exists = await one('SELECT id FROM cycles WHERE kind=$1 AND year=$2', [kind, year]);
  if (exists) go(`/hr/cycles/${exists.id}`, undefined, 'That appraisal already exists.');
  const c = await one<{ id: number }>(
    `INSERT INTO cycles(name,kind,year,opens_on,self_due,first_due,second_due,closes_on,response_hours) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [`${kind === 'mid' ? 'Mid-year' : 'Year-end'} ${year}`, kind, year, d.opens_on, d.self_due, d.first_due, d.second_due, d.closes_on, hours]);
  await audit('hr_manager', 'appraisal_created', `${kind} ${year}`);
  go(`/hr/cycles/${c!.id}`, 'Draft saved. Now confirm the staff list, then publish.');
}
export async function updateCycleDates(fd: FormData) {
  await requireHR();
  const id = int(fd, 'id');
  const d = Object.fromEntries(['opens_on', 'self_due', 'first_due', 'second_due', 'closes_on'].map((k) => [k, str(fd, k)]));
  const err = checkDates(d);
  if (err) go(`/hr/cycles/${id}`, undefined, err);
  const hours = Math.min(168, Math.max(12, int(fd, 'response_hours') || 48));
  await q("UPDATE cycles SET opens_on=$2, self_due=$3, first_due=$4, second_due=$5, closes_on=$6, response_hours=$7 WHERE id=$1 AND status<>'closed'",
    [id, d.opens_on, d.self_due, d.first_due, d.second_due, d.closes_on, hours]);
  await audit('hr_manager', 'appraisal_dates', `${id}: ${Object.values(d).join(' / ')}`);
  go(`/hr/cycles/${id}`, 'Dates saved.');
}
export async function publishCycle(fd: FormData) {
  await requireHR();
  const id = int(fd, 'id');
  const problem = problemText(await formProblems());
  if (problem) go('/hr/templates?tab=who', undefined, problem);
  await q("UPDATE cycles SET status='scheduled' WHERE id=$1 AND status='draft'", [id]);
  await audit('hr_manager', 'appraisal_published', String(id));
  go(`/hr/cycles/${id}`, 'Published. The system will open the forms on the opening day and handle every email and reminder.');
}
export async function openNow(fd: FormData) {
  await requireHR();
  const id = int(fd, 'id')!;
  const problem = problemText(await formProblems());
  if (problem) go('/hr/templates?tab=who', undefined, problem);
  setBudget(8_000); // the first invitations go now; the scheduler sends the rest within minutes
  const n = await openCycle(id);
  await audit('hr_manager', 'appraisal_opened_now', String(id));
  go(`/hr/cycles/${id}`, `Opened: ${n} forms created. Invitation emails are going out now (large lists finish over the next scheduler runs).`);
}
export async function closeNow(fd: FormData) {
  await requireHR();
  const id = int(fd, 'id')!;
  await closeCycle(id);
  await audit('hr_manager', 'appraisal_closed_now', String(id));
  go(`/hr/cycles/${id}`, 'Closed.');
}
export async function deleteDraft(fd: FormData) {
  await requireHR();
  await q("DELETE FROM cycles WHERE id=$1 AND status='draft'", [int(fd, 'id')]);
  go('/hr/cycles', 'Draft deleted.');
}
export async function reopenAppraisal(fd: FormData) {
  await requireHR();
  const id = int(fd, 'id');
  await q("UPDATE appraisals SET state='first', final_at=NULL, confirm1=NULL, confirm2=NULL, confirm1_due=NULL, confirm2_due=NULL WHERE id=$1", [id]);
  await audit('hr_manager', 'appraisal_reopened', String(id));
  go(`/hr/cycles/${int(fd, 'cycle')}`, 'Reopened at the first-line rating step.');
}

// ---------- staff ----------
export async function setStaffActive(fd: FormData) {
  await requireHR();
  const id = int(fd, 'id'); const active = str(fd, 'active') === '1';
  await q('UPDATE staff SET active=$2 WHERE id=$1', [id, active]);
  await audit('hr_manager', active ? 'staff_reactivated' : 'staff_marked_left', String(id));
  revalidatePath('/hr');
  go(str(fd, 'back') || '/hr/staff', active ? 'Marked as active.' : 'Marked as left.');
}
export async function saveStaff(fd: FormData) {
  await requireHR();
  const id = int(fd, 'id');
  const name = str(fd, 'name').replace(/\s+/g, ' ');
  const region = str(fd, 'region');
  const sid = normId(str(fd, 'staff_id'));
  if (!name || !(REGIONS as readonly string[]).includes(region)) go(id ? `/hr/staff/${id}` : '/hr/staff/new', undefined, 'Please enter the full name and choose a region.');
  const ref = (k: string) => { const v = int(fd, k); return v && v !== id ? v : null; };
  const vals = [name, region, str(fd, 'unit') || null, str(fd, 'job_title') || null, str(fd, 'email').toLowerCase() || null, str(fd, 'joined') || null,
    ref('first_line_id'), ref('second_line_id'), int(fd, 'template_id'), fd.get('active') === 'on'];
  if (id) {
    const old = await one<{ staff_id: string }>('SELECT staff_id FROM staff WHERE id=$1', [id]);
    let newSid = old!.staff_id;
    if (sid && sid !== old!.staff_id) {
      const taken = await one('SELECT 1 FROM staff WHERE staff_id=$1 AND id<>$2 UNION SELECT 1 FROM staff_ids WHERE sid=$1 AND staff_pk<>$2', [sid, id]);
      if (taken) go(`/hr/staff/${id}`, undefined, `Staff ID ${sid} already belongs to someone else.`);
      newSid = sid;
    }
    const confirmGuess = fd.get('confirm_guess') === 'on';
    await q('UPDATE staff SET co_reviewer_id=$2, dotted_line_id=$3, director_id=$4 WHERE id=$1', [id, ref('co_reviewer_id'), ref('dotted_line_id'), ref('director_id')]);
    await q(`UPDATE staff SET name=$2, region=$3, unit=$4, job_title=$5, email=$6, joined=$7, first_line_id=$8, second_line_id=$9, template_id=$10, active=$11,
             staff_id=$12, provisional=CASE WHEN $12 LIKE 'NET-%' THEN provisional ELSE FALSE END, id_guess=CASE WHEN $13 AND id_guess=1 THEN 0 ELSE id_guess END WHERE id=$1`,
      [id, ...vals, newSid, confirmGuess]);
    await audit('hr_manager', 'staff_edit', `${old!.staff_id} -> ${newSid}; details updated`);
    go(`/hr/staff/${id}`, 'Saved.');
  } else {
    if (!sid) go('/hr/staff/new', undefined, 'Please enter the Staff ID.');
    if (await one('SELECT 1 FROM staff WHERE staff_id=$1 UNION SELECT 1 FROM staff_ids WHERE sid=$1', [sid])) go('/hr/staff/new', undefined, `Staff ID ${sid} is already used.`);
    const r = await one<{ id: number }>(`INSERT INTO staff(name,region,unit,job_title,email,joined,first_line_id,second_line_id,template_id,active,staff_id,provisional)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,FALSE) RETURNING id`, [...vals, sid]);
    await q('UPDATE staff SET co_reviewer_id=$2, dotted_line_id=$3, director_id=$4 WHERE id=$1', [r!.id, int(fd, 'co_reviewer_id'), int(fd, 'dotted_line_id'), int(fd, 'director_id')]);
    await audit('hr_manager', 'staff_added', `${sid} ${name}`);
    go(`/hr/staff/${r!.id}`, 'Employee added.');
  }
}

// ---------- uploads ----------
async function fileBuf(fd: FormData, k = 'file') {
  const f = fd.get(k);
  if (!(f instanceof File) || !f.size) return null;
  if (f.size > 10 * 1024 * 1024) return null;
  return { buf: Buffer.from(await f.arrayBuffer()), name: f.name };
}
export async function uploadWorkbook(fd: FormData) {
  await requireHR();
  const y = int(fd, 'year'); const f = await fileBuf(fd);
  if (!y || y < 2000 || y > 2100 || !f) go('/hr/manage', undefined, 'Enter the year and choose the workbook.');
  let parsed;
  try { parsed = parseWorkbook(f!.buf); } catch { go('/hr/manage', undefined, 'That file could not be read. Please upload the .xlsx appraisal workbook.'); }
  if (!parsed!.records.length) go('/hr/manage', undefined, 'No staff rows found. Check the workbook layout (sheets: Back-End Staff, Field Service Officers, Agency Banking).');
  const r = await importYear(y!, parsed!.records, parsed!.clist);
  await audit('hr_manager', 'year_upload', `${y}: ${r.upd} updated, ${r.created} new, ${parsed!.clist.length} on confirmation list`);
  go('/hr/manage', `${y} loaded: ${r.upd} existing staff updated, ${r.created} new staff added (new staff get a provisional Staff ID). ${parsed!.clist.length} names on the confirmation list read${r.unmatched.length ? ` (could not match: ${r.unmatched.join(', ')})` : ''}.`);
}
export async function uploadIdLog(fd: FormData) {
  await requireHR();
  const f = await fileBuf(fd);
  let rows = null;
  try { rows = f ? parseIdLog(f.buf, f.name) : null; } catch { rows = null; }
  if (!rows || !rows.length) go('/hr/manage', undefined, 'Could not read the ID card list. It needs a "Staff ID" column and a "Name" column.');
  const r = await importIdLog(rows!);
  await audit('hr_manager', 'ids_import', `${r.rows} ID rows; ${r.exact} exact, ${r.partial} partial, ${r.multi} multi, ${r.guess} guesses; ${r.toReview} to review`);
  go('/hr/manage', `ID card list read (${r.rows} rows): ${r.exact} exact, ${r.partial} partial, ${r.multi} with two cards, ${r.guess} best guesses (please confirm). ${r.toReview} still to review.`);
}
export async function confirmIds(fd: FormData) {
  await requireHR();
  let n = 0;
  for (const [k, v] of fd.entries()) {
    const m = /^pick_(\d+)$/.exec(k);
    if (!m) continue;
    const typed = normId(String(fd.get(`type_${m[1]}`) || ''));
    const sid = typed || String(v);
    if (sid && sid !== 'none' && (await confirmIdMatch(Number(m[1]), sid))) n++;
  }
  await audit('hr_manager', 'ids_confirmed', `${n} confirmed`);
  go('/hr/manage', `${n} Staff ID(s) confirmed.`);
}
export async function uploadLegacy(fd: FormData) {
  await requireHR();
  const f = await fileBuf(fd);
  if (!f) go('/hr/manage', undefined, 'Choose the appraisal.db file from the old portal (portal\\data\\appraisal.db).');
  try {
    const r = await importLegacyDb(f!.buf);
    await audit('hr_manager', 'legacy_import', `${r.staff} staff, ${r.results} results`);
    go('/hr/manage', `Imported from the old portal: ${r.staff} staff and ${r.results} yearly results.`);
  } catch (e: any) {
    if (e?.digest?.startsWith?.('NEXT_REDIRECT')) throw e;
    console.error('legacy import failed', e);
    const bad = /file is not a database|malformed|no such table/i.test(String(e?.message));
    go('/hr/manage', undefined, bad ? 'That file could not be read as the old portal database. Choose portal\\data\\appraisal.db.' : `Import failed: ${String(e?.message || e).slice(0, 160)}`);
  }
}
export async function uploadDirectory(fd: FormData) {
  await requireHR();
  const f = await fileBuf(fd);
  let rows: ReturnType<typeof parseDirectory> = [];
  try { rows = f ? parseDirectory(f.buf) : []; } catch { rows = []; }
  if (!rows.length) go('/hr/manage', undefined, 'No rows found. The sheet needs a "Staff ID" or "Employee Name" column (the pre-filled list or HR\'s headcount report).');
  const r = await importDirectory(rows, { addMissing: fd.get('add_missing') === 'on' });
  await applyAllRoutes(); // keep the FSO routes and HR's routing rules after the headcount resets team leads
  // the full report is kept for the Manage page (too long for a message)
  await q("INSERT INTO settings(key,value) VALUES('directory_report',$1) ON CONFLICT (key) DO UPDATE SET value=excluded.value",
    [JSON.stringify({ at: new Date().toISOString(), ...r })]);
  await audit('hr_manager', 'directory_import', `${r.updated} updated, ${r.added} added, ${r.missing.length} not found`);
  go('/hr/manage', `${r.updated} staff updated${r.added ? `, ${r.added} added with a provisional Staff ID` : ''}. See the import report below for anything to check.`);
}

// ---------- settings ----------
export async function changeCode(fd: FormData) {
  await requireHR();
  const role = str(fd, 'role') === 'director' ? 'director' : 'hr_manager';
  const a = String(fd.get('pw1') || ''), b = String(fd.get('pw2') || '');
  if (a !== b || a.length < 12) go('/hr/manage', undefined, 'Access codes must match and be at least 12 characters.');
  await setCode(role, a);
  await audit('hr_manager', 'code_changed', role);
  go('/hr/manage', `${role === 'director' ? 'Director' : 'HR Manager'} access code changed.`);
}
export async function saveRules(fd: FormData) {
  await requireHR();
  const b = (k: string) => Number(fd.get(k)) / 100;
  const bands = { 'A*': b('band_astar'), A: b('band_a'), B: b('band_b'), C: b('band_c') };
  if (!(bands['A*'] > bands.A && bands.A > bands.B && bands.B > bands.C && bands.C > 0)) go('/hr/manage', undefined, 'Rating bands must go down from A* to C.');
  await setSetting('bands', bands);
  await setSetting('autoCreate', fd.get('autoCreate') === 'on');
  const md = (k: string, d: string) => (/^\d{2}-\d{2}$/.test(str(fd, k)) ? str(fd, k) : d);
  await setSetting('midStart', md('midStart', '04-24'));
  await setSetting('yearEndStart', md('yearEndStart', '11-20'));
  await audit('hr_manager', 'rules_changed', JSON.stringify(bands));
  go('/hr/manage', 'Saved.');
}
export async function saveReminderPolicy(fd: FormData) {
  await requireHR();
  await setSetting('gentleEveryDays', Math.min(14, Math.max(1, int(fd, 'gentleEveryDays') || 3)));
  await setSetting('dailyLastDays', Math.min(7, Math.max(1, int(fd, 'dailyLastDays') || 3)));
  await setSetting('skipWeekends', fd.get('skipWeekends') === 'on');
  await setSetting('weeklyHrSummary', fd.get('weeklyHrSummary') === 'on');
  await audit('hr_manager', 'reminder_policy', '');
  go('/hr/emails', 'Reminder settings saved.');
}

// ---------- templates ----------
export async function saveTemplate(fd: FormData) {
  await requireHR();
  const id = int(fd, 'id')!;
  await q('UPDATE templates SET name=$2, unit=$3 WHERE id=$1', [id, str(fd, 'name') || 'Form', str(fd, 'unit') || null]);
  const blocked: string[] = [];
  for (const [k, v] of fd.entries()) {
    let m = /^text_(\d+)$/.exec(k);
    if (m) await q('UPDATE template_items SET text=$2 WHERE id=$1 AND template_id=$3', [Number(m[1]), String(v).trim(), id]);
    m = /^grp_(\d+)$/.exec(k);
    if (m) await q('UPDATE template_items SET grp=$2 WHERE id=$1 AND template_id=$3', [Number(m[1]), String(v).trim(), id]);
    m = /^w_(\d+)$/.exec(k);
    if (m) await q('UPDATE template_items SET weight=$2 WHERE id=$1 AND template_id=$3', [Number(m[1]), Math.max(0, Number(v) || 0), id]);
  }
  // remove ticked KPIs (not those already used in an appraisal)
  for (const [k] of fd.entries()) {
    const m = /^del_(\d+)$/.exec(k);
    if (!m) continue;
    const item = Number(m[1]);
    if (await one('SELECT 1 FROM responses WHERE item_id=$1 LIMIT 1', [item])) { blocked.push(String(item)); continue; }
    await q("DELETE FROM template_items WHERE id=$1 AND template_id=$2 AND section='A'", [item, id]);
  }
  // add new KPI rows that have a measure typed in
  let added = 0;
  const max = await one<{ m: number }>("SELECT COALESCE(MAX(ord),0)::int AS m FROM template_items WHERE template_id=$1 AND section='A'", [id]);
  for (let n = 0; n < 10; n++) {
    const text = str(fd, `new_text_${n}`);
    if (!text) continue;
    await q(`UPDATE template_items SET ord=ord+1 WHERE template_id=$1 AND section='B'`, [id]); // keep KPIs before behaviours
    await q("INSERT INTO template_items(template_id,section,grp,text,weight,ord) VALUES($1,'A',$2,$3,$4,$5)",
      [id, str(fd, `new_grp_${n}`) || 'Objective', text, Math.max(0, Number(fd.get(`new_w_${n}`)) || 0), (max?.m || 0) + 1 + n]);
    added++;
  }
  await audit('hr_manager', 'template_saved', `${id}${added ? ` +${added} KPI` : ''}`);
  go(`/hr/templates?t=${id}`, `Form saved.${added ? ` ${added} KPI(s) added.` : ''}`, blocked.length ? 'Some KPIs were not removed because they are already used in an appraisal. Set their weight to 0 instead.' : undefined);
}

/** A new form for a job role: blank KPIs (or copied from another form) + the standard NETOP behaviours. */
export async function createForm(fd: FormData) {
  await requireHR();
  const name = str(fd, 'name'); const unit = str(fd, 'unit') || null; const from = int(fd, 'from');
  if (!name) go('/hr/templates?new=1', undefined, 'Please type the job role.');
  if (await one('SELECT 1 FROM templates WHERE active AND lower(name)=lower($1)', [name])) go('/hr/templates?new=1', undefined, `A form called “${name}” already exists.`);
  const t = (await one<{ id: number }>('INSERT INTO templates(name, unit) VALUES($1,$2) RETURNING id', [name, unit]))!;
  if (from) await q("INSERT INTO template_items(template_id,section,grp,text,weight,ord) SELECT $2,section,grp,text,weight,ord FROM template_items WHERE template_id=$1 AND section='A'", [from, t.id]);
  // behaviours: the standard list from the most used form
  const src = await one<{ id: number }>("SELECT template_id AS id FROM template_items i JOIN templates t ON t.id=i.template_id WHERE t.active AND i.section='B' AND t.id<>$1 GROUP BY template_id ORDER BY COUNT(*) DESC, template_id LIMIT 1", [t.id]);
  if (src) await q("INSERT INTO template_items(template_id,section,grp,text,weight,ord) SELECT $2,'B',grp,text,0,ord+1000 FROM template_items WHERE template_id=$1 AND section='B'", [src.id, t.id]);
  await audit('hr_manager', 'form_created', name);
  go(`/hr/templates?t=${t.id}`, from ? 'Form created from a copy. Change the KPIs as needed.' : 'Form created. Now add its KPIs below.');
}

/** Hides a form. Appraisals that used it keep it for history. */
export async function removeForm(fd: FormData) {
  await requireHR();
  const id = int(fd, 'id')!;
  const t = await one<{ name: string }>('SELECT name FROM templates WHERE id=$1', [id]);
  await q('UPDATE templates SET active=FALSE WHERE id=$1', [id]);
  await q('UPDATE staff SET template_id=NULL WHERE template_id=$1', [id]);
  await q("DELETE FROM settings WHERE key='default_template' AND value=$1", [String(id)]);
  await audit('hr_manager', 'form_removed', t?.name || String(id));
  go('/hr/templates', `“${t?.name}” removed. Staff who used it now get the form for their job title.`);
}
export async function addTemplateItem(fd: FormData) {
  await requireHR();
  const id = int(fd, 'id'); const section = str(fd, 'section') === 'B' ? 'B' : 'A';
  const max = await one<{ m: number }>('SELECT COALESCE(MAX(ord),0)::int AS m FROM template_items WHERE template_id=$1', [id]);
  await q('INSERT INTO template_items(template_id,section,grp,text,weight,ord) VALUES($1,$2,$3,$4,$5,$6)',
    [id, section, str(fd, 'grp') || (section === 'A' ? 'New objective' : 'New competency'), str(fd, 'text') || 'New item', Number(fd.get('weight')) || 0, (max?.m || 0) + 1]);
  go(`/hr/templates?t=${id}`, 'Item added.');
}
export async function removeTemplateItem(fd: FormData) {
  await requireHR();
  const id = int(fd, 'id'); const item = int(fd, 'item');
  const used = await one('SELECT 1 FROM responses WHERE item_id=$1 LIMIT 1', [item]);
  if (used) go(`/hr/templates?t=${id}`, undefined, 'This item is already used in an appraisal, so it cannot be removed. Copy the form to make a new version instead.');
  await q('DELETE FROM template_items WHERE id=$1 AND template_id=$2', [item, id]);
  go(`/hr/templates?t=${id}`, 'Item removed.');
}
export async function copyTemplate(fd: FormData) {
  await requireHR();
  const id = int(fd, 'id');
  const t = await one<{ id: number }>("INSERT INTO templates(name,kpi_weight,comp_weight,unit) SELECT name || ' (copy)', kpi_weight, comp_weight, unit FROM templates WHERE id=$1 RETURNING id", [id]);
  await q('INSERT INTO template_items(template_id,section,grp,text,weight,ord) SELECT $2,section,grp,text,weight,ord FROM template_items WHERE template_id=$1', [id, t!.id]);
  go(`/hr/templates?t=${t!.id}`, 'Copy created. Change the job role name and adjust the KPIs.');
}
export async function setDefaultTemplate(fd: FormData) {
  await requireHR();
  const id = int(fd, 'id');
  await q("INSERT INTO settings(key,value) VALUES('default_template',$1) ON CONFLICT (key) DO UPDATE SET value=excluded.value", [String(id)]);
  go(`/hr/templates?t=${id}`, 'This form is now the default for staff without their own form.');
}

// ---------- role forms ----------
/** HR uploads one or more "2026 Appraisal Template (Job role).xlsx" files. Each becomes (or updates) the form for that job role. */
export async function uploadRoleForms(fd: FormData) {
  await requireHR();
  const files = fd.getAll('files').filter((f): f is File => typeof f === 'object' && 'arrayBuffer' in f && f.size > 0);
  if (!files.length) go('/hr/templates', undefined, 'Choose one or more Excel role templates (.xlsx).');
  const done: string[] = []; const issues: string[] = []; const failed: string[] = [];
  for (const f of files.slice(0, 60)) {
    if (!/\.xlsx$/i.test(f.name) || f.size > 5_000_000) { failed.push(f.name); continue; }
    try {
      const form = parseRoleForm(Buffer.from(await f.arrayBuffer()), f.name);
      const r = await upsertForm(form);
      done.push(`${form.name} (${r.how})`);
      for (const n of form.notes) issues.push(`${form.name}: ${n}`);
    } catch (e) { failed.push(`${f.name}: ${(e as Error).message.replace(/^.*?: /, '')}`); }
  }
  await audit('hr_manager', 'role_forms_upload', `${done.length} forms: ${done.join('; ')}`.slice(0, 1000));
  const msg = `${done.length} form(s) loaded: ${done.join(', ')}.${issues.length ? ` Please check — ${issues.join(' · ')}` : ''}`;
  go('/hr/templates', msg, failed.length ? `Could not read: ${failed.join(' · ')}` : undefined);
}

/** Saves the "Who gets which form" table. "Auto" = use the form that matches the job title. */
export async function saveFormAssignments(fd: FormData) {
  await requireHR();
  const valid = new Set((await q<{ id: number }>('SELECT id FROM templates WHERE active')).map((t) => t.id));
  let changed = 0;
  for (const [k, v] of fd.entries()) {
    const m = k.match(/^tpl_(\d+)$/);
    if (!m) continue;
    const id = v === '' ? null : Number(v);
    if (id !== null && !valid.has(id)) continue;
    const r = await q('UPDATE staff SET template_id=$2 WHERE id=$1 AND template_id IS DISTINCT FROM $2 RETURNING id', [Number(m[1]), id]);
    changed += r.length;
  }
  await audit('hr_manager', 'forms_assigned', `${changed} staff`);
  go('/hr/templates?tab=who', `${changed} change(s) saved.`);
}

// ---------- approvals and joint reviews ----------
export async function saveApprovals(fd: FormData) {
  await requireHR();
  await setSetting('edStaff', int(fd, 'edStaff') || null);
  await setSetting('mdStaff', int(fd, 'mdStaff') || null);
  const hs = int(fd, 'headOfSupport');
  await setSetting('headOfSupport', hs || null);
  for (const k of ['lagosFsoLead', 'headOfOps', 'hrManagerStaff', 'headOfBD', 'repairsLead', 'headOfFinance'] as const) await setSetting(k, int(fd, k) || null);
  const r = await applyAllRoutes();
  await audit('hr_manager', 'approvals_saved', `ED ${int(fd, 'edStaff') || '-'}; MD ${int(fd, 'mdStaff') || '-'}; head of support ${hs || '-'}; FSOs: ${r.lagos} Lagos, ${r.upcountry} upcountry`);
  go('/hr/manage', `Saved.${hs ? ` FSO routes set: ${r.lagos} Lagos FSOs (team lead → Head of Support → HOO), ${r.upcountry} upcountry FSOs (regional manager → Head of Support → HOO)${r.moved ? `, of which ${r.moved} moved from the Head of Support to their regional manager` : ''}.` : ''}`);
}

// ---------- routing rules ----------
export async function addRouteRule(fd: FormData) {
  await requireHR();
  const title = str(fd, 'title').slice(0, 80);
  const region = (['any', 'lagos', 'outside'].includes(str(fd, 'region')) ? str(fd, 'region') : 'any') as RouteRule['region'];
  const rule: RouteRule = { id: Math.random().toString(36).slice(2, 10), title, region, first: int(fd, 'first') || null, co: int(fd, 'co') || null, second: int(fd, 'second') || null };
  if (!title) go('/hr/manage#routes', undefined, 'Write the job title the rule is for, e.g. "Repairs".');
  if (!rule.first && !rule.co && !rule.second) go('/hr/manage#routes', undefined, 'Choose at least one person for the rule.');
  const st = await getSettings();
  await setSetting('routeRules', [...(st.routeRules || []), rule]);
  const n = await applyRouteRules();
  await audit('hr_manager', 'route_rule_added', `${title} (${region})`);
  go('/hr/manage#routes', `Rule saved. ${n} staff record(s) now follow your rules.`);
}
export async function deleteRouteRule(fd: FormData) {
  await requireHR();
  const id = str(fd, 'id');
  const st = await getSettings();
  await setSetting('routeRules', (st.routeRules || []).filter((r) => r.id !== id));
  await audit('hr_manager', 'route_rule_deleted', id);
  go('/hr/manage#routes', 'Rule removed. Staff records keep their current managers until the next headcount upload.');
}

// ---------- duplicate staff records ----------
export async function mergeDuplicate(fd: FormData) {
  await requireHR();
  const keep = int(fd, 'keep')!, drop = int(fd, 'drop')!;
  const names = await q<{ id: number; name: string }>('SELECT id, name FROM staff WHERE id IN ($1,$2)', [keep, drop]);
  const err = await mergeStaff(keep, drop);
  if (err) go('/hr/staff#duplicates', undefined, err);
  await audit('hr_manager', 'staff_merged', names.map((n) => n.name).join(' + '));
  go('/hr/staff#duplicates', `Merged: ${names.find((n) => n.id === drop)?.name} → ${names.find((n) => n.id === keep)?.name}.`);
}
export async function notDuplicate(fd: FormData) {
  await requireHR();
  await ignoreDuplicate(int(fd, 'a')!, int(fd, 'b')!);
  go('/hr/staff#duplicates', 'Marked as different people.');
}

/** Staff not in HR's headcount who have left: inactive (kept with their history). */
export async function markLeft(fd: FormData) {
  await requireHR();
  const ids = fd.getAll('left').map(Number).filter(Boolean);
  if (!ids.length) go('/hr/manage#not-in-headcount', undefined, 'Tick at least one person.');
  const done = await q<{ name: string }>('UPDATE staff SET active=FALSE WHERE id = ANY($1::int[]) AND active RETURNING name', [ids]);
  await audit('hr_manager', 'staff_marked_left', done.map((d) => d.name).join(', '));
  go('/hr/manage#not-in-headcount', `${done.length} staff marked as left.`);
}
