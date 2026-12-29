import { readFileSync } from 'node:fs';
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';
import { chargeName, reasonWords } from '../../lib/built-in-words';

/** QA, 2026-12-29 — a Hindi order page kept "Service charge (5%)" and "Took too long" in English: words Growza wrote, kept on the bill as words. */
const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const t = (locale: 'en' | 'hi') => createTranslator({ locale, messages: locale === 'en' ? en : hi, namespace: 'posTables' as never }) as never as Parameters<typeof reasonWords>[1];

describe('words Growza wrote are read in the reader’s language', () => {
  it('the service charge, its rate kept; a name that is not the built-in one stays', () => {
    expect(chargeName('Service charge (5%)', t('hi'))).toBe('सर्विस चार्ज (5%)');
    expect(chargeName('Service charge (7.5%)', t('hi'))).toBe('सर्विस चार्ज (7.5%)');
    expect(chargeName('Service charge (5%)', t('en'))).toBe('Service charge (5%)');
    expect(chargeName('Tip', t('hi'))).toBe('Tip');
  });
  it('every built-in reason, whichever language it was picked in; a typed one as typed', () => {
    const off = (m: typeof en) => m.posTables.offReasons as Record<string, string>;
    for (const k of ['changed_mind', 'wrong_dish', 'too_late', 'not_good']) {
      expect(reasonWords(off(en)[k]!, t('hi'))).toBe(off(hi as never)[k]);
      expect(reasonWords(off(hi as never)[k]!, t('en'))).toBe(off(en)[k]);
    }
    expect(reasonWords('Hair in the dal', t('hi'))).toBe('Hair in the dal');
  });
  it('on the order’s page, the table’s sheet and the Reports list of dishes taken off', () => {
    const order = read('./OrderClient.tsx');
    expect(order).toContain("{l.kind === 'service_charge' ? chargeName(l.name, tTables) : l.name}");
    expect(order).toContain("t('detail.takenOff', { reason: reasonWords(l.cancelReason, tTables) })");
    const sheet = read('../../pos/TableBillSheet.tsx');
    expect(sheet).toContain("t('takenOff', { reason: reasonWords(l.cancelReason, t) })");
    expect(sheet).toContain('{chargeName(charge.name, t)}');
    // Review, 29 Dec 2026 — a visit's own summary, and the till: its queue card and the line it says once a bill is paid.
    expect(read('../../components/BookingSummary.tsx')).toContain('const name = chargeName(p.name, tTables);');
    const till = read('../../pos/PosClient.tsx');
    expect(till).toContain('{chargeName(item.name, tTables)}');
    expect(till).toContain("tk.items.map((i) => chargeName(i.name, tTables)).join(' + ')");
    expect(read('../../reports/RestaurantReports.tsx')).toContain('r.reason ? reasonWords(r.reason, tTables) : null');
  });
});

describe('the order’s page and the table’s sheet', () => {
  it('a printed bill goes by its number at a restaurant too: the title, or beside the token', () => {
    const order = read('./OrderClient.tsx');
    expect(order).toContain("order.billNo && (shopBills || !(order.tokenNo || order.offlineToken))\n            ? t('list.billTitle', { no: order.billNo })");
    expect(order).toContain("` · ${order.billNo ? t('list.billTitle', { no: order.billNo }) : t('list.orderCode', { code })}`");
  });
  it('a dish taken off has no ₹0 beside it', () => {
    expect(read('../../pos/TableBillSheet.tsx')).toContain('{l.cancelReason ? null : <span className="tb-line-amount">');
  });
});

describe('Reports › Returns', () => {
  it('says the paise that were given back: the total, each way, each row', () => {
    const tab = read('../../reports/ShopReports.tsx').split('function ReturnsTab')[1]!.split('\nfunction ')[0]!;
    expect(tab).toContain("const exact = (minor: string | null | undefined) => formatMoney(minor ?? '0', 'INR', locale);");
    expect(tab.match(/exact\((data|m|r)\.refundMinor\)/g)).toHaveLength(3);
    expect(tab).not.toContain('money(');
  });
});

describe('the return sheet at 344 px', () => {
  it('Back and Close are 44 px to touch', () => {
    const phone = read('../../styles/99-sales.css').split('@media (max-width: 860px) {').slice(1).join('');
    expect(phone).toMatch(/\.sls-ret-head \.icon-btn \{\s*display: inline-flex;\s*width: 44px;\s*height: 44px;/);
  });
});
