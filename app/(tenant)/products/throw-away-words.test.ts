import { describe, expect, it } from 'vitest';
import { mayThrowAway, parseThrowQty, sendBackHref, soldMeanwhile } from './throw-away-words';

describe('Jira GRW-787 — Throw away, in plain rules', () => {
  it('"How many" is 1 to what the row showed; blank is all of it', () => {
    expect(parseThrowQty('', 4)).toBe(4);
    expect(parseThrowQty(' 2 ', 4)).toBe(2);
    expect(parseThrowQty('4', 4)).toBe(4);
    expect(parseThrowQty('0', 4)).toBe('bad');
    expect(parseThrowQty('5', 4)).toBe('bad');
    expect(parseThrowQty('1.5', 4)).toBe('bad');
    expect(parseThrowQty('-1', 4)).toBe('bad');
  });

  it('AC-03 — 2 shown, 1 thrown: 1 was sold just now; never below zero', () => {
    expect(soldMeanwhile(2, 1)).toBe(1);
    expect(soldMeanwhile(7, 7)).toBe(0);
    expect(soldMeanwhile(3, 5)).toBe(0);
  });

  it('BR-01 — the owner and a manager; never the desk or staff', () => {
    expect(mayThrowAway(null)).toBe(true);
    expect(mayThrowAway('owner')).toBe(true);
    expect(mayThrowAway('manager')).toBe(true);
    expect(mayThrowAway('receptionist')).toBe(false);
    expect(mayThrowAway('staff')).toBe(false);
  });

  it('Send back opens the delivery on its line', () => {
    expect(sendBackHref('d-1', 'l 2')).toBe('/stock/deliveries/d-1?sendBack=l%202');
  });
});
