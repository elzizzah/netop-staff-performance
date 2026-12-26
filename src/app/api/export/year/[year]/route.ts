import { getSession, audit } from '@/lib/auth';
import { yearReport } from '@/lib/data';
import { pct, PASS_MARK } from '@/lib/rules';
import { toCsv } from '@/lib/util';

export const dynamic = 'force-dynamic';

export async function GET(_: Request, { params }: { params: Promise<{ year: string }> }) {
  const s = await getSession();
  if (!s || (s.role !== 'hr_manager' && s.role !== 'director')) return new Response('Not allowed', { status: 403 });
  const Y = Number((await params).year);
  const r = await yearReport(Y);
  await audit(s.role, 'csv_export', String(Y));
  const conf: Record<string, string> = { due: 'DUE FOR CONFIRMATION', notpassed: 'NOT YET PASSED', pending: 'AWAITING SCORES', listed: 'ON LIST', listed_mid: 'ON LIST' };
  const rows = r.d.map(({ p, rec, st, cf }) => [p.s.staff_id, p.s.name, p.s.region, rec.mid !== null ? pct(rec.mid) : '', rec.year_end !== null ? pct(rec.year_end) : '', rec.rating, rec.date,
    rec.year_end !== null ? (rec.year_end < PASS_MARK - 1e-9 ? (rec.mid ? 'YES' : 'NEW STAFF') : 'NO') : rec.mid && rec.mid < PASS_MARK - 1e-9 ? 'AT RISK (mid-year)' : '',
    rec.year_end !== null ? (st?.eligible && st.year === Y ? 'YES' : 'NO') : '', cf ? conf[cf.status] || '' : '', rec.feedback, rec.dev]);
  const csv = toCsv(['Staff ID', 'Name', 'Region', 'Mid-year', 'Year-end', 'Rating', 'Date appraised', 'Probation (year-end<70%)', 'Promotion eligible', 'Confirmation (new staff)', 'Manager feedback', 'Development areas'], rows);
  return new Response(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename=NETOP_Appraisal_Details_${Y}.csv`, 'Cache-Control': 'no-store' } });
}
