# NETOP Staff Performance Portal

Next.js app for NETOP Business Systems' twice-yearly staff appraisal.
It follows HR's own portal rules exactly (pass mark 70%, probation, promotion framework, new-staff confirmation) and automates the whole April and November process.

- **Staff**: self-assessment (competencies), accept or disagree with ratings, results history.
- **Managers**: rate KPIs and competencies for their team (first-line and second-line).
- **HR Manager**: full control. **Director**: view only.
- **Automatic**: invitations, reminders, 48-hour reply rule, moving to the second-line manager, closing, HR reports.

Stack: Next.js 15 · React 19 · TypeScript · Postgres (Neon on Vercel, built-in local database on a PC) · Gmail SMTP (Google Workspace) · cron-job.org (free scheduler) · optional Groq AI.

---

## 1. Run it on your PC (Windows)

Needs Node.js 20 or newer (`node -v`).

```powershell
cd netop-appraisal
copy .env.example .env.local
npm install
npm run dev
```

Open http://localhost:3000. Log in as HR Manager with the `HR_MANAGER_CODE` from `.env.local`.

No database install is needed: a local database is created in the `data` folder on first start. Without email settings, emails are only written to **Emails & reminders → log** (nothing is sent).

## 2. Bring in HR's existing data

HR Manager → **Manage** → **Import from the old portal** → upload `data/appraisal.db` from HR's Flask portal.
This copies staff, Staff IDs, past results, aliases and the ID log. Then:

1. **Manage → Staff directory**: upload the CSV (template: `/staff-directory-template.csv`) with each person's email, unit, job title, first-line and second-line manager Staff IDs.
2. **Form templates → Who gets which form**: check everyone has a form (see below).

### Role forms

HR's 25 role templates for 2026 (Driver, Accountant, Repairs Engineer, Field Support Engineers, …) are built in and load automatically.
Each person gets, in this order:

1. the form HR picked for them (Who gets which form), else
2. the form that matches their **job title** (e.g. "Config & Deployment Officer", "HR Manager", "FSO", "Repair Engineer" all match), else
3. the default form, if HR has set one.

Regional BDMs (North, South-West, South-South & South-East) get the **UPCOUNTRY** BDM form automatically.
Roles with no template (e.g. Regional Manager, Executive Director) show as **No form** — HR picks one.

The appraisal will not open while anyone has no form, or while a form in use has KPI weights that are not 100%. These three 2026 templates need fixing first: **Configuration & Deployment Officer (115%)**, **Configuration & Deployment Team Lead (99.5%)**, **Operations Manager (99.5%)**.

Next year: upload the new Excel templates in **Form templates → Upload HR role templates** (many files at once). A form already used in an appraisal is kept for history and a new version is added.

> `appraisal.db` holds real staff scores. Keep it off GitHub and shared drives.

## 3. Put it online (Vercel + Neon, both free)

1. Push this folder to a **private** GitHub repo.
2. Create a free database at https://neon.tech → copy the connection string (`postgres://…?sslmode=require`).
3. At https://vercel.com → **Add New → Project** → import the repo.
4. Add every variable from `.env.example` under **Settings → Environment Variables**. Set `DATABASE_URL` to the Neon string and `APP_URL` to the Vercel address.
5. Deploy. Tables are created automatically on the first visit.
6. Do step 2 (import) again on the live site.

## 4. Email (Google Workspace)

Ask IT to:

1. Create a mailbox `appraisals@netopng.com` (do not use a personal mailbox).
2. Turn on **2-Step Verification** for it.
3. Create an **App Password** (Google Account → Security → App passwords).
4. Put it in `SMTP_PASS`. `SMTP_USER=appraisals@netopng.com`.

Google Workspace allows about 2,000 emails a day per mailbox — far more than NETOP needs.
Every email has a unique key, so the same reminder is never sent twice. Failed emails are retried on the next run.

## 5. The free scheduler (cron-job.org)

Vercel's free plan only runs a timed job once a day, so we use **cron-job.org** (free, no card).

1. Sign up at https://cron-job.org.
2. **Create cronjob**
   - URL: `https://<your-app>.vercel.app/api/cron`
   - Schedule: **every hour** (minute 5 is fine)
   - **Advanced → Headers**: `Authorization` = `Bearer <your CRON_SECRET>`
   - Timeout: 30 seconds (the app finishes each run in under 20 seconds; big email batches continue on the next run)
3. Save and press **Test run** — you should see `{"ok":true,...}`. Without the header the app answers 401.

Each hourly run (Lagos time):

| What | When |
|---|---|
| Create April / November appraisal as a draft and ask HR to check leavers and joiners | 7 days before opening |
| Open scheduled appraisals and send invitations | On the opening day |
| Apply the 48-hour rule (no reply = accepted / moved on) | Every run |
| Gentle reminders | Every 3 days (HR can change) |
| Daily reminders | Last 3 days of each stage |
| Overdue reminders, manager copied | After each due date |
| Manager digest and HR daily digest | Once a day, from 08:00 |
| Close the appraisal and email HR the close report | Closing day |
| HR weekly summary | Mondays |

Weekends can be skipped (Emails & reminders → policy).

## 6. The appraisal flow

```
Self-assessment → First-line manager rates → Employee: accept / disagree (48 h)
   disagree → First-line manager changes or insists → Second-line manager
   → Employee replies (48 h) → Final
```

- No reply in 48 hours moves it on automatically. Daily reminders are sent before that.
- Only managers score KPIs (Section A, 70%). Employees and managers rate competencies (Section B, 30%).
- Final scores are saved to the results history, so probation, promotion and confirmation update by themselves.

Score: A = Σ(weight × score 0/1/3/5) ÷ 5 × 70 · B = Σ ratings ÷ (count × 5) × 30.
Rating bands (HR can edit): A* ≥ 90, A ≥ 80, B ≥ 70, C ≥ 60, else D.

## 7. Checks

```bash
npm run typecheck   # TypeScript
npm test            # HR rules, scoring, job-title matching
# also check the Excel parser against HR's files:
# ROLE_FORMS_DIR=path/to/forms npm test
npm run build       # production build
```

## Environment variables

See `.env.example`. Required: `SESSION_SECRET`, `HR_MANAGER_CODE`, `DIRECTOR_CODE`, `CRON_SECRET`, `APP_URL`, and on Vercel `DATABASE_URL`.

## Security notes

- Staff log in with Staff ID + full name (same as HR's portal). HR and Director use access codes; 5 wrong tries locks for 15 minutes.
- Every HR action is in the **Activity log**.
- CSV exports are protected against spreadsheet formula injection.
- The AI feature (optional) only sends comment text — no names or Staff IDs.

## HR feedback update (Dec 2026)

- **Admin and Human Resources** are separate units on the forms.
- **Joint review (FSO handshake):** set a *Joint reviewer* on a staff record (or use Manage → Approvals → "Set Head of Support as joint reviewer for all FSOs"). After the first-line manager (RM) rates, the joint reviewer (Head of Support) must agree or send it back before the employee sees it. The Operations Manager then does the second-line review.
- **Dotted line:** set a *Dotted-line manager* on a staff record. They can add input that both managers see. Not scored.
- **Sign-off (whole appraisal):** each form is final when the managers finish. When every form in the appraisal is finished (or the appraisal is closed), the HR Manager signs off the whole exercise, then the Executive Director, then the Managing Director. The ED or MD can send it back to HR with a note. Choose the ED and MD in Manage → Approvals; they log in with their own Staff ID and name.
- **Own aspects:** employees can add up to 3 competencies in their own words, with a rating from the drop-down. Managers rate them too. Not part of the score.
- **Search** box on every list.
- **Headcount report import:** Manage → Staff directory accepts HR's headcount report (.xlt/.xls/.xlsx/.csv) and shows a report of names it could not match.
- **Demo:** set `DEMO_MODE=1` on the test site only, then Manage → "Load / reset the demo team".

## Hosting on Cloudflare Workers

The app runs on Cloudflare Workers through OpenNext (`wrangler.jsonc`, `open-next.config.ts`).

- Cloudflare → Workers & Pages → the Worker → Settings → Build:
  - Build command: `npx opennextjs-cloudflare build`
  - Deploy command: `npx opennextjs-cloudflare deploy`
- Settings → Variables and Secrets: the same values as `.env.example` (DATABASE_URL, SESSION_SECRET, HR_MANAGER_CODE, DIRECTOR_CODE, CRON_SECRET, APP_URL, SMTP_USER, SMTP_PASS, MAIL_FROM, HR_EMAILS, GROQ_API_KEY). Mark secrets as "Secret".
- On Workers each database query opens its own connection. For speed, put Cloudflare Hyperdrive in front of the Neon database and add its binding to `wrangler.jsonc`:
  `"hyperdrive": [{ "binding": "HYPERDRIVE", "id": "<your Hyperdrive id>" }]`
- The Workers Free plan allows 10 ms of CPU per request, which is too little for a Next.js app. Use Workers Paid ($5/month).
- The scheduler (cron-job.org) calls `https://<worker address>/api/cron` as before.
- The old-portal import (sql.js) does not run on Workers; it was a one-time step.
