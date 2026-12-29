import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { orderNumber } from './order-number';

/** QA 10 Nov 2026 — one number per order on every screen: the token the guest holds, else the code. */
const src = (rel: string) => readFileSync(resolve(__dirname, rel), 'utf8');

describe('the number an order goes by', () => {
  it('is its token when it has one', () => {
    expect(orderNumber({ code: '2c26f314', tokenNo: 8 })).toBe('#08');
    expect(orderNumber({ code: '2c26f314', tokenNo: 112 })).toBe('#112');
  });

  it('is its code when it has none (a marketplace order, an older one, an older API)', () => {
    expect(orderNumber({ code: '2c26f314', tokenNo: null })).toBe('#2C26F314');
    expect(orderNumber({ code: 'bac30e9d' })).toBe('#BAC30E9D');
  });

  it('Home, the desktop table and the order page all use it — no screen prints the code where a token exists', () => {
    const home = src('../components/home/ShopHome.tsx');
    expect(home).not.toContain('#{o.code.toUpperCase()}');
    expect(home.match(/\{orderNumber\(o, \{ byBill \}\)\}/g)).toHaveLength(3);
    expect(home).toContain('const byBill = billGoesByNumber(areas);');
    // Jira GRW-716 — an order taken offline goes by its till's token first ("A12").
    // Owner, 2026-11-21 — the table's token sits beside the name; the code only for an order without one.
    const orders = src('../orders/OrdersClient.tsx');
    expect(orders).toContain('const tokenOf = (r: OrderListRow) => r.offlineToken ?? (r.tokenNo ? formatTokenNo(r.tokenNo) : null);');
    expect(orders).toContain("{tokenOf(r) ? null : <span className=\"ord-code\">{t('list.orderCode', { code: r.code.toUpperCase() })}</span>}");
    const page = src('../orders/[id]/OrderClient.tsx');
    // Owner's review 2026-11-13 — a counted shelf titles by "Token n"; the restaurant keeps "Order #n" (QA 10 Nov).
    expect(page).toContain(": t('list.orderCode', { code: order.tokenNo ? formatTokenNo(order.tokenNo).slice(1) : code })");
    expect(page).toContain("order.tokenNo && counted");
    expect(page).toContain("{(order.tokenNo || order.offlineToken) && !(shopBills && order.billNo) ? ` · ${order.billNo ? t('list.billTitle', { no: order.billNo }) : t('list.orderCode', { code })}` : ''}");
  });
});

describe('a shop names an order by its bill number (owner, 2026-12-02)', () => {
  it('uses the bill number at a shop, and the token everywhere else', () => {
    const o = { code: '2c26f314', tokenNo: 8, billNo: 'SSH/2026-27/0042' };
    expect(orderNumber(o, { byBill: true })).toBe('SSH/2026-27/0042');
    expect(orderNumber(o)).toBe('#08');
    expect(orderNumber(o, { byBill: false })).toBe('#08');
  });
  it('falls back to the token or code when a shop sale has no bill number yet', () => {
    expect(orderNumber({ code: '2c26f314', tokenNo: 8, billNo: null }, { byBill: true })).toBe('#08');
    expect(orderNumber({ code: 'bac30e9d', offlineToken: 'A12' }, { byBill: true })).toBe('A12');
  });
  it('a shop bill titled by its number says no "Order #…" under the title (QA 2026-12-04, D2)', () => {
    const page = src('../orders/[id]/OrderClient.tsx');
    // The title and the line below decide on the same test, so a bill without a number keeps its code.
    expect(page).toContain("order.billNo && (shopBills || !(order.tokenNo || order.offlineToken))\n            ? t('list.billTitle', { no: order.billNo })");
    expect(page).toContain("!(shopBills && order.billNo) ? ` · ${order.billNo ?");
  });
});
