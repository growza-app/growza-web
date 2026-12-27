import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type ExpensesRead, expensesRead, expensesShown } from './useExpensesTotal';

/**
 * Re-review 2026-12-27 — the expenses read behind "Profit after expenses" and the Overview chart: a missing line, never a
 * wrong one. Delete a ₹1,000 rent row on Expenses, come back to Overview, and the old ₹1,000 must not show for one request.
 */
const KEY = '2026-12-21|2026-12-27|';
const rent = { totalMinor: 100_000, byDay: { '2026-12-26': 100_000 } };
const none = { totalMinor: 0, byDay: {} };

describe('the expenses read', () => {
  it('coming back with the same days and branch shows nothing until the new read is back', () => {
    let s: ExpensesRead = expensesRead(null, { type: 'start', key: KEY, read: 1 });
    expect(expensesShown(s, KEY, true)).toBe('loading');
    s = expensesRead(s, { type: 'done', read: 1, value: rent });
    expect(expensesShown(s, KEY, true)).toEqual(rent);
    // The Expenses tab opened (Overview stops asking); the rent row is deleted there.
    s = expensesRead(s, { type: 'stop' });
    expect(expensesShown(s, KEY, false)).toBeNull();
    // Back on Overview, same key: the first draw, before the new read starts, already shows nothing old.
    expect(expensesShown(s, KEY, true)).toBe('loading');
    s = expensesRead(s, { type: 'start', key: KEY, read: 2 });
    expect(expensesShown(s, KEY, true)).toBe('loading');
    s = expensesRead(s, { type: 'done', read: 2, value: none });
    expect(expensesShown(s, KEY, true)).toEqual(none);
  });

  it('a read for other days never counts, and a late answer to an older read is dropped', () => {
    let s = expensesRead(null, { type: 'start', key: KEY, read: 1 });
    s = expensesRead(s, { type: 'start', key: 'other', read: 2 });
    s = expensesRead(s, { type: 'done', read: 1, value: rent });
    expect(expensesShown(s, 'other', true)).toBe('loading');
    expect(expensesShown(s, KEY, true)).toBe('loading');
  });

  it('a failed read is null (no line), and someone who may not read expenses gets null', () => {
    const s = expensesRead(expensesRead(null, { type: 'start', key: KEY, read: 1 }), { type: 'done', read: 1, value: null });
    expect(expensesShown(s, KEY, true)).toBeNull();
    expect(expensesShown(expensesRead(null, { type: 'done', read: 1, value: rent }), KEY, false)).toBeNull();
  });

  it('the hook forgets the read when it stops asking, and starts each read afresh', () => {
    const src = readFileSync(new URL('./useExpensesTotal.ts', import.meta.url), 'utf8');
    expect(src).toContain("dispatch({ type: 'stop' });");
    expect(src).toContain("dispatch({ type: 'start', key, read });");
  });
});
