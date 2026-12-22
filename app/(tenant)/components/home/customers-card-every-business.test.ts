import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * 8 Dec 2026 — a shop's laptop Home showed "Customers —" beside "7 came in today". The card is drawn for every
 * business, but its figure (`customerStats`) was read on the laptop only for a kitchen.
 */
const home = readFileSync(new URL('./ShopHome.tsx', import.meta.url), 'utf8');

describe('the laptop Customers card has a number for every business', () => {
  it('reads the customer stats on the laptop without asking whether it is a kitchen', () => {
    expect(home).not.toContain("if (isKitchen && can('/customers')) {");
    expect(home).toMatch(/if \(can\('\/customers'\)\) \{\s*api\s*\.customerStats\(loc\)/);
  });
});
