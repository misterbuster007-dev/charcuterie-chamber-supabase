import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../www/core/curingMath.js', import.meta.url));
const { computeCutMetrics, formatOffsetIsoDate } =
  await import(`data:text/javascript;base64,${source.toString('base64')}`);

const cut = {
  zone: 'curing',
  chamber_start_date: '2026-12-12',
  start_weight_g: 450,
  target_min_pct: 30,
  target_max_pct: 35,
};
const log = (logged_date, weight_g) => ({ logged_date, weight_g });
const firstHang = log('2026-12-12', 450);
const forecast = (piece, logs) => computeCutMetrics(piece, logs);
const iso = date => formatOffsetIsoDate(0, date);

const expiredEstimate = {
  ...cut,
  eq_rests: [{ started: '2026-12-22', returned: '2026-12-25', weight: 450, remaining_days: 0 }],
};
assert.equal(iso(forecast(expiredEstimate, [firstHang]).estFinishDate), '2027-01-01');
const unchanged = forecast(expiredEstimate, [firstHang, log('2026-12-26', 450)]);
assert.equal(iso(unchanged.estFinishDate), '2027-01-02');
assert.equal(unchanged.estimateIsRough, true);

const returned = {
  ...cut,
  eq_rests: [{ started: '2026-12-16', returned: '2026-12-19', weight: 400, remaining_days: 6 }],
};
const history = [firstHang, log('2026-12-15', 400)];
assert.equal(iso(forecast(returned, history).estFinishDate), '2026-12-25');
const nextWeighIn = forecast(returned, [...history, log('2026-12-21', 360)]);
assert.equal(nextWeighIn.lossPct, 20);
assert.equal(nextWeighIn.ratePctPerDay, 20 / 6);
assert.ok(iso(nextWeighIn.estFinishDate) > '2026-12-21');
const reached = forecast(returned, [...history, log('2026-12-21', 360), log('2026-12-23', 310)]);
assert.ok(reached.lossPct >= reached.lossMin && reached.lossPct <= reached.lossMax);

console.log('PASS: EQ return forecast, unchanged weigh-in fallback, drying rate and target range');
