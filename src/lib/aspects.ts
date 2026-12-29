// Competency aspects the employee adds in their own words (HR: "options for the employee to fill in their own aspect").
// Kept as JSON on the appraisal. They are rated by the employee and the managers for discussion;
// the score still comes only from the form's own items, as on the Excel forms.
export const MAX_ASPECTS = 3;
export type Aspect = { text: string; self: number | null; why: string; first: number | null; second: number | null; mgr: string };

export function parseAspects(raw: unknown): Aspect[] {
  try {
    const v = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(v) ? v.filter((a) => a && typeof a.text === 'string' && a.text.trim()).slice(0, MAX_ASPECTS) : [];
  } catch { return []; }
}
const rate = (v: FormDataEntryValue | null) => { const n = Number(v); return v === null || v === '' || !Number.isInteger(n) || n < 0 || n > 5 ? null : n; };
const clip = (v: FormDataEntryValue | null, n: number) => String(v ?? '').trim().slice(0, n);

/** Employee's own rows (text, own rating, example). Manager ratings already given are kept. */
export function aspectsFromEmployee(fd: FormData, old: Aspect[]): Aspect[] {
  const out: Aspect[] = [];
  for (let i = 0; i < MAX_ASPECTS; i++) {
    const text = clip(fd.get(`asp_t_${i}`), 200);
    if (!text) continue;
    const prev = old.find((o) => o.text === text);
    out.push({ text, self: rate(fd.get(`asp_r_${i}`)), why: clip(fd.get(`asp_w_${i}`), 500), first: prev?.first ?? null, second: prev?.second ?? null, mgr: prev?.mgr ?? '' });
  }
  return out;
}
/** A manager's ratings and comment on the employee's aspects. */
export function aspectsFromManager(fd: FormData, old: Aspect[], which: 'first' | 'second'): Aspect[] {
  return old.map((a, i) => ({ ...a, [which]: rate(fd.get(`asp_m_${i}`)), mgr: fd.has(`asp_c_${i}`) ? clip(fd.get(`asp_c_${i}`), 500) : a.mgr }));
}
