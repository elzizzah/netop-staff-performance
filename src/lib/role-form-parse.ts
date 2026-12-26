// Reads HR's Excel role templates ("2026 Appraisal Template (Job role).xlsx"). Pure code, no database.
import * as XLSX from '@e965/xlsx';

export type RoleForm = { name: string; kpi: { grp: string; text: string; w: number }[]; comp: { grp: string; text: string }[]; notes: string[] };

// ---------- reading an Excel role template ----------
const clean = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();

/** Reads one "2026 Appraisal Template (Job role).xlsx": KPIs from the first sheet, behaviours from "Competency Assessment". */
export function parseRoleForm(buf: Buffer, fileName: string): RoleForm {
  const wb = XLSX.read(buf, { type: 'buffer' });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const cell = (r: number, c: number) => ws[XLSX.utils.encode_cell({ r: r - 1, c: c - 1 })];
  const val = (r: number, c: number) => cell(r, c)?.v;
  const range = XLSX.utils.decode_range(ws['!ref'] || 'A1:P100');
  const maxRow = range.e.r + 1;
  const m = fileName.match(/\(([^)]*(?:\([^)]*\)[^)]*)*)\)\s*\.xlsx$/i);
  const name = clean((m ? m[1] : fileName.replace(/\.xlsx$/i, '')).replace(/&/g, ' & '));
  const notes: string[] = [];

  let hdr = 0;
  for (let r = 1; r <= Math.min(maxRow, 80) && !hdr; r++)
    for (let c = 3; c <= 8; c++) if (clean(val(r, c)).toLowerCase().startsWith('weight')) { hdr = r; break; }
  if (!hdr) throw new Error(`${fileName}: could not find the KPI table (no "Weights" column).`);
  const col: Record<string, number> = {};
  for (let c = 1; c <= 15; c++) {
    const h = clean(val(hdr, c)).toLowerCase();
    if (h.startsWith('weight')) col.w = c;
    else if (h.startsWith('measure')) col.m = c;
  }
  if (!col.m) col.m = 4;
  const kpi: RoleForm['kpi'] = [];
  let grp = '';
  for (let r = hdr + 1; r <= maxRow; r++) {
    if (clean(val(r, 1)).toLowerCase().startsWith('maximum weight')) break;
    const g = clean(val(r, 2));
    if (g) grp = g;
    const text = clean(val(r, col.m));
    let w = val(r, col.w) as unknown;
    if (!text && (w === undefined || w === '')) continue;
    if (typeof w === 'string') { const n = parseFloat(w); w = isNaN(n) ? 0 : w.includes('%') ? n / 100 : n; if (isNaN(n)) notes.push(`Row ${r}: weight "${val(r, col.w)}" is not a number.`); }
    let wn = Number(w) || 0;
    if (wn <= 1) wn *= 100;
    kpi.push({ grp: grp || 'Objective', text: text || grp, w: Math.round(wn * 100) / 100 });
  }
  if (!kpi.length) throw new Error(`${fileName}: no KPIs found.`);
  const total = Math.round(kpi.reduce((s, k) => s + k.w, 0) * 100) / 100;
  if (Math.abs(total - 100) > 0.01) notes.push(`KPI weights add up to ${total}%.`);

  const cs = wb.Sheets[wb.SheetNames.find((n) => /competenc/i.test(n)) || wb.SheetNames[1]];
  const comp: RoleForm['comp'] = [];
  if (cs) {
    const cr = XLSX.utils.decode_range(cs['!ref'] || 'A1:Z123');
    let g = '';
    let started = false;
    for (let r = 1; r <= cr.e.r + 1; r++) {
      const t = clean(cs[XLSX.utils.encode_cell({ r: r - 1, c: 2 })]?.v);
      if (/^competence$/i.test(t)) { started = true; continue; }
      if (!started) continue;
      if (!t || /^total$/i.test(t)) continue;
      if (/^summary of assessments/i.test(t)) break;
      const scored = cs[XLSX.utils.encode_cell({ r: r - 1, c: 25 })] !== undefined; // column Z holds the score formula on behaviour rows
      if (!scored && t.includes(':')) { g = t.split(':')[0].trim(); continue; }
      if (scored || g) comp.push({ grp: g, text: t });
    }
  }
  if (!comp.length) notes.push('No behaviours found on the Competency Assessment sheet; the standard NETOP competencies were used.');
  return { name, kpi, comp, notes }; // empty comp → the standard NETOP competencies are used when saving
}
