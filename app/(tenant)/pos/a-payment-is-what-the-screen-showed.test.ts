import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { billMoved, billReadAgain, percentAgain, type PosDailyToken } from './pos-helpers';

/**
 * QA 2026-12-29 — a table's payment screen showed ₹120; another person added dishes, and the cash tapped on it was recorded as
 * ₹360. Each payment of an open order now says the total it was shown at; refused as changed, the screen reads the bill again.
 */
const pos = readFileSync(resolve(__dirname, 'PosClient.tsx'), 'utf8');
const sheet = readFileSync(resolve(__dirname, 'TableBillSheet.tsx'), 'utf8');

const shown = { id: 's1', tokenLabel: 'T5', customerName: 'Arvind Menon', totalMinor: 12_000, items: [{ name: 'Masala Dosa', qty: 1, paidMinor: 12_000 }], itemsSummary: 'Masala Dosa' } as unknown as PosDailyToken;
const now = { ...shown, tokenLabel: '#7', customerName: '', totalMinor: 36_000, items: [{ name: 'Masala Dosa', qty: 3, paidMinor: 36_000 }], itemsSummary: '3× Masala Dosa' } as PosDailyToken;

describe('the bill read again after a refused payment', () => {
  it('is the new dishes and total, for the same guest under the same name; read once more, it says so', () => {
    const again = billReadAgain(shown, now);
    expect(again).toMatchObject({ id: 's1', tokenLabel: 'T5', customerName: 'Arvind Menon', totalMinor: 36_000, items: now.items, itemsSummary: '3× Masala Dosa', readAgain: 1 });
    expect(billReadAgain(again, now).readAgain).toBe(2);
  });
  it('a discount given as a % is that % of the new bill; one given as an amount stays', () => {
    expect(percentAgain({ offMinor: 1_200, pct: 10 }, 36_000)).toEqual({ offMinor: 3_600, pct: 10 });
    const same = { offMinor: 3_600, pct: 10 };
    expect(percentAgain(same, 36_000)).toBe(same);
    const amount = { offMinor: 5_000, pct: null };
    expect(percentAgain(amount, 36_000)).toBe(amount);
  });
});

describe('every screen that pays an open order says the total it shows', () => {
  it('the payment screen: the sum of its ways, one or two', () => {
    expect(pos).toContain('dueMinor: ways.reduce((n, w) => n + w.amountMinor, 0),');
  });
  it('the table’s own bill sheet: its Total', () => {
    expect(sheet).toContain('settleOnce(saleId, { paymentMode: mode, dueMinor: totalMinor })');
  });
  it('and reads the bill again when the server refuses the payment', () => {
    expect(pos).toMatch(/setSettleError\(whyNotSettled\(tk\.id, e, tPay\)\);\s*if \(refusedForNow\(e\)\) \{/);
    expect(sheet).toMatch(/const why = whyNotSettled\(saleId, e, tPay\);\s*(\/\/[^\n]*\s*)?if \(refusedForNow\(e\)\) await read\(\);/);
  });
  it('the payment screen lists the new bill, and waits for its offers and GST before it takes money', () => {
    expect(pos).toContain('(reworked && offers.checking)');
    expect(pos).toMatch(/token\.readAgain \? \(\s*<ul className="pf-bill-now"/);
    expect(pos).toContain('const reworked = Boolean(token.readAgain) || (token.items.some((i) => i.tax) && (billOff.offMinor > 0 || discountMinor > 0));');
  });
});

/** Review — the quote is the server's bill NOW: a dish added meanwhile moved the total to ₹360 with no dish on the screen, and it could be paid. */
describe('a quote that is not of the dishes shown', () => {
  const gst = { name: 'GST', qty: 1, paidMinor: 600, tax: true as const };
  it('says the bill moved; the GST on top is no dish, and no answer yet is no change', () => {
    expect(billMoved(shown, 36_000)).toBe(true);
    expect(billMoved(shown, 12_000)).toBe(false);
    expect(billMoved({ items: [...shown.items, gst] }, 12_000)).toBe(false);
    expect(billMoved(shown, null)).toBe(false);
    expect(billMoved(billReadAgain(shown, now), 36_000)).toBe(false);
  });
  it('shuts every way of paying, one or two or the QR, until the dishes are read again; a read that fails is said, and tried again', () => {
    expect(pos).toContain('const moved = billMoved(token, quotedMinor);');
    expect(pos).toMatch(/const checking = moved \|\| /);
    expect(pos).toContain('const busy = saving !== null || checking;');
    expect(pos).toContain('if (freeBlock || checking || splitTooBig) return;');
    expect(pos).toMatch(/const quoteLate = notRead \|\| /);
    expect(pos).toMatch(/if \(notRead\) setReadTries\(/);
  });
  it('reads the bill as a refused payment does, for a table and for a Pickup order', () => {
    expect(pos).toMatch(/onBillMoved=\{async \(\) => \{\s*const now = await billNow\(payingToken\.id\);/);
    expect(pos).toMatch(/if \(!now \|\| !billMoved\(payingToken, dishesMinor\(now\)\)\) return false;/);
  });
  it('the table’s own bill sheet lists, totals and charges one read of the bill, never a quote', () => {
    expect(sheet).not.toContain('useBillOffers');
    expect(sheet).toMatch(/const totalMinor = \(order\?\.lines \?\? \[\]\)\.reduce/);
  });
});
