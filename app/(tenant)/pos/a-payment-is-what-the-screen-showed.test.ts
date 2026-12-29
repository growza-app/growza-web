import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { billReadAgain, percentAgain, type PosDailyToken } from './pos-helpers';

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
