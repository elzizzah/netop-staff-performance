import 'server-only';
import { q, one, Row } from './db';
import {
  standing, confirmation, onProbation, YearRec, Standing, Confirmation, RANK, REGIONS, PASS_MARK, DEFAULT_BANDS, Bands,
} from './rules';

// ---------- settings ----------
/** "Everyone whose job title contains X (in region Y) is rated first by A, agreed by B, reviewed by C." null = keep what the headcount says. */
export type RouteRule = { id: string; title: string; region: 'any' | 'lagos' | 'outside'; first: number | null; co: number | null; second: number | null };
export type Settings = {
  bands: Bands;
  gentleEveryDays: number;     // gentle reminder every N days
  dailyLastDays: number;       // daily reminders in the last N days of a stage
  skipWeekends: boolean;
  autoCreate: boolean;         // create mid-year (April) and year-end (November) appraisals automatically
  midStart: string;            // MM-DD the mid-year appraisal opens (last week of April)
  yearEndStart: string;        // MM-DD the year-end appraisal opens
  weeklyHrSummary: boolean;
  orgName: string;
  edStaff: number | null;                  // Executive Director (signs off the whole appraisal after HR)
  mdStaff: number | null;                  // Managing Director (last sign-off)
  headOfSupport: number | null;            // joint reviewer for FSO appraisals (staff id)
  lagosFsoLead: number | null;             // Lagos FSO team lead (rates Lagos FSOs first)
  headOfOps: number | null;                // Head of Operations (HOO)
  hrManagerStaff: number | null;           // the HR Manager's own staff record (rates Lagos front desk)
  headOfBD: number | null;                 // Head of Customer Experience & Merchant Acquisition (rates BDMs)
  repairsLead: number | null;              // repairs team lead
  headOfFinance: number | null;            // rates everyone in finance
  routeRules: RouteRule[];                 // HR's routing rules by job title (applied after every headcount upload)
};
const DEFAULTS: Settings = {
  bands: DEFAULT_BANDS, gentleEveryDays: 3, dailyLastDays: 3, skipWeekends: false, autoCreate: true,
  midStart: '04-24', yearEndStart: '11-20', weeklyHrSummary: true, orgName: 'NETOP Business Systems',
  edStaff: null, mdStaff: null, headOfSupport: null, lagosFsoLead: null, headOfOps: null, hrManagerStaff: null, headOfBD: null, repairsLead: null, headOfFinance: null, routeRules: [],
};
export async function getSettings(): Promise<Settings> {
  const rows = await q<{ key: string; value: string }>('SELECT key, value FROM settings');
  const s: any = { ...DEFAULTS };
  for (const r of rows) if (r.key in DEFAULTS) { try { s[r.key] = JSON.parse(r.value); } catch { /* keep default */ } }
  return s;
}
export async function setSetting(key: keyof Settings, value: unknown) {
  await q('INSERT INTO settings(key,value) VALUES($1,$2) ON CONFLICT (key) DO UPDATE SET value=excluded.value', [key, JSON.stringify(value)]);
}

// ---------- people with their results and HR standing ----------
export type StaffRow = {
  id: number; staff_id: string; name: string; region: string; unit: string | null; job_title: string | null;
  email: string | null; joined: string | null; first_line_id: number | null; second_line_id: number | null;
  template_id: number | null; active: boolean; provisional: boolean; id_name: string | null; id_guess: number; extra: string[];
};
export type Person = { s: StaffRow; years: Record<number, YearRec>; st: Standing | null; cf: Confirmation | null; cur: YearRec | null };

export async function allPeople(opts: { activeOnly?: boolean } = {}): Promise<Person[]> {
  const res = await q<YearRec & { staff_pk: number }>('SELECT * FROM results');
  const byStaff: Record<number, Record<number, YearRec>> = {};
  for (const r of res) (byStaff[r.staff_pk] ||= {})[r.year] = r;
  const extra: Record<number, string[]> = {};
  for (const e of await q<{ staff_pk: number; sid: string }>('SELECT staff_pk, sid FROM staff_ids ORDER BY sid')) (extra[e.staff_pk] ||= []).push(e.sid);
  const staff = await q<StaffRow>('SELECT * FROM staff ORDER BY region, lower(name)');
  return staff
    .filter((s) => !opts.activeOnly || s.active)
    .map((s) => {
      const years = byStaff[s.id] || {};
      const st = standing(years);
      const ys = Object.keys(years).map(Number);
      const cy = st ? st.year ?? st.mid_year : ys.length ? Math.max(...ys) : null;
      return { s: { ...s, extra: extra[s.id] || [] }, years, st, cf: confirmation(years), cur: cy ? years[cy] : null };
    });
}

export function stats(people: Person[]) {
  const sc = people.filter((p) => p.st && p.st.year);
  const ratings: Record<string, number> = { 'A*': 0, A: 0, B: 0, C: 0, D: 0 };
  for (const p of sc) if (p.st!.rating && p.st!.rating in ratings) ratings[p.st!.rating]++;
  return {
    total: people.length, scored: sc.length, prob: people.filter((p) => onProbation(p.st, p.cf)).length,
    elig: people.filter((p) => p.st?.eligible).length, none: people.length - sc.length, ratings,
    due: people.filter((p) => p.cf?.status === 'due').length,
  };
}

export function byRegion(people: Person[]) {
  const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  return REGIONS.map((name) => {
    const a = people.filter((p) => p.s.region === name);
    return {
      name, n: a.length,
      mid: avg(a.map((p) => p.st?.mid).filter((x): x is number => !!x)),
      end: avg(a.map((p) => p.st?.year_end).filter((x): x is number => typeof x === 'number')),
      prob: a.filter((p) => onProbation(p.st, p.cf)).length,
      elig: a.filter((p) => p.st?.eligible).length,
    };
  }).filter((r) => r.n);
}

export async function resultYears(): Promise<number[]> {
  return (await q<{ year: number }>('SELECT DISTINCT year FROM results ORDER BY year DESC')).map((r) => r.year);
}

/** The data behind a year's summary report (same lists and rules as the HR portal's report). */
export async function yearReport(Y: number) {
  const people = await allPeople({ activeOnly: true });
  const d = people
    .filter((p) => p.years[Y])
    .map((p) => {
      const upTo = Object.fromEntries(Object.entries(p.years).filter(([y]) => Number(y) <= Y));
      return { p, rec: p.years[Y], st: standing(upTo as any), cf: confirmation(upTo as any) };
    });
  const below = (v: number | null) => v !== null && v < PASS_MARK - 1e-9;
  const sc = d.filter((x) => x.rec.year_end !== null);
  const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const prob = d.filter((x) => x.rec.mid && below(x.rec.year_end));
  const imp = d.filter((x) => x.rec.mid && below(x.rec.mid) && (x.rec.year_end || 0) >= PASS_MARK - 1e-9);
  const el = sc.filter((x) => x.st?.eligible && x.st.year === Y);
  const cn = d.filter((x) => x.cf && ['due', 'notpassed', 'pending'].includes(x.cf.status));
  const rt = Object.fromEntries(Object.keys(RANK).map((k) => [k, sc.filter((x) => (x.rec.rating || '').toUpperCase() === k).length]));
  const reg = REGIONS.map((name) => {
    const a = d.filter((x) => x.p.s.region === name);
    const s_ = a.filter((x) => x.rec.year_end !== null);
    return {
      name, n: a.length, mid: avg(a.map((x) => x.rec.mid).filter((v): v is number => !!v)),
      end: avg(s_.map((x) => x.rec.year_end as number)),
      prob: a.filter((x) => x.rec.mid && below(x.rec.year_end)).length,
      elig: s_.filter((x) => x.st?.eligible && x.st.year === Y).length,
    };
  }).filter((r) => r.n);
  return { d, sc, prob, imp, el, cn, rt, reg, avgEnd: avg(sc.map((x) => x.rec.year_end as number)) };
}

// ---------- appraisals ----------
export async function templateItems(templateId: number) {
  return q<{ id: number; section: 'A' | 'B'; grp: string; text: string; weight: number; ord: number }>(
    'SELECT id, section, grp, text, weight, ord FROM template_items WHERE template_id=$1 ORDER BY ord, id', [templateId]);
}
export async function getAppraisal(id: number) {
  return one<Row>(
    `SELECT a.*, c.name AS cycle_name, c.kind, c.year, c.self_due, c.first_due, c.second_due, c.closes_on, c.response_hours, c.status AS cycle_status,
            s.name, s.staff_id, s.region, s.unit, s.job_title, s.email,
            f.name AS first_name, f.email AS first_email, f.job_title AS first_title,
            sl.name AS second_name, sl.email AS second_email, sl.job_title AS second_title,
            co.name AS co_name, co.email AS co_email, co.job_title AS co_title,
            dl.name AS dotted_name, dl.email AS dotted_email, dl.job_title AS dotted_title,
            di.name AS director_name, di.email AS director_email, di.job_title AS director_title,
            t.kpi_weight, t.comp_weight
       FROM appraisals a JOIN cycles c ON c.id=a.cycle_id JOIN staff s ON s.id=a.staff_pk
       LEFT JOIN staff f ON f.id=a.first_line_id LEFT JOIN staff sl ON sl.id=a.second_line_id
       LEFT JOIN staff co ON co.id=a.co_reviewer_id LEFT JOIN staff dl ON dl.id=a.dotted_line_id LEFT JOIN staff di ON di.id=a.director_id
       JOIN templates t ON t.id=a.template_id
      WHERE a.id=$1`, [id]);
}
export async function responsesOf(appraisalId: number) {
  const rows = await q<{ item_id: number; self_rating: number | null; first_rating: number | null; second_rating: number | null; comment: string | null }>(
    'SELECT * FROM responses WHERE appraisal_id=$1', [appraisalId]);
  return Object.fromEntries(rows.map((r) => [r.item_id, r]));
}
export async function currentCycle() {
  return one<Row>("SELECT * FROM cycles WHERE status IN ('open','scheduled') ORDER BY opens_on DESC LIMIT 1");
}
export async function latestCycle() {
  return one<Row>("SELECT * FROM cycles WHERE status <> 'draft' ORDER BY opens_on DESC LIMIT 1");
}
export const STATE_LABEL: Record<string, string> = {
  self: 'Self-assessment', first: 'First-line rating', handshake: 'Joint review (agree rating)', confirm1: 'Waiting for employee (48h)', reply1: 'Disagreed · first-line reply',
  second: 'Second-line rating', confirm2: 'Waiting for employee (48h)', hr_signoff: 'Waiting for HR sign-off', dir_signoff: 'Waiting for director sign-off',
  final: 'Final', incomplete: 'Not completed',
};
export const STATE_STEP: Record<string, number> = { self: 0, first: 1, handshake: 1, confirm1: 2, reply1: 2, second: 3, confirm2: 4, hr_signoff: 5, dir_signoff: 5, final: 5, incomplete: 5 };
