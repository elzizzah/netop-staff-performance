import 'server-only';
import * as XLSX from '@e965/xlsx';
import { q, one } from './db';
import { norm, normId, sim, tok, ratio, nameMatch } from './util';

// ---------- the yearly appraisal workbook (same layout the HR portal reads) ----------
const FSO: Record<string, string> = {
  'SOUTH-WEST': 'South-West', 'SOUTH/SOUTH AND SOUTH EAST': 'South-South & South-East', NORTH: 'North', LAGOS: 'Lagos',
};
type Rec = { name: string; region: string; mid: number | null; year_end: number | null; date: string | null; rating: string | null; feedback: string | null; dev: string | null; probation: string | null };

const clean = (v: unknown): string | null => {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'string') { const s = v.replace(/\s+/g, ' ').trim(); return s || null; }
  if (v === null || v === undefined) return null;
  return String(v);
};
const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const x = parseFloat(String(v).replace('%', '').trim());
  if (Number.isNaN(x)) return null;
  return x > 1 ? x / 100 : x;
};

function sheetRows(wb: XLSX.WorkBook, name: string): unknown[][] {
  return XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: null }) as unknown[][];
}

export function parseWorkbook(buf: Buffer) {
  const wb = XLSX.read(buf, { type: 'buffer', cellDates: true });
  const out: Rec[] = [];
  const parts: [string, number, (g: string | null) => string | undefined][] = [
    ['BACK', 4, () => 'Head Office'], ['FIELD', 3, (g) => FSO[(g || '').toUpperCase().trim()]], ['AGENCY', 3, () => 'Lagos'],
  ];
  for (const [key, start, reg] of parts) {
    const sn = wb.SheetNames.find((n) => n.toUpperCase().includes(key));
    if (!sn) continue;
    let grp: string | null = null;
    for (const raw of sheetRows(wb, sn).slice(start - 1)) {
      const r = [...raw, ...Array(9).fill(null)];
      if (r[0] && String(r[0]).trim()) grp = String(r[0]).trim();
      const name = clean(r[1]); const region = reg(grp);
      if (!name || !region) continue;
      out.push({ name, region, mid: num(r[2]), year_end: num(r[3]), date: clean(r[4]), rating: clean(r[5]),
        feedback: clean(r[6]), dev: clean(r[7]), probation: key !== 'FIELD' ? clean(r[8]) : null });
    }
  }
  // names under "STAFF TO BE CONFIRMED" on the ANALYSIS sheet
  const clist: string[] = [];
  const an = wb.SheetNames.find((n) => n.toUpperCase().includes('ANALYSIS'));
  if (an) {
    let on = false;
    for (const r of sheetRows(wb, an)) {
      const a = clean(r?.[0]);
      if (a && /STAFF TO BE CONFIRMED/i.test(a)) { on = true; continue; }
      if (!on) continue;
      if (a && a.toLowerCase() === 'name') continue;
      if (!a) { if (clist.length) break; continue; }
      if (/STAFF TO BE PLACED|TRAININGS/i.test(a)) break;
      clist.push(a);
    }
  }
  return { records: out, clist };
}

async function nextProvisional() {
  const rows = await q<{ staff_id: string }>("SELECT staff_id FROM staff WHERE staff_id LIKE 'NET-%'");
  let n = 0;
  for (const r of rows) { const m = /^NET-(\d+)$/.exec(r.staff_id); if (m) n = Math.max(n, Number(m[1])); }
  return `NET-${String(n + 1).padStart(4, '0')}`;
}

export async function importYear(year: number, records: Rec[], clist: string[]) {
  const idx = new Map<string, number>();
  for (const s of await q<{ id: number; name: string; region: string }>('SELECT id, name, region FROM staff')) idx.set(`${norm(s.name)}|${s.region}`, s.id);
  for (const a of await q<{ norm: string; region: string; staff_pk: number }>('SELECT * FROM alias')) if (!idx.has(`${a.norm}|${a.region}`)) idx.set(`${a.norm}|${a.region}`, a.staff_pk);
  let upd = 0, created = 0;
  for (const r of records) {
    const k = `${norm(r.name)}|${r.region}`;
    let pk = idx.get(k);
    if (!pk) {
      const row = await one<{ id: number }>('INSERT INTO staff(staff_id,name,region) VALUES($1,$2,$3) RETURNING id', [await nextProvisional(), r.name, r.region]);
      pk = row!.id; idx.set(k, pk); created++;
    } else upd++;
    await q(`INSERT INTO results(staff_pk,year,mid,year_end,rating,date,feedback,dev,probation,source) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'workbook')
             ON CONFLICT (staff_pk,year) DO UPDATE SET mid=excluded.mid, year_end=excluded.year_end, rating=excluded.rating, date=excluded.date,
             feedback=excluded.feedback, dev=excluded.dev, probation=excluded.probation`,
      [pk, year, r.mid, r.year_end, r.rating, r.date, r.feedback, r.dev, r.probation]);
  }
  await q('UPDATE results SET cl=FALSE WHERE year=$1', [year]);
  const people = await q<{ id: number; name: string }>('SELECT s.id, s.name FROM staff s JOIN results r ON r.staff_pk=s.id WHERE r.year=$1', [year]);
  const unmatched: string[] = [];
  for (const n of clist) {
    const sc = people.map((p) => [sim(n, p.name), p] as const).sort((a, b) => b[0] - a[0]);
    if (sc.length && sc[0][0] >= 0.85 && (sc.length === 1 || sc[0][0] - sc[1][0] >= 0.05))
      await q('UPDATE results SET cl=TRUE WHERE staff_pk=$1 AND year=$2', [sc[0][1].id, year]);
    else unmatched.push(n);
  }
  return { upd, created, unmatched };
}

// ---------- staff ID card list ----------
export function parseIdLog(buf: Buffer, filename: string) {
  const wb = XLSX.read(buf, { type: 'buffer' });
  const sheet = wb.SheetNames.includes('ALL IDS') ? 'ALL IDS' : wb.SheetNames[0];
  const rows = sheetRows(wb, sheet);
  const cl = (v: unknown) => String(v ?? '').replace(/[\s ]+/g, ' ').trim();
  let hi = -1, ci = -1, cn = -1, cs = -1;
  for (let i = 0; i < Math.min(6, rows.length); i++) {
    const h = (rows[i] || []).map((c) => cl(c).toLowerCase());
    ci = h.findIndex((c) => c.includes('id') && !c.includes('card') && !c.includes('access'));
    cn = h.findIndex((c) => c.includes('name'));
    if (ci >= 0 && cn >= 0) { hi = i; cs = h.findIndex((c) => c.includes('status')); break; }
  }
  if (hi < 0) return null;
  const out = new Map<string, { sid: string; name: string; status: string }>();
  for (const r of rows.slice(hi + 1)) {
    let sid: unknown = r?.[ci];
    if (typeof sid === 'number' && Number.isInteger(sid)) sid = String(sid);
    const s = normId(String(sid ?? '')); const name = cl(r?.[cn]);
    if (s && name) out.set(s, { sid: s, name, status: cs >= 0 ? cl(r?.[cs]) : '' });
  }
  void filename;
  return [...out.values()];
}

async function assignId(pk: number, row: { sid: string; name: string; status: string | null }, guess = 0) {
  const terminated = /TERMINATED/i.test(row.status || '');
  await q('UPDATE staff SET staff_id=$1, provisional=FALSE, id_name=$2, id_guess=$3, active=CASE WHEN $4 THEN FALSE ELSE active END WHERE id=$5',
    [row.sid, row.name, guess, terminated, pk]);
  await q('DELETE FROM staff_ids WHERE staff_pk=$1', [pk]);
  await q('UPDATE idlog SET assigned=TRUE WHERE sid=$1', [row.sid]);
}
async function assignMulti(pk: number, rows: { sid: string; name: string; status: string | null }[]) {
  const sorted = [...rows].sort((a, b) => a.sid.localeCompare(b.sid));
  await assignId(pk, sorted[0], 2);
  for (const r of sorted.slice(1)) {
    await q('INSERT INTO staff_ids(staff_pk,sid) VALUES($1,$2) ON CONFLICT (sid) DO UPDATE SET staff_pk=excluded.staff_pk', [pk, r.sid]);
    await q('UPDATE idlog SET assigned=TRUE WHERE sid=$1', [r.sid]);
  }
}
const tm = (x: string, y: string) => ratio(x, y) >= 0.75 || (Math.min(x.length, y.length) >= 3 && (x.includes(y) || y.includes(x))) || [...x].sort().join('') === [...y].sort().join('');
function plausible(a: string, b: string) {
  const A = tok(a), B = tok(b);
  if (!A.length || !B.length) return false;
  return B.every((y) => A.some((x) => tm(y, x))) && A.filter((x) => B.some((y) => tm(x, y))).length >= Math.min(2, A.length);
}

export async function importIdLog(rows: { sid: string; name: string; status: string }[]) {
  for (const r of rows)
    await q('INSERT INTO idlog(sid,name,status) VALUES($1,$2,$3) ON CONFLICT (sid) DO UPDATE SET name=excluded.name, status=excluded.status', [r.sid, r.name, r.status]);
  // IDs already in use count as assigned
  await q('UPDATE idlog SET assigned=TRUE WHERE sid IN (SELECT staff_id FROM staff UNION SELECT sid FROM staff_ids)');
  const res = { exact: 0, partial: 0, multi: 0, guess: 0 };
  const core = (n: string) => new Set(tok(n));
  const eqSet = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((x) => b.has(x));
  const subset = (a: Set<string>, b: Set<string>) => [...a].every((x) => b.has(x));
  for (const round of [1, 2]) {
    const staff = await q<{ id: number; name: string }>('SELECT id, name FROM staff WHERE provisional AND active');
    const free = await q<{ sid: string; name: string; status: string | null }>('SELECT * FROM idlog WHERE NOT assigned');
    const cand = new Map<number, { a: typeof free; tier: string; v: number }>();
    for (const s of staff) {
      if (round === 1) {
        let a = free.filter((l) => norm(l.name) === norm(s.name)); let tier = 'exact';
        if (!a.length) { a = free.filter((l) => eqSet(core(l.name), core(s.name))); tier = 'exact'; }
        if (!a.length) {
          a = free.filter((l) => { const L = core(l.name), S = core(s.name); const inter = [...L].filter((x) => S.has(x)).length; return inter >= 2 && (subset(L, S) || subset(S, L)); });
          tier = 'partial';
        }
        if (a.length) cand.set(s.id, { a, tier, v: 1 });
      } else {
        const sc = free.filter((l) => plausible(s.name, l.name)).map((l) => [sim(s.name, l.name), l] as const).sort((x, y) => y[0] - x[0]);
        if (sc.length && sc[0][0] >= 0.75) {
          const top = sc.filter(([v, l]) => sc[0][0] - v < 0.011 && norm(l.name) === norm(sc[0][1].name)).map(([, l]) => l);
          const rest = sc.filter(([, l]) => !top.includes(l)).map(([v]) => v);
          if (top.length >= 2 || !rest.length || sc[0][0] - rest[0] >= 0.1) cand.set(s.id, { a: top, tier: 'guess', v: sc[0][0] });
        }
      }
    }
    const claims = new Map<string, [number, number][]>();
    for (const [pk, c] of cand) for (const l of c.a) claims.set(l.sid, [...(claims.get(l.sid) || []), [c.v, pk]]);
    for (const [pk, c] of [...cand].sort((x, y) => y[1].v - x[1].v)) {
      if (c.a.some((l) => { const cl = claims.get(l.sid)!; return cl.reduce((m, x) => (x[0] > m[0] ? x : m))[1] !== pk; })) continue;
      if (await one('SELECT 1 FROM idlog WHERE sid=$1 AND assigned', [c.a[0].sid])) continue;
      if (c.a.length >= 2) { await assignMulti(pk, c.a); res.multi++; }
      else { await assignId(pk, c.a[0], c.tier === 'guess' ? 1 : 0); res[c.tier === 'guess' ? 'guess' : c.tier === 'exact' ? 'exact' : 'partial']++; }
    }
  }
  const left = await one<{ n: number }>('SELECT COUNT(*)::int AS n FROM staff WHERE provisional AND active');
  return { ...res, rows: rows.length, toReview: left?.n || 0 };
}

export async function idSuggestions() {
  const free = await q<{ sid: string; name: string }>('SELECT sid, name FROM idlog WHERE NOT assigned');
  const staff = await q<{ id: number; name: string; region: string; staff_id: string }>('SELECT id, name, region, staff_id FROM staff WHERE provisional AND active ORDER BY region, lower(name)');
  return staff.map((s) => ({
    s, sug: free.map((l) => ({ pct: Math.round(sim(s.name, l.name) * 100), l })).filter((x) => x.pct >= 60).sort((a, b) => b.pct - a.pct).slice(0, 3),
  }));
}
export async function confirmIdMatch(pk: number, sid: string) {
  const id = normId(sid);
  if (!id) return false;
  const taken = await one('SELECT 1 FROM staff WHERE staff_id=$1 AND id<>$2 UNION SELECT 1 FROM staff_ids WHERE sid=$1', [id, pk]);
  if (taken) return false;
  const l = await one<{ sid: string; name: string; status: string | null }>('SELECT * FROM idlog WHERE sid=$1', [id]);
  await assignId(pk, l || { sid: id, name: '', status: '' }, 0);
  return true;
}

// ---------- the old HR portal's database (data/appraisal.db) ----------
export async function importLegacyDb(buf: Buffer) {
  if (typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers')
    throw new Error('The old-portal import is not available on Cloudflare. It was a one-time step and is already done.');
  const sqlJsName = 'sql.js';
  const initSqlJs = (await import(/* webpackIgnore: true */ sqlJsName)).default;
  // Load the SQLite engine file directly: on Vercel it is not next to the code, so sql.js cannot find it by itself.
  const { readFile } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const wasmBinary = await readFile(join(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm'));
  const SQL = await initSqlJs({ wasmBinary: wasmBinary.buffer.slice(wasmBinary.byteOffset, wasmBinary.byteOffset + wasmBinary.byteLength) as ArrayBuffer });
  const src = new SQL.Database(new Uint8Array(buf));
  const all = (sql: string) => { const st = src.prepare(sql); const out: any[] = []; while (st.step()) out.push(st.getAsObject()); st.free(); return out; };
  const map = new Map<number, number>();
  let staffN = 0, resN = 0;
  for (const s of all('SELECT * FROM staff')) {
    const r = await one<{ id: number }>(
      `INSERT INTO staff(staff_id,name,region,active,provisional,id_name,id_guess) VALUES($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (staff_id) DO UPDATE SET name=excluded.name, region=excluded.region, active=excluded.active,
         provisional=excluded.provisional, id_name=excluded.id_name, id_guess=excluded.id_guess RETURNING id`,
      [s.staff_id, s.name, s.region, !!s.active, !!s.provisional, s.id_name ?? null, s.id_guess ?? 0]);
    map.set(Number(s.id), r!.id); staffN++;
  }
  for (const x of all('SELECT * FROM staff_ids')) {
    const pk = map.get(Number(x.staff_pk)); if (pk) await q('INSERT INTO staff_ids(staff_pk,sid) VALUES($1,$2) ON CONFLICT (sid) DO NOTHING', [pk, x.sid]);
  }
  for (const x of all('SELECT * FROM idlog')) await q('INSERT INTO idlog(sid,name,status,assigned) VALUES($1,$2,$3,$4) ON CONFLICT (sid) DO NOTHING', [x.sid, x.name, x.status ?? null, !!x.assigned]);
  for (const x of all('SELECT * FROM alias')) { const pk = map.get(Number(x.staff_pk)); if (pk) await q('INSERT INTO alias(norm,region,staff_pk) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [x.norm, x.region, pk]); }
  for (const a of all('SELECT * FROM appraisal')) {
    const pk = map.get(Number(a.staff_pk)); if (!pk) continue;
    await q(`INSERT INTO results(staff_pk,year,mid,year_end,rating,date,feedback,dev,probation,cl,source) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'old portal')
             ON CONFLICT (staff_pk,year) DO UPDATE SET mid=excluded.mid, year_end=excluded.year_end, rating=excluded.rating, date=excluded.date,
             feedback=excluded.feedback, dev=excluded.dev, probation=excluded.probation, cl=excluded.cl`,
      [pk, a.year, a.mid ?? null, a.year_end ?? null, a.rating ?? null, a.date ?? null, a.feedback ?? null, a.dev ?? null, a.probation ?? null, !!a.cl]);
    resN++;
  }
  src.close();
  return { staff: staffN, results: resN };
}

// ---------- staff directory (emails, units, managers) ----------
// Reads either the portal's own staff list (Staff ID, Email, Unit, Job title, managers…) or HR's headcount report
// (Employee Name, Designation, Department, Location, Supervisor/Team Lead, Line Manager, Line Director, Email Address, Joining Date).
export type DirRow = {
  staff_id: string; name: string | null; email: string | null; unit: string | null; job_title: string | null; joined: string | null; location: string | null;
  first: { id: string; name: string | null }; second: { id: string; name: string | null }; co: { id: string; name: string | null };
  dotted: { id: string; name: string | null }; director: { id: string; name: string | null };
};
const NONE = /^(na|n\/a|nil|none|-+)$/i;
const person = (v: string | null) => (v && !NONE.test(v.trim()) ? v.trim() : null);

export function parseDirectory(buf: Buffer): DirRow[] {
  const wb = XLSX.read(buf, { type: 'buffer', cellDates: true });
  const grid = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: null, raw: false, dateNF: 'yyyy-mm-dd' });
  const key = (v: unknown) => String(v ?? '').toLowerCase().replace(/[^a-z]/g, '');
  const hdr = grid.findIndex((r) => r.some((c) => ['staffid', 'employeename', 'fullname'].includes(key(c))));
  if (hdr < 0) return [];
  const H = grid[hdr].map(key);
  const col = (...names: string[]) => H.findIndex((h) => names.includes(h));
  const at = (r: unknown[], i: number) => (i >= 0 ? clean(r[i]) : null);
  const c = {
    sid: col('staffid', 'id'), name: col('fullname', 'employeename', 'name'), email: col('email', 'emailaddress'), unit: col('unit', 'department'),
    title: col('jobtitle', 'title', 'designation', 'role'), joined: col('datejoined', 'joined', 'joiningdate'), loc: col('location', 'region'),
    f1: col('firstlinestaffid', 'firstline'), f1n: col('firstlinename', 'firstlinemanager'), s2: col('secondlinestaffid', 'secondline'), s2n: col('secondlinename', 'secondlinemanager'),
    co: col('jointreviewerstaffid', 'jointreviewer'), con: col('jointreviewername'), dl: col('dottedlinestaffid', 'dottedline'), dln: col('dottedlinename', 'dottedlinemanager'),
    dir: col('linedirectorstaffid'), dirn: col('linedirector', 'linedirectorname', 'director'),
    sup: col('supervisorteamlead', 'supervisor', 'teamlead'), lm: col('linemanager', 'linemanagername'),
  };
  const out: DirRow[] = [];
  for (const r of grid.slice(hdr + 1)) {
    const sid = normId(at(r, c.sid) || '');
    const name = at(r, c.name);
    if (!sid && !name) continue;
    const row: DirRow = {
      staff_id: sid, name, email: at(r, c.email), unit: at(r, c.unit), job_title: at(r, c.title), joined: isoDate(at(r, c.joined)), location: at(r, c.loc),
      first: { id: normId(at(r, c.f1) || ''), name: person(at(r, c.f1n)) }, second: { id: normId(at(r, c.s2) || ''), name: person(at(r, c.s2n)) },
      co: { id: normId(at(r, c.co) || ''), name: person(at(r, c.con)) }, dotted: { id: normId(at(r, c.dl) || ''), name: person(at(r, c.dln)) },
      director: { id: normId(at(r, c.dir) || ''), name: person(at(r, c.dirn)) },
    };
    // HR headcount: Supervisor/Team Lead → Line Manager → Line Director. "A/B" as line manager = A, with B on a dotted line.
    if (c.sup >= 0 || c.lm >= 0) {
      const sup = person(at(r, c.sup));
      const [lm, dotted] = (person(at(r, c.lm)) || '').split('/').map((x) => person(x));
      const dir = row.director.name;
      const self = (n: string | null | undefined) => !!n && !!name && norm(n) === norm(name);
      const chain = [sup, lm, dir].filter((n): n is string => !!n && !self(n));
      const uniq = chain.filter((n, i) => chain.findIndex((m) => norm(m) === norm(n)) === i);
      row.first.name ||= uniq[0] ?? null;
      row.second.name ||= uniq[1] ?? null;
      if (dotted) row.dotted.name ||= dotted;
      if (dir && self(dir)) row.director.name = null;
    }
    out.push(row);
  }
  return out;
}
function isoDate(v: string | null) {
  if (!v) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  const d = new Date(v);
  return isNaN(+d) ? v : new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())).toISOString().slice(0, 10);
}
const STATE_REGION: [RegExp, string][] = [
  [/lagos/i, 'Lagos'], [/oyo|ogun|osun|ondo|ekiti|kwara|ibadan/i, 'South-West'],
  [/imo|enugu|ebonyi|anambra|abia/i, 'South-East'],
  [/port.?harcourt|rivers|delta|edo|calabar|cross|bayelsa|akwa/i, 'South-South'],
  [/abuja|fct|niger|adamawa|bauchi|benue|borno|kano|jos|plateau|kogi|katsina|kaduna|gombe|nasarawa|sokoto|kebbi|zamfara|jigawa|yobe|taraba/i, 'North'],
];
const regionOf = (loc: string | null) => STATE_REGION.find(([re]) => re.test(loc || ''))?.[1] ?? 'Head Office';

export async function importDirectory(rows: DirRow[], opts: { addMissing?: boolean } = {}) {
  const idOf = async (sid: string) => (sid ? (await one<{ id: number }>('SELECT id FROM staff WHERE staff_id=$1 UNION SELECT staff_pk AS id FROM staff_ids WHERE sid=$1', [sid]))?.id ?? null : null);
  const everyone = await q<{ id: number; name: string; job_title: string | null }>('SELECT id, name, job_title FROM staff WHERE active');
  // a person by name: exact (any word order), else a clear best fuzzy match (spelling slips like "Micahel")
  const byName = (name: string): { id: number; fuzzy: string | null } | null => {
    const k = norm(name);
    const exact = everyone.filter((p) => norm(p.name) === k);
    if (exact.length === 1) return { id: exact[0].id, fuzzy: null };
    if (exact.length > 1) return null;
    const sc = everyone.map((p) => ({ p, s: sim(name, p.name) })).sort((x, y) => y.s - x.s);
    if (sc[0] && sc[0].s >= 0.9 && sc[0].s - (sc[1]?.s ?? 0) >= 0.1) return { id: sc[0].p.id, fuzzy: sc[0].p.name };
    // the same person with a word missing or a short form: "Jackson Usman" ~ "JACKSON ENEOJO USMAN", "Dare" ~ "Oludare"
    const nm = everyone.filter((p) => nameMatch(name, p.name));
    if (nm.length === 1) return { id: nm[0].id, fuzzy: nm[0].name };
    // a surname alone ("Bello") → the only manager-level person with it
    const t = tok(name);
    if (t.length === 1) {
      const m = everyone.filter((p) => tok(p.name).includes(t[0]) && /manager|director|head|lead|chief/i.test(p.job_title || ''));
      if (m.length === 1) return { id: m[0].id, fuzzy: m[0].name };
    }
    return null;
  };
  const unclear = new Set<string>(); const fuzzy: string[] = [];
  const ref = async (r: { id: string; name: string | null }) => {
    const byId = await idOf(r.id);
    if (byId || !r.name) return byId;
    const m = byName(r.name);
    if (!m) unclear.add(r.name);
    return m?.id ?? null;
  };
  let updated = 0, added = 0; const missing: string[] = [];
  const seen = new Set<number>();
  // first pass: find (or add) everyone, so managers listed lower down the file are known
  const pks: (number | null)[] = [];
  for (const r of rows) {
    let pk = await idOf(r.staff_id);
    if (!pk && r.name) {
      const m = byName(r.name);
      if (m && !seen.has(m.id)) { pk = m.id; if (m.fuzzy) fuzzy.push(`${r.name} → ${m.fuzzy}`); }
    }
    if (!pk && opts.addMissing && r.name) {
      const sid = r.staff_id || (await nextProvisional());
      pk = (await one<{ id: number }>("INSERT INTO staff(staff_id,name,region,active,provisional) VALUES($1,$2,$3,TRUE,$4) RETURNING id",
        [sid, r.name.replace(/\s+/g, ' '), regionOf(r.location), !r.staff_id]))!.id;
      everyone.push({ id: pk, name: r.name, job_title: r.job_title });
      added++;
    }
    if (pk) seen.add(pk); else missing.push(r.staff_id || r.name || '?');
    pks.push(pk);
  }
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i], pk = pks[i];
    if (!pk) continue;
    const [f, s2, co, dl, di] = [await ref(r.first), await ref(r.second), await ref(r.co), await ref(r.dotted), await ref(r.director)].map((x) => (x === pk ? null : x));
    await q(`UPDATE staff SET email=COALESCE($2,email), unit=COALESCE($3,unit), job_title=COALESCE($4,job_title), joined=COALESCE($5,joined),
             first_line_id=COALESCE($6,first_line_id), second_line_id=COALESCE($7,second_line_id), co_reviewer_id=COALESCE($8,co_reviewer_id),
             dotted_line_id=COALESCE($9,dotted_line_id), director_id=COALESCE($10,director_id) WHERE id=$1`,
      [pk, r.email?.toLowerCase() || null, r.unit, r.job_title, r.joined, f, s2, co, dl, di]);
    // the old combined region is split by the person's location
    const reg = r.location ? regionOf(r.location) : null;
    if (reg === 'South-East' || reg === 'South-South') await q("UPDATE staff SET region=$2 WHERE id=$1 AND region='South-South & South-East'", [pk, reg]);
    // someone the old files had at Head Office but the headcount places upcountry (e.g. a regional manager in Port Harcourt)
    if (reg && !['Lagos', 'Head Office'].includes(reg)) await q("UPDATE staff SET region=$2 WHERE id=$1 AND region='Head Office'", [pk, reg]);
    updated++;
  }
  return { updated, added, missing, unclear: [...unclear], fuzzy, seen: [...seen] };
}
