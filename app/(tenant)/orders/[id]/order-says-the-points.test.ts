import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { linesAreAsDrawn, orderDiscountMinor, pointsSpentOn } from '../../lib/order-discount';

/**
 * QA 2026-11-06 — an order paid partly in reward points says so on its own screen. The Money card showed only the
 * net figures, so ₹475 for ₹500 of food left the owner asking where the ₹25 went. The API sends `rewardPoints`
 * (points kept after any refund, and what they were worth); the card draws one muted row when it is there.
 */
const here = (f: string) => readFileSync(path.resolve(import.meta.dirname, f), 'utf8');
const client = here('./OrderClient.tsx');
const css = here('../../styles/99-orders.css');
const words = (lang: 'en' | 'hi') => JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../../../../messages', `${lang}.json`), 'utf8')).orders.detail as Record<string, string>;

describe('the Money card names the points', () => {
  it('draws the row only when the order carries points, as a muted note rather than a sum', () => {
    expect(client).toMatch(/pointsSpent \? \(\s*<div className="ord-d-note">/);
    expect(client).toContain("t('detail.pointsUsedValue', { points: pointsSpent.points");
  });

  it('above the Total when the lines come to it before the points, as on the receipt; below it on an order whose lines are what was paid', () => {
    // QA, 2026-12-29 — lines of ₹405, "Total ₹377", and only then "Paid with points ₹28 off": the ₹28 is between the two.
    const card = client.slice(client.indexOf('<dl className="ord-d-money">'), client.indexOf('</dl>'));
    const at = (s: string) => card.indexOf(s);
    expect(at('{pointsAbove ? pointsRow : null}')).toBeGreaterThan(at('off.restMinor > 0'));
    expect(at('{pointsAbove ? pointsRow : null}')).toBeLessThan(at("t('detail.total')"));
    expect(at('{pointsAbove ? null : pointsRow}')).toBeGreaterThan(at("t('detail.givenBack')"));
    const drawn = { qty: 3, priceMinor: '15000', paidMinor: '37700', drawnMinor: '40500', swappedFromId: null };
    expect(linesAreAsDrawn([drawn], 2800)).toBe(true);
    expect(linesAreAsDrawn([{ ...drawn, drawnMinor: undefined }], 2800)).toBe(false);
    // Typed up by the ₹28 the points then took (QA, 2026-12-29): the line at its price, "Added ₹28", the points.
    expect(linesAreAsDrawn([{ ...drawn, drawnMinor: '37700' }], 2800)).toBe(true);
  });

  it('counts the points spent at the sale: ones a return gave back are not "Discount on the bill"', () => {
    // Review, 2026-12-29 — 3 at ₹100, 30 points, ₹270 paid, one brought back (10 points with it): "Discount on the bill −₹10".
    const line = { qty: 3, priceMinor: '10000', paidMinor: '27000', drawnMinor: '30000', swappedFromId: null };
    const order = { rewardPoints: { points: 20, discountMinor: '2000' }, pointsRedeemed: { points: 30, discountMinor: '3000' } };
    const off = (o: Parameters<typeof pointsSpentOn>[0]) => orderDiscountMinor([line], Number(pointsSpentOn(o)?.discountMinor ?? 0));
    expect(off(order)).toBeNull();
    expect(off({ ...order, rewardPoints: null })).toBeNull(); // all three back, and every point
    expect(pointsSpentOn({ rewardPoints: order.rewardPoints })).toEqual(order.rewardPoints); // an older API
    expect(pointsSpentOn({ rewardPoints: null, pointsRedeemed: null })).toBeNull();
    expect(client).toContain('const pointsSpent = pointsSpentOn(order);');
    expect(client).not.toContain('order.rewardPoints');
  });

  it('is a muted note', () => {
    expect(css).toMatch(/\.ord-d-money > \.ord-d-note dd \{\s*color: var\(--muted\);/);
  });

  it('has the words in English and Hindi, and the English counts one point as a point', () => {
    for (const lang of ['en', 'hi'] as const) {
      expect(words(lang).pointsUsed, lang).toBeTruthy();
      expect(words(lang).pointsUsedValue, lang).toContain('{off}');
    }
    expect(words('en').pointsUsedValue).toContain('plural');
  });
});
