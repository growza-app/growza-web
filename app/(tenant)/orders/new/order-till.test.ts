import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { areaAllows, areasOf } from '../../lib/areas';
import { canSee } from '../../lib/nav-policy';

/**
 * Jira GRW-616 — the counter takes an order: scan, size, pay, done.
 *
 * `/orders/new` is NOT a second till. It is the till a shop already sells from (`/products/sell`, which is `PayFlow` in its
 * products-only form) under the address and the words a shop uses, exactly as `/stock` is the shelf under another address
 * (Jira GRW-608). The owner chose that over building a one-screen phone till (2026-10-21). So what is pinned here is what
 * makes it one implementation — nothing copied, nothing in the salon's till decided by what kind of business this is — and
 * who may reach it.
 *
 * The behaviour of the till itself (a scan adds the exact size, a double tap on a payment takes the money once, the receipt
 * is offered at once) was checked in a browser at 344px and on a laptop; see the PR.
 */
const app = path.resolve(import.meta.dirname, '../..');
const read = (f: string) => readFileSync(path.join(app, f), 'utf8');
const SHOP = areasOf({ capabilities: { bookings: false, services: false }, surface: 'shop' });
const SALON = areasOf({});

describe('one implementation, two addresses — nothing copied (NFR-06)', () => {
  it('both pages hand the same screen their own address to be guarded under', () => {
    expect(read('orders/new/page.tsx')).toContain('<SellProductScreen searchParams={searchParams} guard="/orders/new" />');
    expect(read('products/sell/page.tsx')).toContain('<SellProductScreen searchParams={searchParams} guard="/products/sell" />');
  });

  it('the new page is a few lines over the shared screen, with no till code of its own', () => {
    const page = read('orders/new/page.tsx');
    expect(page.split('\n').length).toBeLessThan(30);
    expect(page).toContain("from '../../products/sell/SellProductScreen'");
    expect(page).not.toMatch(/PayFlow|useBarcodeScan|api\./);
  });

  it('the screen guards under whichever address it is handed, and asks the same write question for both', () => {
    const screen = read('products/sell/SellProductScreen.tsx');
    expect(screen).toContain('await guardScreen(guard);');
    expect(screen).toContain('await guardLive(guard);');
    expect(screen).toContain("!mayUse(me.member?.role, 'visit.recordPayment', isWritable(me.tenant?.status))");
    // A role that may not take a payment goes back to the list it came from, not to a till that would answer 403.
    expect(screen).toContain("redirect(guard === '/orders/new' ? '/orders' : '/products')");
  });

  it('the shared screen never asks what kind of business this is: it is told its address, and that is all', () => {
    const screen = read('products/sell/SellProductScreen.tsx');
    expect(screen).not.toMatch(/surface\b|areas\.shop|'retail'|=== 'salon'/);
  });

  it('the till’s own name is an optional prop with the old default, so every address that opened it reads as it did', () => {
    const flow = read('appointments/new/PayFlow.tsx');
    expect(flow).toContain("{productsOnly ? (heading ?? t('sellTitle', { product: nouns.product })) : t('whatTitle')}");
    expect(flow).toContain("<h1 className=\"pf-title\">{heading ?? t('sellTitle', { product: nouns.product })}</h1>");
    // The default is still the same word: a salon or a shop that opens /products/sell sees "Sell product" (their
    // product noun is Product); a kitchen sees its own word (Restaurant QA 2026-10-24).
    expect(JSON.parse(read('../../messages/en.json')).payFlow.sellTitle.replace('{product}', 'product')).toBe('Sell product');
  });

  it('a shop’s till says what a shop says — from the vertical’s own words, in both languages — and nobody else’s changes', () => {
    const screen = read('products/sell/SellProductScreen.tsx');
    expect(screen).toContain("forShop ? homeCopy(await serverLang(), me.labels).shop.takeOrder : undefined");
    const copy = read('lib/home-copy.ts');
    expect(copy).toContain("takeOrder: S('Take an order', 'ऑर्डर लें')");
  });
});

describe('who may reach it', () => {
  it('a shop’s owner, manager and FRONT DESK take orders; a stylist does not', () => {
    for (const role of ['owner', 'manager', 'receptionist'] as const) expect(canSee('/orders/new', role, undefined, true, SHOP), role).toBe(true);
    expect(canSee('/orders/new', 'staff', undefined, true, SHOP)).toBe(false);
  });

  it('a business with a diary is never offered it — it has /products/sell, and Orders is a shop’s word', () => {
    for (const role of ['owner', 'manager', 'receptionist', 'staff'] as const) expect(canSee('/orders/new', role, undefined, true, SALON), role).toBe(false);
    expect(areaAllows('/orders/new', SALON)).toBe(false);
    expect(areaAllows('/orders/new', SHOP)).toBe(true);
  });

  it('the till is a live-day screen: a shop that has not gone live is not offered it', () => {
    expect(canSee('/orders/new', 'owner', undefined, false, SHOP)).toBe(false);
  });

  it('the salon keeps its own address exactly as it was', () => {
    for (const role of ['owner', 'manager', 'receptionist'] as const) expect(canSee('/products/sell', role, undefined, true, SALON), role).toBe(true);
  });
});

describe('a shop reaches POS from everywhere without duplicating Take an order', () => {
  it('Home’s tile, its first-order button, and the plus on the phone all open /pos', () => {
    const home = read('components/home/ShopHome.tsx');
    expect(home).toContain("{ href: '/pos', label: t.nav.pos,");
    expect(home).toContain('href="/pos"');
    expect(home).not.toContain('/orders/new');
    expect(home).not.toContain('/products/sell');
    // Owner, 2026-11-23 — the phone's way to the till is now the POS tile in the middle of a shop's bar.
    expect(read('components/MobileChrome.tsx')).toContain("? () => router.push('/pos') : undefined;");
    expect(read('components/BottomNav.tsx')).toContain('href="/pos"\n            className="bn-pos-tile"');
  });

  it('the Orders list header does not duplicate Take an order beside POS in the sidebar', () => {
    const list = read('orders/OrdersScreen.tsx');
    expect(list).not.toContain('href="/orders/new"');
    expect(list).not.toContain('takeOrder');
  });

  it('the salon’s own entrances are untouched', () => {
    expect(read('components/home/OwnerHome.tsx')).toContain("href: '/products/sell'");
    expect(read('components/home/ReceptionHome.tsx')).toContain("href: '/products/sell'");
  });

  it('after the till, a shop goes back to its orders; every other address goes where it always went', () => {
    const screen = read('products/sell/SellProductScreen.tsx');
    expect(screen).toContain("forShop ? '/orders' : params.from === 'products' ? '/products' : params.from === 'sales' ? '/sales' : undefined");
    expect(read('appointments/new/PayFlow.tsx')).toContain("backTo?: '/appointments' | '/products' | '/sales' | '/orders';");
  });
});

/**
 * QA 2026-10-28 — Back on "Take an order" goes to Orders.
 *
 * `leave()` tested `productsOnly` first, and a shop's or a restaurant's till is products-only by
 * definition, so Back always meant `nextCustomer()`: clear the lines and stay put. On an empty till that
 * clears nothing and goes nowhere — the owner tapped Back and the screen sat there. `backTo` is '/orders'
 * on exactly this screen and was never reached.
 *
 * Owner, 2026-11-03 — and the half of it that was left. `/pos` is reached from the nav and from Home, so it
 * has no `backTo` at all: Back still cleared an empty bill and sat there, and was reported as a dead button
 * once it moved to the top left of the screen. Clearing is now conditional on there being something to clear,
 * and an empty till goes Home. Every arrow arrives somewhere.
 *
 * QA 2026-12-29 — and it empties no bill that is not paid: that one goes on Hold, and the arrow goes where it goes.
 */
describe('the way out of Take an order', () => {
  const flow = readFileSync(path.resolve(__dirname, '../../appointments/new/PayFlow.tsx'), 'utf8');

  it('prefers where it came from over starting the next customer', () => {
    const leave = flow.slice(flow.indexOf('const leave = () => {'));
    const end = leave.indexOf('};');
    const body = leave.slice(0, end);
    expect(body).toMatch(/if \(backTo\) \{/);
    // The order is the whole fix: `backTo` is tested BEFORE `productsOnly`. Compared on the `if`s, not on
    // the first mention — the comment above them names `productsOnly` first.
    expect(body.indexOf('if (backTo)')).toBeLessThan(body.indexOf('nextCustomer();\n'));
    expect(body.indexOf('holdBill()')).toBeLessThan(body.indexOf('if (backTo)'));
  });

  it('starts the next customer after a sale, on a till that is nobody’s second screen', () => {
    // `/products/sell` reached from the nav has no `backTo`: clearing the paid bill IS the useful thing there.
    expect(flow).toMatch(/if \(productsOnly && lines\.length > 0 && \(addingTo \|\| step === 'done'\)\) \{\s*nextCustomer\(\);/);
  });

  it('goes Home rather than nowhere when there is nothing to clear', () => {
    const leave = flow.slice(flow.indexOf('const leave = () => {'));
    const body = leave.slice(0, leave.indexOf('};'));
    // The last line of `leave`, now reachable from a products-only till for the first time.
    expect(body.trimEnd().endsWith("router.push('/');")).toBe(true);
  });
});
