import 'server-only';
// Demo team for the TEST site only (DEMO_MODE=1): fictional people who show every step,
// including the FSO joint review (regional manager → Head of Support → Operations Manager), a dotted line and sign-off.
import { q, one } from './db';
import { firstRated, coAgreed, respond, secondRated } from './workflow';
import { templateItems, setSetting } from './data';

export const demoOn = () => process.env.DEMO_MODE === '1';

type P = { sid: string; name: string; title: string; unit: string; region: string };
const PEOPLE: P[] = [
  { sid: 'DEMO-01', name: 'Ada Demo', title: 'Regional Manager', unit: 'Business Development', region: 'North' },
  { sid: 'DEMO-02', name: 'Bayo Demo', title: 'Head of Support', unit: 'Support', region: 'Head Office' },
  { sid: 'DEMO-03', name: 'Chika Demo', title: 'Operations Manager', unit: 'Management & Operations', region: 'Head Office' },
  { sid: 'DEMO-04', name: 'Dayo Demo', title: 'Executive Director', unit: 'Management & Operations', region: 'Head Office' },
  { sid: 'DEMO-05', name: 'Efe Demo', title: 'Field Support Engineer', unit: 'Support', region: 'North' },
  { sid: 'DEMO-06', name: 'Femi Demo', title: 'Field Support Engineer', unit: 'Support', region: 'North' },
  { sid: 'DEMO-07', name: 'Grace Demo', title: 'Admin Officer', unit: 'Admin', region: 'Head Office' },
  { sid: 'DEMO-08', name: 'Hauwa Demo', title: 'Human Resources Manager', unit: 'Human Resources', region: 'Head Office' },
  { sid: 'DEMO-09', name: 'Ifeoma Demo', title: 'Managing Director', unit: 'Management & Operations', region: 'Head Office' },
];
export const DEMO_ROLES: Record<string, string> = {
  'DEMO-01': 'Regional manager (team lead) — rates the FSOs first',
  'DEMO-02': 'Head of Support — joint reviewer, must agree FSO ratings',
  'DEMO-03': 'Head of Operations — second-line manager',
  'DEMO-04': 'Executive Director — signs off the whole appraisal after HR',
  'DEMO-05': 'FSO — self-assessment done, waiting for the regional manager',
  'DEMO-06': 'FSO — finished: rated, agreed, reviewed and accepted',
  'DEMO-07': 'Admin Officer — rated once by the Head of Operations; dotted line to HR',
  'DEMO-08': 'HR Manager (as staff) — dotted-line manager for Admin',
  'DEMO-09': 'Managing Director — last sign-off of the whole appraisal',
};

export async function demoPeople() {
  return q<{ id: number; staff_id: string; name: string; job_title: string | null }>("SELECT id, staff_id, name, job_title FROM staff WHERE staff_id LIKE 'DEMO-%' AND active ORDER BY staff_id");
}

export async function resetDemo() {
  const ids = (await q<{ id: number }>("SELECT id FROM staff WHERE staff_id LIKE 'DEMO-%'")).map((r) => r.id);
  if (ids.length) {
    await q('DELETE FROM responses WHERE appraisal_id IN (SELECT id FROM appraisals WHERE staff_pk = ANY($1::int[]))', [ids]);
    await q('DELETE FROM email_log WHERE appraisal_id IN (SELECT id FROM appraisals WHERE staff_pk = ANY($1::int[]))', [ids]);
    await q('DELETE FROM appraisals WHERE staff_pk = ANY($1::int[])', [ids]);
    await q('DELETE FROM results WHERE staff_pk = ANY($1::int[])', [ids]);
    await q('UPDATE staff SET first_line_id=NULL, second_line_id=NULL, co_reviewer_id=NULL, dotted_line_id=NULL, director_id=NULL WHERE id = ANY($1::int[])', [ids]);
    await q('DELETE FROM staff WHERE id = ANY($1::int[])', [ids]);
  }
}

export async function seedDemo() {
  await resetDemo();
  // a form whose weights total 100%, for demo managers whose own job has no form
  const safe = await one<{ id: number }>(`SELECT t.id FROM templates t JOIN template_items i ON i.template_id=t.id AND i.section='A'
     WHERE t.active GROUP BY t.id HAVING ABS(SUM(i.weight)-100) < 0.01 ORDER BY t.id LIMIT 1`);
  const pk: Record<string, number> = {};
  for (const p of PEOPLE) {
    pk[p.sid] = (await one<{ id: number }>(`INSERT INTO staff(staff_id,name,region,unit,job_title,active,provisional) VALUES($1,$2,$3,$4,$5,TRUE,FALSE) RETURNING id`,
      [p.sid, p.name, p.region, p.unit, p.title]))!.id;
  }
  const set = (sid: string, f: Partial<Record<'first_line_id' | 'second_line_id' | 'co_reviewer_id' | 'dotted_line_id' | 'director_id' | 'template_id', number | null>>) =>
    q(`UPDATE staff SET ${Object.keys(f).map((k, i) => `${k}=$${i + 2}`).join(', ')} WHERE id=$1`, [pk[sid], ...Object.values(f)]);
  for (const fso of ['DEMO-05', 'DEMO-06'])
    await set(fso, { first_line_id: pk['DEMO-01'], co_reviewer_id: pk['DEMO-02'], second_line_id: pk['DEMO-03'], director_id: pk['DEMO-04'] });
  await set('DEMO-07', { first_line_id: pk['DEMO-03'], dotted_line_id: pk['DEMO-08'], second_line_id: pk['DEMO-03'], director_id: pk['DEMO-04'] }); // one rater: the HOO
  for (const m of ['DEMO-01', 'DEMO-02', 'DEMO-03', 'DEMO-04', 'DEMO-08', 'DEMO-09']) await set(m, { template_id: safe?.id ?? null, director_id: m === 'DEMO-04' || m === 'DEMO-09' ? null : pk['DEMO-04'] });
  // the demo ED and MD sign off the whole appraisal (test site only)
  await setSetting('edStaff', pk['DEMO-04']); await setSetting('mdStaff', pk['DEMO-09']);

  // an open appraisal to hold the demo forms
  let c = await one<{ id: number; response_hours: number }>("SELECT id, response_hours FROM cycles WHERE status='open' ORDER BY opens_on DESC LIMIT 1");
  if (!c) {
    const y = new Date().getFullYear() + 10; // far from real appraisals (one per kind and year)
    const d = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
    c = (await one<{ id: number; response_hours: number }>(`INSERT INTO cycles(name,kind,year,opens_on,self_due,first_due,second_due,closes_on,status,auto)
      VALUES($1,'mid',$2,$3,$4,$5,$6,$7,'open',FALSE) RETURNING id, response_hours`, [`Demo ${y}`, y, d(0), d(4), d(8), d(12), d(13)]))!;
  }
  const formFor = async (sid: string) => {
    const s = await one<{ job_title: string }>('SELECT job_title FROM staff WHERE id=$1', [pk[sid]]);
    return (await one<{ id: number }>("SELECT id FROM templates WHERE active AND lower(name) LIKE $1 ORDER BY id LIMIT 1",
      [s!.job_title.toLowerCase().startsWith('field support') ? 'field support%' : 'admin officer%']))?.id ?? safe?.id;
  };
  const ap: Record<string, number> = {};
  for (const sid of ['DEMO-05', 'DEMO-06', 'DEMO-07']) {
    const s = (await one('SELECT * FROM staff WHERE id=$1', [pk[sid]]))!;
    ap[sid] = (await one<{ id: number }>(`INSERT INTO appraisals(cycle_id,staff_pk,first_line_id,second_line_id,template_id,co_reviewer_id,dotted_line_id,director_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [c.id, s.id, s.first_line_id, s.second_line_id, await formFor(sid), s.co_reviewer_id, s.dotted_line_id, s.director_id]))!.id;
  }
  // self-assessments filled in, as the employees would
  for (const sid of ['DEMO-05', 'DEMO-06', 'DEMO-07']) {
    const a = await one<{ id: number; template_id: number }>('SELECT id, template_id FROM appraisals WHERE id=$1', [ap[sid]]);
    for (const i of await templateItems(a!.template_id)) if (i.section === 'B')
      await q('INSERT INTO responses(appraisal_id,item_id,self_rating) VALUES($1,$2,$3)', [a!.id, i.id, 3 + (i.id % 3 === 0 ? 1 : 0)]);
    await q(`UPDATE appraisals SET state='first', self_submitted_at=now(), strengths='Fast response to merchant calls', skill_gaps='Excel reporting; time management' WHERE id=$1`, [a!.id]);
  }
  await q("UPDATE appraisals SET dotted_note='Very reliable with front-desk records; needs to improve follow-up on visitor logs.', dotted_at=now() WHERE id=$1", [ap['DEMO-07']]);
  // Femi: walked through every manager step, so his form is final
  const f = ap['DEMO-06'];
  const items = await templateItems((await one<{ template_id: number }>('SELECT template_id FROM appraisals WHERE id=$1', [f]))!.template_id);
  for (const i of items) await q(`INSERT INTO responses(appraisal_id,item_id,first_rating) VALUES($1,$2,$3)
     ON CONFLICT (appraisal_id,item_id) DO UPDATE SET first_rating=excluded.first_rating`, [f, i.id, i.section === 'A' ? 3 : 4]);
  await q("UPDATE appraisals SET mgr_feedback='Consistent; strong merchant relationships.', dev_areas='Excel reporting' WHERE id=$1", [f]);
  await firstRated(f); await coAgreed(f, 'Agreed with the regional manager.'); await respond(f, 1, true, '');
  for (const i of items) await q('UPDATE responses SET second_rating=first_rating WHERE appraisal_id=$1 AND item_id=$2', [f, i.id]);
  await secondRated(f, ''); await respond(f, 2, true, '');
  return { people: PEOPLE.length, cycle: c.id };
}
