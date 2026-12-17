import { describe, expect, it } from 'vitest';
import { anyFileCovers, cancelledPercent, moneyParts, shortByMinor } from './delivery-payout-sums';

const money = (m: Partial<Record<'foodMinor' | 'commissionMinor' | 'commissionGstMinor' | 'adsMinor' | 'tdsMinor' | 'otherMinor' | 'bankMinor', number>>) => ({
  money: { foodMinor: 0, commissionMinor: 0, commissionGstMinor: 0, adsMinor: 0, tdsMinor: 0, otherMinor: 0, bankMinor: 0, ...m },
});

describe('Jira GRW-794 — the Delivery apps tab sums', () => {
  it('short by is the extra commission plus the missing orders, across apps', () => {
    expect(shortByMinor([
      { chargedMore: { orders: 31, shortMinor: 50_500, chargedBp: 2400, agreedBp: 2200 }, notInFile: { orders: 2, shortMinor: 162_900 } },
      { chargedMore: { orders: 0, shortMinor: 0, chargedBp: null, agreedBp: null }, notInFile: { orders: 0, shortMinor: 0 } },
    ])).toBe(213_400);
  });

  it('cancelled percent is whole, and none with no orders', () => {
    expect(cancelledPercent(17, 412)).toBe(4);
    expect(cancelledPercent(0, 0)).toBeNull();
  });

  it('the money parts add back to the food exactly, and a negative other is carried by the bank part', () => {
    const parts = moneyParts([money({ foodMinor: 10_000, commissionMinor: 2_200, commissionGstMinor: 396, adsMinor: 300, tdsMinor: 100, otherMinor: 4, bankMinor: 7_000 })]);
    expect(parts.reduce((a, p) => a + p.minor, 0)).toBe(10_000);
    const paidMore = moneyParts([money({ foodMinor: 1_000, commissionMinor: 200, bankMinor: 900, otherMinor: -100 })]);
    expect(paidMore.find((p) => p.key === 'other')!.minor).toBe(0);
    expect(paidMore.find((p) => p.key === 'bank')!.minor).toBe(800);
  });

  it('a day is checked only when a file of that app covers it (QA 2026-12-15 #2)', () => {
    const files = [{ app: 'swiggy' as const, from: '2026-12-08', to: '2026-12-14' }];
    expect(anyFileCovers(files, 'swiggy', '2026-12-08', '2026-12-14')).toBe(true);
    expect(anyFileCovers(files, 'all', '2026-12-14', '2026-12-20')).toBe(true);
    expect(anyFileCovers(files, 'zomato', '2026-12-08', '2026-12-14')).toBe(false);
    expect(anyFileCovers(files, 'swiggy', '2026-12-15', '2026-12-21')).toBe(false);
    expect(anyFileCovers([], 'all', '2026-12-08', '2026-12-14')).toBe(false);
  });
});
