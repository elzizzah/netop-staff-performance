import 'server-only';
// Support unit routing (HR, Dec 2026). Field staff are grouped in 4 regions (South-West, South-East, South-South, North), plus Lagos.
//  - Upcountry FSOs: regional manager (team lead) rates → Head of Support agrees → Head of Operations.
//  - Lagos FSOs: Lagos FSO team lead rates → Head of Support agrees → Head of Operations.
//  - Support officers / specialists, including the Lagos FSO team lead: Head of Support rates → Head of Operations (unchanged).
// An FSO outside Lagos whom the headcount puts under the Head of Support (e.g. Ogun, Oyo) goes to the regional manager of their region.
import { q } from './db';
import { getSettings } from './data';

const FSO = "(job_title ILIKE '%field support%' OR job_title ILIKE '%fso%')";

export async function applySupportRule(): Promise<{ lagos: number; upcountry: number; moved: number }> {
  const { headOfSupport: hs, lagosFsoLead: lead } = await getSettings();
  if (!hs) return { lagos: 0, upcountry: 0, moved: 0 };
  const hq = [hs, lead ?? -1];
  // 1. Upcountry FSOs listed under the Head of Support / Lagos lead → their region's regional manager
  //    (the person who is team lead for most FSOs in that region).
  const rms = await q<{ region: string; rm: number }>(`SELECT DISTINCT ON (region) region, first_line_id AS rm FROM staff
      WHERE active AND ${FSO} AND region <> 'Lagos' AND first_line_id IS NOT NULL AND first_line_id <> ALL($1::int[])
      GROUP BY region, first_line_id ORDER BY region, COUNT(*) DESC`, [hq]);
  let moved = 0;
  for (const { region, rm } of rms) {
    moved += (await q(`UPDATE staff SET first_line_id=$1 WHERE active AND ${FSO} AND region=$2 AND id <> ALL($3::int[])
        AND first_line_id = ANY($3::int[]) RETURNING id`, [rm, region, hq])).length;
  }
  // 2. Lagos FSOs: Lagos team lead rates first, the Head of Support agrees
  let lagos = 0;
  if (lead && lead !== hs) {
    lagos = (await q(`UPDATE staff SET first_line_id=$2, co_reviewer_id=$1
        WHERE active AND id NOT IN ($1,$2) AND ${FSO} AND region='Lagos' AND first_line_id IN ($1,$2) RETURNING id`, [hs, lead])).length;
  }
  // 3. Every other FSO: the Head of Support agrees after the team lead
  const upcountry = (await q(`UPDATE staff SET co_reviewer_id=$1
      WHERE active AND id<>$1 AND ${FSO} AND first_line_id IS NOT NULL AND first_line_id <> ALL($2::int[]) RETURNING id`, [hs, hq])).length;
  return { lagos, upcountry, moved };
}

/** HR's own routing rules (Manage → Routing rules), applied in order after the Support rule.
 *  The person named in a rule is never routed to themselves (a team lead keeps the headcount route). */
export async function applyRouteRules(): Promise<number> {
  const { routeRules } = await getSettings();
  let n = 0;
  for (const r of routeRules || []) {
    const t = (r.title || '').trim();
    if (!t || (!r.first && !r.co && !r.second)) continue;
    const reg = r.region === 'lagos' ? "AND region='Lagos'" : r.region === 'outside' ? "AND region<>'Lagos'" : '';
    const people = [r.first, r.co, r.second].filter((x): x is number => !!x);
    n += (await q(`UPDATE staff SET
        first_line_id = COALESCE($2, first_line_id),
        co_reviewer_id = CASE WHEN $3::int IS NULL THEN co_reviewer_id ELSE $3 END,
        second_line_id = COALESCE($4, second_line_id)
      WHERE active AND job_title ILIKE $1 ${reg} AND id <> ALL($5::int[]) RETURNING id`,
      [`%${t.replace(/[%_]/g, '')}%`, r.first, r.co, r.second, people])).length;
  }
  return n;
}

/** NETOP's structure (HR, Dec 2026), from the key people chosen in Manage → Approvals. Where only one person rates,
 *  they do both steps (team lead and line manager). Later lines override earlier ones. */
export async function applyStructure(): Promise<number> {
  const st = await getSettings();
  const { headOfOps: hoo, hrManagerStaff: hrm, headOfBD: bd, edStaff: ed, mdStaff: md, headOfSupport: hs, lagosFsoLead: lead, repairsLead: rep, headOfFinance: fin } = st;
  const top = [ed ?? -1, md ?? -1];
  let n = 0;
  /** Route matching staff. `where` uses $1, $2… for args. first: a person or 'keep'; second: a person, 'same' (= first) or 'keep'. */
  const set = async (where: string, args: unknown[], first: number | 'keep', second: number | 'same' | 'keep', extra = '') => {
    const p = [...args];
    const add = (v: unknown, cast: string) => { p.push(v); return `$${p.length}::${cast}`; };
    const f = first === 'keep' ? 'first_line_id' : add(first, 'int');
    const sc = second === 'keep' ? 'second_line_id' : second === 'same' ? f : add(second, 'int');
    const tops = add(top, 'int[]');
    n += (await q(`UPDATE staff SET first_line_id=${f}, second_line_id=${sc}${extra} WHERE active AND id <> ALL(${tops}) AND (${where}) RETURNING id`, p)).length;
  };
  // managers and heads → ED at both steps
  if (ed) await set(`job_title ~* '(manager|head|chief|director)' AND job_title !~* 'bus.*dev'`, [], ed, 'same');
  // BDMs / regional managers → Head of BD at both steps
  // BDMs / regional managers and BDOs → Head of BD at both steps
  if (bd) await set(`job_title ~* 'bus.*dev' AND id <> $1`, [bd], bd, 'same');
  // team leads (call centre, configuration, repairs, Head of Support) → HOO at both steps
  if (hoo) await set(`id <> $1 AND (id IN ($2,$3) OR (job_title ~* '(call cent|configuration)' AND id IN (SELECT first_line_id FROM staff WHERE active AND first_line_id IS NOT NULL)))`,
    [hoo, hs ?? -1, rep ?? -1], hoo, 'same', ', co_reviewer_id=NULL');
  if (hoo) {
    // officers: repairs → repairs lead then HOO; configuration and call centre → their team lead then HOO
    if (rep) await set(`job_title ~* 'repair' AND id NOT IN ($1,$2)`, [rep, hoo], rep, hoo);
    await set(`job_title ~* '(call cent|configuration)' AND id <> $1 AND id NOT IN (SELECT first_line_id FROM staff WHERE active AND first_line_id IS NOT NULL)`, [hoo], 'keep', hoo);
    // support specialists (and the Lagos FSO team lead) → Head of Support then HOO
    if (hs) await set(`job_title ~* 'support specialist' AND id NOT IN ($1,$2)`, [hs, hoo], hs, hoo);
    // drivers and admin officers → HOO at both steps
    await set(`job_title ~* '(driver|administrative officer)'`, [], hoo, 'same');
  }
  // finance: the Head of Finance rates everyone in finance, at both steps
  if (fin) await set(`id <> $1 AND (job_title ~* '(accountant|finance|account officer)' OR unit ~* 'finance|account')`, [fin], fin, 'same');
  if (hrm) {
    // front desk: upcountry (team lead is a regional manager) → regional manager, then the HR Manager;
    // Lagos (no team lead, or HOO/HR in the headcount) → HR Manager at both steps
    const lagosish = `(first_line_id IS NULL OR first_line_id IN ($1, $2))`;
    await set(`job_title ~* 'front desk' AND NOT ${lagosish}`, [hoo ?? -1, hrm], 'keep', hrm, ', dotted_line_id=NULL');
    await set(`job_title ~* 'front desk' AND ${lagosish}`, [hoo ?? -1, hrm], hrm, 'same', ', dotted_line_id=NULL');
  }
  return n;
}

/** Support rule, NETOP structure, then HR's own rules; finally, one rater does both steps.
 *  Run after every headcount upload and when approvals or rules are saved. */
export async function applyAllRoutes() {
  const st = await applyStructure();
  const s = await applySupportRule();
  const rules = await applyRouteRules();
  await q('UPDATE staff SET second_line_id=first_line_id WHERE active AND second_line_id IS NULL AND first_line_id IS NOT NULL');
  return { ...s, rules, structure: st };
}
