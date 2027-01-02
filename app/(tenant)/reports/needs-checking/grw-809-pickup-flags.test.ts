import { describe, expect, it } from 'vitest';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';
import { flagWords } from './flag-words';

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
