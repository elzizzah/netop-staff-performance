// Collects training needs per person from the database, for the Training needs page and its CSV.
import { q } from './db';
import { TRAININGS, trainingsFor, trainingForCompetency, hasText } from './training';

export type Evidence = { from: 'Manager' | 'Staff' | 'Low rating'; text: string };
export type Person = { pk: number; staff_id: string; name: string; unit: string; region: string; needs: Map<string, Evidence[]> };
export type Source = { key: string; label: string; open?: boolean };

/** Choices for "Based on": each appraisal that has started, and each year of results. */
export async function trainingSources(): Promise<Source[]> {
  const cycles = await q<{ id: number; name: string; status: string }>("SELECT id, name, status FROM cycles WHERE status IN ('open','closed') ORDER BY opens_on DESC");
  const years = await q<{ year: number }>("SELECT DISTINCT year FROM results WHERE dev IS NOT NULL AND trim(dev)<>'' ORDER BY year DESC");
  return [
    ...cycles.map((c) => ({ key: `c${c.id}`, label: `${c.name} appraisal${c.status === 'open' ? ' (still running)' : ''}`, open: c.status === 'open' })),
    ...years.map((y) => ({ key: `y${y.year}`, label: `${y.year} results (development areas)` })),
  ];
}

export async function trainingNeeds(source: string) {
  const people = new Map<number, Person>();
  const add = (row: { pk: number; staff_id: string; name: string; unit: string | null; region: string }, id: string, ev: Evidence) => {
    let p = people.get(row.pk);
    if (!p) { p = { pk: row.pk, staff_id: row.staff_id, name: row.name, unit: row.unit || row.region, region: row.region, needs: new Map() }; people.set(row.pk, p); }
    const list = p.needs.get(id) || [];
    if (!list.some((e) => e.text === ev.text)) list.push(ev);
    p.needs.set(id, list);
  };
  let assessed = 0;
  const STAFF = 's.id AS pk, s.staff_id, s.name, s.unit, s.region';

  if (source.startsWith('c')) {
    const cid = Number(source.slice(1));
    const forms = await q<{ pk: number; staff_id: string; name: string; unit: string | null; region: string; skill_gaps: string | null; dev_areas: string | null; rated: boolean }>(
      `SELECT ${STAFF}, a.skill_gaps, a.dev_areas, (a.first_rated_at IS NOT NULL) AS rated
         FROM appraisals a JOIN staff s ON s.id=a.staff_pk WHERE a.cycle_id=$1 AND s.active`, [cid]);
    assessed = forms.filter((f) => f.rated || hasText(f.skill_gaps) || hasText(f.dev_areas)).length;
    for (const f of forms) {
      for (const id of trainingsFor(f.dev_areas)) add(f, id, { from: 'Manager', text: f.dev_areas! });
      for (const id of trainingsFor(f.skill_gaps)) add(f, id, { from: 'Staff', text: f.skill_gaps! });
    }
    // competencies the manager rated "Sometimes" or lower on average (second-line rating wins when given)
    const low = await q<{ pk: number; staff_id: string; name: string; unit: string | null; region: string; grp: string; avg: number }>(
      `SELECT ${STAFF}, i.grp, AVG(COALESCE(r.second_rating, r.first_rating))::float AS avg
         FROM appraisals a JOIN staff s ON s.id=a.staff_pk JOIN responses r ON r.appraisal_id=a.id
         JOIN template_items i ON i.id=r.item_id AND i.section='B'
        WHERE a.cycle_id=$1 AND s.active AND COALESCE(r.second_rating, r.first_rating) IS NOT NULL
        GROUP BY s.id, s.staff_id, s.name, s.unit, s.region, i.grp HAVING AVG(COALESCE(r.second_rating, r.first_rating)) <= 2`, [cid]);
    for (const l of low) {
      const id = trainingForCompetency(l.grp);
      if (id) add(l, id, { from: 'Low rating', text: `${l.grp}: manager rating ${l.avg.toFixed(1)} of 5` });
    }
  } else {
    const year = Number(source.slice(1));
    const rows = await q<{ pk: number; staff_id: string; name: string; unit: string | null; region: string; dev: string | null }>(
      `SELECT ${STAFF}, r.dev FROM results r JOIN staff s ON s.id=r.staff_pk WHERE r.year=$1 AND s.active`, [year]);
    assessed = rows.length;
    for (const r of rows) for (const id of trainingsFor(r.dev)) add(r, id, { from: 'Manager', text: r.dev! });
  }

  const list = [...people.values()].sort((a, b) => a.name.localeCompare(b.name));
  const byTraining = TRAININGS.map((t) => {
    const who = list.filter((p) => p.needs.has(t.id));
    const where: Record<string, number> = {};
    for (const p of who) where[p.unit] = (where[p.unit] || 0) + 1;
    return { t, who, where: Object.entries(where).sort((a, b) => b[1] - a[1]) };
  }).filter((x) => x.who.length).sort((a, b) => b.who.length - a.who.length);
  return { assessed, people: list, byTraining };
}
