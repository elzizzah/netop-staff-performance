import 'server-only';
import nodemailer, { type Transporter } from 'nodemailer';
import { q, one } from './db';

// Email goes out through NETOP's Google Workspace (smtp.gmail.com) from a sender such as appraisals@netopng.com,
// using an App Password. Until SMTP_* is set, emails are only written to the email log (status "not configured"),
// so the whole flow can be tested safely.
let transporter: Transporter | null = null;
function tx() {
  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      port: Number(process.env.SMTP_PORT || 465),
      secure: Number(process.env.SMTP_PORT || 465) === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
  }
  return transporter;
}
export const appUrl = () => (process.env.APP_URL || 'http://localhost:3000').replace(/\/$/, '');
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

export type Mail = {
  bulk?: boolean; // invitations, reminders and digests: may wait for the next scheduler run if this run is out of time
  to: string | null | undefined; cc?: (string | null | undefined)[]; subject: string; template: string;
  appraisalId?: number | null; dedupe?: string; greeting: string; lines: string[]; cta?: { label: string; path: string; danger?: boolean }; foot?: string;
};

/** Builds the branded HTML email (purple & gold, NETOP logo). Lines may contain <b>…</b> only; everything else is escaped. */
export function render(m: Mail) {
  const safeLine = (l: string) => esc(l).replace(/&lt;b&gt;/g, '<b>').replace(/&lt;\/b&gt;/g, '</b>');
  const btn = m.cta
    ? `<p style="margin:22px 0"><a href="${appUrl()}${m.cta.path}" style="background:${m.cta.danger ? '#B3261E' : '#4B1D78'};color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:10px;display:inline-block">${esc(m.cta.label)}</a></p>`
    : '';
  return `<!doctype html><html><body style="margin:0;background:#F4F1F9;font-family:Segoe UI,Arial,sans-serif;color:#241A30">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F1F9;padding:24px 0"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:14px;overflow:hidden">
<tr><td style="background:#4B1D78;padding:16px 24px;border-bottom:4px solid #C9A227">
<img src="${appUrl()}/logo.png" alt="NETOP" height="34" style="background:#fff;border-radius:6px;padding:3px 5px;vertical-align:middle">
<span style="color:#fff;font-weight:600;font-size:16px;margin-left:10px;vertical-align:middle">NETOP Staff Performance Portal</span></td></tr>
<tr><td style="padding:24px;font-size:15px;line-height:1.6">
<p style="margin:0 0 12px">${esc(m.greeting)}</p>
${m.lines.map((l) => `<p style="margin:0 0 12px">${safeLine(l)}</p>`).join('')}
${btn}
${m.foot ? `<p style="margin:0;font-size:13px;color:#6B6178">${esc(m.foot)}</p>` : ''}
</td></tr>
<tr><td style="padding:14px 24px;background:#F9F7FC;font-size:12px;color:#6B6178">NETOP Business Systems · This is an automatic message from the staff appraisal portal.</td></tr>
</table></td></tr></table></body></html>`;
}

// The free scheduler waits 30 seconds per call, so bulk emails stop after a time budget and the next run carries on.
// Each email has a dedupe key, so nothing is sent twice and nothing is lost.
const g = globalThis as unknown as { __mailDeadline?: number };
export function setBudget(ms: number) { g.__mailDeadline = Date.now() + ms; }
const outOfTime = () => g.__mailDeadline !== undefined && Date.now() > g.__mailDeadline;

/** Sends one email at most once per dedupe key, and records every attempt in the email log. */
export async function send(m: Mail): Promise<'sent' | 'skipped' | 'not configured' | 'failed' | 'no address' | 'deferred'> {
  if (m.bulk && outOfTime()) return 'deferred';
  if (!m.to) {
    await q('INSERT INTO email_log(to_addr,subject,template,appraisal_id,status,dedupe) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT (dedupe) DO NOTHING',
      ['(no email on record)', m.subject, m.template, m.appraisalId ?? null, 'no address', m.dedupe ?? null]);
    return 'no address';
  }
  const cc = (m.cc || []).filter(Boolean).join(', ') || null;
  const row = await one<{ id: number }>(
    `INSERT INTO email_log(to_addr,cc,subject,template,appraisal_id,status,dedupe) VALUES($1,$2,$3,$4,$5,'sending',$6)
     ON CONFLICT (dedupe) DO NOTHING RETURNING id`,
    [m.to, cc, m.subject, m.template, m.appraisalId ?? null, m.dedupe ?? null]);
  if (!row) return 'skipped';
  const t = tx();
  if (!t) { await q("UPDATE email_log SET status='not configured' WHERE id=$1", [row.id]); return 'not configured'; }
  try {
    await t.sendMail({
      from: process.env.MAIL_FROM || `NETOP Staff Performance Portal <${process.env.SMTP_USER}>`,
      to: m.to, cc: cc || undefined, subject: m.subject, html: render(m),
      text: [m.greeting, ...m.lines.map((l) => l.replace(/<\/?b>/g, '')), m.cta ? `${m.cta.label}: ${appUrl()}${m.cta.path}` : '', m.foot || ''].join('\n\n'),
    });
    await q("UPDATE email_log SET status='sent' WHERE id=$1", [row.id]);
    return 'sent';
  } catch (e: any) {
    await q("UPDATE email_log SET status='failed', error=$2, dedupe=NULL WHERE id=$1", [row.id, String(e?.message || e).slice(0, 300)]);
    return 'failed';
  }
}
