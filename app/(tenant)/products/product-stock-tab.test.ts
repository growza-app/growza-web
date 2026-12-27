import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';
import { formatMoney } from '../lib/format';
import { stockMoneyLine, wholeRupees } from './stock-money';

/**
 * Owner, 27 Dec 2026 — the product sheet's Stock tab, tidied: enough to act on, no noise.
 * 1 the expiry switch on Details · 2 three neutral tiles · 3 no "In stock" chip · 4 the money line · 5 the warn line ·
 * 6 "Move stock" only with 2+ branches.
 */
const read = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');
const sheet = read('./ProductSheet.tsx');
const panel = read('./StockPanel.tsx');
const expiry = read('./ExpiryPanel.tsx');
const css = read('../styles/96-products.css');
const hasDevanagari = (s: string) => /[\u0900-\u097F]/.test(s);

/** The body of one CSS rule, by its exact selector. */
const rule = (selector: string): string | null => {
  const at = css.indexOf(`\n${selector} {`);
  if (at < 0) return null;
  return css.slice(at, css.indexOf('}', at));
};

describe('1 — "Has an expiry date" is set on Details, not on Stock', () => {
  it('the Details tab draws the switch, for a saved product of a counted shelf', () => {
    expect(sheet).toMatch(/\{counted && product \? \(\s*<div className="prd-form-section prd-expiry-section">\s*<ExpiryPanel product=\{product\} onChanged=\{onSaved\} part="switch" \/>/);
  });

  it('both Stock views (with and without sizes) draw the stock by date only', () => {
    expect(sheet.match(/<ExpiryPanel product=\{product\} onChanged=\{onSaved\} part="dates" \/>/g)).toHaveLength(2);
    // No ExpiryPanel is left without a part, which would draw the switch there again.
    expect(sheet).not.toMatch(/<ExpiryPanel product=\{product\} onChanged=\{onSaved\} \/>/);
  });

  it('the switch part keeps its behaviour; the dates part draws nothing while the switch is off', () => {
    expect(expiry).toContain("const showSwitch = part !== 'dates';");
    expect(expiry).toContain("const showDates = part !== 'switch';");
    expect(expiry).toContain('if (!showSwitch && !on) return null;');
    // The switch still saves at once and still asks before forgetting dates.
    expect(expiry).toContain('onChange={() => void switchTo(!on)}');
    expect(expiry).toContain('{showSwitch && forgetAsk !== null ? (');
    // The switch part does not load batches it does not draw.
    expect(expiry).toContain('if (!on || !showDates) {');
  });

  it('the dates part has its own heading, in both languages', () => {
    expect(en.products.expiry.byDate).toBe('Stock by date');
    expect(hasDevanagari(hi.products.expiry.byDate)).toBe(true);
  });
});

describe('2 — the three tiles are one neutral style', () => {
  it('no tile has its own background or border colour; only its icon is coloured', () => {
    for (const k of ['add', 'remove', 'transfer']) {
      expect(rule(`.prd-move-${k}`), k).toBeNull();
      expect(rule(`.prd-move-${k}.is-on`), k).toBeNull();
    }
    expect(rule('.prd-move-add .prd-tile-icon')).toContain('var(--accent-deep)');
    expect(rule('.prd-move-remove .prd-tile-icon')).toContain('var(--danger)');
    expect(rule('.prd-move-transfer .prd-tile-icon')).toContain('var(--muted)');
    // The tile itself is the neutral surface.
    expect(rule('.prd-move')).toContain('background: var(--surface);');
    expect(rule('.prd-move')).toContain('color: var(--text);');
    // A picked tile is marked with the one accent colour, whichever it is.
    expect(rule('.prd-move-tile.is-on')).toContain('var(--accent-deep)');
  });

  it('every tile stays at least 44px', () => {
    expect(rule('.prd-move')).toContain('min-height: 2.75rem;');
    expect(rule('.prd-move-tile')).toContain('min-height: 5.5rem;');
  });
});

describe('3 — the header chip only when the count needs a look', () => {
  it('nothing when the stock is fine; Low stock and Out of stock as before', () => {
    expect(sheet).toContain("stockTone(product) === 'ok' ? null : (");
    expect(sheet).toContain("{stockTone(product) === 'out' ? tp('outOfStock') : tp('lowStock', { n: product.stock })}");
    expect(sheet).not.toContain(": tp('lowStock', { n: product.stock }) : tp('inStock')}");
  });
});

describe('4 — the money line under the count', () => {
  it('cost, sell price and margin on the sell price, whole percent', () => {
    expect(stockMoneyLine({ costMinor: '60000', priceMinor: '100000' }, true)).toEqual({ kind: 'line', costMinor: 60000, priceMinor: 100000, marginPct: 40 });
    expect(stockMoneyLine({ costMinor: '33300', priceMinor: '100000' }, true)).toMatchObject({ marginPct: 67 });
    // Sold below cost: the margin says so.
    expect(stockMoneyLine({ costMinor: '120000', priceMinor: '100000' }, true)).toMatchObject({ marginPct: -20 });
    // A free sell price has no margin to say.
    expect(stockMoneyLine({ costMinor: '50000', priceMinor: '0' }, true)).toMatchObject({ kind: 'line', marginPct: null });
  });

  it('whole rupees', () => {
    expect(wholeRupees(59950)).toBe(60000);
    expect(wholeRupees(59949)).toBe(59900);
    expect(stockMoneyLine({ costMinor: '59950', priceMinor: '99999' }, true)).toMatchObject({ costMinor: 60000, priceMinor: 100000 });
    expect(formatMoney(60000, 'INR', 'en')).toBe('₹600');
    expect(formatMoney(100000, 'INR', 'en')).toBe('₹1,000');
  });

  it('nothing for a viewer who may not see cost, and "No cost price yet" when there is none', () => {
    expect(stockMoneyLine({ costMinor: '60000', priceMinor: '100000' }, false)).toEqual({ kind: 'hidden' });
    expect(stockMoneyLine({ costMinor: null, priceMinor: '100000' }, false)).toEqual({ kind: 'hidden' });
    expect(stockMoneyLine({ costMinor: null, priceMinor: '100000' }, true)).toEqual({ kind: 'noCost' });
  });

  it('the sheet passes the cost permission it already has, and the link opens the cost box on Details', () => {
    expect(panel).toContain('const money = stockMoneyLine(product, seesCost);');
    expect(sheet).toMatch(/<StockPanel\s+product=\{product\}\s+onChanged=\{onSaved\}\s+seesCost=\{seesCost\}/);
    expect(sheet).toContain("setPart('details');");
    expect(sheet).toContain("document.getElementById('prd-cost')?.focus()");
    expect(panel).toContain("{t('money.noCost')}");
    expect(panel).toContain("{onSetCost ? (");
    // 44px target on the link.
    expect(rule('.prd-money-set')).toContain('min-height: 2.75rem;');
  });

  it('reads "Cost ₹600 a piece · Sells at ₹1,000 · 40% margin"', () => {
    const m = en.products.ledger.money;
    const line = [m.cost.replace('{cost}', '₹600'), m.sells.replace('{price}', '₹1,000'), m.margin.replace('{pct}', '40')].join(' · ');
    expect(line).toBe('Cost ₹600 a piece · Sells at ₹1,000 · 40% margin');
    expect(panel).toContain(".join(' · ')");
    expect(m.noCost).toBe('No cost price yet');
  });

  it('Hindi says it in Hindi, with every placeholder', () => {
    const m = hi.products.ledger.money;
    expect(m.cost).toContain('{cost}');
    expect(m.sells).toContain('{price}');
    expect(m.margin).toContain('{pct}');
    for (const k of ['cost', 'sells', 'margin', 'noCost', 'setCost'] as const) expect(hasDevanagari(m[k]), k).toBe(true);
    expect(m.cost).toBe('खरीद दाम {cost} प्रति पीस');
  });
});

describe('5 — the warn line under the count', () => {
  it('"Alert at 5 or fewer" while the count is fine; a low count already says its line, out of stock needs none', () => {
    expect(panel).toContain("{tone === 'ok' && product.lowStockAt > 0 ? <span className=\"prd-count-alert\">{t('alertAt', { at: product.lowStockAt })}</span> : null}");
    // "at or below" is what lowStockAt means (stockTone), so the words say "or fewer", not "below".
    expect(en.products.ledger.alertAt).toBe('Alert at {at} or fewer');
    expect(hi.products.ledger.alertAt).toContain('{at}');
    expect(hasDevanagari(hi.products.ledger.alertAt)).toBe(true);
  });
});

describe('6 — "Move stock" only with 2 or more branches', () => {
  it('one branch: no Move tile, two tiles in the row', () => {
    expect(panel).toMatch(/otherBranches\.length > 0 && branches\.length >= 2;/);
    expect(panel).toContain("{canTransfer ? (");
    expect(panel).toContain("canTransfer ? 'prd-moves-3' : 'prd-moves-2'");
  });
});
