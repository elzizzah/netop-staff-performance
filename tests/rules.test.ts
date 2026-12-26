// Run: npm test   (Node 22+ runs TypeScript test files directly)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { standing, confirmation, onProbation, score, ratingFor } from '../src/lib/rules.ts';

const rec = (year: number, mid: number | null, year_end: number | null, rating: string | null, extra = {}) => ({ year, mid, year_end, rating, ...extra });

test('probation uses the latest year-end score; mid-year is only a progress check', () => {
  const st = standing({ 2026: rec(2026, 0.64, 0.662, 'C') })!;
  assert.equal(st.probation, true); assert.equal(st.basis, 'year');
  const mid = standing({ 2026: rec(2026, 0.80, 0.81, 'A'), 2027: rec(2027, 0.65, null, null) })!;
  assert.equal(mid.basis, 'mid'); assert.equal(mid.probation, true);
});

test('promotion framework: A* for 1 year', () => {
  const st = standing({ 2026: rec(2026, 0.9, 0.93, 'A*') })!;
  assert.equal(st.eligible, true); assert.equal(st.paths[0].status, 'met');
  assert.equal(st.paths[1].status, 'na');
});
test('promotion framework: A or better for 2 consecutive years', () => {
  assert.equal(standing({ 2025: rec(2025, 0.8, 0.82, 'A'), 2026: rec(2026, 0.8, 0.85, 'A') })!.eligible, true);
  assert.equal(standing({ 2025: rec(2025, 0.7, 0.75, 'B'), 2026: rec(2026, 0.8, 0.85, 'A') })!.eligible, false);
  assert.equal(standing({ 2024: rec(2024, 0.8, 0.82, 'A'), 2026: rec(2026, 0.8, 0.85, 'A') })!.paths[1].status, 'na'); // not consecutive
});
test('promotion framework: one A and two B over 3 years', () => {
  const st = standing({ 2024: rec(2024, 0.7, 0.72, 'B'), 2025: rec(2025, 0.7, 0.74, 'B'), 2026: rec(2026, 0.8, 0.83, 'A') })!;
  assert.equal(st.paths[2].status, 'met'); assert.equal(st.eligible, true);
  assert.equal(standing({ 2024: rec(2024, 0.6, 0.65, 'C'), 2025: rec(2025, 0.7, 0.74, 'B'), 2026: rec(2026, 0.8, 0.83, 'A') })!.eligible, false);
});
test('new staff confirmation', () => {
  assert.equal(confirmation({ 2026: rec(2026, null, 0.74, 'B') })!.status, 'due');
  assert.equal(confirmation({ 2026: rec(2026, null, 0.615, 'C') })!.status, 'notpassed');
  assert.equal(confirmation({ 2026: rec(2026, null, null, null, { probation: 'Yes' }) })!.status, 'pending');
  assert.equal(confirmation({ 2026: rec(2026, 0.7, 0.8, 'A') }), null);
  const st = standing({ 2026: rec(2026, null, 0.615, 'C') });
  assert.equal(onProbation(st, confirmation({ 2026: rec(2026, null, 0.615, 'C') })), false); // new staff are not counted as probation
});
test('scoring: KPIs out of 70 (weighted 0/1/3/5) + behaviours out of 30', () => {
  const items = [
    { id: 1, section: 'A' as const, weight: 60 }, { id: 2, section: 'A' as const, weight: 40 },
    { id: 3, section: 'B' as const, weight: 0 }, { id: 4, section: 'B' as const, weight: 0 },
  ];
  const s = score(items, { 1: 5, 2: 3, 3: 5, 4: 3 });
  assert.equal(s.a, 58.8);   // (0.6×5 + 0.4×3) ÷ 5 × 70
  assert.equal(s.b, 24);     // 8 ÷ 10 × 30
  assert.equal(s.total, 82.8); assert.equal(s.complete, true);
});
test('rating bands match HR 2026 results', () => {
  assert.equal(ratingFor(91.25), 'A*'); assert.equal(ratingFor(88.81), 'A'); assert.equal(ratingFor(80.12), 'A');
  assert.equal(ratingFor(79.71), 'B'); assert.equal(ratingFor(70.06), 'B'); assert.equal(ratingFor(69.91), 'C'); assert.equal(ratingFor(55), 'D');
});
