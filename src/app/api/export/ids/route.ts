import { getSession, audit } from '@/lib/auth';
import { q } from '@/lib/db';
import { toCsv } from '@/lib/util';

export const dynamic = 'force-dynamic';

export async function GET() {
  const s = await getSession();
  if (!s || s.role !== 'hr_manager') return new Response('Not allowed', { status: 403 });
  await audit('hr_manager', 'ids_export');
  const rows = await q(`SELECT s.*, (SELECT string_agg(sid, ' / ') FROM staff_ids x WHERE x.staff_pk=s.id) AS extra FROM staff s ORDER BY region, lower(name)`);
  const csv = toCsv(['Staff ID(s)', 'Full Name', 'Region', 'Active', 'ID status'], rows.map((r) => [r.staff_id + (r.extra ? ' / ' + r.extra : ''), r.name, r.region, r.active ? 1 : 0,
    r.provisional ? 'PROVISIONAL' : r.id_guess === 1 ? 'CONFIRM: best guess' : r.id_guess === 2 ? 'Two ID cards' : 'official']));
  return new Response(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename=NETOP_Staff_IDs.csv', 'Cache-Control': 'no-store' } });
}
