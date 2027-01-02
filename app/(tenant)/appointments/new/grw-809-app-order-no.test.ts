import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { orderNoAfter } from './app-order-no';

/** Jira GRW-809 — a Swiggy number stayed in the box after the desk switched to Zomato, and could be saved on the Zomato order. */
describe('the app’s order number when the app changes', () => {
  it('is cleared for another app and for the counter, and kept when the same one is tapped again', () => {
    expect(orderNoAfter('swiggy', 'zomato', 'sW884109')).toBe('');
    expect(orderNoAfter('swiggy', 'counter', 'sW884109')).toBe('');
    expect(orderNoAfter('counter', 'zomato', 'sW884109')).toBe('');
    expect(orderNoAfter('swiggy', 'swiggy', 'sW884109')).toBe('sW884109');
  });

  it('the till changes the app only through it: the chips and the order-type tabs', () => {
    const flow = readFileSync(join(__dirname, 'PayFlow.tsx'), 'utf8');
    expect(flow).toContain('setAppOrderNo((no) => orderNoAfter(orderFrom, next, no));');
    expect(flow).toContain('pickFrom(key);');
    expect(flow).toContain("pickFrom(key === 'delivery' ? (fromApp ?? apps[0] ?? 'counter') : 'counter');");
  });
});
