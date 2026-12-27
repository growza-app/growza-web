import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';
import type { RestaurantOverviewPage, SalonOverviewPage } from '../lib/api-types';
import { clearShifts, insideShift, keepInside, OverviewTab, raisedToday } from './RestaurantReports';
import { SalonOverviewTab } from './SalonReports';

/**
 * Owner, 2026-12-28 — production, a 412px Android phone: on Reports › Overview the best day's amount (Sun 27, orange) and
 * today's (Mon 28, purple) were drawn on top of each other at the chart's right end, and ran past the card. Today's amount
 * now goes on a second line above when it is close to the best day, and the first and last columns' amounts grow inward.
 */
const render = (el: ReactElement, locale: 'en' | 'hi' = 'en') =>
  renderToStaticMarkup(createElement(NextIntlClientProvider, { locale, messages: locale === 'en' ? en : hi, timeZone: 'Asia/Kolkata', children: el }));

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
/** `YYYY-MM-DD` for a December 2026 day, counting back into November below the 1st. */
const isoDay = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);

describe('raisedToday — today’s amount goes on the upper line whenever it is not the best day', () => {
  it('raises today beside the best day, on either side, and at any distance', () => {
    expect(raisedToday(5, 6)).toBe(true);
    expect(raisedToday(6, 5)).toBe(true);
    // The old estimate's threshold: 2 apart on a week and 9 apart on 28 days were left on one line.
    expect(raisedToday(4, 6)).toBe(true);
    expect(raisedToday(18, 27)).toBe(true);
    expect(raisedToday(0, 30)).toBe(true);
  });

  it('raises nothing when today is the best day, or there is no best day, or today is not on the chart', () => {
    expect(raisedToday(6, 6)).toBe(false);
    expect(raisedToday(-1, 6)).toBe(false);
    expect(raisedToday(5, -1)).toBe(false);
  });
});

describe('insideShift — an amount centred on its bar is slid back inside the chart only when it overhangs', () => {
  const chart = { left: 16, right: 396 };
  it('leaves a label that fits where it is', () => {
    expect(insideShift({ left: 100, right: 140 }, chart)).toBe(0);
    expect(insideShift({ left: 16, right: 396 }, chart)).toBe(0);
  });
  it('slides an overhang on the right back left, and on the left back right, by exactly the overhang', () => {
    expect(insideShift({ left: 370, right: 408 }, chart)).toBe(-12);
    expect(insideShift({ left: 10, right: 48 }, chart)).toBe(6);
  });
  it('a label wider than the chart keeps its start inside', () => {
    expect(insideShift({ left: 0, right: 420 }, chart)).toBe(16);
    expect(insideShift({ left: 40, right: 440 }, chart)).toBe(-24);
  });
});

describe('keepInside — measured against the bars, not the scale beside them', () => {
  /** A chart as the browser lays it out: the scale 16–60, 31 day columns of 8px from 60 to 308, and two drawn amounts. */
  const chart = (labels: Array<{ left: number; width: number }>) => {
    const box = (left: number, right: number) => ({ getBoundingClientRect: () => ({ left, right, width: right - left }) });
    const cols = Array.from({ length: 31 }, (_, i) => box(60 + i * 8, 68 + i * 8));
    const spans = labels.map(({ left, width }) => {
      const el = { style: { transform: 'translateX(99px)' }, getBoundingClientRect: () => ({ left, right: left + width, width }) };
      return el;
    });
    const ul = { querySelectorAll: (q: string) => (q === '.cr-bar-col:not(.rr-ycol)' ? cols : q === '.cr-bar-top > span' ? spans : []) };
    keepInside(ul as unknown as HTMLElement);
    return spans.map((x) => x.style.transform);
  };

  it('a best first day centred on its 8px column (64) slides right to the first column, off the scale', () => {
    // "₹9,999" 40px wide centred on 64: 44–84, over the scale (which ends at 60) — slid 16px right.
    expect(chart([{ left: 44, width: 40 }])).toEqual(['translateX(16px)']);
  });

  it('today on the last column slides left to the last column’s edge; one that fits is left alone (its old slide cleared)', () => {
    expect(chart([{ left: 284, width: 40 }, { left: 150, width: 40 }])).toEqual(['translateX(-16px)', '']);
  });

  it('an amount not drawn (the phone’s or the laptop’s twin, display: none) is skipped', () => {
    expect(chart([{ left: 0, width: 0 }])).toEqual(['']);
  });

  it('printing: clearShifts centres every amount again (the paper is laid out later, at its own width)', () => {
    const spans = [{ style: { transform: 'translateX(16px)' } }, { style: { transform: 'translateX(-9px)' } }, { style: { transform: '' } }];
    clearShifts({ querySelectorAll: (q: string) => (q === '.cr-bar-top > span' ? spans : []) } as unknown as HTMLElement);
    expect(spans.map((x) => x.style.transform)).toEqual(['', '', '']);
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
      expect(t.some((x) => x.cls.includes('is-start') || x.cls.includes('is-end'))).toBe(false);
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

  it('best day far from today, at the old estimate’s distance and further: today is still raised', () => {
    for (const at of [0, 1, 4]) {
      const early = { ...overview, byDay: overview.byDay.map((d, i) => ({ ...d, salesMinor: i === at ? 3_000_000 : SALES[i]! })) };
      const t = tops(render(createElement(OverviewTab, { data: early, todayISO: '2026-12-28' })));
      expect(t[at]!.cls, `best in column ${at + 1}`).toContain('is-peak');
      expect(t[6]!.cls, `best in column ${at + 1}`).toContain('is-raised');
      expect(t.filter((x) => x.amount !== '')).toHaveLength(2);
    }
  });

  it('31 days (and 28): best day yesterday, today last and raised', () => {
    for (const n of [28, 31]) {
      const days = Array.from({ length: n }, (_, i) => isoDay(2026, 12, 28 - (n - 1 - i)));
      const data = { ...overview, window: { ...window, from: days[0]!, days: n }, byDay: days.map((d, i) => ({ day: d, salesMinor: i === n - 2 ? 2_150_000 : i === n - 1 ? 320_000 : 100_000 * (i % 4), profitMinor: 0 })) };
      const t = tops(render(createElement(OverviewTab, { data, todayISO: '2026-12-28' })));
      expect(t, `${n} days`).toHaveLength(n);
      expect(t[n - 2]!.cls).toContain('is-peak');
      expect(t[n - 1]!.cls).toContain('is-raised');
    }
  });

  it('1 day: today is the best day, one amount, nothing raised, the two lines kept', () => {
    const one = { ...overview, window: { ...window, from: '2026-12-28', days: 1 }, byDay: [{ day: '2026-12-28', salesMinor: 320_000, profitMinor: 80_000 }] };
    const html = render(createElement(OverviewTab, { data: one, todayISO: '2026-12-28' }));
    const t = tops(html);
    expect(t).toHaveLength(1);
    expect(t[0]!.cls).toContain('is-peak');
    expect(t[0]!.cls).not.toContain('is-raised');
    expect(html).toContain('has-today');
  });

  it('every day at or below ₹0 on Profit: no best day, only today’s amount, not raised', () => {
    const down = { ...overview, byDay: overview.byDay.map((d) => ({ ...d, profitMinor: -50_000 })) };
    const html = render(createElement(OverviewTab, { data: down, todayISO: '2026-12-28', spentByDay: {}, chart: 'profit' }));
    const t = tops(html);
    expect(t.some((x) => x.cls.includes('is-peak'))).toBe(false);
    expect(t.filter((x) => x.amount !== '')).toHaveLength(1);
    expect(t[6]!.amount).toBe('-₹500');
    expect(t[6]!.cls).not.toContain('is-raised');
  });

  it('in Hindi too: today raised beside the best day', () => {
    const t = tops(render(createElement(OverviewTab, { data: overview, todayISO: '2026-12-28', spentByDay, chart: 'profit' }), 'hi'));
    expect(t[5]!.cls).toContain('is-peak');
    expect(t[6]!.cls).toContain('is-raised');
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
