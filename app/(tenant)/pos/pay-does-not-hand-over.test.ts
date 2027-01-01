import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { handsOverOnPayment } from './pos-helpers';

/** Jira GRW-809 (M11) — a payment took an uncooked order off the kitchen's screen. Paid is not handed over. */
describe('paying an order', () => {
  it('hands it over only where nothing is still to be cooked', () => {
    expect(handsOverOnPayment(true, false)).toBe(false);
    expect(handsOverOnPayment(true, true)).toBe(true);
    expect(handsOverOnPayment(false, false)).toBe(true);
  });

  it('the till asks it at both payments, sent and kept', () => {
    const till = readFileSync(new URL('./PosClient.tsx', import.meta.url), 'utf8');
    expect(till.split("if (handsOver) setTokenState(tk.id, 'completed');")).toHaveLength(3);
    expect(till).not.toContain('setSaleHandover');
    expect(till).not.toContain('localStorage.setItem(storageKey');
  });
});
