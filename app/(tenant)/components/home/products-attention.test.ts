import { NextIntlClientProvider } from 'next-intl';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Appointment, Product } from '../../lib/api';
import { homeCopy } from '../../lib/home-copy';
import type { HomeOverview } from '../../lib/home-types';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';

/**
 * QA, 29 Dec 2026 — a salon's Products list said Low 1 / Out 2 and its Home said "2 out of stock": the low one was told only when nothing
 * was out. On a phone Home said nothing of products at all, though "Needs your attention" is there. One line, both numbers, both widths.
 *
 * Code review, the same day: each branch has a line of its own (Products opens one branch), a failed read is said and not taken for "nothing
 * is low", and neither a failed overview nor two unfinished bookings hides the line.
 */
const KAROL = { id: 'b1', name: 'Karol Bagh' };
const ROHINI = { id: 'b2', name: 'Rohini' };
const seen = vi.hoisted(() => ({
  branches: [] as Array<{ id: string; name: string }>,
  choice: null as string | null,
  read: null as unknown,
  asked: [] as Array<string | null>,
  ran: false,
  pages: undefined as object | undefined,
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push() {}, refresh() {} }), usePathname: () => '/', useSearchParams: () => new URLSearchParams() }));
vi.mock('../BranchProvider', async (real) => ({
  ...(await real<object>()),
  useBranch: () => ({ ready: true, multi: seen.branches.length > 1, choice: seen.choice, branches: seen.branches, setBranch() {} }),
}));
vi.mock('../SessionProvider', async (real) => ({
  ...(await real<object>()),
  useAreas: () => ({ bookings: true, services: true, shop: false, stock: true, ...(seen.pages ? { pages: seen.pages } : {}) }),
}));
// No DOM here: the one effect that reads the products runs as Home is drawn, once a drawing, and is answered at once.
vi.mock('react', async (importOriginal) => {
  const real = await importOriginal<typeof import('react')>();
  const useEffect = (run: () => unknown) => {
    if (seen.ran || !run.toString().includes('.products(')) return;
    seen.ran = true;
    run();
  };
  return { ...real, default: { ...real, useEffect }, useEffect };
});
vi.mock('../../lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../lib/api')>();
  const answer = (value: unknown) => ({
    then(ok: (v: unknown) => unknown) {
      if (Array.isArray(value)) ok(value);
      return this;
    },
    catch(no: (e: unknown) => unknown) {
      if (value instanceof Error) no(value);
      return this;
    },
  });
  return { ...real, api: { ...real.api, products: (branch: string | null) => (seen.asked.push(branch), answer(seen.read)) } };
});

const { ApiError } = await import('../../lib/api');
const { OwnerHome } = await import('./OwnerHome');
const { productLines } = await import('./products-attention');

const row = (name: string, extra: Partial<Product>) => ({ id: name, name, active: true, stock: 20, lowStockAt: 5, locationId: 'b1', ...extra }) as Product;
const SHAMPOO = row('Shampoo', { stock: 3 });
const SERUM = row('Serum', { stock: 0 });
const OIL = row('Hair oil', { stock: 5, expiredUnits: 5 });
const COMB = row('Comb', {});
const WAX = row('Wax', { stock: 1, locationId: 'b2' });
const ALL = [SHAMPOO, SERUM, OIL, COMB, WAX];

const overview = (locationId: string | null): HomeOverview => ({
  locationId,
  timezone: 'Asia/Kolkata',
  money: { period: 'today', revenueMinor: 0, previousRevenueMinor: 0, deltaPct: null, bookings: 0, newCustomers: 0, cameBackPct: null, byPaymentMode: [] },
  week: { span: 'week', revenueMinor: 0, days: [] },
  attention: { notMarkedDone: 0, cancelledToday: 0 },
  branches: [],
  hoursToday: { opensAt: null, closesAt: null, afterClose: false },
});
const unfinished = (name: string) =>
  ({ id: name, startAt: '2026-12-29T04:30:00.000Z', endAt: '2026-12-29T05:00:00.000Z', status: 'confirmed', createdVia: 'dashboard', customerName: name, customerPhone: null, serviceId: 's1', serviceName: 'Haircut', priceMinor: '50000', paidAmountMinor: null, paymentMode: null, providerId: 'p1', providerName: 'Amit', bookingGroupId: null, locationId: 'b1' }) as unknown as Appointment;

interface Look {
  read: Product[] | Error | 'loading';
  branches?: Array<typeof KAROL>;
  choice?: string | null;
  initial?: HomeOverview | null;
  appointments?: Appointment[];
  lang?: 'en' | 'hi';
  pages?: object;
}
/** Salon Home as drawn: the laptop's cards, the phone's "Needs your attention" rows, and that card's whole text. */
function draw({ read, branches = [KAROL], choice = null, initial, appointments = [], lang = 'en', pages }: Look) {
  Object.assign(seen, { branches, choice, read, asked: [], ran: false, pages });
  const screen = createElement(OwnerHome, {
    lang, labels: {}, businessName: 'Glow Studio', primaryLocationName: null, timezone: 'Asia/Kolkata', nowISO: '2026-12-29T09:00:00.000Z', dateLabel: 'Tuesday', greetingPart: 'afternoon',
    role: 'owner', whatsappLive: false, whatsappDemo: false, initial: initial === undefined ? overview(branches.length > 1 ? choice : null) : initial, appointments, tomorrowAppointments: [], customerStats: null,
    staffNotMarkedIn: null, queue: null, board: null, providers: [],
  });
  const html = renderToStaticMarkup(createElement(NextIntlClientProvider, { locale: lang, messages: lang === 'hi' ? hi : en, timeZone: 'Asia/Kolkata', children: screen }));
  const words = (h: string) => h.replace(/<svg.*?<\/svg>/gs, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const links = (css: string) => [...html.matchAll(new RegExp(`<a class="${css}[^"]*" href="([^"]*)">.*?</a>`, 'gs'))].map((m) => ({ text: words(m[0]), href: m[1]!.replaceAll('&amp;', '&') }));
  const about = (rows: Array<{ text: string; href: string }>) => rows.filter((r) => r.href.startsWith('/products'));
  const laptop = links('rst-att-card');
  return { laptop, laptopProducts: about(laptop), phone: about(links('hm-att ')), card: words(/<section class="[^"]*hm-area-attention.*?<\/section>/s.exec(html)?.[0] ?? '') };
}
const LINE = 'Products needing attention';

describe('salon Home says how many products are out and how many are low', () => {
  it('Low 1 / Out 2 is both, on the laptop and on the phone, and opens Out', () => {
    const home = draw({ read: [SHAMPOO, SERUM, OIL, COMB] });
    expect(home.laptopProducts).toEqual([{ text: `${LINE} 2 out of stock · 1 low stock`, href: '/products?filter=out' }]);
    expect(home.phone).toEqual([{ text: `3 ${LINE} 2 out of stock · 1 low stock`, href: '/products?filter=out' }]);
  });
  it('one kind alone is said alone, and opens its own filter', () => {
    expect(draw({ read: [SERUM, COMB] }).laptopProducts).toEqual([{ text: `${LINE} 1 out of stock`, href: '/products?filter=out' }]);
    expect(draw({ read: [SHAMPOO, COMB] }).laptopProducts).toEqual([{ text: `${LINE} 1 low stock`, href: '/products?filter=low' }]);
  });
  it('nothing to say: every product is fine or off the shelf', () => {
    const home = draw({ read: [COMB, row('Old gel', { stock: 0, active: false })] });
    expect([...home.laptopProducts, ...home.phone]).toEqual([]);
  });
  it('in Hindi', () => {
    expect(draw({ read: [SHAMPOO, SERUM, OIL], lang: 'hi' }).phone[0]!.text).toContain('2 स्टॉक ख़त्म · 1 कम स्टॉक');
  });
});

describe('All branches: Products opens one branch, so each branch has a line', () => {
  it('names the branch, counts only its products, and opens it', () => {
    const home = draw({ read: ALL, branches: [KAROL, ROHINI] });
    expect(seen.asked).toEqual([null]);
    expect(home.laptopProducts).toEqual([
      { text: `${LINE} · Karol Bagh 2 out of stock · 1 low stock`, href: '/products?filter=out&branch=b1' },
      { text: `${LINE} · Rohini 1 low stock`, href: '/products?filter=low&branch=b2' },
    ]);
    expect(home.phone.map((r) => [r.text.split(' ')[0], r.href])).toEqual([['3', '/products?filter=out&branch=b1'], ['1', '/products?filter=low&branch=b2']]);
  });
  it('a picked branch has its own line, with no name', () => {
    const home = draw({ read: [WAX], branches: [KAROL, ROHINI], choice: 'b2' });
    expect(seen.asked).toEqual(['b2']);
    expect(home.laptopProducts).toEqual([{ text: `${LINE} 1 low stock`, href: '/products?filter=low&branch=b2' }]);
  });
  it('a switch says nothing until the new branch is read: the old counts never stand beside the new link', () => {
    const at = (branch: string | null) => ({ branch, branches: [KAROL, ROHINI] });
    const read = { branch: 'b1', rows: ALL };
    expect(productLines(read, at('b1'), homeCopy('en'))).toHaveLength(1);
    expect(productLines(read, at('b2'), homeCopy('en'))).toEqual([]);
    expect(productLines(read, at(null), homeCopy('en'))).toEqual([]);
  });
});

describe('a read that failed is not "nothing is low"', () => {
  const FAILED = 'Could not load this. Check your connection and try again.';
  it('says it could not be loaded, at both widths, and opens Products', () => {
    const home = draw({ read: new TypeError('Failed to fetch') });
    expect(home.laptopProducts).toEqual([{ text: `${LINE} ${FAILED}`, href: '/products' }]);
    expect(home.phone).toEqual([{ text: `${LINE} ${FAILED}`, href: '/products' }]);
  });
  it('says nothing while it is loading', () => {
    const home = draw({ read: 'loading' });
    expect([...home.laptopProducts, ...home.phone]).toEqual([]);
  });
  it('"All clear" (a role that opens Products and not Reports) is said only of products that were read and are fine', () => {
    const pages = { bookings: 'manage', services: 'view' };
    const card = (read: Look['read']) => draw({ read, pages }).card;
    expect(card([COMB])).toContain('All clear');
    for (const read of [[SERUM], new TypeError('Failed to fetch'), 'loading' as const]) expect(card(read)).not.toContain('All clear');
  });
  it('a plan that sells no products is refused the list: nothing to say, not a failure', () => {
    const home = draw({ read: new ApiError(403, 'not_entitled') });
    expect([...home.laptopProducts, ...home.phone]).toEqual([]);
  });
});

describe('nothing hides the line', () => {
  it('the overview failed and the products did not: the phone says both', () => {
    const home = draw({ read: [SERUM], initial: null });
    expect(home.card).toContain('Could not load this.');
    expect(home.phone).toEqual([{ text: `1 ${LINE} 1 out of stock`, href: '/products?filter=out' }]);
  });
  it('three unfinished bookings: the laptop shows two of them, and the products', () => {
    const home = draw({ read: [SERUM], appointments: ['Asha', 'Meena', 'Ritu'].map(unfinished) });
    expect(home.laptop).toHaveLength(3);
    expect(home.laptop.slice(0, 2).every((c) => c.href.startsWith('/appointments'))).toBe(true);
    expect(home.laptop[2]!.href).toBe('/products?filter=out');
  });
  it('on a phone each row is as tall as its words (measured at 344px: the failed line ran out of its box)', () => {
    const css = readFileSync(new URL('../../styles/83-role-home.css', import.meta.url), 'utf8');
    expect(css).toMatch(/@media \(max-width: 1100px\) \{\s*\.hm-area-attention \.hm-att \{\s*flex: 1 0 auto;/);
    expect(css).toMatch(/\.hm-area-attention \.hm-error \+ \.hm-attention \{\s*margin-top: var\(--sp-2\);/);
  });
});
