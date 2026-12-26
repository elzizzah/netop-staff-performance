import { timingSafeEqual } from 'node:crypto';
import { tick } from '@/lib/cron';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Called every hour by cron-job.org (free). Send the secret as a header:  Authorization: Bearer <CRON_SECRET>
function authorised(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return false;
  const got = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const A = Buffer.from(got), B = Buffer.from(secret);
  return A.length === B.length && timingSafeEqual(A, B);
}

export async function GET(req: Request) {
  if (!authorised(req)) return Response.json({ ok: false, error: 'unauthorised' }, { status: 401 });
  try {
    const log = await tick();
    return Response.json({ ok: true, done: log });
  } catch (e: any) {
    console.error('cron failed', e);
    return Response.json({ ok: false, error: 'scheduler error — see server logs' }, { status: 500 });
  }
}
