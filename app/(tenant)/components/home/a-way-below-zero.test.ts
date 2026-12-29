import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { PaymentModeSlice } from '../../lib/api';
import { homeCopy } from '../../lib/home-copy';
import { PaymentBar, PaymentLine, planPaymentLine } from './MoneyHero';
import { rupees as reportRupees } from '../../reports/RestaurantReports';
import { PayGaugeCard, paySlicesOf, rupees } from './parts';

/**
 * Retail QA 2026-12-29 — a UPI bill of ₹894.88 given back whole in cash is ₹894.88 UPI in and ₹894.88 cash out. The API says
 * both now, the cash below zero when no other cash came in, and every place that names the ways must say it: a dropped minus
 * leaves a list that adds up to more than the sales, and a share over the net read "UPI 145%, Cash -45%".
 */
const way = (mode: string, revenueMinor: number) => ({ mode, revenueMinor }) as PaymentModeSlice;
/** ₹2,000 kept by UPI, and the ₹894.88 UPI bill given back in cash: ₹2,000 billed. */
const KEPT = [way('upi', 289_488), way('cash', -89_488)];
/** The day whose only bill came back: ₹0 billed. */
const ZERO = [way('upi', 89_488), way('cash', -89_488)];
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const source = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');

it('₹149.50 in by UPI and out in cash reads the same rupees both ways', () => {
  expect(rupees(-14_950)).toBe(`-${rupees(14_950)}`);
  expect(rupees(-30)).toBe(rupees(0));
  // Reports › Sales and the money pages, with their own formatter.
  expect(reportRupees(-14_950, 'en')).toBe(rupees(-14_950));
  expect(reportRupees(14_950, 'en')).toBe(rupees(14_950));
});

describe.each(['en', 'hi'] as const)('a way of paying below zero (%s)', (lang) => {
  const t = homeCopy(lang, {});
  const upi = t.payment.upi!;
  const cash = t.payment.cash!;
  const gauge = (slices: PaymentModeSlice[], empty?: string) =>
    renderToStaticMarkup(createElement(PayGaugeCard, { title: 'T', slices: paySlicesOf(slices), nameOf: (m: string) => t.payment[m as 'upi'] ?? m, money: rupees, empty }));
  const bar = (slices: PaymentModeSlice[], total: number) => renderToStaticMarkup(createElement(PaymentBar, { t, slices, total, variant: 'list' }));
  const line = (slices: PaymentModeSlice[], total: number, appsMinor?: number) =>
    renderToStaticMarkup(createElement(PaymentLine, { t, slices, total, appsMinor, onMore: () => undefined }));

  it('the gauge: one arc, for the money that came in; the legend names both', () => {
    const html = gauge(KEPT);
    expect(html.match(/rst-gauge-arc/g)).toHaveLength(1);
    expect(html).toContain('<strong>100%</strong>');
    expect(text(html)).toContain(`${upi} ${rupees(289_488)} ${cash} ${rupees(-89_488)}`);
  });

  it('the gauge with money given back and none taken: no arc and no share, the legend still says it', () => {
    const html = gauge([way('cash', -89_488)], t.noMoneyYet);
    expect(html).not.toMatch(/rst-gauge-arc|<strong>/);
    expect(text(html)).toContain(t.noMoneyYet);
    expect(text(html)).toContain(`${cash} ${rupees(-89_488)}`);
  });

  it('the list: no share over 100, and no share and no bar for the way below zero', () => {
    const html = bar([way('upi', 200_000), way('card', 100_000), way('cash', -89_488)], 210_512);
    expect(html.match(/\d+%<\/span>/g)).toEqual(['67%</span>', '33%</span>']);
    expect(html.match(/width:/g)).toHaveLength(2);
    expect(html).not.toMatch(/-\d+(\.\d+)?%/);
    expect(text(html)).toContain(`${cash} ${rupees(-89_488)}`);
  });

  it('a day that came to ₹0 names both ways, on the list and on the phone’s line', () => {
    for (const html of [bar(ZERO, 0), line(ZERO, 0)]) {
      expect(text(html)).toContain(`${upi} ${rupees(89_488)}`);
      expect(text(html)).toContain(`${cash} ${rupees(-89_488)}`);
      expect(html).not.toContain(t.noMoneyYet);
    }
  });

  it('no way at all still reads as no money, and what was right before does not move', () => {
    expect(text(bar([], 0))).toBe(t.noMoneyYet);
    expect(text(line([], 0))).toBe(t.noMoneyYet);
    expect(text(line([], 0, 5_000))).toBe(t.noMoneyYet);
    // ₹1,000 counter cash on a ₹4,000 day, the rest from the delivery apps: its share is of the day.
    expect(bar([way('cash', 100_000)], 400_000)).toContain('25%</span>');
  });
});

it('money given back alone is not "All cash"', () => {
  expect(planPaymentLine([way('cash', -100)]).only).toBe(false);
});

it('shares add to 100 over the ways that took money', () => {
  expect(paySlicesOf([way('cash', -500), way('card', 100), way('upi', 200)])).toEqual([
    { mode: 'upi', minor: 200, pct: 67, start: 0 },
    { mode: 'card', minor: 100, pct: 33, start: 67 },
    { mode: 'cash', minor: -500, pct: 0, start: 100 },
  ]);
});

it('the laptop cards and the Orders tile hide the ways only when there is none, never because sales are ₹0', () => {
  expect(source('ShopHome.tsx')).toContain('{cardDay?.ready && anyWay(cardDay.modes) ? (');
  expect(source('ShopHome.tsx')).toContain('{cardDay.orders > 0 && cardDay.minor > 0 ? (');
  expect(source('OwnerHome.tsx')).toContain('{data && anyWay(data.money.byPaymentMode) ? (');
  expect(source('../../orders/OrdersDeskTiles.tsx')).toContain('.filter((m) => m.revenueMinor !== 0)');
});

// Review, 2026-12-29 — sorted by size, the minus is always last: with four ways it was always the one behind "+1".
it('the phone’s one line keeps the way below zero on the screen, and "+1" hides the smallest that came in', () => {
  const plan = planPaymentLine([way('other', 30_000), way('cash', -89_500), way('upi', 200_000), way('card', 50_000)]);
  expect(plan.shown.map((s) => s.mode)).toEqual(['upi', 'card', 'cash']);
  expect(plan.more).toBe(1);
});

it('"Other" as a way of paying is one word in Hindi, on Home and in every report', () => {
  const found: string[] = [];
  const walk = (en: unknown, hi: unknown, path: string) => {
    if (en === 'Other' && /(^|\.)(pay|modes?|refundModes)\.other$|modeOther$|^payFlow\.other$/.test(path)) found.push(`${path}: ${String(hi)}`);
    else if (en && typeof en === 'object') for (const [k, v] of Object.entries(en)) walk(v, (hi as Record<string, unknown>)?.[k], path ? `${path}.${k}` : k);
  };
  walk(JSON.parse(source('../../../../messages/en.json')), JSON.parse(source('../../../../messages/hi.json')), '');
  expect(found.length).toBeGreaterThan(8);
  expect(found.filter((f) => !f.endsWith(`: ${homeCopy('hi', {}).payment.other}`))).toEqual([]);
});
