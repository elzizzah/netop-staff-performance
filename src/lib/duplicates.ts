import 'server-only';
// Possible duplicate staff records (e.g. the headcount upload added "Jackson Usman" while "JACKSON ENEOJO USMAN" was already there).
import { q, one } from './db';
import { nameMatch, sim, tok, ratio } from './util';
import { getSettings, setSetting } from './data';

export type Dup = { keep: { id: number; name: string; staff_id: string; job_title: string | null; provisional: boolean };
  drop: { id: number; name: string; staff_id: string; job_title: string | null; provisional: boolean }; sure: boolean; score: number };

/** Every word of the shorter name is close to a word of the other (not just a shared first name like "Ibrahim"). */
function everyWord(a: string, b: string) {
  let A = tok(a), B = tok(b);
  if (A.length > B.length) [A, B] = [B, A];
  return A.every((x) => B.some((y) => ratio(x, y) >= 0.62 || (x.length >= 3 && (y.startsWith(x) || x.startsWith(y)))));
}
export async function findDuplicates(): Promise<Dup[]> {
  const st = await q<Dup['keep'] & { results: number }>(`SELECT s.id, s.name, s.staff_id, s.job_title, s.provisional,
      (SELECT COUNT(*)::int FROM results r WHERE r.staff_pk=s.id) AS results FROM staff s WHERE s.active ORDER BY s.id`);
  const ignored = new Set<string>(JSON.parse((await one<{ value: string }>("SELECT value FROM settings WHERE key='dup_ignored'"))?.value || '[]'));
  const out: Dup[] = [];
  for (let i = 0; i < st.length; i++) for (let j = i + 1; j < st.length; j++) {
    const a = st[i], b = st[j];
    if (ignored.has(`${a.id}-${b.id}`)) continue;
    const strong = nameMatch(a.name, b.name) === 1;
    const sc = sim(a.name, b.name);
    // one record is in HR's headcount (has a job title), the other is not: a weaker name match is worth a look
    const oneSide = !!a.job_title !== !!b.job_title;
    if (!strong && sc < 0.9 && !(oneSide && sc >= 0.72 && everyWord(a.name, b.name))) continue;
    // keep the record with the real Staff ID and history; take the other one's directory details
    const aFirst = (!a.provisional && b.provisional) || (a.provisional === b.provisional && a.results >= b.results);
    const [keep, drop] = aFirst ? [a, b] : [b, a];
    out.push({ keep, drop, sure: oneSide && strong, score: strong ? 1 : sc });
  }
  return out.sort((x, y) => Number(y.sure) - Number(x.sure) || y.score - x.score);
}

/** Merge `drop` into `keep`: details from the directory, every manager link and key-person setting, then remove `drop`. */
export async function mergeStaff(keepId: number, dropId: number) {
  if (keepId === dropId) return 'Same record.';
  const k = await one('SELECT id FROM staff WHERE id=$1', [keepId]); const d = await one('SELECT id FROM staff WHERE id=$1', [dropId]);
  if (!k || !d) return 'Record not found.';
  if (await one("SELECT 1 FROM appraisals WHERE staff_pk=$1 LIMIT 1", [dropId]) && await one("SELECT 1 FROM appraisals WHERE staff_pk=$1 LIMIT 1", [keepId]))
    return 'Both records already have appraisal forms. Please contact support to merge them.';
  await q(`UPDATE staff k SET email=COALESCE(d.email,k.email), unit=COALESCE(d.unit,k.unit), job_title=COALESCE(d.job_title,k.job_title),
      joined=COALESCE(d.joined,k.joined), first_line_id=COALESCE(d.first_line_id,k.first_line_id), second_line_id=COALESCE(d.second_line_id,k.second_line_id),
      co_reviewer_id=COALESCE(d.co_reviewer_id,k.co_reviewer_id), dotted_line_id=COALESCE(d.dotted_line_id,k.dotted_line_id),
      director_id=COALESCE(d.director_id,k.director_id), template_id=COALESCE(k.template_id,d.template_id)
    FROM staff d WHERE k.id=$1 AND d.id=$2`, [keepId, dropId]);
  for (const col of ['first_line_id', 'second_line_id', 'co_reviewer_id', 'dotted_line_id', 'director_id']) {
    await q(`UPDATE staff SET ${col}=$1 WHERE ${col}=$2`, [keepId, dropId]);
    await q(`UPDATE appraisals SET ${col}=$1 WHERE ${col}=$2`, [keepId, dropId]);
  }
  await q('UPDATE staff SET first_line_id=NULL WHERE id=$1 AND first_line_id=$1', [keepId]);
  await q('UPDATE staff SET second_line_id=NULL WHERE id=$1 AND second_line_id=$1', [keepId]);
  await q('UPDATE appraisals SET staff_pk=$1 WHERE staff_pk=$2', [keepId, dropId]);
  await q('UPDATE results SET staff_pk=$1 WHERE staff_pk=$2 AND year NOT IN (SELECT year FROM results WHERE staff_pk=$1)', [keepId, dropId]);
  await q('UPDATE alias SET staff_pk=$1 WHERE staff_pk=$2', [keepId, dropId]).catch(() => undefined);
  await q('UPDATE staff_ids SET staff_pk=$1 WHERE staff_pk=$2', [keepId, dropId]).catch(() => undefined);
  const st = await getSettings();
  for (const key of ['edStaff', 'mdStaff', 'headOfSupport', 'lagosFsoLead', 'headOfOps', 'hrManagerStaff', 'headOfBD', 'repairsLead', 'headOfFinance'] as const)
    if (st[key] === dropId) await setSetting(key, keepId);
  if (st.routeRules?.length) await setSetting('routeRules', st.routeRules.map((r) => ({ ...r, first: r.first === dropId ? keepId : r.first, co: r.co === dropId ? keepId : r.co, second: r.second === dropId ? keepId : r.second })));
  // the dropped record's name is remembered, so the next upload finds the kept record
  const dn = await one<{ name: string; region: string }>('SELECT name, region FROM staff WHERE id=$1', [dropId]);
  await q('DELETE FROM staff WHERE id=$1', [dropId]);
  // the kept record now stands for the dropped one in the last headcount upload
  const rep = await one<{ value: string }>("SELECT value FROM settings WHERE key='directory_report'");
  if (rep) { const r = JSON.parse(rep.value); if (Array.isArray(r.seen)) { r.seen = [...new Set(r.seen.map((x: number) => (x === dropId ? keepId : x)))]; await q("UPDATE settings SET value=$1 WHERE key='directory_report'", [JSON.stringify(r)]); } }
  if (dn) await q("INSERT INTO alias(norm,region,staff_pk) SELECT $1,$2,$3 WHERE NOT EXISTS (SELECT 1 FROM alias WHERE norm=$1 AND region=$2)", [dn.name.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean).sort().join(' '), dn.region, keepId]).catch(() => undefined);
  return null;
}
export async function ignoreDuplicate(a: number, b: number) {
  const cur: string[] = JSON.parse((await one<{ value: string }>("SELECT value FROM settings WHERE key='dup_ignored'"))?.value || '[]');
  const k = a < b ? `${a}-${b}` : `${b}-${a}`;
  await q("INSERT INTO settings(key,value) VALUES('dup_ignored',$1) ON CONFLICT (key) DO UPDATE SET value=excluded.value", [JSON.stringify([...new Set([...cur, k])])]);
}
