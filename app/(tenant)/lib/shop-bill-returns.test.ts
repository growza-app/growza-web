import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Owner, 2026-12-02 — "and how about return?": a shop's customer brings the bill number printed on their bill
 * ("SSH/2026-27/0042"), so a shop's Return sheet finds the bill by it and names it by it, and the order list and order
 * page say it. A kitchen and a salon keep their token and table exactly as they were (billGoesByNumber is false there).
 */
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const sheet = read('../sales/ReturnProductSheet.tsx');
const order = read('../orders/[id]/OrderClient.tsx');
const list = read('../orders/OrdersClient.tsx');
const sales = read('../sales/SalesClient.tsx');

describe('a shop’s return finds the bill by the number on it', () => {
  it('matches the number typed whole or in part, and Enter on the whole number opens that bill', () => {
    expect(sheet).toContain('if (b.billNo && b.billNo.toLowerCase().includes(q)) return true;');
    expect(sheet).toMatch(/productBills\.filter\(\(b\) => b\.billNo\?\.toLowerCase\(\) === typedNo\)/);
  });
  it('names a shop’s bill by its number; a kitchen’s keeps its table or token', () => {
    expect(sheet).toMatch(/shopBills && b\.billNo \? \(\s*<span className="sls-ret-bill-place is-token">\{t\('billNo', \{ no: b\.billNo \}\)\}<\/span>\s*\) : b\.tableName \|\| typeof b\.tokenNo === 'number'/);
  });
  it('every place that offers a bill to return carries its number', () => {
    expect(sales).toContain('billNo: g.appointments.find((a) => a.billNo)?.billNo ?? null,');
    expect(order).toContain('billNo: order.billNo ?? null,');
  });
});

describe('a shop’s order goes by its bill number', () => {
  it('on the order page, the list and the desktop table — only at a shop', () => {
    expect(order).toMatch(/shopBills && order\.billNo\s*\? t\('list\.billTitle', \{ no: order\.billNo \}\)/);
    expect(list).toContain('const numberOf = (r: OrderListRow) => (shopBills && r.billNo ? r.billNo : tokenOf(r));');
    for (const src of [sheet, order, list]) expect(src).toContain('billGoesByNumber(');
  });
  it('has its words in English and Hindi', () => {
    for (const lang of ['en', 'hi']) {
      const m = JSON.parse(read(`../../../messages/${lang}.json`));
      expect(m.sales.returnSheet.billNo, lang).toContain('{no}');
      expect(m.orders.list.billTitle, lang).toContain('{no}');
    }
  });
});
