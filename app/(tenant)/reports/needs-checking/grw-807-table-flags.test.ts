import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { flagWords } from './flag-words';

/** Jira GRW-807 — the flags of a table run from one till with no internet, in the owner's words, en and hi, with the table and never a guest. */
const say = { money: (m: number) => `₹${m / 100}`, when: (iso: string) => iso };
const messages = (lang: 'en' | 'hi') => JSON.parse(readFileSync(new URL(`../../../../messages/${lang}.json`, import.meta.url), 'utf8')) as { needsChecking: { flag: Record<string, string> } };

describe('Jira GRW-807 — table flags in Needs checking', () => {
  it('both_changed names the table: "Table 5 was changed on two devices. Check this bill."', () => {
    expect(flagWords({ code: 'both_changed', detail: { table: 'T5' } }, say)).toMatchObject({ key: 'both_changed', values: { table: 'T5' } });
    expect(messages('en').needsChecking.flag.both_changed).toBe('{table} was changed on two devices. Check this bill.');
    expect(messages('hi').needsChecking.flag.both_changed).toBe('टेबल {table} दो डिवाइस पर बदली गई। यह बिल देखें।');
  });

  it('second_bill, taken_off_after_paid and a table paid twice each have their words, in both languages', () => {
    expect(flagWords({ code: 'second_bill', detail: { of: 'x', table: 'T3 · Garden', why: 'paid' } }, say)).toMatchObject({ key: 'second_bill', values: { table: 'T3 · Garden' } });
    expect(flagWords({ code: 'taken_off_after_paid', detail: { name: 'Butter Naan', qty: 2, reason: 'Burnt' } }, say)).toMatchObject({ key: 'taken_off_after_paid', values: { name: 'Butter Naan', qty: 2, reason: 'Burnt' } });
    expect(flagWords({ code: 'paid_twice', detail: { of: 'x', table: 'T12', takenMinor: 28_000 } }, say)).toMatchObject({ key: 'paid_twice_table', values: { table: 'T12', again: '₹280' } });
    for (const lang of ['en', 'hi'] as const) {
      for (const key of ['both_changed', 'second_bill', 'taken_off_after_paid', 'paid_twice_table']) expect(messages(lang).needsChecking.flag[key], `${lang} ${key}`).toBeTruthy();
    }
  });

  it('review #6 / S1 — a table’s right the taker did not have: a dish taken off, a table freed, dishes below the menu price', () => {
    for (const [right, key] of [['take_off', 'right_take_off'], ['free', 'right_free_table'], ['below_price', 'right_below_price']] as const) {
      expect(flagWords({ code: 'right_missing', detail: { rights: [right] } }, say)).toMatchObject({ key });
      for (const lang of ['en', 'hi'] as const) expect(messages(lang).needsChecking.flag[key], `${lang} ${key}`).toBeTruthy();
    }
    expect(flagWords({ code: 'right_missing', detail: { rights: ['free_bill'] } }, say)).toMatchObject({ key: 'right_free_bill' });
  });
});
