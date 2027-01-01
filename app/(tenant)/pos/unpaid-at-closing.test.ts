import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { unpaidSummary } from './pos-helpers';

/** Jira GRW-809 (FR-8) — what is still to be paid is counted and said. */
describe('unpaid orders', () => {
  it('counts the orders still to be paid and what they come to', () => {
    const tokens = [{ paymentPending: true, totalMinor: 42_000 }, { paymentPending: true, totalMinor: 73_000 }, { paymentPending: false, totalMinor: 10_000 }];
    expect(unpaidSummary(tokens)).toEqual({ count: 2, totalMinor: 115_000 });
  });

  it('the queue and the leave question say it, in both languages', () => {
    const till = readFileSync(new URL('./PosClient.tsx', import.meta.url), 'utf8');
    expect(till.split("t('unpaidOrders'")).toHaveLength(3);
    for (const lang of ['en', 'hi']) {
      expect(JSON.parse(readFileSync(new URL(`../../../messages/${lang}.json`, import.meta.url), 'utf8')).pos.unpaidOrders).toContain('{amount}');
    }
  });
});
