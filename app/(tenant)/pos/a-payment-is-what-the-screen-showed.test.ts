import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { OrderDetail } from '../lib/api';
import type { Appointment } from '../lib/api-types';
import { billMoved, billReadAgain, buildDailyTokens, linesShown, openedOver, percentAgain, type PosDailyToken } from './pos-helpers';
import { tableBillToken } from './PosClient';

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
    expect(sheet).toContain('settleOnce(saleId, { paymentMode: mode, dueMinor: totalMinor, lines: linesOf(live) })');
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

/**
 * QA 2026-12-29 (F1) — ₹270 on the screen, chai and biryani. The waiter took the chai off and added a lassi, both ₹30: the same
 * total, so the cash was taken and the receipt said chai. (F4) — a table's sheet said ₹240, and its payment opened at ₹460 with no word.
 */
describe('the dishes the screen shows go with its total', () => {
  const chai = { id: 'l1', productId: 'chai', variantId: null, name: 'Masala chai', priceMinor: '3000', qty: 1, returnedQty: 0, paidMinor: '3000', returnedMinor: '0' };
  const lassi = { ...chai, id: 'l5', productId: 'lassi', name: 'Sweet lassi' };
  const biryani = { ...chai, id: 'l2', productId: 'biryani', name: 'Veg biryani', priceMinor: '24000', qty: 2, returnedQty: 1, paidMinor: '48000', returnedMinor: '24000' };
  const more = { ...biryani, id: 'l3', qty: 1, returnedQty: 0, paidMinor: '24000', returnedMinor: '0' };
  const charge = { ...chai, id: 'l8', productId: null, name: 'Service charge (5%)', kind: 'service_charge' };
  const tax = { ...chai, id: 'l9', productId: null, name: 'GST', kind: 'tax' };
  const off = { ...chai, id: 'l4', paidMinor: '0', cancelReason: 'Changed their mind' };
  const dayList = (...products: object[]) =>
    buildDailyTokens([{ id: 's1', startAt: '2026-12-29T10:00:00.000Z', tokenNo: 4, channel: 'counter', paymentPending: true, locationId: 'b1', products }] as unknown as Appointment[], 'b1', {}, Date.parse('2026-12-29T10:01:00.000Z'))[0]!;
  const waiters = (...lines: object[]) => tableBillToken({ id: 's1', soldAt: '2026-12-29T10:00:00.000Z', channel: 'counter', lines, client: null } as unknown as OrderDetail, 'T5');
  const onIt = [{ id: 'l1', qty: 1 }, { id: 'l2', qty: 1 }, { id: 'l3', qty: 1 }];

  it('by bill line, what is left of each; never the service charge or the GST, which the server works out again', () => {
    expect(linesShown(dayList(chai, biryani, more, charge, tax))).toEqual(onIt);
    expect(linesShown(waiters(chai, biryani, more, off, charge, tax))).toEqual(onIt);
    const { id: _id, ...older } = chai;
    expect(linesShown(dayList(older))).toBeUndefined();
  });
  it('one way, two ways and the QR send them; read again, they are the new ones', () => {
    expect(pos).toMatch(/dueMinor: ways\.reduce\([^\n]*\n\s*lines: linesShown\(tk\),/);
    expect(linesShown(billReadAgain(dayList(chai), dayList(lassi)))).toEqual([{ id: 'l5', qty: 1 }]);
  });
  it('a table opened on another bill than its sheet showed lists its dishes and says so; the same bill opens as before', () => {
    const sheetSaid = { totalMinor: 27_000, lines: [{ id: 'l2', qty: 1 }, { id: 'l1', qty: 1 }] };
    const same = dayList(chai, biryani);
    expect(openedOver(sheetSaid, same)).toBe(same);
    expect(openedOver(undefined, same)).toBe(same);
    expect(openedOver(sheetSaid, dayList(chai, biryani, more))).toMatchObject({ totalMinor: 51_000, readAgain: 1, movedAtOpen: true });
    expect(openedOver(sheetSaid, waiters(lassi, biryani))).toMatchObject({ totalMinor: 27_000, readAgain: 1, movedAtOpen: true });
    expect(pos).toContain('void settleAndCompleteToken(openedOver(shown, tableBillToken(o, tableName)));');
    expect(pos).toContain("token.movedAtOpen ? tPay('billMovedAtOpen') : null");
    expect(sheet).toContain('onTakePayment({ totalMinor, lines: linesOf(live) })');
  });
});
