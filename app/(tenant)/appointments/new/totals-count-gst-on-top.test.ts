import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** QA, 2026-12-29 — the discount sheet said "Total ₹719.10" and the phone till ₹799 on a bill ₹805.39 and ₹894.88 was taken for: GST on top was left out. */
const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const sheet = read('./DiscountSheet.tsx');
const till = read('./PayFlow.tsx');
const token = read('../../pos/PosClient.tsx');
const words = (l: string) => JSON.parse(read(`../../../../messages/${l}.json`)).payFlow;

describe('GST added on top is in the totals', () => {
  it('the discount sheet asks the server what the bill comes to with the discount being typed', () => {
    expect(sheet).toContain('useBillOffers(askFor ? askFor(offNow) : null)');
    for (const [src, on] of [[till, 'billOffers'], [token, 'offers']] as const) {
      const at = src.indexOf('<DiscountSheet');
      expect(src.slice(at, at + 400)).toMatch(new RegExp(`askFor=\\{${on}\\.taxOnTop \\?`));
    }
  });
  it('until it answers the figure says GST is still to come, in both languages', () => {
    for (const l of ['en', 'hi']) {
      expect(words(l).discount.previewPlusGst).toMatch(/\{off\}.*\{total\}.*GST/);
      expect(words(l).discount.billIsPlusGst).toMatch(/GST/);
      expect(words(l).withGst).toContain('GST');
      expect(words(l).plusGst).toContain('GST');
    }
  });
  it('the keypad for the total takes the money taken, GST on top in it (review of GRW-801 #2): "Total to take", in both languages', () => {
    expect((till.match(/: t\('keypadTitle'\)\}/g) ?? []).length).toBe(2);
    expect(words('en').keypadTitle).toBe('Total to take');
    expect(words('hi').keypadTitle).toBe('कुल रकम');
  });
  it('the phone till shows the amount to be taken', () => {
    // Review of GRW-801 (#4) — the money taken whatever changed it: GST on top, a coupon, an offer, points.
    expect(till).toContain('<strong className="pf-total-figure">{money(dueMinor)}</strong>');
    expect(till).toContain('dueMinor={taxOnTopNow ? dueMinor : undefined}');
  });
});
