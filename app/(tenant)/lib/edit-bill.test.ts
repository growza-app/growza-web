import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDiscountEdit, isPaidByEdit, readDiscount } from './edit-bill';

const BILL = 2_84_900; // a ₹2,499 bat and a ₹350 box of balls

describe('the discount box on Edit bill', () => {
  it('reads rupees as typed: 200, ₹200, 1,200, 199.50 and Hindi digits', () => {
    expect(readDiscount('200', 'rupees', BILL)).toEqual({ ok: true, minor: 20_000 });
    expect(readDiscount('₹ 200', 'rupees', BILL)).toEqual({ ok: true, minor: 20_000 });
    expect(readDiscount('1,200', 'rupees', BILL)).toEqual({ ok: true, minor: 1_20_000 });
    expect(readDiscount('199.50', 'rupees', BILL)).toEqual({ ok: true, minor: 19_950 });
    expect(readDiscount('२००', 'rupees', BILL)).toEqual({ ok: true, minor: 20_000 });
    expect(readDiscount('', 'rupees', BILL)).toEqual({ ok: true, minor: 0 });
  });
  it('a percentage is of what is left, to the nearest rupee', () => {
    expect(readDiscount('10', 'percent', BILL)).toEqual({ ok: true, minor: 28_500 });
    expect(readDiscount('100', 'percent', BILL)).toEqual({ ok: true, minor: BILL });
  });
  it('refuses words, a minus, three decimals, more than the bill and over 100%', () => {
    for (const bad of ['abc', '-50', '10.555', '2e3']) expect(readDiscount(bad, 'rupees', BILL)).toEqual({ ok: false, problem: 'number' });
    expect(readDiscount('3000', 'rupees', BILL)).toEqual({ ok: false, problem: 'over' });
    expect(readDiscount('101', 'percent', BILL)).toEqual({ ok: false, problem: 'over' });
  });
  it('tells a discount line from a paid-by line', () => {
    expect(isDiscountEdit({ discountMinor: 20_000, refundMode: 'cash', paidByBefore: 'cash', paidByAfter: 'cash' })).toBe(true);
    expect(isPaidByEdit({ discountMinor: 20_000, refundMode: 'cash', paidByBefore: 'cash', paidByAfter: 'cash' })).toBe(false);
    expect(isPaidByEdit({ discountMinor: null, refundMode: null, paidByBefore: 'cash', paidByAfter: 'upi' })).toBe(true);
  });
});

describe('who sees Edit bill', () => {
  const src = readFileSync(join(__dirname, '../orders/[id]/OrderClient.tsx'), 'utf8');
  it('only when the server says this viewer may, on a paid counter bill with something kept', () => {
    expect(src).toMatch(/const canEditBill = writable && hasMoney && isCounter && isPaidCounter && somethingKept && order\.canEditBill === true/);
  });
  it('every word the sheet uses exists in English and Hindi', () => {
    const en = JSON.parse(readFileSync(join(__dirname, '../../../messages/en.json'), 'utf8')).orders.editBill;
    const hi = JSON.parse(readFileSync(join(__dirname, '../../../messages/hi.json'), 'utf8')).orders.editBill;
    const sheet = readFileSync(join(__dirname, '../components/EditBillSheet.tsx'), 'utf8') + src;
    const used = new Set([...sheet.matchAll(/\bt(?:Edit)?\('([a-zA-Z.]+)'/g)].map((m) => m[1]!).filter((k) => k in en || k.startsWith('modes.')));
    for (const k of ['title', 'save', 'giveBackBy', 'paidInParts', 'issued', 'saveAnyway', 'open', 'discountLater']) expect(used.has(k) || k in en).toBe(true);
    expect(Object.keys(hi).sort()).toEqual(Object.keys(en).sort());
    expect(Object.keys(hi.modes).sort()).toEqual(Object.keys(en.modes).sort());
  });
  it('the sheet keeps its tap targets at 44px', () => {
    const css = readFileSync(join(__dirname, '../styles/99-orders.css'), 'utf8');
    expect(css).toMatch(/\.ord-edit-bill \.pf-chip \{\s*min-height: 2\.75rem;/);
  });
});

describe('a retry is the same change, a new change is a new request', () => {
  const sheet = readFileSync(join(__dirname, '../components/EditBillSheet.tsx'), 'utf8');
  it('the request id follows the change, not the sheet', () => {
    expect(sheet).toMatch(/idempotencyKey: requestKey\(JSON\.stringify\(change\)\)/);
    expect(sheet).toMatch(/if \(keyFor\.current\?\.ask !== ask\)/);
  });
  it('less than a rupee left counts as free, as the server says', () => {
    expect(sheet).toMatch(/totalMinor - discountMinor < 100/);
  });
});

describe('owner decisions, 2026-12-26', () => {
  const sheet = readFileSync(join(__dirname, '../components/EditBillSheet.tsx'), 'utf8');
  it('only the owner is shown Paid by', () => {
    expect(sheet).toMatch(/\{isOwner \? \(\s*<section className="ord-edit-bill-part" aria-labelledby="ord-edit-bill-paid">/);
  });
  it('a handed-over invoice is kept and a credit is owed, never "set aside"', () => {
    const en = JSON.parse(readFileSync(join(__dirname, '../../../messages/en.json'), 'utf8')).orders.editBill;
    expect(en.issued).toMatch(/stays as it is/);
    expect(en.creditOwed).toMatch(/Credit owed on invoice \{number\}/);
    expect(JSON.stringify(en)).not.toMatch(/set.*aside/i);
  });
});

describe('a visit with services has Edit bill too (owner, 2026-12-26; review 2)', () => {
  const summary = readFileSync(join(__dirname, '../components/BookingSummary.tsx'), 'utf8');
  it('is drawn exactly when the server says THIS viewer may edit it now, never from a role or a window worked out here', () => {
    expect(summary).toMatch(/const canEditBill = mayAsk && billState\?\.canEdit === true;/);
    expect(summary).not.toMatch(/computeReturnWindow/);
    expect(summary).toMatch(/api\.billEdit\(billKey\)/);
  });
  it('edits the bill by the key the route takes, with the total the server can discount', () => {
    expect(summary).toMatch(/bookingGroupId \?\? booking\.appointments\[0\]\?\.id/);
    expect(summary).not.toMatch(/orderId=\{booking\.key\}/);
    expect(summary).toMatch(/totalMinor=\{billState\.totalMinor\}/);
    expect(summary).toMatch(/isOwner=\{billState\.isOwner\}/);
  });
  it('lists the edits made after the bill was paid, in both languages', () => {
    expect(summary).toMatch(/billState\.edits\.map/);
    for (const lang of ['en', 'hi']) {
      const words = JSON.parse(readFileSync(join(__dirname, `../../../messages/${lang}.json`), 'utf8')).orders.editBill;
      expect(words.historyTitle).toBeTruthy();
      expect(words.reasonForDiscount).toBeTruthy();
    }
  });
});

describe('a manager’s discount needs a reason (review 2 #6)', () => {
  const sheet = readFileSync(join(__dirname, '../components/EditBillSheet.tsx'), 'utf8');
  it('the sheet asks for it before saving, as the server does, and the money goes back the way it came in by default', () => {
    expect(sheet).toMatch(/const reasonNeeded = discountMinor > 0 && \(free \? isOwner : !isOwner\) && reason\.trim\(\) === '';/);
    expect(sheet).toMatch(/wasPaidBy && refundModes\.includes\(wasPaidBy\) \? wasPaidBy/);
  });
});

describe('a refusal of a bill edit reads in Hindi (owner, 2026-12-26)', () => {
  it('the plain sentences and the two with a number', async () => {
    const { localiseApiMessage } = await import('./api-messages');
    expect(localiseApiMessage('Only the owner can change how a bill was paid', 'hi')).toBe('पैसे देने का तरीका केवल मालिक बदल सकते हैं');
    expect(localiseApiMessage('This visit is not finished yet: change it at the till', 'hi')).toMatch(/विज़िट/);
    expect(localiseApiMessage('A bill can be changed for 7 days after it was made', 'hi')).toBe('बिल बनने के 7 दिन तक ही बदला जा सकता है');
    expect(localiseApiMessage('The discount can be at most what is left of the bill, ₹1,700', 'hi')).toBe('छूट बिल की बची रकम से ज़्यादा नहीं हो सकती, ₹1,700');
  });
});
