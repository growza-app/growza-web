import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { receiptRows, rowsToText } from '../../lib/receipt-text';
import { discountFrom, percentOffMinor, shownPercent, putInWhole, typedOver } from './bill-discount';

/** Owner, 2026-11-15 — a discount on the whole bill as a % or ₹, on every business's till, named on the receipt. */
describe('what a discount takes off', () => {
  it('10% of ₹380 is ₹38; 15% of ₹999 rounds to the whole rupee (₹150)', () => {
    expect(percentOffMinor(38000, 10)).toBe(3800);
    expect(percentOffMinor(99900, 15)).toBe(15000);
  });

  it('never takes more than the bill, and nothing off nothing', () => {
    expect(percentOffMinor(38000, 100)).toBe(38000);
    expect(percentOffMinor(0, 10)).toBe(0);
  });

  it('refuses an empty value, a percentage over 100, an amount over the bill, and paise', () => {
    expect(discountFrom('pct', '', 38000)).toEqual({ problem: 'empty' });
    expect(discountFrom('pct', '0', 38000)).toEqual({ problem: 'empty' });
    expect(discountFrom('pct', '120', 38000)).toEqual({ problem: 'tooBig' });
    expect(discountFrom('amount', '400', 38000)).toEqual({ problem: 'tooBig' });
    expect(discountFrom('amount', '12.50', 38000)).toEqual({ problem: 'notWhole' });
    expect(discountFrom('amount', '50', 38000)).toEqual({ offMinor: 5000 });
    expect(discountFrom('pct', '12.5', 40000)).toEqual({ offMinor: 5000 });
  });
});

describe('when the % is named', () => {
  it('while the total is what the % gave', () => {
    expect(shownPercent(10, 38000, 34200)).toBe(10);
  });

  it('not once the total changed (a dish added, the total typed over) — then it is just "Discount"', () => {
    expect(shownPercent(10, 48000, 34200)).toBeNull();
    expect(shownPercent(10, 38000, 30000)).toBeNull();
    expect(shownPercent(null, 38000, 34200)).toBeNull();
  });
});

describe('Jira GRW-801 (BR-1) — the offers first, then the % of the bill', () => {
  it('10% off two drinks of ₹500 with buy 1 get 1 is 10% of the ₹500 left: ₹50, not ₹100', () => {
    expect(discountFrom('pct', '10', 100_000 - 50_000)).toEqual({ offMinor: 5_000 });
    // The bill is still drawn at ₹1,000; the ₹50 comes off it, and the % is named while that is so.
    expect(shownPercent(10, 100_000, 95_000, 50_000)).toBe(10);
    expect(shownPercent(10, 100_000, 90_000, 50_000)).toBeNull();
  });
  it('the till’s sheet is told what the offers take off, and measures the % and the largest amount by what is left', () => {
    const sheet = readFileSync(new URL('./DiscountSheet.tsx', import.meta.url), 'utf8');
    const pay = readFileSync(new URL('./PayFlow.tsx', import.meta.url), 'utf8');
    expect(sheet).toContain('const result = discountFrom(kind, typed, leftMinor);');
    expect(pay).toContain('offersMinor={offersHere ? billOffers.bogoMinor : 0}');
    expect(pay).toContain('const offPct = shownPercent(discountPct, listMinor, totalMinor, listMinor - (offersHere ? billOffers.bogoMinor : 0));');
  });
});

describe('the WhatsApp receipt says the %', () => {
  const copy = {
    title: 'Bill',
    thanks: 'Thanks',
    services: 'Services',
    token: (n: number) => `Token ${n}`,
    stylist: (n: string) => n,
    packageName: (n: string) => n,
    separately: () => '',
    total: (a: string) => `Total: ${a}`,
    discount: (amount: string, pct?: number) => (pct ? `Discount (${pct}%): −${amount}` : `Discount: −${amount}`),
    saved: (a: string) => a,
    paidBy: (m: string) => m,
    seeYou: 'See you',
  };
  const input = {
    businessName: 'County Chicken',
    branchName: null,
    when: '15 Nov',
    tokenNo: 7,
    stylist: null,
    singles: [{ name: 'Chicken Tikka', amountMinor: 38000 }],
    pkg: null,
    totalMinor: 34200,
    adjustMinor: -3800,
    paidBy: 'Cash',
  };
  const money = (m: number) => `₹${m / 100}`;

  it('"Discount (10%): −₹38" when a percentage was given', () => {
    expect(rowsToText(receiptRows({ ...input, discountPct: 10 }, copy, money))).toContain('Discount (10%): −₹38');
  });

  it('"Discount: −₹38" when an amount was', () => {
    const text = rowsToText(receiptRows(input, copy, money));
    expect(text).toContain('Discount: −₹38');
    expect(text).not.toContain('%');
  });
});

describe('every till has the button (owner: every business)', () => {
  const payFlow = readFileSync(new URL('./PayFlow.tsx', import.meta.url), 'utf8');

  it('under the wide till’s total and on the phone’s payment step', () => {
    expect(payFlow.match(/\{discountRow\}/g)?.length).toBe(2);
    // Jira GRW-801 (UI/UX) — after the offer, before the coupon: the order the money is worked out in.
    expect(payFlow).toContain('{offerLinesRow}\n        {discountRow}\n        {couponRow}');
  });

  it('is not tied to a business type', () => {
    const row = payFlow.slice(payFlow.indexOf('const discountRow ='), payFlow.indexOf('const discountSheet ='));
    expect(row).not.toMatch(/productsOnly|surface|restaurant|salon/);
  });
});

describe('the Queue’s payment screen has it too (owner: "when coming from queue, add discount not visible")', () => {
  const pos = readFileSync(new URL('../../pos/PosClient.tsx', import.meta.url), 'utf8');

  it('draws the Discount button and the sheet on the queue’s own payment screen', () => {
    const screen = pos.slice(pos.indexOf('function QueueTokenPayScreen'), pos.indexOf('export function PosClient'));
    expect(screen).toContain('className={`pf-discount-open');
    expect(screen).toContain('<DiscountSheet');
  });

  it('sends the discount with the payment, and names it on the receipt', () => {
    expect(pos).toMatch(/discountMinor: billOff\.offMinor/);
    expect(pos).toMatch(/adjustMinor: -off\.restMinor/);
    // The % only where nothing had come off before: one Discount line says both (QA, 2026-12-29).
    expect(pos).toMatch(/discountPct: billOff\.offMinor > 0 && off\.restMinor === billOff\.offMinor \? billOff\.pct : null/);
  });

  it('points come off what is left after the discount, as at the till', () => {
    expect(pos).toMatch(/useRewardQuote\(token\.customerId, billMinor\)/);
  });
});

describe('only where the money is taken (owner: "final payment screen only")', () => {
  const payFlow = readFileSync(new URL('./PayFlow.tsx', import.meta.url), 'utf8');

  it('not while payment waits for a guest, not for a delivery app, and not on the first screen', () => {
    expect(payFlow).toMatch(/const discountRow =\s+lines\.length > 0 && !addingTo && !hidePayUntilGuest && !fromApp \?/);
    expect(payFlow).not.toContain('pf-tray-discount');
  });
});

/** QA, 2026-12-29 — the sheet opens on the discount already given (₹50): typing 1 0 made ₹5,010, not ₹10. */
describe('the first digit replaces the discount the sheet opened with', () => {
  it('wherever the caret is', () => {
    expect(typedOver('50', '501')).toBe('1');
    expect(typedOver('50', '150')).toBe('1');
    expect(typedOver('10', '105')).toBe('5');
    expect(typedOver('12.5', '12.53')).toBe('3');
  });
  it('a backspace, a point, or a part picked out and typed over edits it, as before', () => {
    expect(typedOver('50', '5')).toBe('5');
    expect(typedOver('12', '12.')).toBe('12.');
    expect(typedOver('10', '15')).toBe('15');
  });
  it('the sheet does it once, for a figure it filled in: the discount there now, or a % tapped', () => {
    const sheet = readFileSync(new URL('./DiscountSheet.tsx', import.meta.url), 'utf8');
    expect(sheet).toContain('const [filledIn, setFilledIn] = useState(current !== null);');
    expect(sheet).toContain('fill(String(p), true)');
    expect(sheet).toContain("fill('', false)");
    // Pasted, or put in whole by the phone: that is the figure.
    expect(sheet).toContain('fill(filledIn && !putInWhole(e.nativeEvent as InputEvent) ? typedOver(typed, next) : next, false);');
    expect(putInWhole({ inputType: 'insertFromPaste', data: null })).toBe(true);
    expect(putInWhole({ inputType: 'insertText', data: '100' })).toBe(true);
    expect(putInWhole({ inputType: 'insertText', data: '1' })).toBe(false);
    expect(putInWhole({ inputType: 'insertCompositionText', data: '501' })).toBe(false);
  });
});
