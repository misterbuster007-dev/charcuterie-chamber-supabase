const { readFileSync } = require('node:fs');
const assert = require('node:assert/strict');
const { test } = require('node:test');

const source = readFileSync('www/core/curingMath.js');
const curingMath = import('data:text/javascript;base64,' + source.toString('base64'));

test('formatOffsetIsoDate adds days', async () => {
  const { formatOffsetIsoDate } = await curingMath;
  assert.equal(formatOffsetIsoDate(3, new Date(2026, 0, 1)), '2026-01-04');
});

test('equilibrium cure grams', async () => {
  const { computeEquilibriumCureGrams } = await curingMath;
  const result = computeEquilibriumCureGrams({ meatGrams: 1000, waterGrams: 0, saltPct: 2.5 });
  assert.equal(result.totalMassG, 1000);
  assert.equal(result.saltG, 25);
});

test('fermentation info for non-fermentation cut is null', async () => {
  const { computeFermentationInfo } = await curingMath;
  assert.equal(computeFermentationInfo({ zone: 'curing' }), null);
});
