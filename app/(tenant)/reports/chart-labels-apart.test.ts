import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '../../../messages/en.json';
import type { RestaurantOverviewPage, SalonOverviewPage } from '../lib/api-types';
import { amountPlaces, OverviewTab } from './RestaurantReports';
import { SalonOverviewTab } from './SalonReports';

/**
 * Owner, 2026-12-28 — production, a 412px Android phone: on Reports › Overview the best day's amount (Sun 27, orange) and
 * today's (Mon 28, purple) were drawn on top of each other at the chart's right end, and ran past the card. Today's amount
 * now goes on a second line above when it is close to the best day, and the first and last columns' amounts grow inward.
 */
const render = (el: ReactElement) =>
  renderToStaticMarkup(createElement(NextIntlClientProvider, { locale: 'en', messages: en, timeZone: 'Asia/Kolkata', children: el }));

/** Each column's amount line, in order: its classes and the amount it shows (empty when it shows none). */
const tops = (html: string) =>
  [...html.matchAll(/<li class="cr-bar-col(?! rr-ycol)[^"]*"><span class="(cr-bar-top[^"]*)" aria-hidden="true">(?:<span class="rr-amt-short">([^<]*)<\/span>)?/g)].map((m) => ({
    cls: m[1]!.split(' '),
    amount: m[2] ?? '',
  }));

const window = { key: 'custom' as const, from: '2026-12-22', to: '2026-12-28', days: 7, previous: { from: '2026-12-15', to: '2026-12-21' } };
const DAYS = ['22', '23', '24', '25', '26', '27', '28'];
// Sun 27 is the best day; Mon 28 is today, a little sold so far and a small loss after the day's expenses.
const SALES = [1_200_000, 1_350_000, 1_100_000, 1_500_000, 1_800_000, 2_150_000, 320_000];
const PROFIT = [450_000, 500_000, 400_000, 600_000, 700_000, 900_000, 80_000];
const overview: RestaurantOverviewPage = {
  window,
  sales: { value: SALES.reduce((a, b) => a + b, 0), previous: 9_000_000, changePct: 4 },
  bills: { value: 260, previous: 250, changePct: 4 },
  averageBillMinor: { value: 36_000, previous: 35_000 },
  profit: { profitMinor: 3_630_000, marginPct: 38, uncostedSalesMinor: 0, costedSalesMinor: 9_420_000, salesMinor: 9_420_000 },
  byDay: DAYS.map((d, i) => ({ day: `2026-12-${d}`, salesMinor: SALES[i]!, profitMinor: PROFIT[i]! })),
  freshness: { builtAt: '2026-12-28T06:00:00Z', liveDays: 1 },
};
const spentByDay = { '2026-12-28': 250_000 };

describe('amountPlaces — where the best day’s and today’s amounts sit', () => {
  it('raises today when it is next to the best day, on either side', () => {
    expect(amountPlaces(7, 5, 6).raised).toBe(true);
    expect(amountPlaces(7, 6, 5).raised).toBe(true);
    expect(amountPlaces(30, 12, 13).raised).toBe(true);
  });

  it('keeps one line when the two are far enough apart, or are the same day, or one is missing', () => {
    expect(amountPlaces(7, 2, 6).raised).toBe(false);
    expect(amountPlaces(7, 4, 6).raised).toBe(false);
    expect(amountPlaces(7, 6, 6).raised).toBe(false);
    expect(amountPlaces(7, -1, 6).raised).toBe(false);
    expect(amountPlaces(7, 5, -1).raised).toBe(false);
  });

  it('on a month, a label spans several columns: three days apart still touch, twenty do not', () => {
    expect(amountPlaces(30, 26, 29).raised).toBe(true);
    expect(amountPlaces(30, 8, 29).raised).toBe(false);
  });

  it('the first and last columns grow inward; the middle ones stay centred', () => {
    const { side } = amountPlaces(7, 5, 6);
    expect([0, 1, 2, 3, 4, 5, 6].map(side)).toEqual(['start', null, null, null, null, null, 'end']);
    const month = amountPlaces(30, 0, 29).side;
    expect([0, 1, 2, 3, 26, 27, 28, 29].map(month)).toEqual(['start', 'start', 'start', null, null, 'end', 'end', 'end']);
  });
});

describe('the Overview chart on the owner’s screen — best day yesterday, today beside it', () => {
  for (const chart of ['sales', 'profit'] as const) {
    it(`${chart}: today's amount is raised to the second line, the best day's stays on the first`, () => {
      const html = render(createElement(OverviewTab, { data: overview, todayISO: '2026-12-28', spentMinor: 250_000, spentByDay, chart }));
      const t = tops(html);
      expect(t).toHaveLength(7);
      expect(t[5]!.cls).toContain('is-peak');
      expect(t[5]!.cls).not.toContain('is-raised');
      expect(t[6]!.cls).toContain('is-raised');
      expect(t[6]!.amount).not.toBe('');
      expect(t[6]!.cls).toContain('is-end');
      expect(t[0]!.cls).toContain('is-start');
      expect(html).toMatch(/rr-bars( is-signed)? has-today/);
    });
  }

  it('Sales, Profit and the Profit wait all keep the second line, so the chart does not jump', () => {
    const lines = (chart: 'sales' | 'profit', spent: typeof spentByDay | 'loading') =>
      /rr-bars[^"]*has-today/.test(render(createElement(OverviewTab, { data: overview, todayISO: '2026-12-28', spentByDay: spent, chart, onChart: () => {} })));
    expect(lines('sales', spentByDay)).toBe(true);
    expect(lines('profit', spentByDay)).toBe(true);
    expect(lines('profit', 'loading')).toBe(true);
  });

  it('a range without today keeps one line and raises nothing', () => {
    const html = render(createElement(OverviewTab, { data: overview, todayISO: '2026-12-29' }));
    expect(html).not.toContain('has-today');
    expect(html).not.toContain('is-raised');
  });

  it('best day and today far apart: both on the same line', () => {
    const early = { ...overview, byDay: overview.byDay.map((d, i) => ({ ...d, salesMinor: i === 1 ? 3_000_000 : SALES[i]! })) };
    const t = tops(render(createElement(OverviewTab, { data: early, todayISO: '2026-12-28' })));
    expect(t[1]!.cls).toContain('is-peak');
    expect(t.some((x) => x.cls.includes('is-raised'))).toBe(false);
  });
});

describe('the salon’s Overview uses the same chart', () => {
  it('raises today beside the best day', () => {
    const salon: SalonOverviewPage = {
      window,
      sales: { value: 9_420_000, previous: 9_000_000, changePct: 4 },
      visits: { value: 80, previous: 70, changePct: 14 },
      averageVisitMinor: { value: 117_000, previous: 120_000 },
      noShows: { count: 0, minor: 0, previous: 0 },
      byDay: DAYS.map((d, i) => ({ day: `2026-12-${d}`, salesMinor: SALES[i]! })),
      sources: [],
      topService: null,
      topPerson: null,
      busiest: null,
    } as unknown as SalonOverviewPage;
    const t = tops(render(createElement(SalonOverviewTab, { data: salon, todayISO: '2026-12-28' })));
    expect(t[5]!.cls).toContain('is-peak');
    expect(t[6]!.cls).toContain('is-raised');
  });
});
