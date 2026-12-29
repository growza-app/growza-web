import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Appointment, VisitProductLine } from '../lib/api-types';
import { buildSaleRows, computeSalesKpis } from './SalesClient';
import { itemLines } from './sales-helpers';
import { moneyFromQuote, moneyWorkedOutHere } from './return-money';

/**
 * QA, 2026-12-29 — the return screen worked out the refund by itself: ₹20 for one of a buy-1-get-1 pair (₹0 was recorded), ₹799 for
 * a box ₹894.88 was paid for, ₹600 for a table's food with ₹30 of service charge on it. It says the server's own figure now.
 */
const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const sheet = read('./ReturnProductSheet.tsx');
const en = JSON.parse(read('../../../messages/en.json'));
const hi = JSON.parse(read('../../../messages/hi.json'));

const line = (over: Partial<VisitProductLine>): VisitProductLine => ({ id: 'l1', productId: 'p1', name: 'Gift Box', priceMinor: '79900', qty: 1, returnedQty: 0, paidMinor: '79900', returnedMinor: '0', ...over }) as VisitProductLine;
const box = line({});
const gst = line({ id: 'l2', productId: null, name: 'GST', priceMinor: '9588', paidMinor: '9588', kind: 'tax' } as Partial<VisitProductLine>);
const charge = line({ id: 'l3', productId: null, name: 'Service charge (5%)', priceMinor: '3995', paidMinor: '3995', kind: 'service_charge' } as Partial<VisitProductLine>);

describe('what the return screen says is the server’s figure', () => {
  it('a piece is what was paid for it, its GST in it', () => {
    const m = moneyFromQuote({ refundMinor: 89_488, taxRefundMinor: 9_588, items: [{ productId: 'p1', name: 'Gift Box', qty: 1, refundMinor: 79_900, taxMinor: 9_588 }] });
    expect(m).toEqual({ totalMinor: 89_488, taxMinor: 9_588, chargeMinor: 0, rows: { p1: { minor: 89_488, taxMinor: 9_588, onlyWith: null, free: 0 } } });
  });
  it('the service charge is said on its own, and the parts come to the total', () => {
    const m = moneyFromQuote({ refundMinor: 63_000, taxRefundMinor: 0, items: [{ productId: 'p1', name: 'Thali', qty: 1, refundMinor: 60_000, taxMinor: 0 }] });
    expect(m.chargeMinor).toBe(3_000);
    expect(m.rows.p1!.minor + m.chargeMinor).toBe(m.totalMinor);
  });
  it('one of a buy-1-get-1 pair: the server’s ₹0, and the free one stays only with two', () => {
    const m = moneyFromQuote({ refundMinor: 0, taxRefundMinor: 0, items: [{ productId: 'p1', name: 'Cold Drink', qty: 1, refundMinor: 0, taxMinor: 0, offerKept: { buy: 1, get: 1 } }] });
    expect(m.rows.p1).toMatchObject({ minor: 0, onlyWith: 2, free: 1 });
    expect(en.sales.returnSheet.offerKept).toContain('The free one stays only with');
    expect(en.sales.returnSheet.offerKept).toContain('=2 {two}');
    expect(hi.sales.returnSheet.offerKept).toContain('=2 {दो}');
  });
  it('an older API, which cannot be asked: worked out here as it was, so either side can go out first', () => {
    const m = moneyWorkedOutHere([{ line: box, id: 'p1', qty: 1, unitMinor: 79_900, refundMinor: 79_900 }]);
    expect(m).toEqual({ totalMinor: 79_900, taxMinor: 0, chargeMinor: 0, rows: { p1: { minor: 79_900, taxMinor: 0, onlyWith: null, free: 0 } } });
    expect(read('./use-return-quote.ts')).toContain('err.status === 404');
  });
  it('the sheet draws no sum of its own, sends the one it showed, and holds Confirm until it has one', () => {
    expect(sheet).toContain('useReturnQuote(');
    expect(sheet).not.toContain('formatMoney(String(totalRefundMinor))');
    expect(sheet).not.toContain('lineRefundMinorForQty(');
    expect(sheet).toContain('expectedRefundMinor: money.totalMinor');
    expect(sheet).toMatch(/disabled=\{[^}]*money === null[^}]*\}\s*onClick=\{\(\) => void submitReturn\(\)\}/);
  });
  it('the sum changed under it: asked again and said, never recorded unseen', () => {
    expect(sheet).toContain("err.code === 'refund_changed'");
    expect(en.sales.returnSheet.refundChanged).toBeTruthy();
    expect(hi.sales.returnSheet.refundChanged).toBeTruthy();
  });
});

describe('GST and the service charge are never items', () => {
  it('not among the lines that can come back', () => {
    expect(itemLines([box, gst, charge])).toEqual([box]);
    expect(itemLines([line({ kind: undefined })])).toHaveLength(1);
  });
  it('not counted or listed on the sales register, and their money still is', () => {
    const appt = { id: 'a1', bookingGroupId: null, startAt: '2026-12-29T10:00:00Z', endAt: '2026-12-29T10:00:00Z', status: 'completed', serviceId: null, serviceName: '', channel: 'counter', paymentMode: 'cash', paymentPending: false, locationId: 'b1', products: [box, gst, charge], payments: [{ mode: 'cash', amountMinor: '93483' }] } as unknown as Appointment;
    const rows = buildSaleRows([appt], 'Asia/Kolkata', 'No name');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.products.map((p) => p.name)).toEqual(['Gift Box']);
    expect(rows[0]!.productUnits).toBe(1);
    expect(rows[0]!.productsMinor).toBe(93_483);
    expect(rows[0]!.productsPaidMinor).toBe(93_483);
    expect(computeSalesKpis(rows).productUnitsCount).toBe(1);
  });
});

describe('a bill goes by the number on its paper', () => {
  it('in the list, on the open bill and when it is done', () => {
    expect(sheet).toContain("b.billNo ? t('billNo', { no: b.billNo }) : t('billPrefix', { ref: formatBillRef(b.key) })");
    expect(sheet).toContain("selectedBill.billNo ? billName(selectedBill) : t('doneRef'");
    expect(sheet).not.toContain('#{billRef} ·');
  });
});
