// Role forms: which appraisal form each staff member gets, and reading HR's Excel role templates.
import { q, one } from './db';
import { matchForm } from './form-match';
export { matchForm, normTitle } from './form-match';
import type { RoleForm } from './role-form-parse';
import roleForms from './role-forms-2026.json';
export { parseRoleForm } from './role-form-parse';

type Tpl = { id: number; name: string };

export type FormChoice = {
  pk: number; staff_id: string; name: string; region: string; unit: string | null; job_title: string | null;
  own: number | null; template_id: number | null; template: string | null; via: 'own' | 'title' | 'default' | 'none' | 'exempt';
};
/** For every active staff member: their own form, else the form matching their job title, else the default form. */
export async function resolveForms(): Promise<FormChoice[]> {
  const forms = await q<Tpl>('SELECT id, name FROM templates WHERE active ORDER BY id');
  const byId = new Map(forms.map((f) => [f.id, f.name]));
  const def = Number((await one<{ value: string }>("SELECT value FROM settings WHERE key='default_template'"))?.value) || null;
  const staff = await q<{ id: number; staff_id: string; name: string; region: string; unit: string | null; job_title: string | null; template_id: number | null }>(
    'SELECT id, staff_id, name, region, unit, job_title, template_id FROM staff WHERE active ORDER BY name');
  // team leads (someone's first-line manager) get the team-lead form; the ED and MD are not appraised here
  const leads = new Set((await q<{ id: number }>('SELECT DISTINCT first_line_id AS id FROM staff WHERE active AND first_line_id IS NOT NULL AND first_line_id <> id')).map((r) => r.id));
  const keys = await q<{ key: string; value: string }>("SELECT key, value FROM settings WHERE key IN ('edStaff','mdStaff')");
  const top = new Set(keys.map((k) => Number(k.value)).filter(Boolean));
  return staff.map((s) => {
    if (top.has(s.id) || /\b(managing|executive) director\b/i.test(s.job_title || ''))
      return { pk: s.id, staff_id: s.staff_id, name: s.name, region: s.region, unit: s.unit, job_title: s.job_title, own: null, template_id: null, template: null, via: 'exempt' as const };
    const own = s.template_id && byId.has(s.template_id) ? s.template_id : null;
    const m = own ? null : matchForm(s.job_title, s.region, forms, leads.has(s.id));
    const id = own ?? m?.id ?? (def && byId.has(def) ? def : null);
    return {
      pk: s.id, staff_id: s.staff_id, name: s.name, region: s.region, unit: s.unit, job_title: s.job_title, own,
      template_id: id, template: id ? byId.get(id)! : null, via: own ? 'own' : m ? 'title' : id ? 'default' : 'none',
    };
  });
}

/** Problems that must be fixed before an appraisal opens: forms in use whose KPI weights are not 100%, and staff with no form. */
export async function formProblems() {
  const choices = await resolveForms();
  const used = [...new Set(choices.map((c) => c.template_id).filter(Boolean))] as number[];
  const bad = used.length
    ? await q<{ id: number; name: string; w: number }>(
        `SELECT t.id, t.name, COALESCE(SUM(i.weight),0)::float AS w FROM templates t LEFT JOIN template_items i ON i.template_id=t.id AND i.section='A'
          WHERE t.id = ANY($1::int[]) GROUP BY t.id, t.name HAVING COALESCE(SUM(i.weight),0) <= 0 ORDER BY t.name`, [used])
    : [];
  const none = choices.filter((c) => c.via === 'none');
  return { bad, none, choices };
}
export function problemText(p: Awaited<ReturnType<typeof formProblems>>) {
  if (p.bad.length) return `These forms have no KPI weights: ${p.bad.map((b) => b.name).join(', ')}. Please add the weights in Appraisal forms first.`;
  if (p.none.length) return `${p.none.length} staff have no appraisal form (no matching job title and no default form). Assign them in Appraisal forms → Who gets which form.`;
  return null;
}

// ---------- adding role forms ----------

/** Adds a form. If a form with the same name exists and is not used in any appraisal yet, it is replaced; otherwise a new version is added. */
export async function upsertForm(f: RoleForm) {
  const same = await one<{ id: number }>('SELECT id FROM templates WHERE lower(name)=lower($1) AND active ORDER BY id DESC LIMIT 1', [f.name]);
  let id: number;
  let how: 'added' | 'replaced' | 'new version';
  if (same && !(await one('SELECT 1 FROM appraisals WHERE template_id=$1 LIMIT 1', [same.id]))) {
    id = same.id; how = 'replaced';
    await q('DELETE FROM template_items WHERE template_id=$1', [id]);
  } else {
    if (same) await q('UPDATE templates SET active=FALSE WHERE id=$1', [same.id]);
    const name = same ? `${f.name} (${new Date().getFullYear()})` : f.name;
    id = (await one<{ id: number }>('INSERT INTO templates(name) VALUES($1) RETURNING id', [name]))!.id;
    if (same) await q('UPDATE staff SET template_id=$2 WHERE template_id=$1', [same.id, id]);
    how = same ? 'new version' : 'added';
  }
  const comp = f.comp.length ? f.comp : (roleForms.comp as RoleForm['comp']);
  const rows: unknown[][] = [...f.kpi.map((k) => ['A', k.grp || 'Objective', k.text, k.w]), ...comp.map((c) => ['B', c.grp, c.text, 0])];
  const values = rows.map((_, i) => `($1,$${i * 5 + 2},$${i * 5 + 3},$${i * 5 + 4},$${i * 5 + 5},$${i * 5 + 6})`).join(',');
  await q(`INSERT INTO template_items(template_id,section,grp,text,weight,ord) VALUES ${values}`, [id, ...rows.flatMap((x, i) => [...x, i])]);
  return { id, how };
}

