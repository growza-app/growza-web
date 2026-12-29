import { createTranslator } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';
import { run } from '../../lib/run-component';
import type { ThrownAwayReport } from '../../lib/api-types';

/**
 * Blind QA, 29 Dec 2026 — "History bat", 6 pieces bought for ₹500 each, was deleted, and the ₹3,000 was nowhere in Reports > Stock, nor
 * in its file. The "Thrown away" card now says it on a line of its own, and never adds it to what was thrown away.
 */
const lang = vi.hoisted(() => ({ now: 'en' as 'en' | 'hi' }));
vi.mock('react', async (real) => (await import('../../lib/run-component')).withHooks(await real()));
vi.mock('next-intl', async (real) => {
  const intl = await real<typeof import('next-intl')>();
  return { ...intl, useLocale: () => lang.now, useTranslations: (namespace: string) => intl.createTranslator({ locale: lang.now, messages: lang.now === 'en' ? en : hi, namespace: namespace as never }) };
});

const { ThrownAwayCard } = await import('./ThrownAwayCard');
const { StockReportClient } = await import('./StockReportClient');

let report: ThrownAwayReport;
let asked: URL[];
beforeEach(() => {
  [lang.now, asked] = ['en', []];
  vi.stubGlobal('window', { location: { pathname: '/reports' }, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout });
  vi.stubGlobal('document', { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} }, documentElement: { lang: 'en' }, addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal('fetch', async (input: string) => {
    const url = new URL(input, 'http://localhost');
    asked.push(url);
    if (url.pathname.endsWith('/export')) return new Response('Style\r\n');
    const body = url.pathname.endsWith('/thrown-away')
      ? report
      : url.pathname.endsWith('/reports/stock')
        ? { styles: [], totals: { styles: 0, sizes: 0, units: 0, valueMinor: '0', sizesWithoutCost: 0, sizesWithCost: 0, negativeSizes: 0 }, neverCounted: false, page: 1, pageSize: 20 }
        : [];
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  });
});
afterEach(() => vi.unstubAllGlobals());

const days = { from: '2026-12-23', to: '2026-12-29' };
const nothing = { ...days, units: 0, valueMinor: 0, unpricedUnits: 0, reasons: [] };
const shown = async (r: ThrownAwayReport) => {
  report = r;
  const screen = run(ThrownAwayCard, { branch: '', ready: true, dates: { fromISO: days.from, toISO: days.to }, onDates: () => {} });
  await screen.settle();
  return screen;
};
const t = createTranslator({ locale: 'en', messages: en, namespace: 'products.stockReport' });

describe('Reports > Stock: what left with a deleted product', () => {
  it('nothing thrown away, 6 bats deleted: both are said, and the ₹3,000 is on its own line', async () => {
    const screen = await shown({ ...nothing, deleted: { units: 6, valueMinor: 300_000, unpricedUnits: 0 } });
    expect(screen.words()).toBe(`${t('thrownTitle')}Nothing thrown away in these days.Deleted with the product6 pieces₹3,000Not counted as thrown away. These were on the shelf when the product was deleted.`);
  });

  it('with write-offs: their total stays theirs', async () => {
    const screen = await shown({ ...nothing, units: 2, valueMinor: 20_000, reasons: [{ reason: 'damaged', units: 2, valueMinor: 20_000, unpricedUnits: 0 }], deleted: { units: 1, valueMinor: 50_000, unpricedUnits: 0 } });
    expect(screen.words()).toContain('₹2002 items');
    expect(screen.words()).toContain('Deleted with the product1 piece₹500');
    expect(screen.words()).not.toContain('₹700');
  });

  it('no cost known: no amount, and it says so; a viewer who is not sent the cost: the pieces alone', async () => {
    const none = (await shown({ ...nothing, deleted: { units: 4, valueMinor: 0, unpricedUnits: 4 } })).words();
    expect(none).toContain('Deleted with the product4 pieces');
    expect(none).toContain('4 pieces have no cost price, so not in the amount');
    expect(none).not.toContain('₹');
    const below = (await shown({ ...nothing, deleted: { units: 1, valueMinor: -30_000, unpricedUnits: 0 } })).words();
    expect(below).toContain('Deleted with the product1 piece');
    expect(below).not.toContain('₹');
    const desk = (await shown({ ...days, units: 0, reasons: [], deleted: { units: 4 } })).words();
    expect(desk).toContain('Deleted with the product4 pieces');
    expect(desk).not.toMatch(/₹|cost/);
  });

  it('none deleted, and an older API that does not say: no line', async () => {
    expect((await shown({ ...nothing, deleted: { units: 0, valueMinor: 0, unpricedUnits: 0 } })).words()).not.toContain('Deleted');
    expect((await shown(nothing)).words()).not.toContain('Deleted');
  });

  it('in Hindi', async () => {
    lang.now = 'hi';
    expect((await shown({ ...nothing, deleted: { units: 6, valueMinor: 300_000, unpricedUnits: 0 } })).words()).toContain('मिटाए गए सामान के साथ हटे6 पीस₹3,000');
  });

  it('the file is asked for with the days on the card', async () => {
    report = nothing;
    const screen = run(StockReportClient, {});
    await screen.settle();
    (screen.all(ThrownAwayCard)[0]!.props.onDates as (d: object) => void)({ fromISO: '2026-12-01', toISO: '2026-12-05' });
    await screen.press('Export CSV');
    const file = asked.find((u) => u.pathname.endsWith('/export'))!;
    expect([file.searchParams.get('from'), file.searchParams.get('to')]).toEqual(['2026-12-01', '2026-12-05']);
  });
});
