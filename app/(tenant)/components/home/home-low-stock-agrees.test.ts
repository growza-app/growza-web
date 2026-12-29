import { NextIntlClientProvider } from 'next-intl';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ShopHome as ShopHomeData } from '../../lib/api-types';
import { homeCopy } from '../../lib/home-copy';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';

/**
 * QA 2026-12-29 — one shop, one moment: Stock said Low 0 · Out 2, Home on a phone said "Out of stock 2", and Home on a
 * laptop said "4 Low stock", "None left: 0" and "4 products are running low". The laptop counted SIZES by a line of its
 * own (2 or fewer) and called them products. Both widths now print `running.shelf`, the Stock list's own Low and Out,
 * and each figure opens that filter.
 */
vi.mock('../SessionProvider', async (real) => ({
  ...(await real<object>()),
  useAreas: () => ({ bookings: false, services: false, shop: true, stock: true }),
}));
vi.mock('../BranchProvider', async (real) => ({
  ...(await real<object>()),
  useBranch: () => ({ ready: true, multi: false, choice: null, branches: [] }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push() {}, refresh() {} }), usePathname: () => '/', useSearchParams: () => new URLSearchParams() }));

const { ShopHome } = await import('./ShopHome');

type Running = ShopHomeData['running'];
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
/** What the API sends beside the shelf: four sizes with 1 or 2 left, none of them at zero. */
const SIZES: Pick<Running, 'counted' | 'total' | 'out' | 'items'> = {
  counted: true,
  total: 4,
  out: 0,
  items: ['6', '7', '8', '9'].map((size) => ({ productId: A, name: 'Nivia Storm Shoe', size, left: 2 })),
};

function draw(running: Running, opts: { lang?: 'en' | 'hi'; role?: 'owner' | 'staff' } = {}) {
  const day = { orders: 1, takingsMinor: 100000 };
  const initial = {
    timezone: 'Asia/Kolkata',
    today: { ...day, byPaymentMode: [] },
    yesterday: day,
    yesterdaySoFar: day,
    anyOrders: true,
    toSend: 0,
    cameBackToday: 0,
    customersToday: 1,
    running,
  } as unknown as ShopHomeData;
  const lang = opts.lang ?? 'en';
  const screen = createElement(ShopHome, {
    lang,
    labels: {},
    businessName: 'Striker Sports House',
    dateLabel: 'Tuesday',
    greetingPart: 'morning',
    locationName: null,
    role: opts.role ?? 'owner',
    initial,
    timezone: 'Asia/Kolkata',
  });
  const html = renderToStaticMarkup(createElement(NextIntlClientProvider, { locale: lang, messages: lang === 'hi' ? hi : en, timeZone: 'Asia/Kolkata', children: screen }));
  const card = /<section class="rst-queue-card">.*?<\/section>/s.exec(html)?.[0] ?? '';
  const words = (h: string) => h.replace(/<svg.*?<\/svg>/gs, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const links = (h: string) => [...h.matchAll(/href="([^"]+)"/g)].map((m) => m[1]!.replaceAll('&amp;', '&'));
  const attention = [...html.matchAll(/<a class="rst-att-card [^"]*" href="[^"]*">.*?<\/a>/gs)].map((m) => ({ text: words(m[0]), href: links(m[0])[0] }));
  const phone = [...html.matchAll(/<a class="shp-attn-row" href="[^"]*">.*?<\/a>/gs)].map((m) => ({ text: words(m[0]), href: links(m[0])[0] }));
  const cardLinkNames = [...card.matchAll(/aria-label="([^"]+)"/g)].map((m) => m[1]!);
  return { card: words(card), cardLinks: links(card), cardLinkNames, attention, phone };
}
const to = (branch: string, filter: 'low' | 'out') => `/stock?branch=${branch}&filter=${filter}`;

describe('Home on a laptop counts low and finished stock as the Stock list does', () => {
  it('Stock says Low 0 · Out 2: so does the laptop, whatever the sizes hold', () => {
    const home = draw({ ...SIZES, shelf: [{ locationId: A, out: 2, low: 0 }] });
    expect(home.card).toContain('0 Low stock');
    expect(home.card).toContain('None left: 2');
    expect(home.attention).toEqual([{ text: 'Out of stock 2 products have none left', href: to(A, 'out') }]);
    // Nothing is low, so the card's links open the finished ones.
    expect(home.cardLinks).toEqual([to(A, 'out'), to(A, 'out')]);
  });

  it('after more stock, Low 2 · Out 4: the same two numbers, each opening its own filter, as on the phone', () => {
    const home = draw({ ...SIZES, total: 9, shelf: [{ locationId: A, out: 4, low: 2 }] });
    expect(home.card).toContain('2 Low stock');
    expect(home.card).toContain('None left: 4');
    expect(home.cardLinks).toEqual([to(A, 'out'), to(A, 'low')]);
    expect(home.attention).toEqual([
      { text: 'Out of stock 4 products have none left', href: to(A, 'out') },
      { text: 'Low stock 2 products are running low', href: to(A, 'low') },
    ]);
    expect(home.phone).toEqual([
      { text: 'Out of stock 4', href: to(A, 'out') },
      { text: 'Running low 2', href: to(A, 'low') },
    ]);
  });

  it('one of each reads as one', () => {
    const home = draw({ ...SIZES, shelf: [{ locationId: A, out: 1, low: 1 }] });
    expect(home.attention.map((a) => a.text)).toEqual(['Out of stock 1 product has none left', 'Low stock 1 product is running low']);
  });

  it('nothing low and nothing finished: noughts, no warning, and the card opens Stock', () => {
    const home = draw({ ...SIZES, shelf: [] });
    expect(home.card).toContain('0 Low stock');
    expect(home.card).toContain('None left: 0');
    expect(home.attention).toEqual([]);
    expect(home.cardLinks).toEqual(['/stock']);
  });

  it('All branches: the card adds them up, each warning names its branch and opens it', () => {
    const home = draw({ ...SIZES, shelf: [{ locationId: A, branch: 'Karol Bagh', out: 1, low: 2 }, { locationId: B, branch: 'Rohini', out: 0, low: 3 }] });
    expect(home.card).toContain('5 Low stock');
    expect(home.card).toContain('None left: 1');
    expect(home.attention).toEqual([
      { text: 'Out of stock · Karol Bagh 1 product has none left', href: to(A, 'out') },
      { text: 'Low stock · Karol Bagh 2 products are running low', href: to(A, 'low') },
      { text: 'Low stock · Rohini 3 products are running low', href: to(B, 'low') },
    ]);
    // Stock shows one branch at a time: no list holds five products from two branches, so each branch has links of its own.
    expect(home.card).toContain('Karol Bagh Low stock 2 None left 1 Rohini Low stock 3');
    expect(home.cardLinks).toEqual([to(A, 'low'), to(A, 'out'), to(B, 'low')]);
    expect(home.cardLinkNames).toEqual(['Low stock 2, Karol Bagh', 'None left 1, Karol Bagh', 'Low stock 3, Rohini']);
  });

  it('All branches, but only one has any: its figures are the whole card, so the card opens that branch as with one', () => {
    const home = draw({ ...SIZES, shelf: [{ locationId: A, branch: 'Karol Bagh', out: 1, low: 2 }, { locationId: B, branch: 'Rohini', out: 0, low: 0 }] });
    expect(home.cardLinks).toEqual([to(A, 'out'), to(A, 'low')]);
  });

  it('All branches: a role that cannot open Stock gets the figures and no link', () => {
    const home = draw({ ...SIZES, shelf: [{ locationId: A, branch: 'Karol Bagh', out: 1, low: 2 }, { locationId: B, branch: 'Rohini', out: 0, low: 3 }] }, { role: 'staff' });
    expect(home.card).toContain('5 Low stock');
    expect(home.cardLinks).toEqual([]);
  });

  it('a role that cannot open Stock gets no link to it', () => {
    const home = draw({ ...SIZES, shelf: [{ locationId: A, out: 2, low: 1 }] }, { role: 'staff' });
    expect(home.attention).toEqual([]);
    expect(home.cardLinks).toEqual([]);
  });

  it('a shelf nobody has counted says nothing, as before', () => {
    const home = draw({ counted: false, total: 0, out: 0, items: [], shelf: [] });
    expect(home.card).toBe('');
    expect(home.attention).toEqual([]);
  });

  it('says it in Hindi', () => {
    const home = draw({ ...SIZES, shelf: [{ locationId: A, out: 2, low: 1 }] }, { lang: 'hi' });
    expect(home.attention.map((a) => a.text)).toEqual(['स्टॉक ख़त्म 2 सामान बिल्कुल नहीं बचे', 'कम स्टॉक 1 सामान कम हो रहा है']);
    const two = draw({ ...SIZES, shelf: [{ locationId: A, branch: 'करोल बाग', out: 2, low: 1 }, { locationId: B, branch: 'रोहिणी', out: 1, low: 0 }] }, { lang: 'hi' });
    expect(two.card).toContain('करोल बाग कम स्टॉक 1 बिल्कुल नहीं बचा 2 रोहिणी बिल्कुल नहीं बचा 1');
    expect(homeCopy('hi').shop.productsOutSub(1)).toBe('1 सामान बिल्कुल नहीं बचा');
  });
});
