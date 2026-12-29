import { describe, expect, it } from 'vitest';
import type { Size } from '../lib/api-types';
import { withSize } from './size-stock';

/**
 * Code review, 2026-12-29 — a size carries "3 expired" only while it has some. After the 3 are thrown away the answer names neither
 * count, and merging it over the old size kept the old 3: the size stayed red and "3 expired" with fresh stock on it.
 */
describe('a size’s answer after a tap replaces what cannot be sold, too', () => {
  const old = { id: 's1', option1: '500 g', stock: 3, expiredUnits: 3, heldUnits: 1, active: true } as Size;
  it('an answer with neither count clears both', () => {
    const [size] = withSize([old], { id: 's1', option1: '500 g', stock: 4, active: true } as Size);
    expect([size!.stock, size!.expiredUnits ?? 0, size!.heldUnits ?? 0]).toEqual([4, 0, 0]);
  });
  it('an answer with one keeps that one', () => {
    const [size] = withSize([old], { id: 's1', option1: '500 g', stock: 5, expiredUnits: 2, active: true } as Size);
    expect([size!.expiredUnits, size!.heldUnits ?? 0]).toEqual([2, 0]);
  });
});
