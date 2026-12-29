import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';
import { wholeRupees } from './ProductsList';

/**
 * Retail QA, 25 Dec 2026 — the Stock page's review: the Add / Remove form, the history and the list. The rules are
 * pinned on the source, as the rest of this folder does (no component renderer here).
 */
const panel = readFileSync(new URL('./StockPanel.tsx', import.meta.url), 'utf8');
const history = readFileSync(new URL('./StockHistory.tsx', import.meta.url), 'utf8');
const list = readFileSync(new URL('./ProductsList.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../styles/96-products.css', import.meta.url), 'utf8');

describe('the Add / Remove stock form', () => {
  it('is a form, so Enter in "How many" confirms', () => {
    expect(panel).toMatch(/<form\s+className="sheet-group prd-move-form"/);
    expect(panel).toMatch(/onSubmit=\{\(e\) => \{\s*e\.preventDefault\(\);\s*void go\(\);/);
    expect(panel).toContain('<button type="submit" className="btn" disabled={!canGo || busy}>');
  });

  it('refuses a number that is not whole, and a count that changes nothing', () => {
    expect(panel).toContain("const notWhole = qty.trim() !== '' && !/^\\d+$/.test(qty.trim());");
    expect(panel).toContain("const sameCount = kind === 'adjusted' && countChangesNothing(qty, product.stock);");
    expect(panel).toMatch(/!notWhole &&\s*!sameCount &&/);
  });

  it('ties what is wrong with the number to the field, and reads the new count out as it changes', () => {
    expect(panel).toContain("aria-invalid={qtyProblem ? true : undefined}");
    expect(panel).toContain("aria-describedby={qtyProblem ? 'prd-move-qty-msg' : undefined}");
    expect(panel).toMatch(/className="prd-move-after" role="status" aria-atomic="true"/);
  });

  it('says what the button does, and what Confirm did, in both languages', () => {
    for (const m of [en, hi]) {
      const l = m.products.ledger;
      for (const k of ['add', 'remove', 'count', 'move'] as const) {
        expect(l.go[k], k).toContain('{n}');
        expect(l.done[k], k).toContain('{count}');
      }
      expect(l.wholeOnly).toBeTruthy();
      expect(l.sameCount).toBeTruthy();
    }
    expect(en.products.ledger.go.add).toBe('Add {n}');
    expect(hi.products.ledger.go.add).toBe('{n} जोड़ें');
    expect(hi.products.ledger.go.remove).toBe('{n} हटाएँ');
    expect(en.products.ledger.done.add).toBe('Added {n} · now {count}');
  });
});

describe('the history', () => {
  it('keeps red for a loss: a sale is neutral', () => {
    expect(history).toContain("m.qty > 0 ? 'prd-ledger-in' : m.kind === 'damaged' ? 'prd-ledger-loss' : 'prd-ledger-out'");
    expect(css).toMatch(/\.prd-ledger-out \{\s*color: var\(--text\);/);
    expect(css).toMatch(/\.prd-ledger-loss \{\s*color: var\(--danger\);/);
  });

  it('says the hour the Hindi way', () => {
    expect(history).toContain("...(locale === 'hi' ? { dayPeriod: 'short' as const } : {}),");
  });
});

describe('the list', () => {
  it('shows the shelf worth in whole rupees', () => {
    expect(wholeRupees(61583910)).toBe(61583900);
    expect(wholeRupees('61583960')).toBe(61584000);
    expect(list).toContain('formatMoney(wholeRupees(costValue.valueMinor))');
    expect(list).toContain('formatMoney(wholeRupees(sumWorth))');
  });

  it('offers Clear search on an empty search, and closes the laptop panel when its product leaves the list', () => {
    expect(list).toContain("<button type=\"button\" className=\"btn btn-ghost prd-clear-search\" onClick={() => pick(() => setSearch(''))}>");
    expect(list).toMatch(/setEditing\(\(cur\) => \(cur && cur !== 'new' && !shown\.some\(\(p\) => p\.id === cur\.id\) \? null : cur\)\);\s*\/\/ eslint-disable-next-line react-hooks\/exhaustive-deps\s*\}, \[search, filter, selectedCategories\]\);/);
  });
});

describe('countChangesNothing (code review, 25 Dec 2026)', () => {
  it('the count it holds now is no change; anything else is', async () => {
    const { countChangesNothing } = await import('./StockPanel');
    expect(countChangesNothing('16', 16)).toBe(true);
    expect(countChangesNothing('15', 16)).toBe(false);
    expect(countChangesNothing('', 16)).toBe(false);
    expect(countChangesNothing('2.5', 2)).toBe(false);
  });
  it('an oversold product (−3) counted as 0 is a change', async () => {
    const { countChangesNothing } = await import('./StockPanel');
    expect(countChangesNothing('0', -3)).toBe(false);
  });
});
