import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { areaAllows, areasOf, DIARY_AREAS } from '../lib/areas';
import { seesCost } from '../lib/nav-policy';
import { localiseApiMessage } from '../lib/api-messages';
import { readDates, type DateDraft } from '../lib/receive-dates';
import { checkSplit } from '../products/expiry-words';
import { mayTurnExpiryOff } from '../products/throw-away-words';
import { mayWriteOrders } from './orders/receipt-words';
import { payFromTill } from './to-pay/pay-words';

/**
 * Jira GRW-773 · GRW-774 — the second QA fix pass (qa-hunt / qa-happy): one case per web half of a finding. Each failed before its fix.
 */
const root = join(__dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const messages = (lang: 'en' | 'hi') => JSON.parse(readFileSync(join(root, '../../messages', `${lang}.json`), 'utf8'));
const TODAY = '2026-12-06';

describe('#1 — switching expiry dates OFF is the owner\'s and a manager\'s', () => {
  it('a custom role and staff may not switch it off; the owner (null role) and a manager may', () => {
    expect(mayTurnExpiryOff(null)).toBe(true);
    expect(mayTurnExpiryOff('owner')).toBe(true);
    expect(mayTurnExpiryOff('manager')).toBe(true);
    expect(mayTurnExpiryOff('staff')).toBe(false);
    expect(mayTurnExpiryOff('receptionist')).toBe(false);
  });
  it('the panel hides the switch from them when it is on, and says a held batch in both languages', () => {
    const panel = read('products/ExpiryPanel.tsx');
    expect(panel).toMatch(/mayFlip = writable && \(!on \|\| mayTurnExpiryOff\(/);
    expect(panel).toMatch(/heldNoOff/);
    for (const lang of ['en', 'hi'] as const) {
      expect(messages(lang).products.expiry.heldNoOff).toMatch(/plural/);
      expect(messages(lang).products.expiry.offOwnerOnly).toBeTruthy();
    }
    expect(localiseApiMessage('Only the owner or a manager can switch expiry dates off.', 'hi')).not.toBe('Only the owner or a manager can switch expiry dates off.');
  });
});

describe('#3 — counting switched off keeps What I owe and a supplier\'s page open while a bill is on record', () => {
  const offCount = areasOf({ capabilities: { stockCounted: false, buying: false, payables: true }, surface: 'shop' });
  it('/me payables opens What I owe and one supplier, never the list, deliveries or orders', () => {
    expect(offCount.payables).toBe(true);
    expect(areaAllows('/stock/to-pay', offCount)).toBe(true);
    expect(areaAllows('/stock/suppliers/1b2c', offCount)).toBe(true);
    expect(areaAllows('/stock/suppliers/1b2c?from=to-pay', offCount)).toBe(true);
    expect(areaAllows('/stock/suppliers', offCount)).toBe(false);
    expect(areaAllows('/stock/suppliers/1b2c/edit', offCount)).toBe(false);
    expect(areaAllows('/stock/deliveries', offCount)).toBe(false);
    expect(areaAllows('/stock/orders', offCount)).toBe(false);
  });
  it('no payables (no bill on record, or an older API) keeps them shut', () => {
    const none = areasOf({ capabilities: { stockCounted: false } });
    expect(none.payables).toBeUndefined();
    expect(areaAllows('/stock/to-pay', none)).toBe(false);
    expect(areaAllows('/stock/to-pay', DIARY_AREAS)).toBe(false);
  });
  it('the uncounted catalogue links What I owe', () => {
    expect(read('products/ProductsList.tsx')).toMatch(/!counted && toPayLink \? \(\s*<Link[^>]*href="\/stock\/to-pay"/);
  });
});

describe('#4 — a role that is not sent the cost cannot make, edit or send an order', () => {
  it('order writes need the cost as well as a writable business', () => {
    expect(mayWriteOrders(true, seesCost('owner'))).toBe(true);
    expect(mayWriteOrders(true, seesCost('manager'))).toBe(true);
    expect(mayWriteOrders(true, seesCost('staff', []))).toBe(false);
    expect(mayWriteOrders(false, seesCost('owner'))).toBe(false);
  });
  it('To buy\'s ticks and Make orders, and the order page\'s buttons, read it', () => {
    const toBuy = read('stock/order/OrderClient.tsx');
    expect(toBuy).toMatch(/canMake = mayWriteOrders\(/);
    expect(toBuy).toMatch(/\{canMake \? \(\s*<label className="sor-tick">/);
    expect(toBuy).toMatch(/\{canMake && tickedCount > 0 \? \(/);
    expect(read('stock/orders/OrderView.tsx')).toMatch(/const writable = mayWriteOrders\(canWrite, seesCostHere\)/);
  });
});

describe('#6 — a pack date more than 10 years ahead is refused before it is sent', () => {
  const row = (expires: string): DateDraft => ({ key: 'k', expires, batch: '', qty: '' });
  it('receiving: "2100" for "2010" is too far; exactly 10 years on is fine', () => {
    expect(readDates({ dates: [row('31/12/2100')] }, 3, TODAY)).toEqual({ ok: false, problem: 'tooFar' });
    expect(readDates({ dates: [row('06/12/2036')] }, 3, TODAY).ok).toBe(true);
    expect(readDates({ dates: [row('07/12/2036')] }, 3, TODAY)).toEqual({ ok: false, problem: 'tooFar' });
  });
  it('a product\'s split, and an import row that adds stock', () => {
    const split = (expiresOn: string) => checkSplit([{ key: 'a', expiresOn, batchNo: '', qty: '4' }], 4, TODAY);
    expect(split('2100-12-31')).toEqual({ ok: false, reason: 'tooFar', key: 'a' });
    expect(split('2036-12-06').ok).toBe(true);
    expect(split('').ok).toBe(true);
    const src = read('products/product-import.ts');
    expect(src).toMatch(/isTooFarDate\(date, today\)\) return 'expiryTooFar'/);
  });
  it('says it in both languages, and the API\'s sentence in Hindi', () => {
    for (const lang of ['en', 'hi'] as const) {
      const m = messages(lang);
      expect(m.buying.dates.tooFar).toBeTruthy();
      expect(m.products.expiry.tooFar).toBeTruthy();
      expect(m.products.import.problems.expiryTooFar).toBeTruthy();
    }
    expect(localiseApiMessage('That date is more than 10 years away. Check the year.', 'hi')).toMatch(/10 साल/);
  });
});

describe('#8 · #2 — the API\'s new sentences have Hindi', () => {
  it.each([
    'Some of this order already came. Close it, or add the rest as a new order.',
    'One payment can be ₹10 crore at most. Choose Part paid or Not paid, then pay the rest from What I owe.',
    'This business does not sell products.',
  ])('%s', (en) => {
    expect(localiseApiMessage(en, 'hi')).not.toBe(en);
  });
});

describe('#9 — cash paid to a supplier says whether it left the till', () => {
  it('only cash carries the box; ticked by default', () => {
    expect(payFromTill('cash', true)).toEqual({ fromTill: true });
    expect(payFromTill('cash', false)).toEqual({ fromTill: false });
    expect(payFromTill('upi', false)).toEqual({});
    expect(payFromTill('bank', true)).toEqual({});
  });
  it('the Pay sheet draws the box for cash only, and the payment row says "Not from the till"', () => {
    const view = read('stock/suppliers/[id]/SupplierAccountView.tsx');
    expect(view).toMatch(/useState\(true\)/);
    // QA round 3 (#16) — cash only, and only for a payment dated today (`tillChoice`).
    expect(view).toMatch(/\{till\.ask \? \(\s*<label className="pay-till">/);
    expect(view).toMatch(/p\.fromTill === false \? t\('notFromTill'\)/);
    for (const lang of ['en', 'hi'] as const) {
      const pay = messages(lang).buying.pay;
      expect(pay.fromTill && pay.fromTillHint && pay.notFromTill).toBeTruthy();
    }
  });
});
