import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseReceiptCard, receiptText, type ReceiptCopy, type ReceiptInput } from '../../lib/receipt-text';
import { receiptRows } from '../../lib/receipt-text';
import { rungUpLines, slipSums } from '../../lib/till-sizes';
import { paidOnBill } from './paid-amount';

const flow = readFileSync(new URL('./PayFlow.tsx', import.meta.url), 'utf8');
const money = (minor: number) => `₹${(minor / 100).toLocaleString('en-IN')}`;
/** One ₹1,000 helmet at 12% GST on top. */
const helmet = { dueMinor: 112_000, totalMinor: 100_000, linesMinor: 100_000, taxOnTop: true, pointsUsed: false, offersTaken: false, pending: false };

describe('what the paid screen says was paid', () => {
  it('GST on top: what was collected, not the lines before GST', () => {
    expect(paidOnBill(helmet)).toBe(112_000);
    // The same bill kept unpaid in the queue owes the GST too.
    expect(paidOnBill({ ...helmet, pending: true })).toBe(112_000);
    expect(paidOnBill({ ...helmet, dueMinor: 100_800, pointsUsed: true })).toBe(100_800);
  });

  it('kept unpaid with points on the till: the server spends none until it is paid, so the whole bill is owed', () => {
    // ₹1,000 less ₹100 of points, 12% on ₹900 = ₹1,008 to collect now; the queue holds ₹1,120.
    const points = { ...helmet, dueMinor: 100_800, taxMinor: 10_800, pointsMinor: 10_000, pointsUsed: true };
    expect(paidOnBill(points)).toBe(100_800);
    expect(paidOnBill({ ...points, pending: true })).toBe(112_000);
    // The points pay all of it: no GST to scale, the price and not nothing.
    expect(paidOnBill({ ...points, dueMinor: 0, taxMinor: 0, pointsMinor: 100_000, pending: true })).toBe(100_000);
  });

  it('a slip printed offline adds up: items, then the GST, then the total', () => {
    const rung = rungUpLines([{ productId: 'helmet', qty: 1, paidMinor: 100_000 }]);
    expect(slipSums(rung, [], 112_000)).toEqual({ subTotalMinor: 100_000, taxMinor: 12_000 });
    expect(slipSums(rung, [], 100_000)).toEqual({ subTotalMinor: 100_000, taxMinor: 0 });
    // Jira GRW-802 — the GST paid on top, by rate where the lines add up to it, else on one line (gstAdjustments, its own test).
    expect(flow).toMatch(/subTotal: figure\(sums\.subTotalMinor\),\s*adjustments: \[[\s\S]{0,420}gstAdjustments\(\s*\{ collectsTax: top\.collectsTax, lineGst, onTopMinor: sums\.taxMinor, onTopLabel: t\('offers\.gst'\) \}/);
  });

  it('GST inside the price, or no GST: as before', () => {
    const inside = { ...helmet, taxOnTop: false, dueMinor: 100_000 };
    expect(paidOnBill(inside)).toBe(100_000);
    expect(paidOnBill({ ...inside, pending: true, dueMinor: 90_000, pointsUsed: true })).toBe(100_000);
    expect(paidOnBill({ ...inside, dueMinor: 90_000, pointsUsed: true })).toBe(90_000);
    expect(paidOnBill({ ...inside, dueMinor: 80_000, offersTaken: true })).toBe(80_000);
    // A stylist's legs come back from the server: its figure, not the till's.
    expect(paidOnBill({ ...inside, linesMinor: 99_900 })).toBe(99_900);
  });

  it('the till uses it for the paid screen and hands the GST to the WhatsApp bill', () => {
    expect(flow).toMatch(/paidOnBill\(\{\s*dueMinor,\s*totalMinor,/);
    expect(flow).toMatch(/taxOnTop: taxOnTopNow,/);
    expect(flow).toMatch(/taxMinor: taxOnTopNow \? billOffers\.taxMinor : 0,/);
  });
});

describe('the WhatsApp bill with GST on top', () => {
  const input: ReceiptInput = {
    businessName: 'Champion Sports',
    branchName: null,
    when: '29 Dec 2026',
    tokenNo: null,
    stylist: null,
    singles: [],
    pkg: null,
    products: [{ name: 'Cricket Helmet', amountMinor: 100_000 }],
    totalMinor: 112_000,
    paidBy: 'Cash',
  };
  const copy: ReceiptCopy = {
    title: 'Payment receipt',
    thanks: 'Thank you!',
    services: 'Services',
    products: 'Products',
    token: (n) => `Token ${n}`,
    stylist: (name) => name,
    packageName: (title) => title,
    separately: (was, saved) => `${was} ${saved}`,
    total: (amount) => `Total paid: ${amount}`,
    tax: (amount) => `GST added on top: ${amount}`,
    saved: (amount) => `You saved ${amount}`,
    paidBy: (mode) => `Paid by ${mode}`,
    seeYou: 'See you again soon!',
  };

  it('says the GST, so the lines add up to the total', () => {
    const text = receiptText({ ...input, taxMinor: 12_000 }, copy, money);
    expect(text).toContain('Cricket Helmet — ₹1,000');
    expect(text.indexOf('GST added on top: ₹120')).toBeGreaterThan(text.indexOf('Cricket Helmet'));
    expect(text.indexOf('Total paid: ₹1,120')).toBeGreaterThan(text.indexOf('GST added on top: ₹120'));
  });

  it('the bill card carries it as an amount added, never as a discount', () => {
    const card = parseReceiptCard(receiptRows({ ...input, taxMinor: 12_000 }, copy, money));
    expect(card.adjustments).toEqual([{ label: 'GST added on top', amount: '₹120', isDiscount: false }]);
    expect(card.totalAmount).toBe('₹1,120');
  });

  it('no GST on top: no line', () => {
    expect(receiptText({ ...input, taxMinor: 0 }, copy, money)).not.toContain('GST');
    expect(receiptText(input, copy, money)).not.toContain('GST');
  });
});
