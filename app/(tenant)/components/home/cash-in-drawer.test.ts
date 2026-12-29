import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { homeCopy } from '../../lib/home-copy';
import { CashDrawerCard } from './CashDrawer';

/**
 * Owner, 2026-11-06 — "add the cash in drawer line".
 *
 * "How they paid" splits the day's takings and cannot say a cash bill was refunded by UPI. The API now answers the
 * other question — the cash taken today, less the cash handed back — and Home and the day sheet say it. Source-
 * reading, like the other client-component tests here: there is no DOM in this suite.
 */
const dir = (f: string) => readFileSync(resolve(__dirname, f), 'utf8');
const drawer = dir('CashDrawer.tsx');
const shop = dir('ShopHome.tsx');
const day = dir('ShopDayBody.tsx');
const copy = dir('../../lib/home-copy.ts');
const types = dir('../../lib/home-types.ts');

describe('the figure', () => {
  it('is drawn only when cash moved, and never as ₹0 on a quiet day', () => {
    // D23 (Jira GRW-780 fix pass) — and cash paid to a supplier today counts as cash moving.
    expect(drawer).toMatch(/const moving = \(d: CashDrawerFigure \| undefined\): d is CashDrawerFigure => d !== undefined && \(d\.takenMinor > 0 \|\| d\.refundedMinor > 0 \|\| \(d\.paidOutMinor \?\? 0\) > 0\);/);
    expect(drawer.match(/if \(!moving\(cashDrawer\)\) return null;/g)).toHaveLength(2);
  });

  it('shows what came in, what was handed back as a minus, and what is left', () => {
    expect(drawer).toMatch(/t\.cashTaken/);
    // Retail QA 2026-12-29 — one minus sign: the card said "−₹895" handed back and "-₹895" left, two signs in one list.
    for (const lang of ['en', 'hi'] as const) {
      const out = renderToStaticMarkup(createElement(CashDrawerCard, { t: homeCopy(lang, {}), cashDrawer: { takenMinor: 0, refundedMinor: 89_488, paidOutMinor: 50_000, inDrawerMinor: -139_488 } }));
      expect([...out.matchAll(/[-−]₹[\d,]+/g)].map((m) => m[0])).toEqual(['-₹895', '-₹500', '-₹1,395']);
    }
    expect(drawer).toMatch(/rupees\(cashDrawer\.inDrawerMinor\)/);
  });

  it('is off Home on both phone and desktop — the day sheet carries it', () => {
    // Owner, 2026-11-13 — the kitchen only: a shop with a counted shelf does not get the line on Home.
    // Owner, 2026-11-14 (Emerald v2) — off the phone Home too; the day sheet (below) is where it lives now.
    expect(shop).not.toMatch(/<CashDrawerLine/);
    // Owner, 2026-11-14 (Emerald v2) — "remove Cash in drawer": the desktop money tile no longer carries it.
    expect(shop).not.toMatch(/rst-kpi-drawer/);
    // The phone's range view carries it for TODAY only — never for a week or a month.
    expect(shop).toMatch(/cashDrawer: phonePeriod === 'today' \? data\?\.today\.cashDrawer : undefined,/);
    expect(shop).toMatch(/cashDrawer: data\.today\.cashDrawer,/);
  });

  it('is on the day sheet, after what was given away', () => {
    expect(day.indexOf('<CashDrawerCard')).toBeGreaterThan(day.indexOf('<GivenAwayCard'));
  });

  it('is optional on the types, so an older API reads as nothing', () => {
    expect(types).toMatch(/cashDrawer\?: CashDrawerFigure;/);
  });
});

describe('the words', () => {
  it('exist in English and Hindi, in plain terms', () => {
    for (const key of ['cashInDrawer', 'cashInDrawerSub', 'cashTaken', 'cashHandedBack', 'cashLeft']) {
      expect(copy, key).toMatch(new RegExp(`${key}: S\\('[^']+', '[^']+'\\)`));
    }
    expect(copy).toContain("cashInDrawer: S('Cash in drawer'");
  });
});
