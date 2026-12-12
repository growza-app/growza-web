import { describe, expect, it } from 'vitest';
import { batchDate, checkSplit, realDate, rowQty, rowsFrom, type SplitRow } from './expiry-words';

/** Jira GRW-782 — the expiry part of the product sheet, without a browser. */
let n = 0;
const key = () => `k${++n}`;
const row = (expiresOn: string, qty: string, batchNo = ''): SplitRow => ({ key: key(), expiresOn, batchNo, qty });

describe('batchDate — the house date format, never moved a day', () => {
  it('31 Jan 2027 in English; Latin digits in Hindi, as every date on the dashboard', () => {
    expect(batchDate('2027-01-31', 'en')).toBe('31 Jan 2027');
    expect(batchDate('2027-01-31', 'hi')).toMatch(/^31 .+ 2027$/);
    expect(batchDate('2027-01-31', 'hi')).not.toMatch(/[०-९]/);
  });

  it('the last and first day of a year stay where they are', () => {
    expect(batchDate('2026-12-31', 'en')).toBe('31 Dec 2026');
    expect(batchDate('2027-01-01', 'en')).toBe('1 Jan 2027');
  });
});

describe('checkSplit — what Save asks before it sends (FR-04)', () => {
  it('AC-01 — 5 expiring 31 Jan 2027 and 7 expiring 30 Jun 2027 add up to 12', () => {
    const c = checkSplit([row('2027-01-31', '5', 'B-221'), row('2027-06-30', '7')], 12);
    expect(c).toEqual({
      ok: true,
      sum: 12,
      lines: [
        { expiresOn: '2027-01-31', batchNo: 'B-221', qty: 5 },
        { expiresOn: '2027-06-30', batchNo: null, qty: 7 },
      ],
    });
  });

  it('AC-02 — 5 and 5 against 12: the sum, for "These add up to 10 — the shelf has 12"', () => {
    expect(checkSplit([row('2027-01-31', '5'), row('2027-06-30', '5')], 12)).toEqual({ ok: false, reason: 'sum', sum: 10 });
  });

  it('a blank row is no batch; a blank date is "Date not known"; 0 is dropped', () => {
    const c = checkSplit([row('', '12'), row('', ''), row('2027-01-31', '0')], 12);
    expect(c).toEqual({ ok: true, sum: 12, lines: [{ expiresOn: null, batchNo: null, qty: 12 }] });
  });

  it('a count that is not a whole number, a date that is not real and a 41-letter batch are each refused on their row', () => {
    const bad = row('2027-01-31', '2.5');
    expect(checkSplit([bad], 2)).toEqual({ ok: false, reason: 'qty', key: bad.key });
    const feb30 = row('2027-02-30', '2');
    expect(checkSplit([feb30], 2)).toEqual({ ok: false, reason: 'date', key: feb30.key });
    const long = row('2027-01-31', '2', 'B'.repeat(41));
    expect(checkSplit([long], 2)).toEqual({ ok: false, reason: 'batchNo', key: long.key });
    expect(checkSplit([row('2027-01-31', '2', 'B'.repeat(40))], 2).ok).toBe(true);
  });

  it('nothing on the shelf: an empty split adds up', () => {
    expect(checkSplit([row('', '')], 0)).toEqual({ ok: true, sum: 0, lines: [] });
  });
});

describe('the boxes', () => {
  it('rowQty: blank is 0, digits are a count, anything else is not', () => {
    expect(rowQty('')).toBe(0);
    expect(rowQty(' 7 ')).toBe(7);
    expect(rowQty('-1')).toBeNull();
    expect(rowQty('1e3')).toBeNull();
  });

  it('realDate: 1 Jan 2000 to 31 Dec 2100, real days only', () => {
    expect(realDate('2000-01-01')).toBe(true);
    expect(realDate('2100-12-31')).toBe(true);
    expect(realDate('1999-12-31')).toBe(false);
    expect(realDate('2101-01-01')).toBe(false);
    expect(realDate('2028-02-29')).toBe(true);
    expect(realDate('2027-02-29')).toBe(false);
    expect(realDate('31/01/2027')).toBe(false);
  });

  it('rowsFrom: the batches on the shelf, or one empty row', () => {
    expect(rowsFrom([], key)).toEqual([{ key: expect.any(String), expiresOn: '', batchNo: '', qty: '' }]);
    expect(rowsFrom([{ id: 'b1', batchNo: null, expiresOn: null, qty: 12 }], key).map(({ expiresOn, batchNo, qty }) => ({ expiresOn, batchNo, qty }))).toEqual([
      { expiresOn: '', batchNo: '', qty: '12' },
    ]);
  });
});
