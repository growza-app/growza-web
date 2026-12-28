import { readFileSync } from 'node:fs';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';
import type { RestaurantCustomersPage, RestaurantItemsPage, RestaurantOverviewPage, RestaurantSalesPage, RestaurantTipsPage } from '../lib/api-types';
import { busyHourSpan, CustomersTab, dayRupee, ItemsTab, namedBar, OverviewTab, ReportWordsContext, SalesTab, signedScale, TipsTab } from './RestaurantReports';

/**
 * Jira GRW-758 — the restaurant's Reports tabs, against the owner's rule of 2026-11-24: "very clean and precise, not too
 * much noise" — one big number, at most three small figures, one chart, lists of five, nothing drawn for a zero, one line
 * under a figure, and every word in easy English and in Hindi. The payloads carry figures only.
 */
const DEVANAGARI = /[ऀ-ॿ]/;
const window = { key: 'custom' as const, from: '2026-11-18', to: '2026-11-24', days: 7, previous: { from: '2026-11-11', to: '2026-11-17' } };
const fresh = { builtAt: '2026-11-23T21:35:00Z', liveDays: 1 };

const overview: RestaurantOverviewPage = {
  window,
  sales: { value: 28_700_000, previous: 36_400_000, changePct: -21.2 },
  bills: { value: 512, previous: 540, changePct: -5.2 },
  averageBillMinor: { value: 56_055, previous: 67_407 },
  profit: { profitMinor: 9_870_000, marginPct: 36.7, uncostedSalesMinor: 1_800_000, costedSalesMinor: 26_900_000, salesMinor: 28_700_000 },
  byDay: ['18', '19', '20', '21', '22', '23', '24'].map((d, i) => ({ day: `2026-11-${d}`, salesMinor: [3_900_000, 4_100_000, 0, 4_800_000, 5_200_000, 6_100_000, 4_600_000][i]! })),
  freshness: fresh,
};
const sales: RestaurantSalesPage = {
  window,
  moneyIn: { value: 24_400_000, previous: null, changePct: null },
  discountsMinor: 40_000,
  refundsMinor: 0,
  deliveryCutMinor: 0,
  serviceChargeMinor: 960_000,
  taxMinor: 480_000,
  busyHours: [
    { hour: 12, salesMinor: 4_800_000, bills: 90 },
    { hour: 13, salesMinor: 3_600_000, bills: 70 },
    { hour: 20, salesMinor: 9_600_000, bills: 160 },
  ],
  byPayment: [
    { mode: 'cash', minor: 15_840_000 },
    { mode: 'upi', minor: 5_600_000 },
    { mode: 'card', minor: 2_960_000 },
  ],
  byOrderType: [
    { type: 'dine_in', salesMinor: 17_300_000, bills: 300 },
    { type: 'takeaway', salesMinor: 3_600_000, bills: 110 },
  ],
  byChannel: [{ channel: 'counter', salesMinor: 20_900_000, bills: 410 }],
  freshness: fresh,
};
const items: RestaurantItemsPage = {
  window,
  dishesSold: { value: 1_740, previous: 1_400, changePct: 24.3 },
  cancelled: { qty: 23, minor: 598_000, thrownQty: 9 },
  top: [
    { name: 'Butter Chicken', productId: 'p1', qty: 300, previousQty: 260, salesMinor: 10_200_000, profitMinor: 5_400_000 },
    { name: 'Paneer Tikka', productId: 'p2', qty: 300, previousQty: 280, salesMinor: 7_800_000, profitMinor: 3_900_000 },
    { name: 'Garlic Naan', productId: 'p3', qty: 600, previousQty: 590, salesMinor: 4_200_000, profitMinor: 3_300_000 },
    { name: 'Dal Makhani', productId: 'p4', qty: 100, previousQty: 120, salesMinor: 2_400_000, profitMinor: 1_700_000 },
    { name: 'Gulab Jamun', productId: 'p5', qty: 200, previousQty: 150, salesMinor: 1_800_000, profitMinor: null },
  ],
  sellingCount: 31,
  notSelling: { names: ['Kulfi', 'Mutton Rogan Josh', 'Rasmalai'], count: 3 },
  freshness: fresh,
};

const render = (locale: 'en' | 'hi', el: ReactElement) =>
  renderToStaticMarkup(createElement(NextIntlClientProvider, { locale, messages: locale === 'en' ? en : hi, timeZone: 'Asia/Kolkata', children: el }));
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const count = (html: string, cls: string) => html.split(`class="${cls}"`).length - 1 + html.split(`class="${cls} `).length - 1;

describe('Overview', () => {
  const html = render('en', createElement(OverviewTab, { data: overview }));
  const out = text(html);

  it('leads with Sales and one line under it', () => {
    expect(out).toContain('Sales ₹2,87,000');
    expect(out).toContain('↓ 21% vs the days before');
  });

  // Owner, 2026-12-27 — "under Orders, the total revenue", and what the food sold cost: bills, revenue, average, cost, profit.
  it('has five small figures — bills, total revenue, average bill, food cost and app fees, profit — and one chart', () => {
    expect(count(html, 'rr-small')).toBe(5);
    expect(out).toMatch(/Average bill ₹561 Food cost and app fees ₹1,70,300 On ₹2,69,000 of ₹2,87,000 sales Profit ₹98,700/);
    expect(out).toContain('Bills 512');
    expect(out).toMatch(/Bills 512 Total revenue ₹[\d,]+ Average bill/);
    expect(out).toContain('Average bill ₹561');
    expect(out).toContain('Profit ₹98,700');
    expect(count(html, 'cr-bars cr-bars-day rr-bars')).toBe(1);
  });

  it('owner, 2026-12-27 — with expenses, the figure is the profit after them, red below zero, and the profit before them under it', () => {
    const html = render('en', createElement(OverviewTab, { data: overview, spentMinor: 1_010_00 }));
    const t = text(html);
    expect(t).toContain('Profit after expenses ₹97,690');
    expect(t).toContain('Before expenses: ₹98,700');
    expect(t).not.toMatch(/(^| )Profit ₹98,700/);
    const loss = render('en', createElement(OverviewTab, { data: overview, spentMinor: 10_000_000 }));
    expect(text(loss)).toContain('Profit after expenses -₹1,300');
    expect(loss).toContain('rr-loss');
    expect(text(render('hi', createElement(OverviewTab, { data: overview, spentMinor: 1_010_00 })))).toContain('खर्च से पहले');
    // Review 2026-12-27 — 40 paise below zero is ₹0, never a red "-₹0".
    const zero = render('en', createElement(OverviewTab, { data: overview, spentMinor: 9_870_040 }));
    expect(text(zero)).toContain('Profit after expenses ₹0');
    expect(text(zero)).not.toContain('-₹0');
  });

  it('blind QA 2026-12-27 — with paise in cost and expenses, revenue − cost − expenses = profit after expenses on screen', () => {
    const p = { profitMinor: 8_516_860, marginPct: 39, costedSalesMinor: 21_864_800, salesMinor: 21_864_800, uncostedSalesMinor: 0 };
    const t = text(render('en', createElement(OverviewTab, { data: { ...overview, sales: { ...overview.sales, value: 21_864_800 }, profit: p }, spentMinor: 166_049 })));
    expect(t).toContain('Total revenue ₹2,18,648');
    expect(t).toMatch(/Food cost and app fees ₹1,33,479/);
    expect(t).toContain('Expenses ₹1,660');
    expect(t).toContain('Profit after expenses ₹83,509');
    expect(t).toContain('Before expenses: ₹85,169');
  });

  it('review 2026-12-27 — tapping Expenses scrolls the page body, the screen’s own scroller, to the top', () => {
    const src = readFileSync(new URL('./RestaurantReports.tsx', import.meta.url), 'utf8');
    expect(src).toContain("ev.currentTarget.closest('.page-body')");
    expect(src).toContain('body?.scrollTo({ top: 0 });');
  });

  it('draws no profit for someone who may not see cost', () => {
    const hidden = text(render('en', createElement(OverviewTab, { data: { ...overview, profit: null } })));
    expect(hidden).not.toContain('Profit');
  });

  it('owner, 2026-11-24 — no dish has a cost price: no profit figure, never ₹0, and how many dishes to fix', () => {
    const p = { profitMinor: null, marginPct: null, costedSalesMinor: 0, salesMinor: 28_700_000, uncostedSalesMinor: 28_700_000, missingDishes: 31, thrownMinor: 0 };
    const html = render('en', createElement(OverviewTab, { data: { ...overview, profit: p } }));
    const none = text(html);
    expect(none).toContain('Profit No dish costs yet 31 dishes have no cost price or recipe');
    expect(none).not.toMatch(/Profit ₹/);
    expect(text(render('hi', createElement(OverviewTab, { data: { ...overview, profit: p } })))).toContain('अभी किसी डिश की लागत नहीं');
  });

  it('owner, 2026-11-24 — some dishes have no cost price: the profit says what sales it is over, and how many are missing', () => {
    const p = { profitMinor: 9_870_000, marginPct: 36.7, costedSalesMinor: 26_900_000, salesMinor: 28_700_000, uncostedSalesMinor: 1_800_000, missingDishes: 1, thrownMinor: 0 };
    const part = text(render('en', createElement(OverviewTab, { data: { ...overview, profit: p } })));
    // Review 2026-12-27 — the sales it is over is said once, under the cost figure, not again under the profit.
    expect(part).toContain('Food cost and app fees ₹1,70,300 On ₹2,69,000 of ₹2,87,000 sales Profit ₹98,700 1 dish has no cost price or recipe');
    expect(part.match(/On ₹2,69,000 of/g)).toHaveLength(1);
  });

  it('every dish has a cost price: no coverage line', () => {
    const p = { profitMinor: 9_870_000, marginPct: 34.4, costedSalesMinor: 28_700_000, salesMinor: 28_700_000, uncostedSalesMinor: 0, missingDishes: 0, thrownMinor: 0 };
    const all = text(render('en', createElement(OverviewTab, { data: { ...overview, profit: p } })));
    expect(all).not.toContain('no cost price');
    expect(all).not.toMatch(/On ₹[\d,]+ of/);
  });

  describe('owner, 2026-11-24 — under the chart: where sales came from, and worth a look', () => {
    const more = {
      ...overview,
      sources: [
        { key: 'dine_in', salesMinor: 16_646_000 },
        { key: 'swiggy', salesMinor: 6_888_000 },
        { key: 'takeaway', salesMinor: 5_166_000 },
      ],
      topDish: { name: 'Butter Chicken', qty: 300, salesMinor: 10_200_000 },
      busiest: { hour: 20, bills: 128, sharePct: 25 },
    };
    const out = text(render('en', createElement(OverviewTab, { data: more, tipCount: 1, onOpen: () => {} })));

    it('the split names every source with its amount and share', () => {
      expect(out).toContain('Where sales came from Dine-in ₹1,66,460 · 58% Swiggy ₹68,880 · 24% Takeaway ₹51,660 · 18%');
    });
    it('worth a look: the top dish, the busiest hour, the tips', () => {
      expect(out).toContain('Worth a look Butter Chicken sold most 300 plates · ₹1,02,000');
      expect(out).toContain('Busiest time 8 pm–9 pm 128 bills · 25% of all bills');
      expect(out).toContain('1 tip this week What changed, and what to try');
    });
    it('a takeaway-only kitchen with no app: one source, so no split — worth a look still there', () => {
      const one = text(render('en', createElement(OverviewTab, { data: { ...more, sources: [{ key: 'takeaway', salesMinor: 28_700_000 }] }, tipCount: 0 })));
      expect(one).not.toContain('Where sales came from');
      expect(one).toContain('Butter Chicken sold most');
      // No tips this week: that line is left out, not "0 tips".
      expect(one).not.toContain('tip this week');
      expect(one).not.toContain('tips this week');
    });
    it('an older API with none of it: nothing under the chart', () => {
      const old = text(render('en', createElement(OverviewTab, { data: overview })));
      expect(old).not.toContain('Worth a look');
      expect(old).not.toContain('Where sales came from');
    });
    it('Hindi', () => {
      const hi = text(render('hi', createElement(OverviewTab, { data: more, tipCount: 2, onOpen: () => {} })));
      expect(hi).toContain('बिक्री कहाँ से आई');
      expect(hi).toContain('Butter Chicken सबसे ज़्यादा बिका');
      expect(hi).toContain('इस हफ़्ते 2 सुझाव');
    });
  });

  it('says plainly when nothing sold, rather than drawing ₹0', () => {
    const none = text(render('en', createElement(OverviewTab, { data: { ...overview, sales: { value: 0, previous: null, changePct: null }, bills: { value: 0, previous: null, changePct: null } } })));
    expect(none).toBe('No sales on these days yet.');
  });
});

describe('owner, 2026-12-27 — the Overview chart: "Sales | Profit", profit after expenses, a loss below ₹0', () => {
  // Each day's profit (before expenses) adds up to the figure's ₹98,700. Rent of ₹25,000 is paid on Sat 21 Nov, and
  // ₹400.40 of tea and snacks on Sun 22.
  const PROFIT = [1_300_000, 1_400_000, 0, 1_600_000, 1_800_000, 2_100_000, 1_670_000];
  const withProfit: RestaurantOverviewPage = { ...overview, byDay: overview.byDay.map((d, i) => ({ ...d, profitMinor: PROFIT[i]! })) };
  const spentByDay = { '2026-11-21': 2_500_000, '2026-11-22': 40_040 };
  const spentMinor = 2_540_040;
  const chartOf = (html: string) => html.slice(html.indexOf('<div class="rr-chart">'), html.indexOf('</ul></div>') + 11);
  const srOf = (html: string) => [...chartOf(html).matchAll(/<span class="sr-only">([^<]*)<\/span>/g)].map((m) => m[1]!.replace(/\s+/g, ' ').trim());

  it('hides the switch when the days carry no profit (a role that cannot see cost, an older API, or one day missing)', () => {
    for (const data of [overview, { ...overview, profit: null }, { ...withProfit, byDay: withProfit.byDay.map((d, i) => (i === 3 ? { day: d.day, salesMinor: d.salesMinor } : d)) }]) {
      const html = render('en', createElement(OverviewTab, { data, chart: 'profit' }));
      expect(html).not.toContain('rr-chart-switch');
      expect(html).not.toContain('aria-pressed');
      expect(html).not.toContain('is-signed');
      expect(chartOf(html)).toBe(chartOf(render('en', createElement(OverviewTab, { data: overview }))));
    }
  });

  it('Sales mode is the default and draws the chart exactly as before', () => {
    const html = render('en', createElement(OverviewTab, { data: withProfit, spentMinor, spentByDay }));
    expect(html).toMatch(/<button type="button" class="page-tab active" aria-pressed="true">Sales<\/button>/);
    expect(html).toMatch(/<button type="button" class="page-tab" aria-pressed="false">Profit after expenses<\/button>/);
    expect(chartOf(html)).toBe(chartOf(render('en', createElement(OverviewTab, { data: overview }))));
    expect(html).toContain('aria-label="Sales by day"');
    expect(html).not.toContain('is-loss');
  });

  it('Profit mode: each bar is that day’s profit less that day’s expenses; the rent day is a red loss below ₹0', () => {
    const html = render('en', createElement(OverviewTab, { data: withProfit, spentMinor, spentByDay, chart: 'profit' }));
    expect(html).toMatch(/class="page-tab active" aria-pressed="true">Profit after expenses</);
    expect(html).toContain('aria-label="Profit after expenses by day"');
    expect(html).toContain('cr-bars cr-bars-day rr-bars is-signed');
    const sr = srOf(html);
    expect(sr).toHaveLength(7);
    expect(sr[0]).toMatch(/18 Nov ₹13,000$/);
    expect(sr[2]).toMatch(/20 Nov ₹0$/);
    // ₹16,000 − ₹25,000 rent.
    expect(sr[3]).toMatch(/21 Nov -₹9,000 loss$/);
    // ₹18,000 − ₹400 (₹400.40 to the rupee, as the Expenses figure shows it).
    expect(sr[4]).toMatch(/22 Nov ₹17,600$/);
    expect(count(html, 'cr-bar is-loss')).toBe(1);
    expect(html).toContain('cr-bar-col is-weekend is-loss');
    // The scale covers the worst day and the best: ₹0 has a line, and one below it.
    expect(text(chartOf(html))).toMatch(/^₹30k ₹20k ₹10k ₹0 -₹10k /);
  });

  it('whoever may not read expenses sees the profit before them, and the words say "Profit"', () => {
    const html = render('en', createElement(OverviewTab, { data: withProfit, chart: 'profit' }));
    expect(html).toMatch(/aria-pressed="true">Profit<\/button>/);
    expect(html).toContain('aria-label="Profit by day"');
    expect(html).not.toContain('Profit after expenses');
    expect(srOf(html)[3]).toMatch(/21 Nov ₹16,000$/);
    expect(html).not.toContain('is-signed');
  });

  it('never "-₹0": ₹400 of profit less ₹400.40 spent is ₹0, and no loss', () => {
    const byDay = withProfit.byDay.map((d, i) => ({ ...d, profitMinor: i === 4 ? 40_000 : PROFIT[i]! }));
    const data = { ...withProfit, byDay, profit: { ...withProfit.profit!, profitMinor: byDay.reduce((n, d) => n + d.profitMinor, 0) } };
    const html = render('en', createElement(OverviewTab, { data, spentMinor: 40_040, spentByDay: { '2026-11-22': 40_040 }, chart: 'profit' }));
    expect(srOf(html)[4]).toMatch(/22 Nov ₹0$/);
    expect(text(html)).not.toContain('-₹0');
    expect(html).not.toContain('is-loss');
  });

  const sumOf = (html: string) =>
    srOf(html)
      .map((x) => Number(x.replace(/ loss$/, '').replace(/^.* (-?)₹([\d,]+)$/, '$1$2').replace(/,/g, '')))
      .reduce((n, v) => n + v, 0);

  it('owner, 2026-12-27 — each bar is its own day’s figure: 7 days of ₹100.50 are ₹101 each, whatever the total says', () => {
    const days = (m: number): RestaurantOverviewPage => ({
      ...overview,
      profit: { ...overview.profit!, profitMinor: 7 * m },
      byDay: overview.byDay.map((d) => ({ ...d, profitMinor: m })),
    });
    const up = render('en', createElement(OverviewTab, { data: days(10_050), chart: 'profit' }));
    expect(srOf(up).every((x) => x.endsWith(' ₹101'))).toBe(true);
    // The figure is the range rounded once (₹703.50 → ₹704); the bars add to ₹707. Owner: a rupee or two apart is fine.
    expect(text(up)).toContain('Profit ₹704');
    expect(sumOf(up)).toBe(707);
    // Below zero the same way: −₹100.50 is −₹101 a day.
    const down = render('en', createElement(OverviewTab, { data: days(-10_050), chart: 'profit' }));
    expect(srOf(down).every((x) => x.endsWith(' -₹101 loss'))).toBe(true);
  });

  it('a day’s bar never moves with the other days: ₹10,871.37 and no expense is ₹10,871', () => {
    for (const other of [0, 10_050, -2_500_049, 99_999]) {
      const byDay = overview.byDay.map((d, i) => ({ ...d, profitMinor: i === 1 ? 1_087_137 : other }));
      const data = { ...overview, byDay, profit: { ...overview.profit!, profitMinor: byDay.reduce((n, d) => n + d.profitMinor, 0) } };
      const html = render('en', createElement(OverviewTab, { data, spentMinor: 5_000_000, spentByDay: { '2026-11-21': 5_000_000 }, chart: 'profit' }));
      expect(srOf(html)[1]).toMatch(/19 Nov ₹10,871$/);
    }
  });

  it('rounded once to the rupee: half a rupee away from zero on both sides, never -0', () => {
    expect([10_050, -10_050, 150, -150, 149, -149, 1_087_137, -1_087_137].map(dayRupee)).toEqual([10_100, -10_100, 200, -200, 100, -100, 1_087_100, -1_087_100]);
    expect(Object.is(dayRupee(-40), -0)).toBe(false);
    expect(dayRupee(-40)).toBe(0);
    expect(Object.is(dayRupee(0), -0)).toBe(false);
  });

  it('code review #1 — the screen holds Sales | Profit, so new dates or a branch (the tab drawn again) keep the choice', () => {
    const held = render('en', createElement(OverviewTab, { data: withProfit, chart: 'profit', onChart: () => {} }));
    expect(held).toMatch(/aria-pressed="true">Profit<\/button>/);
    for (const file of ['./RestaurantReports.tsx', './ShopReports.tsx']) {
      const src = readFileSync(new URL(file, import.meta.url), 'utf8');
      expect(src).toContain("const [overviewChart, setOverviewChart] = useState<OverviewChart>('sales');");
      expect(src).toContain('chart={overviewChart} onChart={setOverviewChart}');
    }
  });

  it('code review #3 — on Sales while these days’ expenses are loading, Profit waits (disabled) and the chart stays on Sales', () => {
    const html = render('en', createElement(OverviewTab, { data: withProfit, spentByDay: 'loading', chart: 'sales', onChart: () => {} }));
    expect(html).toMatch(/class="page-tab active" aria-pressed="true">Sales<\/button>/);
    expect(html).toMatch(/<button type="button" class="page-tab" aria-pressed="false" disabled="">Profit after expenses<\/button>/);
    expect(chartOf(html)).toBe(chartOf(render('en', createElement(OverviewTab, { data: overview }))));
    // The read failed (null): Profit is the profit before expenses, and says so.
    const failed = render('en', createElement(OverviewTab, { data: withProfit, spentByDay: null, chart: 'profit', onChart: () => {} }));
    expect(failed).toMatch(/aria-pressed="true">Profit<\/button>/);
    expect(srOf(failed)[3]).toMatch(/21 Nov ₹16,000$/);
  });

  it('re-review — Profit chosen and new dates loading: Profit stays pressed and the chart waits at its height, no Sales flash', () => {
    const html = render('en', createElement(OverviewTab, { data: withProfit, spentByDay: 'loading', chart: 'profit', onChart: () => {} }));
    expect(html).toMatch(/<button type="button" class="page-tab" aria-pressed="false">Sales<\/button>/);
    expect(html).toMatch(/<button type="button" class="page-tab active" aria-pressed="true">Profit after expenses<\/button>/);
    expect(html).toContain('<div class="rr-chart-wait" aria-busy="true"><div class="rr-chart">');
    expect(count(html, 'cr-bars cr-bars-day rr-bars')).toBe(1);
    expect(html).not.toContain('aria-label="Sales by day"');
    // The rule that hides the bars inside it, so nothing of Sales is seen.
    const css = readFileSync(new URL('../styles/99-restaurant-reports.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\.rr-chart-wait \.rr-bars \{\s*visibility: hidden;/);
  });

  it('the scale for days below ₹0: one round step, at least one line under ₹0', () => {
    expect(signedScale(2_100_000, -900_000)).toEqual({ step: 1_000_000, up: 3, down: 1 });
    expect(signedScale(0, -40_000)).toEqual({ step: 10_000, up: 0, down: 4 });
  });

  it('in Hindi, plain words, for a restaurant and a shop', () => {
    for (const words of ['restaurantReports', 'shopReports'] as const) {
      const el = createElement(ReportWordsContext.Provider, { value: words, children: createElement(OverviewTab, { data: withProfit, spentMinor, spentByDay, chart: 'profit' }) });
      const html = render('hi', el);
      expect(html).toMatch(/aria-pressed="false">बिक्री<\/button>/);
      expect(html).toMatch(/aria-pressed="true">खर्च के बाद मुनाफ़ा<\/button>/);
      expect(html).toContain('aria-label="दिन के हिसाब से खर्च के बाद मुनाफ़ा"');
      expect(html).toContain('aria-label="चार्ट में दिखाएँ"');
      expect(srOf(html)[3]).toMatch(/-₹9,000 घाटा$/);
      for (const english of ['Sales', 'Profit', 'loss', 'The chart shows']) expect(text(html)).not.toContain(english);
      const shopEn = render('en', createElement(ReportWordsContext.Provider, { value: words, children: createElement(OverviewTab, { data: withProfit, chart: 'profit' }) }));
      expect(shopEn).toContain('aria-label="The chart shows"');
    }
    expect(hi.shopReports.overview.chartProfit).toBe('मुनाफ़ा');
    expect(Object.keys(hi.shopReports.overview).sort()).toEqual(Object.keys(en.shopReports.overview).sort());
  });
});

describe('Sales', () => {
  describe('owner, 2026-12-27 — Busy times draws no empty night: from the first hour that sold round to the last', () => {
    const hours = (...h: number[]) => h.map((hour) => ({ hour, salesMinor: 10_000, bills: 1 }));
    // Lower case: the 'am'/'pm' Node prints depends on its ICU data.
    const bars = (html: string) => [...html.matchAll(/<span class="sr-only">([^<]+?) ₹/g)].map((m) => m[1]!.trim().toLowerCase());

    it('a shop day runs from its first sale to its last, the unsold hours between kept', () => {
      expect(busyHourSpan(hours(10, 11, 14, 20))).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
      expect(busyHourSpan(hours(12))).toEqual([12]);
    });

    it('one bill at 1 am and one at 11 pm draw 10 am round to 1 am, never 2 am–9 am at ₹0', () => {
      expect(busyHourSpan(hours(1, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 23))).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 0, 1]);
      expect(busyHourSpan(hours(22, 1))).toEqual([22, 23, 0, 1]);
    });

    it('a refund-only hour, or an hour that sold nothing, does not stretch the day; all 24 sold draws midnight to 11 pm', () => {
      expect(busyHourSpan([{ hour: 3, salesMinor: -5_000 }, { hour: 4, salesMinor: 0 }, ...hours(12, 13)])).toEqual([12, 13]);
      expect(busyHourSpan(hours(...Array.from({ length: 24 }, (_, i) => i)))).toEqual(Array.from({ length: 24 }, (_, i) => i));
      // Two equal stretches (7 am–5 pm and 7 pm–5 am): the clock order wins, 6 am to 6 pm, not 6 pm round to 6 am.
      expect(busyHourSpan(hours(6, 18))).toEqual(Array.from({ length: 13 }, (_, i) => 6 + i));
      expect(busyHourSpan([])).toEqual([]);
    });

    const ticks = (html: string) => [...html.matchAll(/<span class="cr-bar-tick rr-xname" aria-hidden="true">(?:<span class="rr-tick">([^<]*)<\/span>)?<\/span>/g)].map((m) => (m[1] ?? '').toLowerCase());

    it('on the chart: the bars start at the first sale, run past midnight, and never name two bars side by side', () => {
      const html = render('en', createElement(SalesTab, { data: { ...sales, busyHours: [...hours(1, 22), { hour: 3, salesMinor: 0, bills: 0 }] } }));
      expect(bars(html)).toEqual(['10 pm', '11 pm', '12 am', '1 am']);
      expect(ticks(html)).toEqual(['10 pm', '', '12 am', '']);
      const hi = render('hi', createElement(SalesTab, { data: { ...sales, busyHours: hours(1, 22) } }));
      expect(bars(hi)).toHaveLength(4);
      expect(text(hi)).toMatch(DEVANAGARI);
    });

    it('blind QA — Striker’s day, 10 am round to 1 am (16 bars): no two names on bars side by side, the last bar unnamed', () => {
      const striker = hours(1, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 23);
      const span = busyHourSpan(striker);
      expect(span).toHaveLength(16);
      const named = span.map((_, i) => i).filter(namedBar(span.length));
      expect(named).toEqual([0, 4, 8, 12]);
      for (let k = 1; k < named.length; k++) expect(named[k]! - named[k - 1]!).toBeGreaterThan(1);
      const html = render('en', createElement(SalesTab, { data: { ...sales, busyHours: striker } }));
      expect(ticks(html).filter(Boolean)).toEqual(['10 am', '2 pm', '6 pm', '10 pm']);
      // Every bar still says its hour to a screen reader, 1 am included.
      expect(bars(html)).toHaveLength(16);
      expect(bars(html).at(-1)).toBe('1 am');
    });

    it('for every length of chart: at most four names, none side by side, a quarter of the chart apart', () => {
      for (let n = 1; n <= 24; n++) {
        const named = Array.from({ length: n }, (_, i) => i).filter(namedBar(n));
        expect(named[0], `${n} bars`).toBe(0);
        expect(named.length, `${n} bars`).toBeLessThanOrEqual(4);
        for (let k = 1; k < named.length; k++) {
          expect(named[k]! - named[k - 1]!, `${n} bars`).toBeGreaterThanOrEqual(Math.max(2, n / 4));
        }
        // Code review — the last bar's name is the edge-aligned one that spills: never named, unless it is the only bar.
        if (n > 1) expect(named, `${n} bars`).not.toContain(n - 1);
      }
      expect(Array.from({ length: 24 }, (_, i) => i).filter(namedBar(24))).toEqual([0, 6, 12, 18]);
      expect(Array.from({ length: 1 }, (_, i) => i).filter(namedBar(1))).toEqual([0]);
      // 13 bars (5 pm round to 5 am) named its last bar, 5 am, a step after 1 am; 3, 5 and 7 bars did too.
      expect(Array.from({ length: 13 }, (_, i) => i).filter(namedBar(13))).toEqual([0, 4, 8]);
      expect(Array.from({ length: 5 }, (_, i) => i).filter(namedBar(5))).toEqual([0, 2]);
      expect(Array.from({ length: 3 }, (_, i) => i).filter(namedBar(3))).toEqual([0]);
    });

    it('with no sales at all the tab still says there is nothing yet', () => {
      const html = render('en', createElement(SalesTab, { data: { ...sales, moneyIn: { value: 0, previous: null, changePct: null }, byOrderType: [], busyHours: [] } }));
      expect(text(html)).toBe(en.restaurantReports.empty);
    });
  });

  it('owner, 2026-11-24 — spend per head; with discounts, app cut and per head, Refunds makes way (three small figures)', () => {
    const perHead = { salesMinor: 10_080_000, guests: 312, tables: 118, perHeadMinor: 32_308 };
    const one = text(render('en', createElement(SalesTab, { data: { ...sales, perHead } })));
    expect(one).toContain('Spend per head ₹323 Dine-in · 312 guests at 118 tables');
    const full = render('en', createElement(SalesTab, { data: { ...sales, refundsMinor: 50_000, deliveryCutMinor: 373_000, perHead } }));
    expect(count(full, 'rr-small')).toBe(3);
    expect(text(full)).not.toContain('Refunds');
    // No table said how many sat down: no figure.
    expect(text(render('en', createElement(SalesTab, { data: { ...sales, perHead: null } })))).not.toContain('Spend per head');
  });

  const html = render('en', createElement(SalesTab, { data: sales }));
  const out = text(html);

  it('Money in is the big number, with no "vs" line when there is nothing before', () => {
    expect(out).toContain('Money in ₹2,44,000');
    expect(out).not.toContain('vs the days before');
  });

  it('leaves out a figure that is zero: no refunds and no app cut this week', () => {
    expect(out).toContain('Discounts ₹400');
    expect(out).not.toContain('Refunds');
    expect(out).not.toContain('Delivery app cut');
  });

  it('busy times run from the first hour that sold to the last; how people paid in plain words', () => {
    expect(out).toContain('Busy times');
    // Owner, 2026-11-25 — the hours chart says it adds up the dates picked above it.
    expect(out).toContain('Each hour, added up over these dates');
    expect(out).toContain('How people paid Cash ₹1,58,400 UPI ₹56,000 Card ₹29,600');
    // Owner, 2026-11-24 — moved to the Overview as "Where sales came from": each fact once.
    expect(out).not.toContain('How it was eaten');
  });
});

describe('Items', () => {
  const html = render('en', createElement(ItemsTab, { data: items }));
  const out = text(html);

  it('Dishes sold, the cancelled figure behind "See all", the top five with profit', () => {
    expect(out).toContain('Dishes sold 1,740');
    expect(out).toContain('↑ 24% vs the days before');
    expect(out).toContain('Cancelled dishes 23 · ₹5,980 9 after cooking See all');
    // Owner, 2026-11-24 — the top five are the tab's chart; what a plate makes has its own list now.
    expect(out).toContain('Top dishes Butter Chicken 300 plates ₹1,02,000');
    // Gulab Jamun has no cost price: it says so (owner, 2026-11-24), never a profit of ₹0.
    expect(out).toContain('Gulab Jamun 200 plates · no cost price or recipe ₹18,000');
    expect(out).toContain('and 26 more dishes sold');
  });

  it('names what is not selling once, and never as advice', () => {
    expect(out).toContain('Not selling On the menu, no plate in these dates Kulfi Mutton Rogan Josh Rasmalai');
    expect(out).not.toMatch(/stop|try|push|offer/i);
  });

  describe('owner, 2026-11-24 — the Items tab rebuilt: bars, sizes as one row, three short lists', () => {
    const rich = {
      ...items,
      top: [{ name: 'Paneer Butter Masala', productId: null, qty: 82, previousQty: 70, salesMinor: 1_722_000, sizes: [{ label: 'Full', qty: 41 }, { label: 'Half', qty: 41 }], profitMinor: 900_000 }, ...items.top.slice(1)],
      topByPlates: [{ name: 'Butter Naan', productId: 'p-naan', qty: 212, previousQty: 200, salesMinor: 636_000, sizes: [], profitMinor: 400_000 }],
      perPlate: [{ name: 'Dal Makhani (Full)', qty: 28, perPlateMinor: 18_500 }],
      movers: [{ name: 'Masala Dosa', qty: 30, previousQty: 12, diff: 18 }, { name: 'Mango Lassi', qty: 3, previousQty: 12, diff: -9 }],
      notSelling: { names: ['Kulfi'], rows: [{ name: 'Kulfi', priceMinor: 8_000 }], count: 1 },
    };
    const html = render('en', createElement(ItemsTab, { data: rich }));
    const out = text(html);
    it('a dish\'s sizes are one row: "Full 41 · Half 41"', () => {
      expect(out).toContain('Paneer Butter Masala Full 41 · Half 41 ₹17,220');
    });
    it('the bars can be ranked by sales or by plates — sales first', () => {
      expect(html).toContain('aria-pressed="true">By sales');
      expect(html).toContain('aria-pressed="false">By plates');
    });
    it('most profit per plate, selling more or less (up green, down red), not selling with its price', () => {
      expect(out).toContain('Most profit per plate Price less what it costs to make, and the app');
      expect(out).toContain('Dal Makhani (Full) 28 plates ₹185');
      expect(out).toContain('Selling more or less Plates against the days before Masala Dosa 30 plates, 12 before ↑ 18 Mango Lassi 3 plates, 12 before ↓ 9');
      expect(html).toMatch(/rr-list-value is-down">↓ 9/);
      expect(out).toContain('Kulfi ₹80');
    });
    it('an older API: the chart without the switch, no new lists', () => {
      const o = render('en', createElement(ItemsTab, { data: items }));
      expect(o).not.toContain('By plates');
      expect(text(o)).not.toContain('Most profit per plate');
    });
  });

  it('every list holds five rows at most', () => {
    const many = { ...items, notSelling: { names: ['A', 'B', 'C', 'D', 'E'], count: 12 } };
    const o = text(render('en', createElement(ItemsTab, { data: many })));
    expect(o).toContain('and 7 more');
  });
});

describe('Hindi', () => {
  it('every tab is in Hindi, the numbers in Indian commas', () => {
    for (const el of [createElement(OverviewTab, { data: overview }), createElement(SalesTab, { data: sales }), createElement(ItemsTab, { data: items })]) {
      const out = text(render('hi', el));
      expect(out).toMatch(DEVANAGARI);
      for (const english of ['Sales', 'Money in', 'Dishes sold', 'Bills', 'See all', 'vs the days before']) expect(out).not.toContain(english);
    }
  });

  it('has a Hindi word for every English one', () => {
    const keys = (o: unknown, p = ''): string[] =>
      o && typeof o === 'object' ? Object.entries(o).flatMap(([k, v]) => keys(v, `${p}${k}.`)) : [p.slice(0, -1)];
    expect(keys(hi.restaurantReports).sort()).toEqual(keys(en.restaurantReports).sort());
  });
});

describe('plain words', () => {
  it('never says net, gross, margin, KPI, variance or insight', () => {
    expect(JSON.stringify(en.restaurantReports)).not.toMatch(/\b(net|gross|margin|kpi|variance|insight)\b/i);
  });
});

describe('Jira GRW-759 — Tips', () => {
  const windows = { from: '2026-11-17', to: '2026-11-23', previousFrom: '2026-11-10', previousTo: '2026-11-16' };
  const tips: RestaurantTipsPage = {
    bills: 930,
    minBills: 20,
    builtAt: '2026-11-23T21:40:00Z',
    stale: false,
    tips: [
      { rule: 'sales_change', effect: 6_500_000, sure: 'very', bills: 1_990, windows,
        payload: { rule: 'sales_change', sales: 41_000_000, previousSales: 47_500_000, bills: 930, previousBills: 1_060, averageBill: 44_086, previousAverageBill: 44_811, pct: -13.7 } },
      { rule: 'cancelled', effect: 598_000, sure: 'very', bills: 930, windows,
        payload: { rule: 'cancelled', qty: 23, minor: 598_000, pctOfSales: 1.5, topReason: 'Wrong order', topReasonQty: 14 } },
      { rule: 'dish_move', effect: 150_000, sure: 'fairly', bills: 60, windows,
        payload: { rule: 'dish_move', name: 'Lassi', qty: 5, previousQty: 20, sales: 50_000, previousSales: 200_000, pct: -75 } },
    ],
  };

  it('owner, 2026-11-24 — the dish that brings new guests back: its share against everyone, a link not proof, guests not bills', () => {
    const t = { ...tips, tips: [{ rule: 'dish_brings_back' as const, effect: 450_000, sure: 'fairly' as const, bills: 52, windows,
      payload: { rule: 'dish_brings_back' as const, name: 'Butter Chicken', firstTimers: 52, cameBack: 24, pct: 46, allFirstTimers: 200, allPct: 31, from: '2026-07-27', to: '2026-10-24' } }] };
    const out = text(render('en', createElement(TipsTab, { data: t, onOpen: () => {} })));
    expect(out).toContain('Butter Chicken brings new guests back');
    expect(out).toContain('New guests who ordered it: 46% came back within 30 days. All new guests: 31%.');
    expect(out).toContain('It shows a link, not proof.');
    expect(out).toContain('Fairly sure (52 new guests)');
    expect(out).toContain('Open · Items');
  });

  it('AC-01 — sales went down 14%: both weeks, the bills, why, one thing to try, how sure', () => {
    const out = text(render('en', createElement(TipsTab, { data: tips })));
    expect(out).toContain('Sales went down 14%.');
    expect(out).toContain('This week ₹4,10,000 from 930 bills. The week before ₹4,75,000 from 1060 bills.');
    expect(out).toContain('Fewer people came; each spent about the same.');
    expect(out).toContain('Look at these days in Orders.');
    expect(out).toContain('Very sure (1990 bills)');
  });

  it('cancelled and dish tips say their numbers and nothing more', () => {
    const out = text(render('en', createElement(TipsTab, { data: tips })));
    expect(out).toContain('23 dishes were cancelled. ₹5,980 at menu price — 2% of sales. Most said: “Wrong order” (14).');
    expect(out).toContain('Lassi is selling less. This week 5 plates, ₹500. The week before 20 plates, ₹2,000.');
    expect(out).toContain('Fairly sure (60 bills)');
  });

  it('at most three, and one line when there is nothing to say', () => {
    const html = render('en', createElement(TipsTab, { data: tips }));
    expect(count(html, 'cr-card rr-tip')).toBe(3);
    expect(text(render('en', createElement(TipsTab, { data: { ...tips, tips: [] } })))).toBe('All normal this week.');
    expect(text(render('en', createElement(TipsTab, { data: { ...tips, tips: [], bills: 12 } })))).toBe('Not enough sales yet. Tips start after about 20 bills a week.');
  });

  it('AC-04 — tips from an earlier night say so', () => {
    expect(text(render('en', createElement(TipsTab, { data: { ...tips, stale: true } })))).toContain('tips are not ready yet.');
  });

  it('in Hindi, every sentence', () => {
    const out = text(render('hi', createElement(TipsTab, { data: tips })));
    expect(out).toMatch(DEVANAGARI);
    expect(out).toContain('बिक्री 14% घटी।');
    for (const english of ['Sales went', 'This week', 'Very sure', 'dishes were cancelled']) expect(out).not.toContain(english);
  });

  it('never tells the owner what they must do, and never says "because"', () => {
    expect(JSON.stringify(en.restaurantReports.tips)).not.toMatch(/\b(must|should|because)\b/i);
  });
});

describe('Jira GRW-760 — the kitchen’s cost tips', () => {
  const windows = { from: '2026-11-17', to: '2026-11-23', previousFrom: '2026-11-10', previousTo: '2026-11-16' };
  const page: RestaurantTipsPage = {
    bills: 140, minBills: 20, builtAt: '2026-11-23T21:40:00Z', stale: false, recipesShort: false,
    tips: [
      { rule: 'dish_cost_up', needs: 'cost', effect: 28_000, sure: 'fairly', bills: 140, windows,
        payload: { rule: 'dish_cost_up', name: 'Paneer Tikka', perPlate: 10_700, previousPerPlate: 8_300, qty: 142, extraMonthly: 340_800, ingredient: { name: 'Paneer', unit: 'kg', price: 39_000, previousPrice: 32_000 } } },
      { rule: 'food_wasted', needs: 'cost', effect: 620_000, sure: 'very', bills: 140, windows,
        payload: { rule: 'food_wasted', wastedMinor: 620_000, usedMinor: 9_000_000, pct: 6.9, material: 'Milk', reason: 'expired' } },
      { rule: 'count_short', needs: 'cost', effect: 156_000, sure: 'very', bills: 140, windows,
        payload: { rule: 'count_short', name: 'Chicken', unit: 'kg', diffQty: -4_000, expectedQty: 20_000, diffMinor: -156_000, pct: 20 } },
    ],
  };

  it('AC-01 — the dish, both costs, the ingredient that rose, and the estimate with its assumption', () => {
    const out = text(render('en', createElement(TipsTab, { data: page })));
    expect(out).toContain('Paneer Tikka costs more to make: ₹107 a plate, was ₹83.');
    expect(out).toContain('Paneer went from ₹320 to ₹390 a kg. About ₹3,408 more a month, if you sell as many.');
    expect(out).toContain('₹6,200 of food was thrown away this week. 7% of the food used. Most was Milk (expired).');
    expect(out).toContain('Chicken: you counted 4 kg less than expected. 20% short of 20 kg — ₹1,560.');
  });

  it('AC-03 — too few recipes: one line asking for them', () => {
    const out = text(render('en', createElement(TipsTab, { data: { ...page, tips: [], recipesShort: true } })));
    expect(out).toContain('Add recipes to more dishes to see food cost tips.');
  });

  it('in Hindi', () => {
    const out = text(render('hi', createElement(TipsTab, { data: page })));
    expect(out).toContain('किलो');
    expect(out).not.toMatch(/costs more|thrown away|you counted/);
  });

  it('never says variance or COGS', () => {
    expect(JSON.stringify(en.restaurantReports.tips)).not.toMatch(/variance|cogs/i);
  });
});

describe('the server page and the client component', () => {
  it('the page reads the tab list from a plain module — a value from a "use client" file is only a reference on the server', async () => {
    const { readFileSync } = await import('node:fs');
    const page = readFileSync(new URL('./page.tsx', import.meta.url), 'utf8');
    expect(page).toContain("import { RESTAURANT_TABS, type RestaurantTab } from './restaurant-tabs';");
    expect(page).toMatch(/import \{ RestaurantReports \} from '\.\/RestaurantReports';/);
    expect(readFileSync(new URL('./restaurant-tabs.ts', import.meta.url), 'utf8')).not.toMatch(/^\s*['"]use client['"]/m);
  });
});

describe('Jira GRW-761 — Customers', () => {
  const cust: RestaurantCustomersPage = {
    window,
    cameBack: { value: 68, previous: 52, changePct: 30.8 },
    newGuests: { value: 112, previous: 96, changePct: 16.7 },
    capturePct: 64,
    bills: 280,
    lowCapture: false,
    guestCount: 180,
    top: [
      { customerId: 'c1', name: 'Asha Verma', visits: 4, salesMinor: 182_000 },
      { customerId: 'c2', name: 'Bilal Khan', visits: 3, salesMinor: 96_000 },
    ],
  };

  it('AC-01 — came back is the big number; new guests and bills with a number beside it; the top guests', () => {
    const html = render('en', createElement(CustomersTab, { data: cust }));
    const out = text(html);
    expect(out).toContain('Guests who came back 68');
    expect(out).toContain('↑ 31% vs the days before');
    expect(out).toContain('New guests 112');
    expect(out).toContain('Bills with a number 64%');
    expect(out).toContain('Asha Verma 4 visits ₹1,820');
    expect(count(html, 'rr-small')).toBe(2);
  });

  it('AC-02 — no names for someone not allowed to see guests', () => {
    const out = text(render('en', createElement(CustomersTab, { data: { ...cust, top: cust.top.map((g) => ({ ...g, customerId: null, name: null, salesMinor: null })) } })));
    expect(out).not.toContain('Asha');
    expect(out).toContain('Guest 4 visits');
  });

  it('AC-03 — under 30% of bills with a number, the line asking for numbers replaces the figures', () => {
    const out = text(render('en', createElement(CustomersTab, { data: { ...cust, capturePct: 18, lowCapture: true } })));
    expect(out).toContain("Add the guest");
    expect(out).toContain('Only 18% of bills have a number.');
    expect(out).not.toContain('New guests');
  });

  it('in Hindi', () => {
    const out = text(render('hi', createElement(CustomersTab, { data: cust })));
    expect(out).toContain('दोबारा आए मेहमान 68');
    expect(out).not.toMatch(/came back|New guests/);
  });

  describe('owner, 2026-11-24 — habits: return rate by month, overdue regulars, the top fifth', () => {
    it('build all six #1 — months before the first new guest are left out', () => {
      const months = [
        { month: '2026-08', newGuests: 0, cameBack: 0, pct: null, partial: false },
        { month: '2026-09', newGuests: 0, cameBack: 0, pct: null, partial: false },
        { month: '2026-10', newGuests: 92, cameBack: 83, pct: 90, partial: false },
        { month: '2026-11', newGuests: 26, cameBack: 18, pct: 69, partial: true },
      ];
      const html = render('en', createElement(CustomersTab, { data: { ...cust, returnByMonth: months } }));
      expect(count(html, 'cr-bar-col')).toBe(2);
      expect(text(html)).toContain('9 in 10 new guests come back within 30 days Oct: 83 of 92 · Nov so far: 18 of 26');
    });
    it('build all six #6 — top guests: a rank and "Most visits in these dates"', () => {
      expect(text(render('en', createElement(CustomersTab, { data: cust })))).toContain('Top guests Most visits in these dates 1 AV Asha Verma 4 visits ₹1,820 2 BK Bilal Khan');
    });

    const habits = {
      ...cust,
      topShare: { guests: 22, pct: 61 },
      returnByMonth: [
        { month: '2026-08', newGuests: 6, cameBack: 3, pct: null, partial: false },
        { month: '2026-09', newGuests: 41, cameBack: 14, pct: 34, partial: false },
        { month: '2026-10', newGuests: 38, cameBack: 11, pct: 29, partial: true },
        { month: '2026-11', newGuests: 26, cameBack: 10, pct: 38, partial: true },
      ],
      overdue: {
        count: 7,
        rows: Array.from({ length: 7 }, (_, i) => ({ customerId: `g${i}`, name: i === 0 ? 'Priya Sharma' : `Guest ${i}`, phone: `+91 98100 0000${i}`, visits: 9 - i, usualGapDays: 6, lastSeenDaysAgo: 15 + i })),
      },
    };
    const html = render('en', createElement(CustomersTab, { data: habits }));
    const out = text(html);

    it('three small figures: new guests, bills with a number, the top fifth', () => {
      expect(out).toContain('Top 20% of guests bring 61% of sales');
      expect(count(html, 'rr-small')).toBe(3);
    });
    it('the chart: four months, a share over each, a dash under 10 new guests, the months still open marked', () => {
      // Owner, "build all six" #1: a month before any new guest is left out; August had 6, so it stays.
      expect(out).toContain('New guests who came back within 30 days By the month of their first visit');
      // The big figure is over the settled months that can be said: September alone, 14 of 41 → 3 in 10. Then each month.
      expect(out).toContain('3 in 10 new guests come back within 30 days Sept: 14 of 41 · Oct so far: 11 of 38 · Nov so far: 10 of 26');
      expect(out).toMatch(/– Aug.*34% Sep.*29% Oct\*.*38% Nov\*/);
      expect(out).toContain('new guests still have days left to come back.');
      expect(out).toContain('– Under 10 new guests: too few to say.');
    });
    it('overdue regulars: five, then See all; each with their habit and a WhatsApp chat link with the "misses you" line', () => {
      // Owner, 2026-11-26 — a "we miss you" message button under the heading.
      expect(out).toContain('Regulars who are overdue · 7 Away twice as long as they usually are Send a &#x27;we miss you&#x27; message');
      // Initials, the habit, how late — and a round WhatsApp button named for her.
      expect(out).toContain('PS Priya Sharma Usually every 6 days 15 days away');
      expect(html).toContain('aria-label="Message Priya Sharma on WhatsApp"');
      expect(count(html, 'rr-wa')).toBe(5);
      expect(out).toContain('See all 7');
      // Owner, 2026-11-26 — no name and no "Hi": the row sends the "misses you" line (no business in this render, so "us").
      expect(html).toContain(
        `href="https://wa.me/919810000000?text=${encodeURIComponent("It's been a little while since we saw you at us 😊 We'd love to welcome you back. Your usual order is waiting!").replace(/'/g, '&#x27;')}"`,
      );
    });
    it('someone who may not see guests: the count, no names, no numbers', () => {
      const staff = text(render('en', createElement(CustomersTab, { data: { ...habits, overdue: { count: 7, rows: [] } } })));
      expect(staff).toContain('7 regulars are overdue.');
      expect(staff).not.toContain('Priya');
    });
    // Owner, 2026-11-27 — points waiting to be used.
    const waiting = {
      count: 3,
      minRedeemPoints: 500,
      rows: [
        { customerId: 'p1', name: 'Asha Verma', phone: '+91 98200 00001', points: 900, worthMinor: 90_000, expiring: { points: 120, on: '2026-12-05' } },
        { customerId: 'p2', name: 'Bilal Khan', phone: '+91 98200 00002', points: 1500, worthMinor: 150_000, expiring: null },
        { customerId: 'p3', name: 'Gita Rao', phone: '+91 98200 00003', points: 1000, worthMinor: 100_000, expiring: null },
      ],
    };
    it('points waiting: the card, each guest worth and expiry, a reminder link with their numbers', () => {
      const html = render('en', createElement(CustomersTab, { data: { ...habits, pointsWaiting: waiting } }));
      const out = text(html);
      expect(out).toContain('Points waiting to be used · 3 Guests who can spend their points today Send a points reminder');
      expect(out).toContain('AV Asha Verma 900 points · worth ₹900 120 expiring 5 Dec');
      expect(out).toContain('BK Bilal Khan 1,500 points · worth ₹1,500');
      expect(html).toContain('aria-label="Remind Asha Verma about their points on WhatsApp"');
      expect(html).toContain(
        `href="https://wa.me/919820000001?text=${encodeURIComponent('You have 900 points at us, worth ₹900. Use them on your next visit 🎁 120 of them expire on 5 Dec.')}"`,
      );
    });
    it('points waiting: hidden when rewards are off; the count only for someone who may not see guests', () => {
      expect(text(render('en', createElement(CustomersTab, { data: { ...habits, pointsWaiting: null } })))).not.toContain('Points waiting');
      const staff = text(render('en', createElement(CustomersTab, { data: { ...habits, pointsWaiting: { ...waiting, rows: [] } } })));
      expect(staff).toContain('3 guests have points to spend.');
      expect(staff).not.toContain('900 points');
      expect(text(render('hi', createElement(CustomersTab, { data: { ...habits, pointsWaiting: waiting } })))).toContain('पॉइंट्स जो अभी इस्तेमाल हो सकते हैं');
    });
    // Owner, 2026-11-27 — fans of a dish who have not come back in 15 days.
    const fanList = {
      count: 3,
      awayDays: 15,
      minOrders: 3,
      dishes: [
        {
          key: 'bc',
          dish: 'Butter Chicken (Full)',
          fans: 2,
          rows: [
            { customerId: 'f1', name: 'Arjun Mehra', phone: '+91 98300 00001', orders: 4, lastSeenDaysAgo: 20 },
            { customerId: 'f2', name: 'Isha Khanna', phone: '+91 98300 00002', orders: 3, lastSeenDaysAgo: 15 },
          ],
        },
        { key: 'dm', dish: 'Dal Makhani', fans: 1, rows: [{ customerId: 'f3', name: 'Bina Arora', phone: '+91 98300 00003', orders: 3, lastSeenDaysAgo: 16 }] },
      ],
    };
    it('fans of a dish: a chip per dish, the first chosen, its fans with a message naming the dish (size dropped)', () => {
      const html = render('en', createElement(CustomersTab, { data: { ...habits, dishFans: fanList } }));
      const out = text(html);
      expect(out).toContain('Fans of a dish · 3 Ordered it 3+ times, not in for 15+ days. Pick a dish. Butter Chicken · 2 Dal Makhani · 1 Message Butter Chicken fans');
      expect(out).toContain('AM Arjun Mehra Ordered 4 times 20 days away');
      expect(out).not.toContain('Bina Arora');
      expect(html).toContain('role="radio" aria-checked="true" class="my-chip is-on">Butter Chicken · 2');
      expect(html).toContain('aria-label="Message Arjun Mehra about Butter Chicken on WhatsApp"');
      expect(html).toContain(
        `href="https://wa.me/919830000001?text=${encodeURIComponent('Craving Butter Chicken? Your favourite is waiting at us. Come in or order this week 🍽️')}"`,
      );
    });
    it('fans of a dish: none, no card; the counts only for someone who may not see guests; Hindi', () => {
      expect(text(render('en', createElement(CustomersTab, { data: { ...habits, dishFans: { ...fanList, count: 0, dishes: [] } } })))).not.toContain('Fans of a dish');
      const hidden = { ...fanList, dishes: fanList.dishes.map((d) => ({ ...d, rows: [] })) };
      const staff = text(render('en', createElement(CustomersTab, { data: { ...habits, dishFans: hidden } })));
      expect(staff).toContain('Fans of a dish · 3');
      expect(staff).toContain('Butter Chicken · 2');
      expect(staff).not.toContain('Arjun');
      expect(text(render('hi', createElement(CustomersTab, { data: { ...habits, dishFans: fanList } })))).toContain('किसी डिश के शौक़ीन');
    });
    it('Hindi', () => {
      const hi = text(render('hi', createElement(CustomersTab, { data: habits })));
      expect(hi).toContain('नए मेहमान जो 30 दिन में फिर आए');
      expect(hi).toContain('नियमित मेहमान जो देर से आ रहे हैं');
    });
  });

  it('never says retention, cohort or CLV', () => {
    expect(JSON.stringify(en.restaurantReports.customers)).not.toMatch(/retention|cohort|\bclv\b/i);
  });
});

describe('QA 2026-11-24', () => {
  const source = readFileSync(new URL('./RestaurantReports.tsx', import.meta.url), 'utf8');
  it('#7 — the cache key carries the branches this person sees, so two businesses never share an entry', () => {
    expect(source).toMatch(/const who = `[^`]*branches\.map\(\(b\) => b\.id\)/);
  });
  it('#2 — a dish from a whole order cancelled says so where a reason would be', () => {
    expect(source).toContain("r.wholeOrder ? t('items.wholeOrder') : r.reason");
  });
});

/** Owner, 2026-11-26 — "move the guest to the third tab instead of at the second last". */
describe('the restaurant Reports tab order', () => {
  it('is Overview · Sales · Guests · Items · Inventory · Delivery apps · Tips', async () => {
    const { RESTAURANT_TABS } = await import('./restaurant-tabs');
    // Jira GRW-789 — Expenses last, in every kind of business. Jira GRW-794 — Delivery apps after Inventory.
    expect([...RESTAURANT_TABS]).toEqual(['overview', 'sales', 'customers', 'items', 'inventory', 'delivery', 'tips', 'expenses']);
  });

  it('Jira GRW-794 — Delivery apps is offered only to a business that takes Swiggy or Zomato orders', () => {
    const src = readFileSync(new URL('./RestaurantReports.tsx', import.meta.url), 'utf8');
    expect(src).toContain("(k !== 'delivery' || takesDelivery)");
    expect(src).toContain('const takesDelivery = (areas.deliveryApps ?? []).length > 0;');
  });
});

describe('Develop QA 2026-11-28 (run 2) — every list on Reports is a named landmark', () => {
  const src = (f: string) => readFileSync(new URL(`./${f}`, import.meta.url), 'utf8');
  it('the top dishes, top services and top people lists are sections named by their title, never a bare div', () => {
    for (const f of ['RestaurantReports.tsx', 'SalonReports.tsx']) {
      expect(src(f), f).not.toMatch(/<div className="rr-topdishes">/);
    }
    expect(src('RestaurantReports.tsx')).toMatch(/<section className="rr-topdishes" aria-label=\{t\('top'\)\}>/);
    expect(src('SalonReports.tsx')).toMatch(/<section className="rr-topdishes" aria-label=\{t\('team\.top'\)\}>/);
  });
  it('a message sheet never cuts the product name its message will say: the meta line wraps', () => {
    const css = readFileSync(new URL('../styles/93-what-to-do.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\.my-people \.td-person-meta \{ white-space: normal; overflow: visible; text-overflow: clip; overflow-wrap: break-word; \}/);
  });
});

describe('Develop QA 2026-11-28 (run 2) — the Menu’s four tabs on a 344px phone', () => {
  it('four tabs sit two by two at 420px and under, none past the edge', () => {
    const css = readFileSync(new URL('../styles/99-menu-manager.css', import.meta.url), 'utf8');
    const narrow = css.slice(css.indexOf('@media (max-width: 420px)'));
    expect(narrow).toMatch(/\.prd-page > \.mnu-tabs:has\(> \.mnu-tab:nth-child\(4\)\) \{\s*display: grid;\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
  });
});

describe('Owner, 2026-11-28 — "too much noise": a shop’s reports say each thing once', () => {
  const read = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');
  it('Summary: the ideas are one closed row, and one channel at 100% is not a breakdown', () => {
    const summary = read('./CounterReport.tsx');
    expect(summary).toContain('<details className="cr-card cr-playbook">');
    expect(summary).not.toContain('<section className="cr-card cr-playbook"');
    expect(summary).toContain('{strategy.byChannel.length > 1 ? (');
  });
  it('Stock report: the worth, and a second tile only when something needs the owner', () => {
    const stock = read('../stock/report/StockReportClient.tsx');
    expect(stock).not.toContain("t('kpiUnitsLabel')");
    expect(stock).not.toContain("t('allCosted')");
    expect(stock).toMatch(/\{hasGaps \? \(\s*<div className="srp-kpi-card is-warn">/);
  });
  it('Sales by channel: opens on 7 days, starts at the first week that sold, whole rupees an order', () => {
    const ch = read('../stock/channels/ChannelsClient.tsx');
    expect(ch).toContain("useState<SellersRange>('last_7_days')");
    expect(ch).toContain('const first = allTotals.findIndex((v) => v !== 0);');
    expect(ch).toContain('Math.round(Number(row.averageMinor) / 100) * 100');
  });
  it('Reorder list: a number from the last 30 days says so, in both languages', () => {
    const order = read('../stock/order/OrderClient.tsx');
    expect(order).toContain("r.basis === 'recent'");
    expect(order).toContain("t('fromRecent')");
    expect(en.products.reorder.recentBasis).toBe('Sold {sold} in the last 30 days · {stock} on the shelf');
    expect(hi.products.reorder.recentBasis).toMatch(/[ऀ-ॿ]/);
  });
});
