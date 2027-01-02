import { describe, expect, it } from 'vitest';
import { mayKeepPayment } from './pos-helpers';

/** Jira GRW-809 (FR-2, FR-6) — whose payment this device keeps when there is no internet or no answer. */
describe('a payment kept on this device', () => {
  const order = { tokenNo: 7, offlineToken: null, heldByLetter: 'A' };

  it('is a pickup order’s that stays on this till', () => {
    expect(mayKeepPayment(order, 'A')).toBe(true);
    expect(mayKeepPayment({ tokenNo: 0, offlineToken: 'A07', heldByLetter: 'A' }, 'A')).toBe(true);
  });

  it('is not another till’s, an online order’s, or any on a device that is no till', () => {
    expect(mayKeepPayment({ ...order, heldByLetter: 'B' }, 'A')).toBe(false);
    expect(mayKeepPayment({ tokenNo: 7, offlineToken: null }, 'A')).toBe(false);
    expect(mayKeepPayment(order, null)).toBe(false);
    expect(mayKeepPayment({ tokenNo: 7, offlineToken: null }, null)).toBe(false);
  });

  it('is never a table’s (opened with no token number): its lost answer is said, and it is sent again as it is', () => {
    expect(mayKeepPayment({ tokenNo: 0, offlineToken: null, heldByLetter: 'A' }, 'A')).toBe(false);
  });
});
