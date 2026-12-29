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
  it('Enter on the end of one bill\u2019s number ("0042") opens that bill; two bills ending alike stay in the list', () => {
    expect(sheet).toContain("byNumber.length === 0 && /^\\d{3,}$/.test(typedNo)");
    expect(sheet).toContain('productBills.filter((b) => b.billNo?.toLowerCase().endsWith(typedNo))');
    expect(sheet).toContain('byEnd.length === 1 ? byEnd[0]! : null');
  });
  it('the open bill is named by its number too, not its code', () => {
    expect(sheet).toContain("b.billNo ? t('billNo', { no: b.billNo }) : t('billPrefix', { ref: formatBillRef(b.key) })");
    expect(sheet).not.toContain("t('billPrefix', { ref: formatBillRef(selectedBill.key) })");
  });
  it('at a shop, a typed number never matches a bill by its hidden token', () => {
    expect(sheet).toContain("if (!shopBills && typeof b.tokenNo === 'number' && /^\\d+$/.test(q) && b.tokenNo === Number(q)) return true;");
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
    expect(order).toMatch(/order\.billNo && \(shopBills \|\| !\(order\.tokenNo \|\| order\.offlineToken\)\)\s*\? t\('list\.billTitle', \{ no: order\.billNo \}\)/);
    expect(list).toContain('const numberOf = (r: OrderListRow) => (shopBills && r.billNo ? r.billNo : tokenOf(r));');
    for (const src of [sheet, order, list]) expect(src).toContain('billGoesByNumber(');
    expect(list).toContain("placeholder={t(shopBills ? 'list.searchPlaceholderShop' : 'list.searchPlaceholder')}");
  });
  it('has its words in English and Hindi', () => {
    for (const lang of ['en', 'hi']) {
      const m = JSON.parse(read(`../../../messages/${lang}.json`));
      expect(m.sales.returnSheet.billNo, lang).toContain('{no}');
      expect(m.orders.list.billTitle, lang).toContain('{no}');
      // Review 2026-12-03 — a shop's search hint names the bill number, not a token it never shows.
      expect(m.orders.list.searchPlaceholderShop, lang).not.toMatch(/token|टोकन/i);
      expect(m.orders.list.searchLabelShop, lang).not.toMatch(/token|टोकन/i);
    }
  });
});
