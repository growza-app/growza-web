import { readFileSync } from 'node:fs';
import { NextIntlClientProvider } from 'next-intl';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { NeedsChecking } from '../../lib/api-types';
import { flagWords } from './flag-words';
import { NeedsCheckingList } from './NeedsCheckingList';

/** Jira GRW-807 — the flags of a table run from one till with no internet, in the owner's words, en and hi, with the table and never a guest. */
const say = { money: (m: number) => `₹${m / 100}`, when: (iso: string) => iso };
const messages = (lang: 'en' | 'hi') => JSON.parse(readFileSync(new URL(`../../../../messages/${lang}.json`, import.meta.url), 'utf8')) as { needsChecking: { flag: Record<string, string>; moneyTaken: string; moneyTakenUnsure: string } };

describe('Jira GRW-807 — table flags in Needs checking', () => {
  /* Security round 4 (U1) — a stopped table's money is what the till says, checked by the server but not seen by it: the card says so. */
  it('U1 — the money line of a stopped table is the till’s word: check the cash before charging again', () => {
    expect(messages('en').needsChecking.moneyTaken).toBe('The till says {paid} was taken for this bill. Check the cash before you charge the guest again.');
    expect(messages('hi').needsChecking.moneyTaken).toBe('Till के अनुसार इस बिल का {paid} लिया गया है। मेहमान से दोबारा पैसा लेने से पहले कैश जाँच लें।');
    for (const lang of ['en', 'hi'] as const) expect(messages(lang).needsChecking.moneyTaken).not.toMatch(/Do not charge|दोबारा पैसा न लें/);
  });
  /* Re-review 4 (E3) — the till claims more than the server can show: the warning stays, with no amount. */
  it('E3 — a claim the server cut still warns: "The till says money was taken… check the cash", with no amount', () => {
    expect(messages('en').needsChecking.moneyTakenUnsure).toBe('The till says money was taken for this bill. Check the cash before you charge the guest again.');
    expect(messages('hi').needsChecking.moneyTakenUnsure).toBe('Till के अनुसार इस बिल का पैसा लिया गया है। मेहमान से दोबारा पैसा लेने से पहले कैश जाँच लें।');
    const list = readFileSync(new URL('./NeedsCheckingList.tsx', import.meta.url), 'utf8');
    expect(list).toContain("{b.takenClaimedMore ? (\n                  <p className=\"nc-what nc-taken\">{t('moneyTakenUnsure')}</p>");
  });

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

  /* Blind QA 2027-01-01 — "Masala Chaas 807. Masala Chaas 807 ×1 was taken off after the guest paid (bad)": the dish twice, the reason raw. */
  it('taken_off_after_paid names the dish once and says a picked reason in the reader’s words', () => {
    const reason = (r: string) => (r === 'not_good' || r === 'Not good' || r === 'अच्छी नहीं थी' ? 'Not good' : r);
    const w = flagWords({ code: 'taken_off_after_paid', detail: { name: 'Masala Chaas', qty: 1, reason: 'अच्छी नहीं थी' } }, { ...say, reason });
    expect(w.names).toEqual([]);
    expect(w.values).toMatchObject({ name: 'Masala Chaas', qty: 1, reason: 'Not good' });
    // Typed words stay as typed.
    expect(flagWords({ code: 'taken_off_after_paid', detail: { name: 'Dal', qty: 2, reason: 'Spilt on the floor' } }, { ...say, reason }).values).toMatchObject({ reason: 'Spilt on the floor' });
  });

  it('a table bill’s price_differs and total_differs read the table’s own details; both_changed and second_bill name no dish', () => {
    const price = flagWords({ code: 'price_differs', detail: { lines: [{ name: 'Paneer Tikka', tillMinor: 0, serverMinor: 24_000 }] } }, say);
    expect(price).toMatchObject({ key: 'price_differs', names: ['Paneer Tikka'], values: { sold: '₹0', list: '₹240' } });
    const short = flagWords({ code: 'total_differs', detail: { expectedMinor: 0, serverMinor: 36_000, takenMinor: 0 } }, say);
    expect(short).toMatchObject({ key: 'total_differs_less', values: { took: '₹0', server: '₹360', gap: '₹360' } });
    const over = flagWords({ code: 'total_differs', detail: { expectedMinor: 30_000, serverMinor: 28_000, takenMinor: 30_000 } }, say);
    expect(over).toMatchObject({ key: 'total_differs_more', values: { took: '₹300', server: '₹280', gap: '₹20' } });
    for (const code of ['both_changed', 'second_bill', 'customer_missing']) expect(flagWords({ code, detail: { table: 'T5' } }, say).names).toEqual([]);
  });

  /*
   * Blind QA re-test (Q1, AC-6) — a stopped table's card names the table and lists every dish with its price, the dishes' total, and the
   * money the till says it took; its amount is the server's, never ₹0 over dishes.
   */
  it('Q1 — a stopped table shows "Table T3 · Rooftop", each dish with its price, the total, and the cash taken (en, hi)', () => {
    const all = { en: JSON.parse(readFileSync(new URL('../../../../messages/en.json', import.meta.url), 'utf8')), hi: JSON.parse(readFileSync(new URL('../../../../messages/hi.json', import.meta.url), 'utf8')) };
    const stopped: NeedsChecking['notSaved'][number] = {
      id: 'u1', key: 'k1', token: null, branch: 'MG Road', takenAt: '2026-12-29T13:00:00.000Z', receivedAt: '2026-12-29T13:05:00.000Z', totalMinor: 96_600, takenBy: 'Meena', sentBy: null,
      own: false, reason: 'not_applied: the server could not apply this change', lines: [{ name: 'Dal Makhani', qty: 1 }], taken: [{ mode: 'cash', amountMinor: 96_600 }],
      table: { name: 'T3 · Rooftop', lines: [{ name: 'Paneer Tikka', qty: 2, amountMinor: 64_000 }, { name: 'Dal Makhani', qty: 1, amountMinor: 28_000 }], totalMinor: 92_000 },
      saved: null,
    };
    const data = { count: 1, bills: [], notSaved: [stopped], more: { bills: null, notSaved: null } } as unknown as NeedsChecking;
    const draw = (lang: 'en' | 'hi') =>
      renderToStaticMarkup(createElement(NextIntlClientProvider, {
        locale: lang, messages: all[lang], timeZone: 'Asia/Kolkata',
        children: createElement(NeedsCheckingList, { data, timezone: 'Asia/Kolkata', several: false, shop: false, busy: new Set<string>(), onMark: () => undefined, onSeen: () => undefined, loadingMore: null, onMore: () => undefined, onRemove: () => undefined }),
      })).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const en = draw('en');
    expect(en).toContain('₹966');
    expect(en).not.toMatch(/₹0(?![\d,])/);
    expect(en).toContain('Table T3 · Rooftop');
    expect(en).toContain('Paneer Tikka × 2 ₹640');
    expect(en).toContain('Dal Makhani × 1 ₹280');
    // Final review — the total and its words agree: every line at its price × quantity, with no GST added on top.
    expect(en).toContain('Lines: ₹920, each at its price × quantity. GST added on top is not in this.');
    expect(en).not.toContain('before GST');
    expect(en).toContain('The till says ₹966 cash was taken');
    const hi = draw('hi');
    expect(hi).toContain('टेबल T3 · Rooftop');
    expect(hi).toContain('Paneer Tikka × 2 ₹640');
    expect(hi).toContain('लाइनें: ₹920, हर एक उसकी कीमत × मात्रा पर। ऊपर से जुड़ने वाला GST इसमें नहीं है।');
  });
});
