import { describe, expect, it } from 'vitest';
import type { SupplierOrderDetail } from '../../lib/api-types';
import { doneSummary } from './receipt-words';

const words: Record<string, string> = {
  summaryExtra: '{name} +{n}',
  summaryShort: "{name} {n} didn't come",
  summaryNotOnOrder: '{name} — not on the order',
};
const t = (key: string, values: Record<string, string | number>) => words[key]!.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k]));
const line = (name: string, qty: number, came: number, sizeLabel: string | null = null) =>
  ({ id: name, productId: name, variantId: null, name, sizeLabel, qty, came, stillSold: true }) as SupplierOrderDetail['lines'][number];

describe('Jira GRW-779 — a Done order in one line', () => {
  it("AC-03 — 12 socks of 10 and no caps of 10: \"Socks +2 · Caps 10 didn't come\"", () => {
    expect(doneSummary({ lines: [line('Socks', 10, 12), line('Caps', 10, 0)], extras: [] }, t)).toBe("Socks +2 · Caps 10 didn't come");
  });

  it('a size is named with its product, and an item not asked for is said last', () => {
    const extras = [{ productId: 'b', variantId: null, name: 'SG ball', sizeLabel: null, came: 1 }];
    expect(doneSummary({ lines: [line('Nike shirt', 20, 18, '30')], extras }, t)).toBe("Nike shirt 30 2 didn't come · SG ball — not on the order");
  });

  it('everything came as asked: nothing to say', () => {
    expect(doneSummary({ lines: [line('Socks', 10, 10)], extras: [] }, t)).toBe('');
  });
});
