import * as XLSX from '@e965/xlsx';
import { getSession, audit } from '@/lib/auth';
import { q } from '@/lib/db';

export const dynamic = 'force-dynamic';

/** Excel file with every active staff member already filled in. HR adds the missing emails, units, job titles and managers, then uploads it back. */
export async function GET() {
  const s = await getSession();
  if (!s || s.role !== 'hr_manager') return new Response('Not allowed', { status: 403 });
  const staff = await q<Record<string, string | null>>(
    `SELECT s.staff_id, s.name, s.region, s.email, s.unit, s.job_title, s.joined,
            f.staff_id AS f_id, f.name AS f_name, sl.staff_id AS s_id, sl.name AS s_name,
            co.name AS co_name, dl.name AS dl_name, di.name AS di_name
       FROM staff s LEFT JOIN staff f ON f.id=s.first_line_id LEFT JOIN staff sl ON sl.id=s.second_line_id
       LEFT JOIN staff co ON co.id=s.co_reviewer_id LEFT JOIN staff dl ON dl.id=s.dotted_line_id LEFT JOIN staff di ON di.id=s.director_id
      WHERE s.active ORDER BY s.region, s.name`);
  const forms = await q<{ name: string; unit: string | null }>('SELECT name, unit FROM templates WHERE active ORDER BY unit, name');

  const head = ['Staff ID', 'Full name', 'Region', 'Email', 'Unit', 'Job title', 'First-line staff ID', 'First-line name', 'Second-line staff ID', 'Second-line name',
    'Joint reviewer name', 'Dotted-line name', 'Line director', 'Date joined'];
  const rows = staff.map((r) => [r.staff_id, r.name, r.region, r.email, r.unit, r.job_title, r.f_id, r.f_name, r.s_id, r.s_name, r.co_name, r.dl_name, r.di_name, r.joined]);
  const sheet = XLSX.utils.aoa_to_sheet([head, ...rows]);
  sheet['!cols'] = [10, 28, 22, 30, 18, 34, 16, 26, 16, 26, 24, 24, 24, 12].map((wch) => ({ wch }));
  sheet['!autofilter'] = { ref: `A1:N${rows.length + 1}` };

  const units = [...new Set(forms.map((f) => f.unit).filter(Boolean))] as string[];
  const lists = XLSX.utils.aoa_to_sheet([['Units', '', 'Job titles that have a form', 'Unit of that form'],
    ...Array.from({ length: Math.max(units.length, forms.length) }, (_, i) => [units[i] ?? '', '', forms[i]?.name ?? '', forms[i]?.unit ?? ''])]);
  lists['!cols'] = [{ wch: 26 }, { wch: 3 }, { wch: 44 }, { wch: 26 }];

  const how = XLSX.utils.aoa_to_sheet([
    ['How to fill the staff directory'], [''],
    ['1. Fill the empty cells on the "Staff directory" sheet: Email, Unit, Job title, and the managers.'],
    ['2. Managers: type the manager’s Staff ID, or only their full name exactly as in the "Full name" column.'],
    ['3. Job title: use the names on the "Lists" sheet where possible, so each person gets the right appraisal form.'],
    ['4. Optional: Joint reviewer (must agree the first-line rating, e.g. Head of Support for FSOs), Dotted-line (gives input), Line director (signs off after HR).'],
    ['   Do not change the Staff ID, Full name or Region columns.'],
    ['5. You can fill part of it and upload; only filled cells are changed. Upload again later to add the rest.'],
    ['6. Upload it in the portal: Manage → 3. Staff directory → Upload staff directory.'],
  ]);
  how['!cols'] = [{ wch: 110 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet, 'Staff directory');
  XLSX.utils.book_append_sheet(wb, how, 'How to fill');
  XLSX.utils.book_append_sheet(wb, lists, 'Lists');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  await audit(s.role, 'directory_export', `${rows.length} staff`);
  return new Response(new Uint8Array(buf), { headers: {
    'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': 'attachment; filename=NETOP_Staff_Directory.xlsx', 'Cache-Control': 'no-store' } });
}
