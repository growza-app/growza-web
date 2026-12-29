import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { offlineChip, offlineNote } from './offline-words';

/** Blind QA, 29 Dec 2026 — an order whose time could not be believed said "sent more than a day later", of a bill four hours off. */
const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const words = (lang: 'en' | 'hi', key: string) => key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], JSON.parse(read(`../../../messages/${lang}.json`)).orders) as string;

describe('what an order says of a bill taken offline', () => {
  it.each([
    [{ sentLate: false }, 'Taken while the till was offline.', null],
    [{ sentLate: true }, 'Taken while the till was offline, and sent more than a day later. Check it.', 'Sent late'],
    [{ sentLate: true, timeDoubt: null }, 'Taken while the till was offline, and sent more than a day later. Check it.', 'Sent late'],
    [{ sentLate: true, timeDoubt: 'ahead' as const }, 'Taken while the till was offline. The till’s clock was ahead, so the time here is when the bill reached us. Check it.', 'Check the time'],
    [{ sentLate: true, timeDoubt: 'before_till' as const }, 'Taken while the till was offline. The time on the bill is before that till was set up, so the time here is when the bill reached us. Check it.', 'Check the time'],
  ])('%j', (order, note, chip) => {
    expect(words('en', offlineNote(order))).toBe(note);
    expect(words('hi', offlineNote(order))).toMatch(/[\u0900-\u097F]/);
    const at = offlineChip(order);
    expect(at && words('en', at)).toBe(chip);
    if (at) expect(words('hi', at)).toMatch(/[\u0900-\u097F]/);
  });
  it('the order and both rows of the list say it by these words', () => {
    expect(read('../orders/[id]/OrderClient.tsx')).toContain('{t(offlineNote(order))}');
    expect(read('../orders/OrdersClient.tsx').match(/\{offlineChip\(r\) \? <span className="ord-late">/g)).toHaveLength(2);
  });
});
