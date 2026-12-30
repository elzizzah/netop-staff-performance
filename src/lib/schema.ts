// Database schema. Runs once per server start (CREATE ... IF NOT EXISTS), so a new
// database sets itself up and an existing one is left as it is.
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings(
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS access_codes(
  role TEXT PRIMARY KEY,
  hash TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS templates(
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  kpi_weight REAL NOT NULL DEFAULT 70,
  comp_weight REAL NOT NULL DEFAULT 30,
  active BOOLEAN NOT NULL DEFAULT TRUE
);
ALTER TABLE templates ADD COLUMN IF NOT EXISTS unit TEXT;
CREATE TABLE IF NOT EXISTS template_items(
  id SERIAL PRIMARY KEY,
  template_id INTEGER NOT NULL REFERENCES templates(id) ON DELETE CASCADE,
  section TEXT NOT NULL CHECK (section IN ('A','B')),
  grp TEXT NOT NULL,
  text TEXT NOT NULL,
  weight REAL NOT NULL DEFAULT 0,
  ord INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS staff(
  id SERIAL PRIMARY KEY,
  staff_id TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  region TEXT NOT NULL,
  unit TEXT,
  job_title TEXT,
  email TEXT,
  joined TEXT,
  first_line_id INTEGER REFERENCES staff(id),
  second_line_id INTEGER REFERENCES staff(id),
  template_id INTEGER REFERENCES templates(id),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  provisional BOOLEAN NOT NULL DEFAULT TRUE,
  id_name TEXT,
  id_guess INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS staff_ids(
  staff_pk INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  sid TEXT UNIQUE NOT NULL
);
CREATE TABLE IF NOT EXISTS idlog(
  sid TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  status TEXT,
  assigned BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE TABLE IF NOT EXISTS alias(
  norm TEXT NOT NULL,
  region TEXT NOT NULL,
  staff_pk INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  UNIQUE(norm, region)
);
CREATE TABLE IF NOT EXISTS results(
  id SERIAL PRIMARY KEY,
  staff_pk INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  year INTEGER NOT NULL,
  mid REAL,
  year_end REAL,
  rating TEXT,
  date TEXT,
  feedback TEXT,
  dev TEXT,
  probation TEXT,
  cl BOOLEAN NOT NULL DEFAULT FALSE,
  source TEXT NOT NULL DEFAULT 'workbook',
  UNIQUE(staff_pk, year)
);
CREATE TABLE IF NOT EXISTS cycles(
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('mid','year_end')),
  year INTEGER NOT NULL,
  opens_on DATE NOT NULL,
  self_due DATE NOT NULL,
  first_due DATE NOT NULL,
  second_due DATE NOT NULL,
  closes_on DATE NOT NULL,
  response_hours INTEGER NOT NULL DEFAULT 48,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','scheduled','open','closed')),
  auto BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(kind, year)
);
CREATE TABLE IF NOT EXISTS appraisals(
  id SERIAL PRIMARY KEY,
  cycle_id INTEGER NOT NULL REFERENCES cycles(id) ON DELETE CASCADE,
  staff_pk INTEGER NOT NULL REFERENCES staff(id),
  first_line_id INTEGER REFERENCES staff(id),
  second_line_id INTEGER REFERENCES staff(id),
  template_id INTEGER NOT NULL REFERENCES templates(id),
  state TEXT NOT NULL DEFAULT 'self',
  self_submitted_at TIMESTAMPTZ,
  first_rated_at TIMESTAMPTZ,
  confirm1_due TIMESTAMPTZ,
  confirm1 TEXT,
  disagree1 TEXT,
  reply1 TEXT,
  reply1_kept BOOLEAN,
  reply1_at TIMESTAMPTZ,
  second_rated_at TIMESTAMPTZ,
  second_reason TEXT,
  confirm2_due TIMESTAMPTZ,
  confirm2 TEXT,
  disagree2 TEXT,
  final_at TIMESTAMPTZ,
  first_a REAL, first_b REAL, first_total REAL,
  a_score REAL, b_score REAL, total REAL, rating TEXT,
  strengths TEXT, skill_gaps TEXT, self_comment TEXT,
  mgr_feedback TEXT, dev_areas TEXT,
  returned_note TEXT,
  UNIQUE(cycle_id, staff_pk)
);
CREATE TABLE IF NOT EXISTS responses(
  appraisal_id INTEGER NOT NULL REFERENCES appraisals(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES template_items(id),
  self_rating INTEGER,
  first_rating INTEGER,
  second_rating INTEGER,
  comment TEXT,
  PRIMARY KEY(appraisal_id, item_id)
);
CREATE TABLE IF NOT EXISTS email_log(
  id SERIAL PRIMARY KEY,
  ts TIMESTAMPTZ NOT NULL DEFAULT now(),
  to_addr TEXT NOT NULL,
  cc TEXT,
  subject TEXT NOT NULL,
  template TEXT NOT NULL,
  appraisal_id INTEGER,
  status TEXT NOT NULL,
  error TEXT,
  dedupe TEXT UNIQUE
);
CREATE TABLE IF NOT EXISTS audit(
  id SERIAL PRIMARY KEY,
  ts TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor TEXT,
  action TEXT NOT NULL,
  detail TEXT,
  ip TEXT
);
CREATE TABLE IF NOT EXISTS login_fail(
  key TEXT NOT NULL,
  ts TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_results_staff ON results(staff_pk);
CREATE INDEX IF NOT EXISTS idx_appr_cycle ON appraisals(cycle_id);
CREATE INDEX IF NOT EXISTS idx_appr_first ON appraisals(first_line_id);
CREATE INDEX IF NOT EXISTS idx_appr_second ON appraisals(second_line_id);
CREATE INDEX IF NOT EXISTS idx_login_fail ON login_fail(key, ts);
-- reporting lines beyond first/second-line (HR feedback, Dec 2026)
ALTER TABLE staff ADD COLUMN IF NOT EXISTS co_reviewer_id INTEGER REFERENCES staff(id);   -- joint reviewer who must agree the first-line rating (e.g. Head of Support for FSOs)
ALTER TABLE staff ADD COLUMN IF NOT EXISTS dotted_line_id INTEGER REFERENCES staff(id);   -- dotted-line manager: sees the appraisal and gives input
ALTER TABLE staff ADD COLUMN IF NOT EXISTS director_id INTEGER REFERENCES staff(id);      -- line director: signs off after HR
ALTER TABLE appraisals ADD COLUMN IF NOT EXISTS co_reviewer_id INTEGER REFERENCES staff(id);
ALTER TABLE appraisals ADD COLUMN IF NOT EXISTS dotted_line_id INTEGER REFERENCES staff(id);
ALTER TABLE appraisals ADD COLUMN IF NOT EXISTS director_id INTEGER REFERENCES staff(id);
ALTER TABLE appraisals ADD COLUMN IF NOT EXISTS co_note TEXT;
ALTER TABLE appraisals ADD COLUMN IF NOT EXISTS co_agreed_at TIMESTAMPTZ;
ALTER TABLE appraisals ADD COLUMN IF NOT EXISTS co_returned TEXT;
ALTER TABLE appraisals ADD COLUMN IF NOT EXISTS dotted_note TEXT;
ALTER TABLE appraisals ADD COLUMN IF NOT EXISTS dotted_at TIMESTAMPTZ;
ALTER TABLE appraisals ADD COLUMN IF NOT EXISTS managers_done_at TIMESTAMPTZ;
ALTER TABLE appraisals ADD COLUMN IF NOT EXISTS hr_signoff_at TIMESTAMPTZ;
ALTER TABLE appraisals ADD COLUMN IF NOT EXISTS hr_signoff_note TEXT;
ALTER TABLE appraisals ADD COLUMN IF NOT EXISTS dir_signoff_at TIMESTAMPTZ;
ALTER TABLE appraisals ADD COLUMN IF NOT EXISTS dir_signoff_by TEXT;
ALTER TABLE appraisals ADD COLUMN IF NOT EXISTS dir_signoff_note TEXT;
ALTER TABLE appraisals ADD COLUMN IF NOT EXISTS signoff_returned TEXT;
ALTER TABLE appraisals ADD COLUMN IF NOT EXISTS own_aspects TEXT;
ALTER TABLE cycles ADD COLUMN IF NOT EXISTS hr_signed_at TIMESTAMPTZ;
ALTER TABLE cycles ADD COLUMN IF NOT EXISTS hr_note TEXT;
ALTER TABLE cycles ADD COLUMN IF NOT EXISTS ed_signed_at TIMESTAMPTZ;
ALTER TABLE cycles ADD COLUMN IF NOT EXISTS ed_by TEXT;
ALTER TABLE cycles ADD COLUMN IF NOT EXISTS ed_note TEXT;
ALTER TABLE cycles ADD COLUMN IF NOT EXISTS md_signed_at TIMESTAMPTZ;
ALTER TABLE cycles ADD COLUMN IF NOT EXISTS md_by TEXT;
ALTER TABLE cycles ADD COLUMN IF NOT EXISTS md_note TEXT;
ALTER TABLE cycles ADD COLUMN IF NOT EXISTS signoff_back_note TEXT;
ALTER TABLE cycles ADD COLUMN IF NOT EXISTS signoff_back_by TEXT;
ALTER TABLE cycles ADD COLUMN IF NOT EXISTS signoff_back_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_appr_state ON appraisals(state);
-- Admin and Human Resources are separate units (only changes forms still on the old combined name)
UPDATE templates SET unit = CASE WHEN lower(name) LIKE 'human resources%' THEN 'Human Resources' ELSE 'Admin' END WHERE unit = 'Admin & HR';
`;
