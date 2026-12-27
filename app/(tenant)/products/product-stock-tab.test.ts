import { readFileSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';
import type { Product } from '../lib/api-types';
import { SessionProvider, type SessionInfo } from '../components/SessionProvider';
import { formatMoney } from '../lib/format';
import { ExpiryPanel } from './ExpiryPanel';
import { StockPanel } from './StockPanel';
import { mayMoveStock, shownMinor, showsAlertLine, stockMoneyLine, wholeRupees } from './stock-money';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }), usePathname: () => '/stock' }));

/**
 * Owner, 27 Dec 2026 — the product sheet's Stock tab, tidied: enough to act on, no noise.
 * 1 the expiry switch on Details · 2 three neutral tiles · 3 no "In stock" chip · 4 the money line · 5 the warn line ·
 * 6 "Move stock" only with 2+ branches. Drawn (server-rendered, so no request is made) wherever a component can be.
 */
const MAIN = { id: 'b-main', name: 'MG Road' };
const SECOND = { id: 'b-two', name: 'Indiranagar' };
const ball = (over: Partial<Product> = {}): Product =>
  ({
    id: 'p1',
    name: 'Nivia Storm football',
    priceMinor: '100000',
    currency: 'INR',
    stock: 15,
    imageUrl: null,
    active: true,
    locationId: MAIN.id,
    sold: 0,
    costMinor: '60000',
    lowStockAt: 5,
    categoryId: null,
    categoryName: null,
    sku: null,
    barcode: null,
    gstRateBp: null,
    hsn: null,
    hasExpiry: false,
    ...over,
  }) as Product;
const session = (over: Partial<SessionInfo> = {}): SessionInfo =>
  ({ initial: 'S', role: 'owner', phone: null, businessName: 'Striker Sports House', branches: [MAIN], ...over }) as SessionInfo;
const draw = (node: ReactNode, opts: { locale?: 'en' | 'hi'; session?: SessionInfo } = {}) =>
  renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale: opts.locale ?? 'en',
      messages: (opts.locale ?? 'en') === 'en' ? en : hi,
      timeZone: 'Asia/Kolkata',
      children: createElement(SessionProvider, { session: opts.session ?? session(), children: node }),
    }),
  );
const stockTab = (p: Product, opts: { seesCost?: boolean; onSetCost?: () => void; locale?: 'en' | 'hi'; session?: SessionInfo } = {}) =>
  draw(createElement(StockPanel, { product: p, onChanged: () => {}, seesCost: opts.seesCost ?? true, onSetCost: opts.onSetCost }), opts);
/** The page's text, tags dropped, as a reader meets it. */
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ');

describe('1 — "Has an expiry date" is set on Details; the Stock tab keeps the stock by date', () => {
  it('the switch part draws the switch and loads no batches', () => {
    const html = draw(createElement(ExpiryPanel, { product: ball(), onChanged: () => {}, part: 'switch' }));
    expect(html).toContain('type="checkbox"');
    expect(text(html)).toContain('Has an expiry date');
    expect(text(html)).not.toContain('Stock by date');
  });

  it('the dates part draws nothing while the switch is off', () => {
    expect(draw(createElement(ExpiryPanel, { product: ball(), onChanged: () => {}, part: 'dates' }))).toBe('');
  });

  it('with the switch on, the dates part has its heading and no switch', () => {
    const html = draw(createElement(ExpiryPanel, { product: ball({ hasExpiry: true }), onChanged: () => {}, part: 'dates' }));
    expect(text(html)).toContain('Stock by date');
    expect(html).not.toContain('type="checkbox"');
    expect(text(html)).not.toContain('Has an expiry date');
    expect(text(draw(createElement(ExpiryPanel, { product: ball({ hasExpiry: true }), onChanged: () => {}, part: 'dates' }), { locale: 'hi' }))).toContain(
      hi.products.expiry.byDate,
    );
  });

  it('the sheet puts the switch on Details and the dates on both Stock views', () => {
    // ProductSheet needs the whole shelf around it to draw; where each part goes is read from its source.
    const sheet = readFileSync(new URL('./ProductSheet.tsx', import.meta.url), 'utf8');
    expect(sheet.match(/part="switch"/g)).toHaveLength(1);
    expect(sheet.match(/part="dates"/g)).toHaveLength(2);
    expect(sheet).not.toMatch(/<ExpiryPanel product=\{product\} onChanged=\{onSaved\} \/>/);
  });
});

describe('2 — the three tiles are one neutral style', () => {
  const css = readFileSync(new URL('../styles/96-products.css', import.meta.url), 'utf8');
  const rule = (selector: string): string | null => {
    const at = css.indexOf(`\n${selector} {`);
    return at < 0 ? null : css.slice(at, css.indexOf('}', at));
  };

  it('no tile has its own background or border colour; only its icon is coloured; each is at least 44px', () => {
    for (const k of ['add', 'remove', 'transfer']) {
      expect(rule(`.prd-move-${k}`), k).toBeNull();
      expect(rule(`.prd-move-${k}.is-on`), k).toBeNull();
    }
    expect(rule('.prd-move-add .prd-tile-icon')).toContain('var(--accent-deep)');
    expect(rule('.prd-move-remove .prd-tile-icon')).toContain('var(--danger)');
    expect(rule('.prd-move-transfer .prd-tile-icon')).toContain('var(--muted)');
    expect(rule('.prd-move')).toContain('background: var(--surface);');
    expect(rule('.prd-move-tile.is-on')).toContain('var(--accent-deep)');
    expect(rule('.prd-move')).toContain('min-height: 2.75rem;');
    expect(rule('.prd-move-tile')).toContain('min-height: 5.5rem;');
  });

  it('the tiles carry the same classes but for the icon colour', () => {
    const html = stockTab(ball(), { session: session({ branches: [MAIN, SECOND] }) });
    expect(html.match(/class="prd-move prd-move-tile prd-move-(add|remove|transfer) "/g)).toHaveLength(3);
  });
});

describe('3 — the header chip only when the count needs a look', () => {
  it('nothing when the stock is fine; Low stock and Out of stock as before', () => {
    const sheet = readFileSync(new URL('./ProductSheet.tsx', import.meta.url), 'utf8');
    expect(sheet).toContain("stockTone(product) === 'ok' ? null : (");
    expect(sheet).not.toContain(": tp('lowStock', { n: product.stock }) : tp('inStock')}");
  });
});

describe('4 — the money line under the count', () => {
  it('cost, sell price and margin, whole rupees and whole percent', () => {
    expect(stockMoneyLine({ costMinor: '60000', priceMinor: '100000' }, true)).toEqual({ kind: 'line', costMinor: 60000, priceMinor: 100000, marginPct: 40 });
    expect(stockMoneyLine({ costMinor: '120000', priceMinor: '100000' }, true)).toMatchObject({ marginPct: -20 });
    expect(stockMoneyLine({ costMinor: '50000', priceMinor: '0' }, true)).toMatchObject({ marginPct: null });
    expect(wholeRupees(59950)).toBe(60000);
    expect(stockMoneyLine({ costMinor: '59950', priceMinor: '99999' }, true)).toEqual({ kind: 'line', costMinor: 60000, priceMinor: 100000, marginPct: 40 });
  });

  it('an amount that would round to ₹0 is shown exact, and the margin is worked from what is shown', () => {
    expect(shownMinor(40)).toBe(40);
    expect(shownMinor(0)).toBe(0);
    expect(shownMinor(49)).toBe(49);
    expect(shownMinor(50)).toBe(100);
    expect(formatMoney(shownMinor(40), 'INR', 'en')).toBe('₹0.40');
    // A 40-paise sachet sold at ₹1: ₹0.40 and ₹1 shown, so 60% — not "₹0 · 100%".
    expect(stockMoneyLine({ costMinor: '40', priceMinor: '100' }, true)).toEqual({ kind: 'line', costMinor: 40, priceMinor: 100, marginPct: 60 });
    // Sold at 30 paise for a ₹2 cost: both shown as they are, the margin from those.
    expect(stockMoneyLine({ costMinor: '200', priceMinor: '30' }, true)).toEqual({ kind: 'line', costMinor: 200, priceMinor: 30, marginPct: -567 });
    // A shown ₹600 and ₹1,000 always read 40%, whatever paise sat behind them.
    const m = stockMoneyLine({ costMinor: '60049', priceMinor: '99951' }, true);
    expect(m).toMatchObject({ costMinor: 60000, priceMinor: 100000, marginPct: 40 });
    expect(text(stockTab(ball({ costMinor: '40', priceMinor: '100' })))).toContain('Cost ₹0.40 a piece · Sells at ₹1 · 60% margin');
  });

  it('reads "Cost ₹600 a piece · Sells at ₹1,000 · 40% margin" under the count', () => {
    expect(text(stockTab(ball()))).toContain('Cost ₹600 a piece · Sells at ₹1,000 · 40% margin');
  });

  it('nothing for a viewer who may not see cost — not even "No cost price yet"', () => {
    for (const p of [ball(), ball({ costMinor: null })]) {
      const t = text(stockTab(p, { seesCost: false }));
      expect(t).not.toContain('Cost ₹');
      expect(t).not.toContain('No cost price yet');
    }
  });

  it('"No cost price yet" with the link to the cost box when there is a way to set it', () => {
    const withLink = stockTab(ball({ costMinor: null }), { onSetCost: () => {} });
    expect(text(withLink)).toContain('No cost price yet');
    expect(withLink).toMatch(/<button type="button" class="link-btn prd-money-set">Add the cost price<\/button>/);
    const noLink = stockTab(ball({ costMinor: null }));
    expect(text(noLink)).toContain('No cost price yet');
    expect(noLink).not.toContain('prd-money-set');
  });

  it('Hindi says it in Hindi', () => {
    const t = text(stockTab(ball(), { locale: 'hi' }));
    expect(t).toContain('खरीद दाम ₹600 प्रति पीस · बिक्री दाम ₹1,000 · 40% मार्जिन');
    expect(text(stockTab(ball({ costMinor: null }), { locale: 'hi', onSetCost: () => {} }))).toContain(`${hi.products.ledger.money.noCost} ${hi.products.ledger.money.setCost}`);
  });
});

describe('5 — the warn line under the count', () => {
  it('shown while the count is fine and when it is out; not when low, whose label names the level already', () => {
    expect(showsAlertLine('ok', 5)).toBe(true);
    expect(showsAlertLine('out', 5)).toBe(true);
    expect(showsAlertLine('low', 5)).toBe(false);
    expect(showsAlertLine('ok', 0)).toBe(false);
    expect(text(stockTab(ball()))).toContain('on the shelf Alert at 5 or fewer');
    expect(text(stockTab(ball({ stock: 0 })))).toContain('out of stock Alert at 5 or fewer');
    const low = text(stockTab(ball({ stock: 3 })));
    expect(low).toContain('you asked to be warned at 5');
    expect(low).not.toContain('Alert at');
    expect(text(stockTab(ball({ lowStockAt: 0 })))).not.toContain('Alert at');
  });

  it('"or fewer", as lowStockAt means at or below; Hindi too', () => {
    expect(text(stockTab(ball(), { locale: 'hi' }))).toContain('5 या कम होने पर चेतावनी');
  });
});

describe('6 — "Move stock" only with 2 or more branches', () => {
  it('the rule', () => {
    expect(mayMoveStock({ role: 'owner', branches: [MAIN], productBranchId: MAIN.id })).toBe(false);
    expect(mayMoveStock({ role: 'owner', branches: [MAIN, SECOND], productBranchId: MAIN.id })).toBe(true);
    expect(mayMoveStock({ role: 'manager', branches: [MAIN, SECOND], productBranchId: SECOND.id })).toBe(true);
    expect(mayMoveStock({ role: null, branches: [MAIN, SECOND], productBranchId: MAIN.id })).toBe(true);
    expect(mayMoveStock({ role: 'receptionist', branches: [MAIN, SECOND], productBranchId: MAIN.id })).toBe(false);
    // A product whose branch is not the session's: one branch in the session is still one branch — nothing to offer.
    expect(mayMoveStock({ role: 'owner', branches: [MAIN], productBranchId: 'b-elsewhere' })).toBe(false);
    expect(mayMoveStock({ role: 'owner', branches: [MAIN, SECOND], productBranchId: 'b-elsewhere' })).toBe(true);
    expect(mayMoveStock({ role: 'owner', branches: [], productBranchId: MAIN.id })).toBe(false);
  });

  it('drawn: two tiles with one branch, three with two', () => {
    const one = text(stockTab(ball()));
    expect(one).toContain('Add stock');
    expect(one).toContain('Remove stock');
    expect(one).not.toContain('Move stock');
    expect(text(stockTab(ball(), { session: session({ branches: [MAIN, SECOND] }) }))).toContain('Move stock');
  });
});
