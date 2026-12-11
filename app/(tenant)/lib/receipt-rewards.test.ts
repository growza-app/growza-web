import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { receiptRewardsFrom } from './receipt-rewards';
import { formatStructuredWhatsappText, receiptRows, type ReceiptCopy } from './receipt-text';

/**
 * QA 2026-12-12 (finding 2) — a number typed on the bill after payment earns the bill's points, so the bill is built
 * again with them. One mapping from what the API says to what the bill prints, shared by both tills.
 */
const copy: ReceiptCopy = {
  title: 'Payment receipt',
  thanks: 'Thank you for visiting us today.',
  services: 'Services',
  token: (n) => `Token ${n}`,
  stylist: (name) => `Stylist: ${name}`,
  packageName: (title) => `${title} (package)`,
  separately: (was, saved) => `Separately ${was} · You save ${saved}`,
  total: (amount) => `Total paid: ${amount}`,
  saved: (amount) => `You saved ${amount} with the package`,
  paidBy: (mode) => `Paid by ${mode}`,
  seeYou: 'See you again soon!',
};

const r = {
  redeemedPoints: 0,
  discountMinor: 0,
  earnedPoints: 3,
  balanceAfter: 6,
  expiring: { points: 3, atISO: '2027-12-12T06:00:00.000Z' },
  pointValueMinor: 100,
  spendableAfter: 6,
  minRedeemPoints: 25,
};

describe('receiptRewardsFrom', () => {
  it('carries what the bill earned, the balance, and the date points die', () => {
    expect(receiptRewardsFrom(r, 'Asia/Kolkata', 'en')).toEqual({
      earnedPoints: 3,
      redeemedPoints: 0,
      redeemedMinor: 0,
      balancePoints: 6,
      pointValueMinor: 100,
      spendableAfter: 6,
      minRedeemPoints: 25,
      expiringPoints: 3,
      expiringOn: '12 Dec 2027',
    });
  });

  it('leaves out what an older API did not send', () => {
    const old = { redeemedPoints: 0, discountMinor: 0, earnedPoints: 3, balanceAfter: null, expiring: null };
    expect(receiptRewardsFrom(old, 'Asia/Kolkata', 'en')).toEqual({ earnedPoints: 3, redeemedPoints: 0, redeemedMinor: 0 });
  });

  it('puts the points into the WhatsApp text once the bill is built again', () => {
    const input = { businessName: 'County Chicken', branchName: null, when: '12 Dec', tokenNo: 4, stylist: null, singles: [{ name: 'Chicken Gharwala', amountMinor: 30000 }], pkg: null, totalMinor: 30000, paidBy: 'Cash' };
    const withPoints: ReceiptCopy = { ...copy, rewardsTitle: 'Rewards', rewardEarned: (p) => `You earned ${p} points.`, rewardBalance: (p) => `You have ${p} points.` };
    const before = formatStructuredWhatsappText(receiptRows(input as never, withPoints, (m) => `₹${m / 100}`));
    const after = formatStructuredWhatsappText(receiptRows({ ...input, rewards: receiptRewardsFrom(r, 'Asia/Kolkata', 'en') } as never, withPoints, (m) => `₹${m / 100}`));
    expect(before).not.toMatch(/earned/);
    expect(after).toMatch(/You earned 3 points\./);
    expect(after).toMatch(/You have 6 points\./);
  });

  it('is the one mapping both tills use', () => {
    for (const f of ['../appointments/new/PayFlow.tsx', '../pos/PosClient.tsx']) {
      const src = readFileSync(join(__dirname, f), 'utf8');
      expect(src, f).toMatch(/rewards: receiptRewardsFrom\(rewardsNow, timezone, locale\)/);
      expect(src, f).toMatch(/billWith: \(r: VisitRewards\) => billOf\(r\)/);
    }
  });
});
