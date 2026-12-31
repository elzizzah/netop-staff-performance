import { NextResponse } from 'next/server';
import { q } from '@/lib/db';

export const dynamic = 'force-dynamic';

/** Health check for the hosting: /api/health?key=<CRON_SECRET>. Says whether the database answers (no secrets in the reply). */
export async function GET(req: Request) {
  const key = new URL(req.url).searchParams.get('key');
  if (!process.env.CRON_SECRET || key !== process.env.CRON_SECRET) return NextResponse.json({ ok: false, error: 'add ?key=<CRON_SECRET>' }, { status: 401 });
  const env = { DATABASE_URL: !!process.env.DATABASE_URL, SESSION_SECRET: (process.env.SESSION_SECRET || '').length >= 32, SMTP: !!process.env.SMTP_USER && !!process.env.SMTP_PASS, APP_URL: process.env.APP_URL || null };
  const t = Date.now();
  try {
    const r = await q<{ n: number }>('SELECT COUNT(*)::int AS n FROM staff');
    return NextResponse.json({ ok: true, staff: r[0]?.n, ms: Date.now() - t, env });
  } catch (e) {
    const x = e as { message?: string; code?: string };
    const msg = String(x?.message || e).replace(/postgres(ql)?:\/\/\S+/g, '[database link]');
    return NextResponse.json({ ok: false, code: x?.code || null, error: msg, ms: Date.now() - t, env }, { status: 500 });
  }
}
