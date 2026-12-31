import 'server-only';
import { SCHEMA } from './schema';
import roleForms from './role-forms-2026.json';

// One small adapter so the same SQL runs on:
//  - PGlite (Postgres compiled to WebAssembly, stored in ./data/pg) for local development — no install needed
//  - a real PostgreSQL (Neon / Vercel Postgres / any) in production, via DATABASE_URL
export type Row = Record<string, any>;
type Runner = { query: (text: string, params?: unknown[]) => Promise<Row[]>; exec: (text: string) => Promise<void> };

const g = globalThis as unknown as { __db?: Promise<Runner>; __ready?: Promise<void>; __readyFor?: string };

// On Cloudflare Workers a database connection cannot be shared between requests, so there each query
// opens its own short connection (fast with Cloudflare Hyperdrive in front of the database).
const onWorkers = typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers';

function dbUrl() {
  // forgive common paste mistakes: quotes, spaces, or the name pasted twice ("DATABASE_URL=DATABASE_URL=postgresql://…")
  return (process.env.DATABASE_URL || '').trim().replace(/^(DATABASE_URL=)+/, '').replace(/^["']|["']$/g, '');
}

/** Cloudflare: Hyperdrive's connection string if the HYPERDRIVE binding exists, else DATABASE_URL. */
async function workersUrl() {
  try {
    const { getCloudflareContext } = await import('@opennextjs/cloudflare');
    const env = (await getCloudflareContext({ async: true })).env as { HYPERDRIVE?: { connectionString: string } };
    if (env.HYPERDRIVE?.connectionString) return env.HYPERDRIVE.connectionString;
  } catch { /* not running under OpenNext */ }
  return dbUrl();
}

async function connect(): Promise<Runner> {
  const url = dbUrl();
  if (process.env.VERCEL && !/^postgres(ql)?:\/\//.test(url))
    throw new Error('DATABASE_URL is missing or is not a postgres:// link. Fix it in Vercel → Settings → Environment Variables, then redeploy.');
  if (onWorkers) {
    const postgres = (await import('postgres')).default;
    const once = async <T,>(fn: (sql: ReturnType<typeof postgres>) => Promise<T>) => {
      // Cloudflare cannot do Postgres "channel binding" (Neon's links add channel_binding=require); TLS stays on via sslmode.
      const target = (await workersUrl()).replace(/([?&])channel_binding=[^&]*&?/, '$1').replace(/[?&]$/, '');
      if (!/^postgres(ql)?:\/\//.test(target)) throw new Error('DATABASE_URL is missing or is not a postgres:// link. Add it in Cloudflare → Workers → netop-performance-management → Settings → Variables and Secrets, then redeploy.');
      const sql = postgres(target, { max: 1, prepare: false, fetch_types: false, onnotice: () => {} });
      try { return await fn(sql); }
      catch (e) { const x = e as { message?: string; code?: string }; console.error('[db] query failed:', x?.code || '', x?.message || String(e)); throw e; }
      finally { await sql.end({ timeout: 1 }).catch(() => undefined); }
    };
    // Queries go over Neon's HTTP endpoint: one quick web request each, no new database connection.
    // (Opening a Postgres connection per query from Cloudflare is slow; Hyperdrive would fix that but is not on the free plan.)
    // The table setup (many statements at once) and any non-Neon database still use a normal connection.
    const { neon } = await import('@neondatabase/serverless');
    let http: ReturnType<typeof neon> | null = null;
    let httpBroken = false;
    const viaHttp = async (text: string, params: unknown[]) => {
      if (!http) {
        const target = (await workersUrl()).replace(/([?&])channel_binding=[^&]*&?/, '$1').replace(/[?&]$/, '');
        http = neon(target);
      }
      return (await http.query(text, params as any[])) as unknown as Row[];
    };
    return {
      query: async (text, params = []) => {
        if (!httpBroken && /neon\.tech/.test(dbUrl())) {
          try { return await viaHttp(text, params); }
          catch (e) {
            const code = (e as { code?: string })?.code;
            if (code && /^[0-9A-Z]{5}$/.test(code)) { console.error('[db] query failed:', code, (e as Error).message); throw e; } // a real SQL error
            console.error('[db] Neon HTTP not usable, using a normal connection:', (e as Error)?.message);
            httpBroken = true;
          }
        }
        return once(async (sql) => (await sql.unsafe(text, params as any[])) as unknown as Row[]);
      },
      exec: (text) => once(async (sql) => { await sql.unsafe(text); }),
    };
  }
  if (url && /^postgres(ql)?:\/\//.test(url)) {
    const postgres = (await import('postgres')).default;
    const sql = postgres(url, { max: 5, idle_timeout: 20, prepare: false, onnotice: () => {} });
    return {
      query: async (text, params = []) => (await sql.unsafe(text, params as any[])) as unknown as Row[],
      exec: async (text) => { await sql.unsafe(text); },
    };
  }
  // local development only: kept out of the Cloudflare bundle
  const pgliteName = '@electric-sql/pglite';
  const { PGlite } = await import(/* webpackIgnore: true */ pgliteName);
  const dir = process.env.PGLITE_DIR || './data/pg';
  // PGlite does not create missing parent folders (Windows fails with ENOENT)
  const { mkdirSync } = await import('node:fs');
  const { dirname } = await import('node:path');
  mkdirSync(dirname(dir), { recursive: true });
  const pg = await PGlite.create(dir);
  return {
    query: async (text, params = []) => (await pg.query(text, params as any[])).rows as Row[],
    exec: async (text) => { await pg.exec(text); },
  };
}

function runner() {
  if (!g.__db) g.__db = connect().catch((e) => { g.__db = undefined; throw e; }); // retry next time instead of keeping the error
  return g.__db;
}

async function ready() {
  // re-check the tables when the app's code brings new columns (no restart needed after an update)
  if (g.__readyFor !== SCHEMA) { g.__ready = undefined; g.__readyFor = SCHEMA; }
  if (!g.__ready) {
    g.__ready = (async () => {
      const r = await runner();
      await r.exec(SCHEMA);
      await seedIfEmpty(r);
      await fillFormUnits(r);
    })().catch((e) => { g.__ready = undefined; throw e; });
  }
  return g.__ready;
}

/** Run a query with $1, $2 … parameters and get the rows back. */
export async function q<T = Row>(text: string, params: unknown[] = []): Promise<T[]> {
  await ready();
  return (await (await runner()).query(text, params)) as T[];
}
export async function one<T = Row>(text: string, params: unknown[] = []): Promise<T | undefined> {
  return (await q<T>(text, params))[0];
}

/** Gives each built-in role form its unit (only where HR has not set one). One statement. */
async function fillFormUnits(r: Runner) {
  const forms = roleForms.forms as { name: string; unit: string }[];
  const values = forms.map((_, i) => `($${i * 2 + 1}, $${i * 2 + 2})`).join(',');
  await r.query(`UPDATE templates t SET unit=v.unit FROM (VALUES ${values}) AS v(name, unit) WHERE t.unit IS NULL AND lower(t.name)=lower(v.name)`,
    forms.flatMap((f) => [f.name, f.unit]));
}

// Loads HR's 25 role forms (2026 templates) once. Staff get the form that matches their job title.
async function seedIfEmpty(r: Runner) {
  // claim the job first, so two servers starting together don't both load the forms
  const claim = await r.query("INSERT INTO settings(key,value) VALUES('role_forms_2026','loading') ON CONFLICT (key) DO NOTHING RETURNING key");
  if (!claim.length) return;
  try { await loadRoleForms(r); } catch (e) {
    await r.query("DELETE FROM settings WHERE key='role_forms_2026'"); // try again on the next start
    throw e;
  }
}
async function loadRoleForms(r: Runner) {
  const shared = roleForms.comp as { grp: string; text: string }[];
  for (const f of roleForms.forms as { name: string; kpi: { grp: string; text: string; w: number }[]; compOverride: Record<string, string> }[]) {
    const exists = await r.query('SELECT 1 FROM templates WHERE lower(name)=lower($1)', [f.name]);
    if (exists.length) continue;
    const id = (await r.query('INSERT INTO templates(name) VALUES($1) RETURNING id', [f.name]))[0].id;
    const rows: unknown[][] = [
      ...f.kpi.map((k) => ['A', k.grp, k.text, k.w]),
      ...shared.map((c, i) => ['B', c.grp, f.compOverride[i] ?? c.text, 0]),
    ];
    // one statement per form (fast on a remote database)
    const values = rows.map((_, i) => `($1,$${i * 5 + 2},$${i * 5 + 3},$${i * 5 + 4},$${i * 5 + 5},$${i * 5 + 6})`).join(',');
    await r.query(`INSERT INTO template_items(template_id,section,grp,text,weight,ord) VALUES ${values}`, [id, ...rows.flatMap((x, i) => [...x, i])]);
  }
  await r.query("UPDATE settings SET value='loaded' WHERE key='role_forms_2026'");
}
