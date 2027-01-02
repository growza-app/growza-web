import { NextIntlClientProvider } from 'next-intl';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { NeedsChecking } from '../../lib/api-types';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';
import { flagWords } from './flag-words';
import { NeedsCheckingList } from './NeedsCheckingList';

vi.mock('next/navigation', () => ({ usePathname: () => '/', useRouter: () => ({ push: () => undefined, prefetch: () => undefined }), useSearchParams: () => new URLSearchParams() }));

/** Jira GRW-809 — what a pickup order's flags say in Needs checking. */
const say = { money: (m: number) => `₹${m / 100}`, when: (iso: string) => iso.slice(11, 16) };
const of = (code: string, detail: Record<string, unknown>) => flagWords({ code, detail }, say);

describe('the words of a pickup order’s flags', () => {
  it('another till held it', () => {
    expect(of('held_elsewhere', { heldBy: 'A' })).toMatchObject({ key: 'held_elsewhere', values: { till: 'A' } });
    expect(of('held_elsewhere', { heldBy: null }).key).toBe('held_elsewhere_unnamed');
  });

  it('cancelled after its slip, and a cooked one by somebody who may not, each with the slip’s time', () => {
    expect(of('cancelled_after_slip', { slipAt: '2027-01-02T13:40:00.000Z', cooked: false })).toMatchObject({ key: 'cancelled_after_slip', values: { slipAt: '13:40' } });
    expect(of('right_missing', { rights: ['cancel_cooked'], slipAt: '2027-01-02T13:40:00.000Z' })).toMatchObject({ key: 'right_cancel_cooked', also: ['slip_at'], values: { slipAt: '13:40' } });
  });

  // Owner, 2027-01-02 — counter staff may cancel a cooked order: said as cooked, never as “not cooked”.
  it('cancelled after it was cooked, with the slip’s time when there was a slip', () => {
    expect(of('cancelled_after_slip', { slipAt: '2027-01-02T13:40:00.000Z', cooked: true })).toMatchObject({ key: 'cancelled_after_cooked', also: ['slip_at'], values: { slipAt: '13:40' } });
    const noSlip = of('cancelled_after_slip', { slipAt: null, cooked: true });
    expect(noSlip.key).toBe('cancelled_after_cooked');
    expect(noSlip.also).toBeUndefined();
  });

  it('a clock behind the order, dishes with no table, and the app by its name', () => {
    expect(of('clock_wrong', { beforeOrder: true }).key).toBe('clock_before_order');
    expect(of('second_bill', { of: 'x', why: 'paid' }).key).toBe('second_bill_order');
    expect(of('app_order_twice', { channel: 'swiggy', ref: '8841', again: [] }).values).toMatchObject({ app: 'Swiggy', ref: '8841' });
  });

  it('every one of them is worded in both languages', () => {
    for (const key of ['held_elsewhere', 'held_elsewhere_unnamed', 'cancelled_after_slip', 'cancelled_after_cooked', 'slip_at', 'clock_before_order', 'second_bill_order'] as const) {
      expect([en.needsChecking.flag[key], hi.needsChecking.flag[key]].every(Boolean), key).toBe(true);
    }
  });
});

/* Blind QA — the manager takes the order, the counter cancels it: the card says each for what they did. */
describe('a cancelled order’s card', () => {
  const messages = { en, hi };
  const flag = (code: string, detail: Record<string, unknown>) => ({ id: 'f1', code, detail, checkedAt: null, checkedBy: null, cancelledBy: 'Meena' });
  const draw = (lang: 'en' | 'hi', detail: Record<string, unknown>, checked = false) => {
    const f = flag('cancelled_after_slip', detail);
    const bill = { saleId: 's1', token: '09', till: null, branch: 'MG Road', locationId: 'mg', soldAt: '2027-01-02T13:00:00.000Z', totalMinor: 42_000, takenBy: 'Anita', sentBy: null, own: false, returnable: false, flags: [f] };
    const data = {
      count: checked ? 0 : 1, bills: checked ? [] : [bill], notSaved: [], more: { bills: null, notSaved: null },
      ...(checked ? { checked: [{ ...f, checkedAt: '2027-01-02T14:00:00.000Z', saleId: 's1', token: '09', branch: 'MG Road', totalMinor: 42_000, takenBy: 'Anita' }] } : {}),
    } as unknown as NeedsChecking;
    const html = renderToStaticMarkup(
      createElement(NextIntlClientProvider, {
        locale: lang, messages: messages[lang], timeZone: 'Asia/Kolkata',
        children: createElement(NeedsCheckingList, { data, timezone: 'Asia/Kolkata', several: false, shop: true, busy: new Set<string>(), onMark: () => undefined, onSeen: () => undefined, loadingMore: null, onMore: () => undefined, onRemove: () => undefined }),
      }),
    );
    return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  };
  const slip = { slipAt: '2027-01-02T13:40:00.000Z' };

  it.each([false, true])('the manager “Taken by”, the counter “Cancelled by” (looked at: %s)', (checked) => {
    for (const cooked of [true, false]) {
      const english = draw('en', { ...slip, cooked }, checked);
      expect(english).toContain('Cancelled by Meena');
      expect(english).toContain('Taken by Anita');
      expect(english).not.toContain('Taken by Meena');
      const hindi = draw('hi', { ...slip, cooked }, checked);
      expect(hindi).toContain('रद्द किया: Meena');
      expect(hindi).toContain('बिल बनाया: Anita');
    }
  });

  // The stored time is when the kitchen got the order, printed or not.
  it('says when the kitchen got it, never that a slip was printed', () => {
    for (const cooked of [true, false]) {
      expect(draw('en', { ...slip, cooked })).toMatch(/The kitchen got it at /);
      expect(draw('en', { ...slip, cooked })).not.toMatch(/printed/);
      expect(draw('hi', { ...slip, cooked })).toMatch(/रसोई को .+ पर मिला/);
      expect(draw('hi', { ...slip, cooked })).not.toMatch(/पर्ची|किचन/);
    }
  });
});
