import { getSession, audit } from '@/lib/auth';
import { trainingNeeds } from '@/lib/training-data';
import { toCsv } from '@/lib/util';

export const dynamic = 'force-dynamic';

/** One row per person per training: an invite list HR can sort and filter in Excel. */
export async function GET(req: Request) {
  const s = await getSession();
  if (!s || s.role !== 'hr_manager') return new Response('Not allowed', { status: 403 });
  const url = new URL(req.url);
  const src = url.searchParams.get('src') || '';
  if (!/^[cy]\d+$/.test(src)) return new Response('Bad request', { status: 400 });
  const unit = url.searchParams.get('unit') || '';
  const { byTraining } = await trainingNeeds(src);
  const rows: unknown[][] = [];
  for (const g of byTraining) for (const p of g.who) if (!unit || p.unit === unit)
    rows.push([g.t.title, p.staff_id, p.name, p.unit, p.region, p.needs.get(g.t.id)!.map((e) => `${e.from}: ${e.text}`).join(' | ')]);
  await audit(s.role, 'csv_export', `training needs ${src}${unit ? ' ' + unit : ''}`);
  return new Response(toCsv(['Training', 'Staff ID', 'Name', 'Unit / region', 'Region', 'Why'], rows),
    { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename=NETOP_Training_Needs.csv', 'Cache-Control': 'no-store' } });
}
