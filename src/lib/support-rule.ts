import 'server-only';
// Support unit routing (HR, Dec 2026). Field staff are grouped in 4 regions (South-West, South-East, South-South, North), plus Lagos.
//  - Upcountry FSOs: regional manager (team lead) rates → Head of Support agrees → Head of Operations.
//  - Lagos FSOs: Lagos FSO team lead rates → Head of Support agrees → Head of Operations.
//  - Support officers / specialists, including the Lagos FSO team lead: Head of Support rates → Head of Operations (unchanged).
// An FSO outside Lagos whom the headcount puts under the Head of Support (e.g. Ogun, Oyo) goes to the regional manager of their region.
import { q } from './db';
import { getSettings } from './data';

const FSO = "(job_title ILIKE '%field support%' OR job_title ILIKE '%fso%')";

export async function applySupportRule(): Promise<{ lagos: number; upcountry: number; moved: number }> {
  const { headOfSupport: hs, lagosFsoLead: lead } = await getSettings();
  if (!hs) return { lagos: 0, upcountry: 0, moved: 0 };
  const hq = [hs, lead ?? -1];
  // 1. Upcountry FSOs listed under the Head of Support / Lagos lead → their region's regional manager
  //    (the person who is team lead for most FSOs in that region).
  const rms = await q<{ region: string; rm: number }>(`SELECT DISTINCT ON (region) region, first_line_id AS rm FROM staff
      WHERE active AND ${FSO} AND region <> 'Lagos' AND first_line_id IS NOT NULL AND first_line_id <> ALL($1::int[])
      GROUP BY region, first_line_id ORDER BY region, COUNT(*) DESC`, [hq]);
  let moved = 0;
  for (const { region, rm } of rms) {
    moved += (await q(`UPDATE staff SET first_line_id=$1 WHERE active AND ${FSO} AND region=$2 AND id <> ALL($3::int[])
        AND first_line_id = ANY($3::int[]) RETURNING id`, [rm, region, hq])).length;
  }
  // 2. Lagos FSOs: Lagos team lead rates first, the Head of Support agrees
  let lagos = 0;
  if (lead && lead !== hs) {
    lagos = (await q(`UPDATE staff SET first_line_id=$2, co_reviewer_id=$1
        WHERE active AND id NOT IN ($1,$2) AND ${FSO} AND region='Lagos' AND first_line_id IN ($1,$2) RETURNING id`, [hs, lead])).length;
  }
  // 3. Every other FSO: the Head of Support agrees after the team lead
  const upcountry = (await q(`UPDATE staff SET co_reviewer_id=$1
      WHERE active AND id<>$1 AND ${FSO} AND first_line_id IS NOT NULL AND first_line_id <> ALL($2::int[]) RETURNING id`, [hs, hq])).length;
  return { lagos, upcountry, moved };
}
