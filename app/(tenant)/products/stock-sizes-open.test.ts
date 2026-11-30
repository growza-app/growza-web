import { describe, expect, it } from 'vitest';
import { hasSizes, sizeTone, stockTone } from './ProductsList';

/**
 * Stock redesign 2026-11-30 — a style's row opens to show each size's count. Each size is marked by the SAME rule the
 * server counts `sizesLow` / `sizesOut` with (products.ts): none left is out; at or under the style's warn line is
 * low; a warn line of 0 never warns. So the row's "2 sizes low or out" and the sizes under it can never disagree.
 */
describe('a size is out, low or fine by the style’s own warn line', () => {
  it('is out at zero and below', () => {
    expect(sizeTone(0, 3)).toBe('out');
    expect(sizeTone(-1, 3)).toBe('out');
  });
  it('is low at the line and under it, fine one above', () => {
    expect(sizeTone(3, 3)).toBe('low');
    expect(sizeTone(1, 3)).toBe('low');
    expect(sizeTone(4, 3)).toBe('ok');
  });
  it('never warns when the style has no warn line', () => {
    expect(sizeTone(1, 0)).toBe('ok');
  });
  it('agrees with the row: one low size makes a comfortable total low', () => {
    const row = { stock: 79, lowStockAt: 3, active: true, sizesLow: 1, sizesOut: 0 };
    expect(stockTone(row)).toBe('low');
  });
});

describe('only a style with sizes opens', () => {
  it('reads the count of sizes, and an older API without it is a product with none', () => {
    expect(hasSizes({ variantCount: 5 })).toBe(true);
    expect(hasSizes({ variantCount: 0 })).toBe(false);
    expect(hasSizes({})).toBe(false);
  });
});

/** Stock redesign, phone, 2026-11-30 — one pill a row: the count in the state's colour; words only when they matter. */
describe('the phone row’s stock pill', () => {
  const list = require('node:fs').readFileSync(new URL('./ProductsList.tsx', import.meta.url), 'utf8') as string;
  it('says "16 left" alone when healthy, "Low stock" beside a low count, and only "Out of stock" when none are left', () => {
    expect(list).toContain("<span className={`prd-row2-stock is-${p.active ? tone : 'off'}`}>");
    expect(list).toContain("{p.active && tone === 'out' ? null : <span className=\"prd-row2-qty\">");
    expect(list).toContain("{p.active && tone === 'ok' ? null : (");
  });
});
