import 'server-only';
import { one } from './db';

export async function isManager(pk: number) {
  const r = await one(`SELECT 1 FROM staff WHERE active AND (first_line_id=$1 OR second_line_id=$1 OR co_reviewer_id=$1 OR dotted_line_id=$1)
    UNION SELECT 1 FROM appraisals WHERE first_line_id=$1 OR second_line_id=$1 OR co_reviewer_id=$1 OR dotted_line_id=$1 LIMIT 1`, [pk]);
  return !!r;
}
/** Line directors sign off their people's appraisals. */
export async function isDirector(pk: number) {
  return !!(await one('SELECT 1 FROM staff WHERE active AND director_id=$1 UNION SELECT 1 FROM appraisals WHERE director_id=$1 LIMIT 1', [pk]));
}
export async function me(pk: number) {
  return one<{ id: number; name: string; staff_id: string; region: string; unit: string | null; job_title: string | null }>('SELECT * FROM staff WHERE id=$1', [pk]);
}
