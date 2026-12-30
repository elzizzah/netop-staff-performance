// Small helpers shared by server and client code.
export const norm = (n: string | null | undefined) =>
  (n || '').toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean).sort().join(' ');
export const normId = (s: string | null | undefined) => (s || '').replace(/\s+/g, '').toUpperCase();
export const tok = (n: string | null | undefined) =>
  (n || '').toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter((t) => t.length > 1);

// Ratcliff/Obershelp similarity (same idea as Python's difflib.SequenceMatcher.ratio)
export function ratio(a: string, b: string): number {
  if (!a.length && !b.length) return 1;
  const m = matches(a, b);
  return (2 * m) / (a.length + b.length);
}
function matches(a: string, b: string): number {
  if (!a || !b) return 0;
  let best = 0, ai = 0, bi = 0;
  for (let i = 0; i < a.length; i++)
    for (let j = 0; j < b.length; j++) {
      let k = 0;
      while (i + k < a.length && j + k < b.length && a[i + k] === b[j + k]) k++;
      if (k > best) { best = k; ai = i; bi = j; }
    }
  if (!best) return 0;
  return best + matches(a.slice(0, ai), b.slice(0, bi)) + matches(a.slice(ai + best), b.slice(bi + best));
}
/** Name similarity used for ID matching: word-by-word best match, both directions (as the HR portal). */
export function sim(a: string, b: string) {
  const A = tok(a), B = tok(b);
  if (!A.length || !B.length) return 0;
  const f = (X: string[], Y: string[]) => X.reduce((s, x) => s + Math.max(...Y.map((y) => ratio(x, y))), 0) / X.length;
  return (f(A, B) + f(B, A)) / 2;
}
export const fmtDate = (d: string | Date | null | undefined) => {
  if (!d) return '—';
  const x = typeof d === 'string' ? new Date(d.length === 10 ? d + 'T00:00:00' : d) : d;
  return x.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' });
};
export const fmtDateTime = (d: string | Date | null | undefined) =>
  d ? new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos' }) : '—';
export const csvSafe = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
};
export const toCsv = (header: string[], rows: unknown[][]) =>
  '﻿' + [header, ...rows].map((r) => r.map((c) => `"${csvSafe(c).replace(/"/g, '""')}"`).join(',')).join('\r\n');

/** Same person written differently: every word of the shorter name matches a different word of the longer one,
 *  allowing spelling slips (Geoffrey/Geophery) and short forms (Sola for a longer name ending in -sola, Dare/Oludare).
 *  "Jackson Usman" ~ "JACKSON ENEOJO USMAN". Needs at least two words on each side. Returns 1 or 0. */
export function nameMatch(a: string, b: string) {
  let A = tok(a), B = tok(b);
  if (A.length < 2 || B.length < 2) return 0;
  if (A.length > B.length) [A, B] = [B, A];
  const word = (x: string, y: string) => {
    if (ratio(x, y) >= 0.84) return true;
    const [s, l] = x.length <= y.length ? [x, y] : [y, x];
    return s.length >= 4 && ratio(s, l.slice(-(s.length + 1))) >= 0.84;
  };
  const used = new Set<number>();
  for (const x of A) {
    const j = B.findIndex((y, i) => !used.has(i) && word(x, y));
    if (j < 0) return 0;
    used.add(j);
  }
  return 1;
}
