// HR's rules, copied from the current HR portal (app.py) so results match exactly.
//   Probation  = latest YEAR-END score below 70% (mid-year is only a progress check)
//   Promotion  = year-end ratings: A* for 1 year · A or better for 2 years · 1 A + 2 B (or better) over 3 years
//   Confirmation (new staff, no mid-year score) = year-end 70% or more => due for confirmation

export const PASS_MARK = 0.7;
// NETOP's 4 field regions, plus Lagos and Head Office. The last one is the old combined region from earlier files;
// a headcount upload moves people to South-South or South-East by their location.
export const REGIONS = ['Head Office', 'Lagos', 'South-West', 'South-East', 'South-South', 'North', 'South-South & South-East'] as const;
export const RANK: Record<string, number> = { D: 1, C: 2, B: 3, A: 4, 'A*': 5 };
export const RATINGS = ['A*', 'A', 'B', 'C', 'D'] as const;
export const LABELS: Record<string, string> = {
  'A*': 'Exceptional', A: 'Exceed Expectations', B: 'Meets Expectation', C: 'Needs Improvement', D: 'Unsatisfactory',
};
// Bands read from HR's 2026 results (A* 91.25–95.35%, A 80.12–88.81%, B 70.06–79.71%, C 60.11–69.91%).
// HR can change them on the Manage page.
export const DEFAULT_BANDS = { 'A*': 0.9, A: 0.8, B: 0.7, C: 0.6 };
export type Bands = typeof DEFAULT_BANDS;

export type YearRec = {
  year: number; mid: number | null; year_end: number | null; rating: string | null;
  date?: string | null; feedback?: string | null; dev?: string | null; probation?: string | null; cl?: boolean | null;
};
export type Path = { label: string; status: 'met' | 'no' | 'na'; detail: string };
export type Standing = {
  probation: boolean | null; basis: 'year' | 'mid' | null; pr_year: number | null; pr: number | null;
  mid_year: number | null; mid: number | null; year: number | null; year_end: number | null;
  rating: string | null; label: string | null; paths: Path[]; eligible: boolean;
};
export type Confirmation = { year: number; pct: number | null; status: 'due' | 'notpassed' | 'pending' | 'listed' | 'listed_mid'; listed: boolean };

const EPS = 1e-9;
const hasMid = (r: YearRec) => r.mid !== null && r.mid !== undefined && r.mid !== 0;

export function standing(yrs: Record<number, YearRec>): Standing | null {
  const years = Object.keys(yrs).map(Number);
  const mids = years.filter((y) => hasMid(yrs[y]));
  const ends = years.filter((y) => yrs[y].year_end !== null && yrs[y].year_end !== undefined);
  if (!mids.length && !ends.length) return null;
  const o: Standing = {
    probation: null, basis: null, pr_year: null, pr: null, mid_year: null, mid: null, year: null, year_end: null,
    rating: null, label: null, paths: [], eligible: false,
  };
  if (mids.length) { const my = Math.max(...mids); o.mid_year = my; o.mid = yrs[my].mid; }
  for (const y of [...years].sort((a, b) => b - a)) {
    const r = yrs[y];
    if (r.year_end !== null && r.year_end !== undefined) { Object.assign(o, { basis: 'year', pr_year: y, pr: r.year_end, probation: r.year_end < PASS_MARK - EPS }); break; }
    if (hasMid(r)) { Object.assign(o, { basis: 'mid', pr_year: y, pr: r.mid, probation: (r.mid as number) < PASS_MARK - EPS }); break; }
  }
  if (ends.length) {
    const L = Math.max(...ends);
    o.year = L; o.year_end = yrs[L].year_end;
    const rated: Record<number, string> = {};
    for (const y of ends) { const c = (yrs[y].rating || '').trim().toUpperCase(); if (c in RANK) rated[y] = c; }
    const ry = Object.keys(rated).map(Number).sort((a, b) => b - a);
    const win = (n: number) => {
      const w = ry.slice(0, n);
      return w.length < n || w[0] !== L || w[0] - w[w.length - 1] !== n - 1 ? null : w.map((y) => rated[y]);
    };
    const path = (label: string, n: number, test: (w: string[]) => boolean): Path => {
      const w = win(n);
      if (!w) return { label, status: 'na', detail: `Needs ${n} consecutive year(s) of year-end results ending ${L}; not yet on record.` };
      return { label, status: test(w) ? 'met' : 'no', detail: 'Year-end ratings counted: ' + w.join(', ') };
    };
    if (L in rated) {
      const c = rated[L]; o.rating = c; o.label = LABELS[c];
      o.paths = [
        path('1 year: A* (Exceptional)', 1, (w) => RANK[w[0]] >= 5),
        path('2 years: A (Exceed Expectations) or better each year', 2, (w) => w.every((r) => RANK[r] >= 4)),
        path('3 years: at least one A and two B (or better)', 3, (w) => w.every((r) => RANK[r] >= 3) && w.some((r) => RANK[r] >= 4)),
      ];
      o.eligible = o.paths.some((p) => p.status === 'met');
    }
  }
  return o;
}

export function confirmation(yrs: Record<number, YearRec>): Confirmation | null {
  const years = Object.keys(yrs).map(Number);
  if (!years.length) return null;
  const L = Math.max(...years); const r = yrs[L]; const listed = !!r.cl;
  if (hasMid(r)) return listed ? { year: L, pct: r.year_end, status: 'listed_mid', listed: true } : null;
  if (r.year_end !== null && r.year_end !== undefined)
    return { year: L, pct: r.year_end, status: r.year_end >= PASS_MARK - EPS ? 'due' : 'notpassed', listed };
  if (/^\s*yes/i.test(r.probation || '')) return { year: L, pct: null, status: 'pending', listed };
  return listed ? { year: L, pct: null, status: 'listed', listed: true } : null;
}

export const NEW_STAFF = ['due', 'notpassed', 'pending'];
export function onProbation(st: Standing | null, cf: Confirmation | null) {
  return !!(st && st.probation && st.basis === 'year' && !(cf && NEW_STAFF.includes(cf.status)));
}

// ---------- scoring of the online form ----------
// Section A: each KPI measure scored 0 / 1 / 3 / 5, weighted; weights are scaled to 100% (HR: every form is 100%).  A = Σ(w × s) ÷ Σw ÷ 5 × 70
// Section B: each behaviour Never 0 … Always 5.                                         B = Σ ratings ÷ (n × 5) × 30
export const KPI_SCORES = [0, 1, 3, 5];
export const BEHAVIOUR_SCALE = ['Never', 'Rarely', 'Sometimes', 'Often', 'Almost Always', 'Always'];

export function score(
  items: { id: number; section: 'A' | 'B'; weight: number }[],
  ratings: Record<number, number | null | undefined>,
  kpiWeight = 70, compWeight = 30,
) {
  const A = items.filter((i) => i.section === 'A');
  const B = items.filter((i) => i.section === 'B');
  const wsum = A.reduce((s, i) => s + i.weight, 0) || 100;
  let a = 0, aDone = 0, b = 0, bDone = 0;
  for (const i of A) { const v = ratings[i.id]; if (v !== null && v !== undefined) { a += (i.weight / wsum) * v; aDone++; } }
  for (const i of B) { const v = ratings[i.id]; if (v !== null && v !== undefined) { b += v; bDone++; } }
  const aScore = (a / 5) * kpiWeight;
  const bScore = B.length ? (b / (B.length * 5)) * compWeight : 0;
  return {
    a: round2(aScore), b: round2(bScore), total: round2(aScore + bScore),
    aDone, aCount: A.length, bDone, bCount: B.length, complete: aDone === A.length && bDone === B.length,
  };
}
export function ratingFor(totalPct: number, bands: Bands = DEFAULT_BANDS) {
  const t = totalPct / 100;
  if (t >= bands['A*'] - EPS) return 'A*';
  if (t >= bands.A - EPS) return 'A';
  if (t >= bands.B - EPS) return 'B';
  if (t >= bands.C - EPS) return 'C';
  return 'D';
}
export const round2 = (x: number) => Math.round(x * 100) / 100;
export const pct = (v: number | null | undefined) => (typeof v === 'number' ? `${(v * 100).toFixed(2)}%` : '—');
