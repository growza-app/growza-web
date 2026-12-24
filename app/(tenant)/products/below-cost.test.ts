import { describe, expect, it } from 'vitest';
import { belowCost } from './below-cost';

// Retail QA, 25 Dec 2026 — Yonex Shuttle Tube, ₹349.50 against ₹420, was saved without a word.
describe('belowCost — when Save asks first', () => {
  it('asks for a new product priced under its cost, and says the loss on each one', () => {
    expect(belowCost({ priceMinor: 34950, costMinor: 42000, saved: null })).toEqual({ lossMinor: 7050 });
  });

  it('does not ask at cost, above cost, or with no cost', () => {
    expect(belowCost({ priceMinor: 42000, costMinor: 42000, saved: null })).toBeNull();
    expect(belowCost({ priceMinor: 49900, costMinor: 42000, saved: null })).toBeNull();
    expect(belowCost({ priceMinor: 34950, costMinor: null, saved: null })).toBeNull();
    expect(belowCost({ priceMinor: 34950, costMinor: 0, saved: null })).toBeNull();
  });

  it('asks a ₹0 price with a cost (a free give-away is still a loss to confirm)', () => {
    expect(belowCost({ priceMinor: 0, costMinor: 42000, saved: null })).toEqual({ lossMinor: 42000 });
  });

  it('does not ask again for a saved product whose price and cost did not change (a clearance line, renamed)', () => {
    expect(belowCost({ priceMinor: 34950, costMinor: 42000, saved: { priceMinor: 34950, costMinor: 42000 } })).toBeNull();
  });

  it('asks when an edit takes the price under the cost, or the cost over the price', () => {
    expect(belowCost({ priceMinor: 34900, costMinor: 42000, saved: { priceMinor: 349000, costMinor: 42000 } })).toEqual({ lossMinor: 7100 });
    expect(belowCost({ priceMinor: 34950, costMinor: 42000, saved: { priceMinor: 34950, costMinor: 30000 } })).toEqual({ lossMinor: 7050 });
  });

  it('ignores a price that is not a number', () => {
    expect(belowCost({ priceMinor: Number.NaN, costMinor: 42000, saved: null })).toBeNull();
  });
});
