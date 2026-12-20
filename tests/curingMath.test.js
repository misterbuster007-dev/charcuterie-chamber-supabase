import { test, expect } from 'bun:test';
import {
  formatOffsetIsoDate,
  computeEquilibriumCureGrams,
  computeFermentationInfo,
} from '../www/core/curingMath.js';

test('formatOffsetIsoDate adds days', () => {
  const base = new Date(2026, 0, 1);
  expect(formatOffsetIsoDate(3, base)).toBe('2026-01-04');
});

test('equilibrium cure grams', () => {
  const r = computeEquilibriumCureGrams({ meatGrams: 1000, waterGrams: 0, saltPct: 2.5 });
  expect(r.totalMassG).toBe(1000);
  expect(r.saltG).toBe(25);
});

test('fermentation info for non-fermentation cut is null', () => {
  expect(computeFermentationInfo({ zone: 'curing' })).toBeNull();
});