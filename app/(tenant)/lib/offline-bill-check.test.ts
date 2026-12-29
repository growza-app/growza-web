import { describe, expect, it } from 'vitest';
import type { NewBill } from './offline-bill-check';
import { problemOf, readOldBills, readRow, sameBill } from './offline-bill-check';
import { aBill, anOldBill } from './test-support/offline-device';

/** Jira GRW-796 (Validations) — a bill whose money does not add up is not kept; an old or damaged record is read or set aside. */
const line = (listMinor: number, paidMinor = listMinor) => ({ productId: 'p', name: 'Bat', qty: 1, listMinor, paidMinor });
const cash = (amountMinor: number) => ({ mode: 'cash' as const, amountMinor });

describe('which bill may be kept', () => {
  const ok: Array<[string, Partial<NewBill>]> = [
    ['as it lists', {}],
    ['a discount', { lines: [line(10_000, 9_000), line(10_000, 9_000)], discountMinor: 2_000, totalMinor: 18_000, payments: [cash(18_000)] }],
    ['a total typed up', { discountMinor: -1_000, totalMinor: 25_000, payments: [cash(25_000)] }],
    ['an offer, and GST on top', { offers: { offMinor: 4_000, couponCode: 'DIWALI' }, gst: { onTop: true, taxMinor: 2_400, quoted: true }, totalMinor: 22_400, payments: [cash(22_400)] }],
    ['GST inside the price is not added', { gst: { onTop: false, taxMinor: 2_400, quoted: true } }],
    ['paid two ways', { payments: [cash(20_000), { mode: 'upi', amountMinor: 4_000 }] }],
    ['a whole bill free', { discountMinor: 24_000, totalMinor: 0, payments: [cash(0)] }],
    ['30 lines and 4 payments', { lines: Array.from({ length: 30 }, () => line(800)), payments: [6_000, 6_000, 6_000, 6_000].map(cash) }],
  ];
  it.each(ok)('%s', (_name, more) => expect(problemOf(aBill('a', more))).toBeNull());

  const bad: Array<[string, Partial<NewBill>, string]> = [
    ['the total is not its lines', { totalMinor: 23_000, payments: [cash(23_000)] }, 'total'],
    ['GST on top left out of the total', { gst: { onTop: true, taxMinor: 2_400, quoted: true } }, 'total'],
    ['the payments are not the total', { payments: [cash(20_000)] }, 'paid'],
    ['31 lines', { lines: Array.from({ length: 31 }, () => line(100)), totalMinor: 3_100, payments: [cash(3_100)] }, 'lines'],
    ['no line', { lines: [], totalMinor: 0, payments: [cash(0)] }, 'lines'],
    ['5 payments', { payments: [4_800, 4_800, 4_800, 4_800, 4_800].map(cash) }, 'payments'],
    ['half a paisa', { lines: [line(10.5)], totalMinor: 10.5, payments: [cash(10.5)] }, 'amount'],
    ['no branch', { branch: '' }, 'id'],
    ['no till letter', { letter: '' }, 'id'],
  ];
  it.each(bad)('not when %s', (_name, more, why) => expect(problemOf(aBill('a', more))).toBe(why));
});

describe('the same bill tapped again', () => {
  it('is the same but for its moment and token; another customer or amount is another bill', () => {
    const kept = JSON.stringify({ v: 1, body: aBill('a').bodyFor(7) });
    expect(sameBill(kept, aBill('a', { takenAt: '2026-12-29T10:09:00.000Z' }))).toBe(true);
    expect(sameBill(kept, aBill('a', { bodyFor: (n) => ({ ...aBill('a').bodyFor(n), customerName: 'Asha' }) }))).toBe(false);
  });
});

describe('BR-2 · FR-9 — reading what is stored', () => {
  const { rows } = readOldBills(JSON.stringify([anOldBill('a', 1)]));
  it('an old bill keeps its token, time, amount and what is sent, to the letter', () => {
    expect(rows).toHaveLength(1);
    expect(readRow(rows[0])).toMatchObject({ id: 'a', token: 'A01', tokenNo: 1, takenAt: anOldBill('a', 1).takenAt, totalMinor: 1_000, state: 'waiting', body: anOldBill('a', 1).body, newer: false });
  });
  it('one the server refused stays refused, with its reason and its code', () => {
    const [row] = readOldBills(JSON.stringify([anOldBill('a', 1, { state: 'failed', reason: 'That price changed', code: 'x' })])).rows;
    expect(row).toMatchObject({ state: 'refused', reason: 'That price changed', code: 'x' });
  });
  it('one bad entry is set aside with its text and its branch; the rest are read', () => {
    const out = readOldBills(JSON.stringify([anOldBill('a', 1), { branch: 'mg', token: 'A02' }, null, anOldBill('c', 3)]));
    expect(out.rows.map((r) => r.id)).toEqual(['a', 'c']);
    expect(out.damaged).toEqual([{ raw: '{"branch":"mg","token":"A02"}', branch: 'mg' }, { raw: 'null', branch: null }]);
  });
  it.each(['[{"id":"a"', '{"a":1}', 'null'])('a text that is no list (%s) is set aside whole', (raw) => expect(readOldBills(raw)).toEqual({ rows: [], damaged: [{ raw, branch: null }] }));
  it('a record cut off, or with no bill in it, cannot be read; a newer app’s is read as newer', () => {
    expect(readRow({ ...rows[0], json: '{"v":1,"body":' })).toBeNull();
    expect(readRow({ ...rows[0], json: '{"v":1}' })).toBeNull();
    expect(readRow({ ...rows[0], token: undefined })).toBeNull();
    expect(readRow(undefined)).toBeNull();
    expect(readRow({ ...rows[0], json: '{"v":2}' })).toMatchObject({ id: 'a', newer: true });
  });
});
