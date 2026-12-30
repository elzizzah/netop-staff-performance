// Matching a job title to a role form. Pure functions (no database), so they can be unit-tested.
import { ratio } from './util.ts';

type Tpl = { id: number; name: string };

const ABBR: Record<string, string> = {
  bdm: 'business development manager', bdo: 'business development officer', fse: 'field support engineer',
  fso: 'field support engineer', hr: 'human resources', hrm: 'human resources manager', cx: 'customer experience',
  ict: 'information technology', it: 'information technology', ops: 'operations', mgr: 'manager', tl: 'team lead',
  config: 'configuration', engr: 'engineer', eng: 'engineer', officers: 'officer', centre: 'center',
};
/** "Config & Deployment Officers (Lagos)" → "configuration and deployment officer" */
export function normTitle(s: string | null | undefined) {
  return (s || '')
    .toLowerCase()
    .replace(/2026 appraisal template/g, ' ')
    .replace(/&/g, ' and ')
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => ABBR[w] ?? w)
    .join(' ')
    .split(' ')
    .map((w) => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w))
    .join(' ');
}
const UPCOUNTRY_REGIONS = new Set(['North', 'South-West', 'South-East', 'South-South', 'South-South & South-East']);

// Job titles in HR's headcount that differ from the form names (NETOP 2026). A team lead gets the team-lead form.
const TITLE_FORMS: [RegExp, string, string?][] = [
  [/head agency banking|head of support/, 'Head of Support'],
  [/field support|\bfso\b|\bfse\b/, 'Field Support Engineers'],
  [/support specialist/, 'Support Specialist', 'Support Specialist Team Lead'],
  [/front desk/, 'Front Desk Officer'],
  [/administrative officer|admin officer/, 'Admin Officer'],
  [/call cent(er|re)/, 'Call Center Agents', 'Call Center Team Lead'],
  [/configuration/, 'Configuration & Deployment Officer', 'Configuration & Deployment Team Lead'],
  [/repair/, 'Repairs Engineer', 'Repairs Team Lead'],
  [/headcus|customer experience|merchant acq/, 'Customer Experience and Merchant Acquiring Manager'],
  [/bus.*dev.*manager|\bbdm\b/, 'Business Development Manager'],
  [/automation/, 'Automation Systems Engineer & Project Manager'],
];

/** Best form for a job title. Returns null when nothing is a clear match (HR then picks by hand).
 *  `lead`: the person is a team lead (someone's first-line manager). */
export function matchForm(jobTitle: string | null | undefined, region: string | null | undefined, forms: Tpl[], lead = false) {
  const t = normTitle(jobTitle);
  if (!t) return null;
  const raw = (jobTitle || '').toLowerCase();
  const byName = (name: string) => forms.find((f) => normTitle(f.name.replace(/\s*\((copy|from the 2026 form|20\d\d)\)\s*/gi, ' ')) === normTitle(name));
  for (const [re, form, leadForm] of TITLE_FORMS) {
    if (!re.test(raw)) continue;
    const up = region && UPCOUNTRY_REGIONS.has(region) ? byName(`${form} - UPCOUNTRY`) : undefined;
    const f = (lead && leadForm && byName(leadForm)) || up || byName(form);
    if (f) return { ...f, score: 1 };
  }
  let best: { tpl: Tpl; score: number } | null = null;
  for (const f of forms) {
    const n = normTitle(f.name.replace(/\s*\((copy|from the 2026 form|20\d\d)\)\s*/gi, ' '));
    let s = n === t ? 1 : ratio(n, t);
    // "Automation Systems Engineer" → "Automation Systems Engineer & Project Manager"
    const [short, long] = n.length < t.length ? [n, t] : [t, n];
    if (s < 0.9 && short.split(' ').length >= 3 && long.startsWith(short + ' ')) s = 0.9;
    if (/upcountry/.test(n)) s += region && UPCOUNTRY_REGIONS.has(region) ? 0.12 : -0.12;
    else if (region && UPCOUNTRY_REGIONS.has(region) && forms.some((o) => normTitle(o.name) === `${n} upcountry`)) s -= 0.06;
    if (!best || s > best.score) best = { tpl: f, score: s };
  }
  return best && best.score >= 0.82 ? { ...best.tpl, score: Math.min(1, best.score) } : null;
}

