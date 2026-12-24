import { describe, expect, it } from 'vitest';
import { costHeadline, costMove } from './cost-line';
import type { CostHistory, CostHistoryLine } from '../lib/api-types';

/** Jira GRW-777 — the product sheet's cost line. */
const rupees = (minor: number) => `₹${minor / 100}`;
const history = (over: Partial<CostHistory> = {}): CostHistory => ({ productId: 'p', sized: false, costMinor: 43_000, averaged: true, lines: [], ...over });
const line = (before: number | null, after: number | null): CostHistoryLine => ({
  deliveryId: 'd', boughtOn: '2026-12-04', supplierName: 'Sharma Traders', sizeLabel: '30', qty: 10, priceMinor: 46_000, costBeforeMinor: before, costAfterMinor: after,
});

describe('costHeadline', () => {
  it.each([
    [history(), 'average', 'the cost is what the last delivery left'],
    [history({ averaged: false }), 'typed', 'typed by hand since the last delivery'],
    [history({ averaged: false, lines: [] }), 'typed', 'no delivery yet: "Cost you typed"'],
    [history({ costMinor: null, averaged: true }), 'typed', 'no cost at all is never called an average'],
    [history({ sized: true }), 'sized', 'a product with sizes: each size keeps its own'],
  ] as const)('%o → %s (%s)', (h, expected, _why) => {
    expect(costHeadline(h)).toBe(expected);
  });
});

describe('costMove', () => {
  it('AC-01 — "₹400 → ₹430"', () => expect(costMove(line(40_000, 43_000), rupees)).toBe('₹400 → ₹430'));
  it('AC-03 — the first delivery onto no cost says only where it landed', () => expect(costMove(line(null, 42_000), rupees)).toBe('₹420'));
  it('a line that did not move the cost says the cost once', () => expect(costMove(line(42_000, 42_000), rupees)).toBe('₹420'));
  it('a line saved before costs were kept says nothing', () => expect(costMove(line(null, null), rupees)).toBeNull());
});
