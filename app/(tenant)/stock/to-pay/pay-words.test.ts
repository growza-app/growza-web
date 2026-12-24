import { describe, expect, it } from 'vitest';
import { addDays, billState, defaultDue, defaultPaid, owedHeadline, refusedWords } from './pay-words';

describe('Jira GRW-780 — What I owe, in plain words', () => {
  it('a balance reads You owe, owes you (credit), or nothing', () => {
    expect(owedHeadline(252_640)).toEqual({ key: 'youOwe', amountMinor: 252_640 });
    expect(owedHeadline(-300_000)).toEqual({ key: 'owesYou', amountMinor: 300_000 });
    expect(owedHeadline(0)).toEqual({ key: 'owesNothing', amountMinor: 0 });
  });

  it('a bill reads Paid, Part paid, Due or Overdue; red only when overdue', () => {
    expect(billState({ state: 'paid', owedMinor: 0, overdue: false })).toEqual({ key: 'statePaid', overdue: false });
    expect(billState({ state: 'part', owedMinor: 252_640, overdue: true })).toEqual({ key: 'statePart', overdue: true });
    expect(billState({ state: 'due', owedMinor: 300_000, overdue: false })).toEqual({ key: 'stateDue', overdue: false });
    expect(billState({ state: 'due', owedMinor: 300_000, overdue: true })).toEqual({ key: 'stateOverdue', overdue: true });
  });

  it('due = the supplier’s days after the delivery, across a month and a year end', () => {
    expect(defaultDue('2026-12-05', 15)).toBe('2026-12-20');
    expect(defaultDue('2026-12-20', 15)).toBe('2027-01-04');
    expect(defaultDue('2026-12-05', null)).toBe('2026-12-05');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
  });

  it('"Paid now?" starts at Paid in full for a supplier paid on delivery, Not paid for one that gives days', () => {
    expect(defaultPaid(null)).toBe('full');
    expect(defaultPaid(0)).toBe('full');
    expect(defaultPaid(15)).toBe('none');
  });

  it('a refused payment says the limit, the credit, or that nothing is owed', () => {
    expect(refusedWords('over_owed', 252_640)).toEqual({ key: 'overOwed', amountMinor: 252_640 });
    expect(refusedWords('nothing_owed', -300_000)).toEqual({ key: 'creditNoPay', amountMinor: 300_000 });
    expect(refusedWords('nothing_owed', 0)).toEqual({ key: 'nothingOwed', amountMinor: 0 });
    expect(refusedWords('future_date', undefined)).toBeNull();
  });
});
