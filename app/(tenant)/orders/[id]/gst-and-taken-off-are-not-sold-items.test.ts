import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** QA, 2026-12-29 — the order page: "GST × 1" among the items, a dish taken off as "× 3 ₹0", and "Unknown · by Asha" in what happened. */
const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const order = read('./OrderClient.tsx');
const returns = read('../returns/ReturnsClient.tsx');
const en = JSON.parse(read('../../../../messages/en.json')).orders;
const hi = JSON.parse(read('../../../../messages/hi.json')).orders;

describe('the order page', () => {
  it('offers only items to return: never the GST, the service charge or a dish taken off', () => {
    expect(order).toContain('products: itemLines(order.lines).filter((l) => !l.cancelReason).map(');
  });
  it('draws the GST and the service charge with no count', () => {
    expect(order).toMatch(/isItemLine\(l\)\s*\?\s*t\('detail\.times', \{ count: l\.qty \}\)\s*:\s*''/);
  });
  it('a dish taken off says so, and shows no ₹0', () => {
    expect(order).toContain("t('detail.takenOff', { reason: reasonWords(l.cancelReason, tTables) })");
    expect(order).toContain('{l.cancelReason ? null : l.paidMinor !== undefined ? <span className="ord-d-line-amount">');
    expect(en.detail.takenOff).toBe('Taken off: {reason}');
    expect(hi.detail.takenOff).toBe('हटाया: {reason}');
  });
  it('a change with no word of its own is "Order changed", never "Unknown"', () => {
    expect(order).toContain("h.to ? t('detail.movedTo', { state: stateWord(h.to) }) : t('detail.orderChanged')");
    expect(en.detail.orderChanged).toBe('Order changed');
    expect(hi.detail.orderChanged).toBeTruthy();
  });
});

describe('the Returns list', () => {
  it('names a bill by the number on its paper, else by its code', () => {
    expect(returns).toContain("r.billNo ? t('fromBillNo', {");
    expect(en.returns.fromBillNo).toBe('Bill {no} · sold {date}');
    expect(hi.returns.fromBillNo).toContain('{no}');
  });
});
