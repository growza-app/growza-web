import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ageTone, batchAge, daysBetween, parseWarnDays } from './expiry-words';

/** Jira GRW-786 — expiring soon: the words and colours of a batch's date, without a browser. */
describe('daysBetween — plain dates, never a phone\'s clock', () => {
  it('4 Dec to 10 Dec is 6 days; to 2 Jan 2027 is 29; back to 1 Dec is −3', () => {
    expect(daysBetween('2026-12-04', '2026-12-10')).toBe(6);
    expect(daysBetween('2026-12-04', '2027-01-02')).toBe(29);
    expect(daysBetween('2026-12-04', '2026-12-01')).toBe(-3);
  });

  it('across a leap day and a year end', () => {
    expect(daysBetween('2028-02-28', '2028-03-01')).toBe(2);
    expect(daysBetween('2026-12-31', '2027-01-01')).toBe(1);
  });
});

describe('batchAge — FR-04 in plain words', () => {
  it('"Expires in 12 days", "Expires today", "Expired 2 days ago"', () => {
    expect(batchAge(12)).toEqual({ kind: 'left', n: 12 });
    expect(batchAge(0)).toEqual({ kind: 'today' });
    expect(batchAge(-2)).toEqual({ kind: 'ago', n: 2 });
  });
});

describe('ageTone — red only for expired (UX-04), amber inside the window', () => {
  it('AC-03 — paneer with a 3-day window: 4 days left is quiet, 3 is soon, −1 is expired', () => {
    expect(ageTone(4, 3)).toBeNull();
    expect(ageTone(3, 3)).toBe('soon');
    expect(ageTone(0, 3)).toBe('soon');
    expect(ageTone(-1, 3)).toBe('expired');
  });

  it('the business default of 30 days: 29 is soon, 31 is not', () => {
    expect(ageTone(29, 30)).toBe('soon');
    expect(ageTone(31, 30)).toBeNull();
  });
});

describe('parseWarnDays — Validations: "Choose 1 to 365 days"', () => {
  it('blank is the business setting; 1 and 365 are allowed', () => {
    expect(parseWarnDays('')).toBeNull();
    expect(parseWarnDays('  ')).toBeNull();
    expect(parseWarnDays('1')).toBe(1);
    expect(parseWarnDays(' 365 ')).toBe(365);
  });

  it('0, 366, a fraction and words are refused', () => {
    for (const v of ['0', '366', '2.5', '-3', 'ten']) expect(parseWarnDays(v)).toBe('bad');
  });
});

describe('every new word in English and Hindi (UX-07)', () => {
  const read = (lang: string) => JSON.parse(readFileSync(path.join(__dirname, '../../../messages', `${lang}.json`), 'utf8')) as {
    products: { expiry: Record<string, string>; filters: Record<string, unknown> & { none: Record<string, string> }; expiring: Record<string, string> };
  };
  const en = read('en');
  const hi = read('hi');
  it('the product sheet, the filters and the list', () => {
    for (const k of ['expiresToday', 'expiresIn', 'expiredAgo', 'noDateNote', 'warnLabel', 'warnHint', 'warnSave', 'warnSaved', 'warnBad']) {
      expect(en.products.expiry[k], k).toBeTruthy();
      expect(hi.products.expiry[k], k).toBeTruthy();
    }
    for (const k of ['datesLabel', 'expired', 'week', 'soon']) {
      expect(en.products.filters[k], k).toBeTruthy();
      expect(hi.products.filters[k], k).toBeTruthy();
    }
    for (const k of ['expired', 'week', 'soon']) expect(hi.products.filters.none[k], k).toBeTruthy();
    expect(Object.keys(hi.products.expiring).sort()).toEqual(Object.keys(en.products.expiring).sort());
  });

  it('plain words: "Expires in", never "Near expiry"', () => {
    expect(en.products.expiry.expiresIn).toMatch(/^Expires in /);
    expect(JSON.stringify(en.products)).not.toMatch(/near expiry/i);
    expect(en.products.expiring.loadFailed).toBe("Couldn't check dates");
  });
});

describe('the Stock list\'s Expired · This week · Soon (FR-03)', () => {
  const src = (f: string) => readFileSync(path.join(__dirname, f), 'utf8');
  const list = src('ProductsList.tsx');
  const batches = src('ExpiringBatches.tsx');
  const screen = src('ProductsScreen.tsx');
  it('Home\'s link opens the shelf on a date chip', () => {
    expect(screen).toContain("params.filter === 'expired' || params.filter === 'week' || params.filter === 'soon'");
    expect(screen).toContain('initialDates={initialDates}');
  });
  it('the chips show only on a counted shelf that keeps dates, and a shelf chip turns them off', () => {
    expect(list).toContain('const datesOn = counted && (dates !== null || rows.some((p) => p.hasExpiry));');
    expect(list).toMatch(/const pickShelf = \(f: ShelfFilter\) =>\s*pick\(\(\) => \{\s*setFilter\(f\);\s*setDates\(null\);/);
    expect(list).toContain('{!counted ? menuRows : (expiring ?? list)}');
  });
  it('the page is the server\'s, by date, with its own total; Change is the owner\'s', () => {
    expect(batches).toContain('api\n      .expiringBatches(branchId, when, { q: q.length >= 2 ? q : undefined, page }, ctrl.signal)');
    expect(batches).toContain('<Pagination page={data.page} total={data.total} pageSize={data.pageSize}');
    expect(batches).toContain('{isOwner && writable ? (');
    expect(batches).toContain("typeof b.costMinor === 'number'");
    expect(batches).not.toMatch(/new Date\(\)|Date\.now\(\)/);
  });
});
