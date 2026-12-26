import { getSession, audit } from '@/lib/auth';
import { allPeople } from '@/lib/data';
import { pct } from '@/lib/rules';
import { toCsv } from '@/lib/util';

export const dynamic = 'force-dynamic';

export async function GET() {
  const s = await getSession();
  if (!s || (s.role !== 'hr_manager' && s.role !== 'director')) return new Response('Not allowed', { status: 403 });
  const people = await allPeople({ activeOnly: true });
  await audit(s.role, 'csv_export', 'staff records');
  const csv = toCsv(['Staff ID', 'Name', 'Region', 'Unit', 'Job title', 'Email', 'Mid-year', 'Year-end', 'Rating', 'Probation', 'Promotion eligible', 'Confirmation'],
    people.map((p) => [p.s.staff_id, p.s.name, p.s.region, p.s.unit, p.s.job_title, p.s.email, pct(p.st?.mid), pct(p.st?.year_end), p.st?.rating,
      p.st?.probation ? (p.st.basis === 'year' ? 'PROBATION' : 'At risk (mid-year)') : p.st ? 'Clear' : '', p.st?.eligible ? 'YES' : 'NO', p.cf?.status || '']));
  return new Response(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename=NETOP_Staff_Records.csv', 'Cache-Control': 'no-store' } });
}
