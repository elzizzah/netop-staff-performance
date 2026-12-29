import { requireHR } from '@/lib/auth';
import { q } from '@/lib/db';
import { getSettings } from '@/lib/data';
import { fmtDateTime } from '@/lib/util';
import TableSearch from '@/components/TableSearch';
import { Shell, Head, Tag, Flash } from '@/components/ui';
import { saveReminderPolicy } from '@/app/actions/hr';

export const dynamic = 'force-dynamic';

export default async function Emails({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string }> }) {
  const s = await requireHR();
  const sp = await searchParams;
  const st = await getSettings();
  const log = await q('SELECT * FROM email_log ORDER BY id DESC LIMIT 300');
  const smtp = !!(process.env.SMTP_USER && process.env.SMTP_PASS);
  const tone = (x: string) => (x === 'sent' ? 'ok' : x === 'failed' || x === 'no address' ? 'bad' : 'go');
  const sched: [string, string, string][] = [
    ['Opening day', 'Every employee gets the invite and all deadlines; each first-line manager gets a team summary.', 'var(--p)'],
    [`Every ${st.gentleEveryDays} days`, 'Gentle reminder to anyone who hasn’t acted yet.', '#b79bd6'],
    [`Last ${st.dailyLastDays} days of each stage`, 'Daily reminder until they act.', 'var(--g)'],
    ['After a deadline', 'Daily, with the person’s manager copied (and HR for late managers). One daily summary to HR.', 'var(--bad)'],
    ['Each hand-over', 'The next person is emailed the moment the step before is done. 48 hours to respond after each rating; no reply → moves on.', 'var(--ok)'],
  ];
  return (
    <Shell session={s} active="/hr/emails">
      <Head kicker="Sent automatically — HR never sends these by hand" title="Emails & reminders" />
      <Flash ok={sp.ok} err={sp.err} />
      {!smtp && <div className="msg go">Email sending is not set up yet, so emails are only written to the log below. Add SMTP_USER and SMTP_PASS (the appraisals@netopng.com App Password) in Vercel to start sending.</div>}
      <section className="card">
        <h2>Reminder schedule</h2>
        <div className="grid g3" style={{ marginTop: 10 }}>{sched.map(([t, d, c]) => <div key={t} style={{ borderTop: `4px solid ${c}`, paddingTop: 10, fontSize: 14 }}><b>{t}</b><br />{d}</div>)}</div>
        <form action={saveReminderPolicy} style={{ marginTop: 18 }}>
          <div className="grid g4">
            <label className="f">Gentle reminder every (days)<input type="number" name="gentleEveryDays" min={1} max={14} defaultValue={st.gentleEveryDays} /></label>
            <label className="f">Daily reminders in the last (days)<input type="number" name="dailyLastDays" min={1} max={7} defaultValue={st.dailyLastDays} /></label>
          </div>
          <div className="grid" style={{ gap: 8, marginTop: 12 }}>
            <label className="check"><input type="checkbox" name="skipWeekends" defaultChecked={st.skipWeekends} /> Don’t send reminders on Saturday and Sunday</label>
            <label className="check"><input type="checkbox" name="weeklyHrSummary" defaultChecked={st.weeklyHrSummary} /> Send HR a weekly summary every Monday while an appraisal is open</label>
          </div>
          <div className="actions" style={{ marginTop: 12 }}><button className="btn o" type="submit">Save reminder settings</button></div>
        </form>
      </section>
      <section className="card">
        <div className="between"><h2>Email log</h2><TableSearch placeholder="Search email, subject or status" /></div><p className="sub">The last 300 emails. HR recipients for summaries: {process.env.HR_EMAILS || 'not set (add HR_EMAILS)'}.</p>
        <div className="tw"><table className="t"><thead><tr><th>Time</th><th>To</th><th>Subject</th><th>Type</th><th>Status</th></tr></thead>
          <tbody>{log.map((e) => <tr key={e.id}><td className="num" style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(e.ts)}</td><td className="small">{e.to_addr}{e.cc && <div className="muted">cc {e.cc}</div>}</td>
            <td>{e.subject}</td><td className="small muted">{e.template}</td><td><Tag tone={tone(e.status)}>{e.status}</Tag>{e.error && <div className="small muted">{e.error}</div>}</td></tr>)}
            {!log.length && <tr><td colSpan={5} className="muted">No emails yet.</td></tr>}</tbody></table></div>
      </section>
    </Shell>
  );
}
