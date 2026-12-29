import { readFileSync } from 'node:fs';
import { NextIntlClientProvider } from 'next-intl';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Product } from '../lib/api-types';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';

/**
 * Code review, 2026-12-29 — 5 packs, all past their date, "Warn me at" 2: Home said "None left: 1" and its link opened a Stock list
 * whose Out was empty, because the list counted every unit. Home and To buy count what can be SOLD (Jira GRW-774 fix pass, owner
 * default). The list's Low, Out and colours follow that rule now, and the row says why: "5 expired", "2 on hold".
 */
vi.mock('next/navigation', () => ({ useRouter: () => ({ push() {}, refresh() {}, replace() {} }), usePathname: () => '/stock', useSearchParams: () => new URLSearchParams() }));
vi.mock('../components/SessionProvider', async (real) => ({
  ...(await real<object>()),
  useAreas: () => ({ bookings: false, services: false, shop: true, stock: true }),
}));

// No DOM here: the list waits for the browser to say how wide it is, so that one effect runs as it is drawn, once a drawing.
const width = vi.hoisted(() => ({ desk: true, asked: false }));
vi.mock('react', async (importOriginal) => {
  const real = await importOriginal<typeof import('react')>();
  const early = (run: () => unknown) => {
    if (width.asked || !run.toString().includes('setDesk(')) return;
    width.asked = true;
    run();
  };
  return { ...real, default: { ...real, useEffect: early, useLayoutEffect: early }, useEffect: early, useLayoutEffect: early };
});
vi.stubGlobal('window', { matchMedia: () => ({ matches: width.desk, addEventListener() {}, removeEventListener() {} }) });

const { ProductsList, filterShelf, sortShelf, stockTone } = await import('./ProductsList');

const row = (name: string, extra: Partial<Product>): Product =>
  ({ id: name, name, priceMinor: '9900', currency: 'INR', stock: 0, imageUrl: null, active: true, locationId: 'b1', sold: 0, costMinor: null, lowStockAt: 2, categoryId: null, categoryName: null, sku: null, barcode: null, optionAxes: [], variantCount: 0, sizesLow: 0, sizesOut: 0, expiredUnits: 0, heldUnits: 0, ...extra }) as unknown as Product;

const BAR = row('Protein bar', { stock: 5, expiredUnits: 5 });
const CREATINE = row('Creatine', { stock: 6, expiredUnits: 3, heldUnits: 2 });
const FINE = row('Electrolyte', { stock: 20, expiredUnits: 2, lowStockAt: 5 });
const SHAKER = row('Shaker', { stock: 8 });
const ALL = [BAR, CREATINE, FINE, SHAKER];
const names = (rows: Product[]) => rows.map((p) => p.name);

function draw(filter: 'all' | 'low' | 'out', desk: boolean, lang: 'en' | 'hi' = 'en') {
  Object.assign(width, { desk, asked: false });
  const list = createElement(ProductsList, { products: ALL, categories: [], branchId: 'b1', initialFilter: filter });
  const html = renderToStaticMarkup(createElement(NextIntlClientProvider, { locale: lang, messages: lang === 'hi' ? hi : en, timeZone: 'Asia/Kolkata', children: list }));
  return html.replace(/<svg.*?<\/svg>/gs, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
}

describe('low and out are what can be sold, as on Home', () => {
  it('5 on the shelf, all expired, is out; 6 with 3 expired and 2 on hold is low at 2; 20 with 2 expired is fine', () => {
    expect(ALL.map(stockTone)).toEqual(['out', 'low', 'ok', 'ok']);
    expect(names(filterShelf(ALL, 'out', ''))).toEqual(['Protein bar']);
    expect(names(filterShelf(ALL, 'low', ''))).toEqual(['Creatine']);
    expect(names(filterShelf(ALL, 'inStock', ''))).toEqual(['Electrolyte', 'Shaker']);
    expect(names(sortShelf(ALL, 'status'))[0]).toBe('Protein bar');
  });

  it('an API a deploy behind sends neither count: the whole stock decides, as before', () => {
    expect(stockTone({ stock: 5, lowStockAt: 2, active: true })).toBe('ok');
    expect(stockTone({ stock: 0, lowStockAt: 2, active: true })).toBe('out');
  });

  describe.each([
    ['laptop', true],
    ['phone', false],
  ] as const)('drawn on a %s', (_, desk) => {
    it('Out lists the expired product, its chip counts it, and the row says "5 expired"', () => {
      const page = draw('out', desk);
      expect(page).toMatch(/Out 1 /);
      expect(page).toContain('Protein bar');
      expect(page).toContain('5 expired');
      expect(page).not.toContain('Creatine');
    });

    it('a low row says what is left out of the count; a row that is fine says nothing about it', () => {
      expect(draw('low', desk)).toContain('3 expired · 2 on hold');
      expect(draw('all', desk)).toContain('Electrolyte');
      expect(draw('all', desk)).not.toMatch(/(?<!\d)2 expired/);
    });

    it('says it in Hindi', () => {
      expect(draw('low', desk, 'hi')).toContain('3 एक्सपायर · 2 रोके हुए');
    });
  });
});

describe('the product’s sheet and its sizes say the same', () => {
  const src = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');
  it('the Stock tab’s count, the sheet’s chip and each size use the one rule', () => {
    expect(src('./StockPanel.tsx')).toContain('const why = tone === \'ok\' ? \'\' : notForSaleWords(product, tp);');
    expect(src('./ProductSheet.tsx')).toContain('notForSaleWords(product, tp)');
    expect(src('./SizeStockRows.tsx')).toContain('sizeTone(n - notForSale(s), product.lowStockAt)');
    expect(src('./ProductsList.tsx')).toContain('sizeTone(v.stock - notForSale(v), p.lowStockAt)');
  });
  it('a salon’s Home counts its shelf by it too', () => {
    const home = src('../components/home/products-attention.ts');
    expect(home).toContain("list.filter((pr) => stockTone(pr) === 'out')");
    expect(home).toContain("list.filter((pr) => stockTone(pr) === 'low')");
  });
});
