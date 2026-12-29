'use client';

import { createContext, type ReactNode, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import AppLink from '../../shared/AppLink';
import { api } from '../lib/api';
import type {
  FoodCostReportPage,
  RestaurantCancelledPage,
  RestaurantCompared,
  RestaurantCustomersPage,
  RestaurantDishFans,
  RestaurantPointsWaiting,
  RestaurantFreshness,
  RestaurantDish,
  RestaurantItemsPage,
  RestaurantOverviewPage,
  RestaurantSalesPage,
  RestaurantTipsPage,
  TipCard,
} from '../lib/api-types';
import { reasonWords } from '../lib/built-in-words';
import { formatMoney, intlLocale, toWholeRupees } from '../lib/format';
import { IconChevronRight, IconClock, IconCutlery, IconLightbulb, IconStar, IconWhatsApp } from '../components/icons';
import { whatsappHref } from '../lib/receipt-text';
import { Avatar } from '../components/home/parts';
import { useBranch } from '../components/BranchProvider';
import { useAreas, useMayOpen, useSession } from '../components/SessionProvider';
import { ReportDates } from './ReportDates';
import { RESTAURANT_TABS, type RestaurantTab } from './restaurant-tabs';
import { ExpensesReport } from './money/ExpensesReport';
import { DeliveryPayoutReport } from './DeliveryPayoutReport';
import { useExpensesSpent } from './money/useExpensesTotal';
import { MissYouSheet } from './MissYouSheet';
import { GrowthLists } from './GrowthLists';
import { missYouIn } from './miss-you';
import { PointsSheet } from './PointsSheet';
import { GuestMessageSheet, sheetLabels } from './GuestMessageSheet';
import { dishFansTemplate, fanDish } from './dish-fans';
import { pointsFor, pointsNumber, pointsTemplate, rupees as pointsRupees, shortDay } from './points-reminder';
import { useMessaged } from './messaged';
import { type CustomerWords, useCustomersWords, useFansWords, usePointsWords } from './customer-words';
import { fetchOnce, freshFor, isFresh, peek } from './report-cache';
import { type ChangedEnd, clampReportRange, defaultReportRange, todayInZone } from '../lib/report-dates';
import { nameOrNumber } from '../lib/name-or-number';

export type { RestaurantTab };

/**
 * Jira GRW-758 — the restaurant's Reports, in simple tabs: Overview · Sales · Items · Inventory.
 *
 * Owner rule, 2026-11-24 — "very clean and precise, not too much noise", in easy English:
 *   - each tab is ONE big number, at most three small figures, one chart and lists of five — except Overview (owner,
 *     2026-12-27): orders, total revenue, average, cost, expenses and profit after expenses, so the sum reads on screen
 *     ("Total revenue" repeats the big Sales number on purpose);
 *   - each fact appears once across the tabs;
 *   - a row or figure that is zero or empty is left out, not drawn as "₹0";
 *   - under a figure, one line only ("↑ 8% vs the days before"); no sentences, no advice (advice is the Tips tab's);
 *   - exact rupees, Indian commas, whole-number percentages.
 * The API sends figures only; every word is written here, in English or Hindi.
 */


type Money = (minor: number | null) => string;

/** Blind QA 2026-12-27 — to the rupee, as `rupees` shows it, so figures worked out from shown figures add up on screen (never -0). */
const toRupee = toWholeRupees;

/** Owner rule — exact rupees, Indian commas, no paise: every amount on these tabs, the same rounding everywhere. */
export const rupees = (minor: number | null, locale: string) => formatMoney(minor === null ? null : toWholeRupees(minor), 'INR', locale);

/** The ways of paying and of eating the screen has words for; anything else is shown as the API names it. */
const MODE_WORDS = { cash: 'mode.cash', upi: 'mode.upi', card: 'mode.card', other: 'mode.other', not_recorded: 'mode.not_recorded' } as const;
const TYPE_WORDS = { dine_in: 'type.dine_in', takeaway: 'type.takeaway', delivery: 'type.delivery', counter: 'type.counter' } as const;
/** Owner, 2026-11-24 — a delivery app is a source of its own in "Where sales came from". */
/** A list shows five rows; "See all" opens the rest (owner rule, 2026-11-24). */
const LIST_SHOWN = 5;

/**
 * Owner, 2026-11-28 — "implement the reports like the restaurant's": a retail shop reads the same Overview, Sales and Items
 * tabs (ShopReports.tsx), in its own words — orders not bills, items not plates, products not dishes. The tab parts read
 * their words from whichever group this says; the restaurant's screen never sets it.
 */
export type ReportWords = 'restaurantReports' | 'shopReports';
export const ReportWordsContext = createContext<ReportWords>('restaurantReports');
const useReportT = () => useTranslations(useContext(ReportWordsContext) as 'restaurantReports');
const SOURCE_WORDS = { swiggy: 'source.swiggy', zomato: 'source.zomato', other: 'source.other' } as const;

/** One line under a figure: up, down, the same — or nothing when there is nothing to compare with. */
type DeltaWords = (key: 'delta.up' | 'delta.down' | 'delta.same', values?: { pct: number }) => string;
type FreshWords = (key: 'freshness', values: { when: string }) => string;

export function Delta({ c, t }: { c: RestaurantCompared; t: DeltaWords }) {
  if (c.changePct === null) return null;
  const pct = Math.round(Math.abs(c.changePct));
  if (pct === 0) return <p className="rr-delta">{t('delta.same')}</p>;
  const up = c.changePct > 0;
  return <p className={`rr-delta ${up ? 'is-up' : 'is-down'}`}>{t(up ? 'delta.up' : 'delta.down', { pct })}</p>;
}

/**
 * A bar for each point, its amount on top. More than 8 points: only the best one (and today) carries its amount.
 * Owner rule — exact to the rupee: a laptop shows the exact amount; only a phone, where seven "₹35,085" do not fit,
 * shortens it to "₹35k" (CSS picks one of the two). Today, still under way, is drawn as an outline and named "Today".
 */
/** The top of the scale: the best day rounded up to a round step (1, 2, 2.5 or 5 × a power of ten) times four. */
export function scale(peak: number, lines = 4): { top: number; step: number } {
  if (peak <= 0) return { top: 0, step: 0 };
  const raw = peak / lines;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((x) => x >= raw)!;
  return { top: step * lines, step };
}

/** "₹40k", "₹2.5k", "₹1.5L", "₹800" — an axis line's name; the exact amount is on the bar. */
export function axisAmount(minor: number, money: Money): string {
  const rupee = minor / 100;
  const trim = (n: number) => String(Math.round(n * 10) / 10);
  if (rupee >= 100_000) return `₹${trim(rupee / 100_000)}L`;
  if (rupee >= 1_000) return `₹${trim(rupee / 1_000)}k`;
  return money(minor);
}

/**
 * Owner, 2026-12-27 — the scale of a chart with days below ₹0 (Profit after expenses on a day rent was paid): one round
 * step (as `scale`) that, counted up from ₹0 and down from it, covers the best day and the worst. `up` and `down` are how
 * many steps lie above and below the ₹0 line; there is always at least one below.
 */
export function signedScale(max: number, min: number): { step: number; up: number; down: number } {
  const hi = Math.max(0, max);
  const lo = Math.max(0, -min);
  const { step } = scale(hi + lo);
  if (step === 0) return { step: 0, up: 0, down: 0 };
  return { step, up: Math.ceil(hi / step), down: Math.max(1, Math.ceil(lo / step)) };
}

/**
 * Owner, 2026-12-28 — the two amounts on the day chart (the best day's and today's). Each is wider than its column, so on a
 * 412px phone the best day (Sun 27) and today (Mon 28) side by side drew one on top of the other, and the last column's ran
 * past the card. With today on the chart there are always two lines for the amounts (on Sales and Profit alike, so the
 * switch never makes the chart jump), and today's goes on the upper one whenever it is not the best day: the two can never
 * meet, at any text size, any number of days, any distance apart.
 */
export function raisedToday(best: number, today: number): boolean {
  return best >= 0 && today >= 0 && best !== today;
}

/**
 * How far to slide an amount, centred on its bar, so it stays inside the chart: 0 when it fits, else just enough to bring
 * its overhanging side back to the chart's edge (a label wider than the chart keeps its start inside).
 */
export function insideShift(label: { left: number; right: number }, chart: { left: number; right: number }): number {
  if (label.left < chart.left) return chart.left - label.left;
  if (label.right > chart.right) return Math.max(chart.right - label.right, chart.left - label.left);
  return 0;
}

/**
 * Keeps each drawn amount inside the chart's bars, measured, so it holds at every width and text size; centred where it
 * fits. The bars' area runs from the first day's column to the last day's: not over the scale on the left (re-review
 * 2026-12-28 — a best first day's "₹9,999" hung over the scale's top amount on 31 days at 344px).
 */
export function keepInside(ul: Pick<HTMLElement, 'querySelectorAll'>): void {
  const cols = [...ul.querySelectorAll<HTMLElement>('.cr-bar-col:not(.rr-ycol)')];
  if (cols.length === 0) return;
  const plot = { left: cols[0]!.getBoundingClientRect().left, right: cols[cols.length - 1]!.getBoundingClientRect().right };
  for (const el of ul.querySelectorAll<HTMLElement>('.cr-bar-top > span')) {
    el.style.transform = '';
    const r = el.getBoundingClientRect();
    if (r.width === 0) continue;
    const dx = insideShift(r, plot);
    if (dx !== 0) el.style.transform = `translateX(${dx}px)`;
  }
}

/**
 * Printing: `beforeprint` comes while the page still has the screen's layout, so a fit then would only put the screen's
 * slides back. Each amount prints centred on its bar instead; `afterprint` fits them to the screen again.
 */
export function clearShifts(ul: Pick<HTMLElement, 'querySelectorAll'>): void {
  for (const el of ul.querySelectorAll<HTMLElement>('.cr-bar-top > span')) el.style.transform = '';
}

/**
 * A column's drawn name, measured: its box with the month ("28 Nov"); for a name that can drop its month ("28"), that
 * box too (`short`); and the month it falls in (`month`, "2026-11").
 */
export type TickBox = { left: number; right: number; short?: { left: number; right: number }; month?: string };

/**
 * Code review, 2026-12-28 — which shown names drop their month: never the first shown, and only one in the same month as
 * the name shown before it. "28 · 30 · 2 · Today" lost November and read "30 → 2" as one month; now "28 Nov · 30 · 2 Dec ·
 * Today". `shown` in order, left to right.
 */
export function shortForms(boxes: ReadonlyArray<TickBox | null>, shown: readonly number[]): boolean[] {
  const out = boxes.map(() => false);
  let before: string | undefined | null = null;
  for (const i of shown) {
    const b = boxes[i]!;
    if (before !== null && b.short && b.month !== undefined && b.month === before) out[i] = true;
    before = b.month;
  }
  return out;
}

/**
 * Blind QA, 2026-12-28 — the day chart's dates under the bars ran into each other on a long range: on This month at 344px
 * the week name before today ("21 Dec", centred on its bar) and "Today" (pushed to the card's edge) were drawn on top of
 * each other ("21 DeToday"), and more so at 150% text and in Hindi. A date is wider than a day's column, so which ones fit
 * is measured, not guessed.
 *
 * Every day is named, and the names shown are evenly spaced: every k-th name counted back from the last (today), k the
 * smallest step (1, 2, 3…) at which the names left are apart (`gap`), each in the form it is drawn in (`shortForms`). For
 * each step, a name at either end that would leave the bars' area (over the scale, past the card) is dropped, and so is
 * the first day when it touches the name after it (code review: not the whole step). The first day is added off the step
 * when it clears the name after it. `keep` (today) is always kept. `boxes` is each column's name (null where it has none),
 * `plot` the bars' area. Returns which to show.
 */
export function pickTicks(boxes: ReadonlyArray<TickBox | null>, gap: number, plot: { left: number; right: number }, keep: readonly number[] = []): boolean[] {
  const named = boxes.flatMap((b, i) => (b ? [i] : []));
  const shown = boxes.map(() => false);
  if (named.length === 0) return shown;
  const box = (i: number) => boxes[i]!;
  const inside = (i: number) => box(i).left >= plot.left - 0.5 && box(i).right <= plot.right + 0.5;
  /** Each name of `pick` as it would be drawn among them (with or without its month). */
  const drawn = (pick: readonly number[]) => {
    const short = shortForms(boxes, pick);
    return (i: number) => (short[i] ? box(i).short! : box(i));
  };
  const apart = (pick: readonly number[]) => {
    const b = drawn(pick);
    return pick.every((i, n) => n === 0 || b(pick[n - 1]!).right + gap <= b(i).left);
  };
  const last = named.length - 1;
  const first = named[0]!;
  const forced = [...new Set([named[last]!, ...keep.filter((i) => boxes[i])])];
  for (let step = 1; step <= named.length; step++) {
    let pick = [...new Set([...named.filter((_, n) => (last - n) % step === 0), ...forced])].sort((a, b) => a - b);
    const ends = () => {
      while (pick.length > 1 && !forced.includes(pick[0]!) && !inside(pick[0]!)) pick.shift();
      while (pick.length > 1 && !forced.includes(pick[pick.length - 1]!) && !inside(pick[pick.length - 1]!)) pick.pop();
    };
    ends();
    if (pick[0] === first && !forced.includes(first) && pick.length > 1 && !apart(pick.slice(0, 2))) {
      pick.shift();
      ends();
    }
    if (!apart(pick)) continue;
    if (!pick.includes(first) && inside(first) && apart([first, ...pick])) pick = [first, ...pick];
    for (const i of pick) shown[i] = true;
    return shown;
  }
  for (const i of forced) shown[i] = true;
  return shown;
}

/**
 * Shows only the dates `pickTicks` keeps, measured as drawn (each centred on its bar; the first and last grow inward only when
 * wider than their column), with and without the month where a name can drop it. The rest are hidden from sight and take no
 * room (so a hidden name never reaches past the card); the list items keep every day's full date for a screen reader.
 * `gap` is in px (a quarter of the root text size). Marks the chart fitted: until then only the first and last date show
 * (the page as the server drew it, before the script runs).
 */
export function thinTicks(ul: Pick<HTMLElement, 'querySelectorAll'>, gap: number): 'measured' | 'unseen' | 'none' {
  const cols = [...ul.querySelectorAll<HTMLElement>('.cr-bar-col:not(.rr-ycol)')];
  if (cols.length === 0) return 'none';
  const names = cols.map((c) => c.querySelector<HTMLElement>('.rr-tick'));
  const fitted = (ul as Partial<HTMLElement>).classList;
  // Every name drawn in full while measuring (the first fit lifts the server page's first-and-last-only).
  fitted?.add('is-fitted');
  for (const n of names) n?.classList.remove('is-thinned', 'is-short');
  const plot = { left: cols[0]!.getBoundingClientRect().left, right: cols[cols.length - 1]!.getBoundingClientRect().right };
  const edges = (r: { left: number; right: number }) => ({ left: r.left, right: r.right });
  const boxes: Array<TickBox | null> = names.map((n) => {
    const r = n?.getBoundingClientRect();
    if (!n || !r || r.width === 0) return null;
    const b: TickBox = { ...edges(r), month: n.dataset?.month };
    if (n.querySelector?.('.rr-short')) {
      n.classList.add('is-short');
      b.short = edges(n.getBoundingClientRect());
      n.classList.remove('is-short');
    }
    return b;
  });
  // Every date 0 wide: the chart is not laid out yet (drawn hidden, in a closed tab). Nothing is hidden; measure again later.
  if (names.some(Boolean) && boxes.every((b) => b === null)) {
    fitted?.remove('is-fitted');
    return 'unseen';
  }
  const today = cols.findIndex((c) => c.classList.contains('is-today'));
  const shown = pickTicks(boxes, gap, plot, today >= 0 ? [today] : []);
  const short = shortForms(boxes, shown.flatMap((on, i) => (on ? [i] : [])));
  names.forEach((n, i) => {
    if (!n || !boxes[i]) return;
    if (!shown[i]) n.classList.add('is-thinned');
    else if (short[i]) n.classList.add('is-short');
  });
  return names.some(Boolean) ? 'measured' : 'none';
}

/**
 * Printing: the paper is laid out later, at its own width, so the screen's choice may not fit it. Only the first date and
 * the last (or today) print; `afterprint` measures for the screen again.
 */
export function printTicks(ul: Pick<HTMLElement, 'querySelectorAll'>): void {
  const names = [...ul.querySelectorAll<HTMLElement>('.cr-bar-col:not(.rr-ycol) .rr-tick')];
  names.forEach((n, i) => {
    n.classList.remove('is-short');
    n.classList.toggle('is-thinned', i !== 0 && i !== names.length - 1 && !n.closest('.is-today'));
  });
  (ul as Partial<HTMLElement>).classList?.add('is-fitted');
}

/**
 * Code review, 2026-12-28 — what fits a chart, and when. `fit` slides the amounts inside (`keepInside`) and picks the dates
 * (`thinTicks`). While the page prints (`state.printing`, from `beforeprint` until `afterprint`, or the print media itself)
 * it gives the paper's choice instead: amounts centred (`clearShifts`), the first and last date only (`printTicks`) — also
 * for dates React adds while printing, and for a chart that mounts then. A chart measured before it is laid out (every
 * date 0 wide: drawn hidden) asks `later` to measure again, at most `retries` times in a row. Once `alive` says no (the
 * chart's effect was cleaned up), a late call does nothing.
 */
export function chartFitter(
  ul: Pick<HTMLElement, 'querySelectorAll'>,
  state: { printing: boolean },
  opts: { gap: () => number; later: (again: () => void) => void; retries?: number; alive?: () => boolean; printMedia?: () => boolean },
): { fit: () => void; beforePrint: () => void; afterPrint: () => void } {
  let tries = 0;
  const paper = () => {
    clearShifts(ul);
    printTicks(ul);
  };
  const fit = () => {
    if (opts.alive && !opts.alive()) return;
    if (state.printing || opts.printMedia?.()) return paper();
    keepInside(ul);
    const saw = thinTicks(ul, opts.gap());
    if (saw !== 'unseen') tries = 0;
    else if (tries < (opts.retries ?? 40)) {
      tries++;
      opts.later(fit);
    }
  };
  return {
    fit,
    beforePrint: () => {
      state.printing = true;
      paper();
    },
    afterPrint: () => {
      state.printing = false;
      fit();
    },
  };
}

/** Page-wide: is the page printing? Set by `beforeprint` / `afterprint` (`watchPrinting`), read by every chart. */
export const pagePrint = { printing: false };
let printWatched = false;

/** Listens once for the page's `beforeprint` / `afterprint`, so a chart that mounts while printing prints too. */
export function watchPrinting(win: Pick<Window, 'addEventListener'> | undefined = typeof window === 'undefined' ? undefined : window): void {
  if (printWatched || !win) return;
  printWatched = true;
  win.addEventListener('beforeprint', () => (pagePrint.printing = true));
  win.addEventListener('afterprint', () => (pagePrint.printing = false));
}

/** What `watchChart` needs from the browser — the real one in the chart, a stand-in in a test. */
export type ChartEnv = {
  ResizeObserver: { new (cb: () => void): { observe: (el: Element) => void; disconnect: () => void } } | null;
  IntersectionObserver: { new (cb: (seen: Array<{ isIntersecting: boolean }>) => void): { observe: (el: Element) => void; disconnect: () => void } } | null;
  setTimeout: (fn: () => void, ms: number) => number;
  clearTimeout: (id: number) => void;
  on: (type: 'resize' | 'beforeprint' | 'afterprint', fn: () => void) => void;
  off: (type: 'resize' | 'beforeprint' | 'afterprint', fn: () => void) => void;
  fontsReady: Promise<unknown> | undefined;
  rootPx: () => number;
  printMedia: () => boolean;
};

/**
 * Fits one chart and keeps it fitted; returns the cleanup. The chart's box changes with the width and with the text size
 * (its heights are rem): a ResizeObserver re-measures; a web font can land later. Without ResizeObserver (an older
 * browser), a resize of the window re-measures, and a chart drawn hidden is measured again when it comes into view
 * (IntersectionObserver) or, failing that, every 250ms for 10s. After the cleanup, a late call (the fonts, a timer) does
 * nothing: no observer reused, no timer left behind (re-review 2026-12-28).
 */
export function watchChart(ul: HTMLElement, env: ChartEnv, state: { printing: boolean } = pagePrint): () => void {
  let live = true;
  const timers: number[] = [];
  let view: InstanceType<NonNullable<ChartEnv['IntersectionObserver']>> | null = null;
  const later = (again: () => void) => {
    if (!live || env.ResizeObserver) return; // the ResizeObserver sees the chart's box appear
    if (env.IntersectionObserver) {
      view ??= new env.IntersectionObserver((seen) => {
        if (seen.some((e) => e.isIntersecting)) again();
      });
      view.observe(ul);
      return;
    }
    timers.push(env.setTimeout(again, 250));
  };
  const { fit, beforePrint, afterPrint } = chartFitter(ul, state, {
    gap: () => env.rootPx() / 4,
    later,
    alive: () => live,
    printMedia: env.printMedia,
  });
  fit();
  const seen = env.ResizeObserver ? new env.ResizeObserver(fit) : null;
  seen?.observe(ul);
  if (!seen) env.on('resize', fit);
  void env.fontsReady?.then(fit);
  env.on('beforeprint', beforePrint);
  env.on('afterprint', afterPrint);
  return () => {
    live = false;
    seen?.disconnect();
    view?.disconnect();
    for (const t of timers) env.clearTimeout(t);
    env.off('resize', fit);
    env.off('beforeprint', beforePrint);
    env.off('afterprint', afterPrint);
  };
}

/** The browser as `watchChart` uses it. */
function browserEnv(): ChartEnv {
  return {
    ResizeObserver: typeof ResizeObserver === 'undefined' ? null : ResizeObserver,
    IntersectionObserver: typeof IntersectionObserver === 'undefined' ? null : (IntersectionObserver as unknown as ChartEnv['IntersectionObserver']),
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
    clearTimeout: (id) => window.clearTimeout(id),
    on: (type, fn) => window.addEventListener(type, fn),
    off: (type, fn) => window.removeEventListener(type, fn),
    fontsReady: document.fonts?.ready,
    rootPx: () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16,
    printMedia: () => window.matchMedia?.('print').matches ?? false,
  };
}

export function Bars({
  points,
  money,
  label,
  today,
  loss,
}: {
  /** `tick`: the name under the bar ("28 Nov"); `short`: the same without its month ("28"), drawn where the month is not
   * needed (`shortForms`); `month`: "2026-11". */
  points: Array<{ key: string; tick: string; short?: string; month?: string; full: string; minor: number; weekend?: boolean }>;
  money: Money;
  label: string;
  today?: { key: string; word: string };
  /** The word a screen reader hears after a day below ₹0 ("loss"). */
  loss?: string;
}) {
  const peak = Math.max(0, ...points.map((p) => p.minor));
  const best = points.findIndex((p) => p.minor === peak && peak > 0);
  // Owner, 2026-12-27 — a day below ₹0 draws the chart around a ₹0 line: gains above it, losses in red below it. With
  // none (Sales, always) the chart is drawn exactly as before.
  const signed = points.some((p) => p.minor < 0);
  const { top, step } = signed ? { top: 0, step: 0 } : scale(peak);
  const ss = signed ? signedScale(peak, Math.min(...points.map((p) => p.minor))) : null;
  const short = (minor: number) => (Math.abs(minor) >= 1_000_000 ? `${minor < 0 ? '-' : ''}₹${Math.round(Math.abs(minor) / 100_000)}k` : money(minor));
  const axis = (v: number) => (v < 0 ? `-${axisAmount(-v, money)}` : axisAmount(v, money));
  // The scale, top line first; the bottom line is ₹0 (or, signed, the worst day's step below it).
  const lines = ss
    ? Array.from({ length: ss.up + ss.down + 1 }, (_, i) => (ss.up - i) * ss.step)
    : top === 0
      ? []
      : [4, 3, 2, 1, 0].map((n) => n * step);
  const pct = (minor: number, of: number) => (of === 0 || minor === 0 ? 0 : Math.max(2, (Math.abs(minor) / of) * 100));
  const now = today ? points.findIndex((p) => p.key === today.key) : -1;
  const raised = raisedToday(best, now);
  const ref = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    const ul = ref.current;
    if (!ul) return;
    // The page-wide print listeners go first, so a chart's own `afterprint` fit finds the page no longer printing.
    watchPrinting();
    return watchChart(ul, browserEnv());
  });
  return (
    <div className="rr-chart">
      <ul ref={ref} className={`cr-bars cr-bars-day rr-bars${ss ? ' is-signed' : ''}${now >= 0 ? ' has-today' : ''}`} aria-label={label}>
        {/* The scale (Y) is the first column, built like the others — the same space above and below its drawing
            area — so each amount sits on its line whatever the fonts measure. */}
        {lines.length ? (
          <li className="cr-bar-col rr-ycol" aria-hidden="true">
            <span className="cr-bar-top" />
            <span className="cr-bar-slot">
              {lines.map((v) => (
                <span key={v} className="rr-yline">
                  {axis(v)}
                </span>
              ))}
            </span>
            <span className="cr-bar-tick" />
          </li>
        ) : null}
        {points.map((p, i) => {
          const isToday = p.key === today?.key;
          const down = p.minor < 0;
          return (
            <li key={p.key} className={`cr-bar-col${isToday ? ' is-today' : ''}${p.weekend ? ' is-weekend' : ''}${down ? ' is-loss' : ''}`}>
              {/* Only the best day and today carry their amount: the scale on the left reads the rest. */}
              <span
                className={`cr-bar-top${i === best ? ' is-peak' : ''}${isToday && raised ? ' is-raised' : ''}`}
                aria-hidden="true"
              >
                {i === best || isToday ? (
                  <>
                    <span className="rr-amt-short">{short(p.minor)}</span>
                    <span className="rr-amt-full">{money(p.minor)}</span>
                  </>
                ) : (
                  ''
                )}
              </span>
              {ss ? (
                <span className="cr-bar-slot" style={{ backgroundSize: `100% ${100 / (ss.up + ss.down)}%` }}>
                  <span className="rr-up" style={{ flexGrow: ss.up }}>
                    {down ? null : <span className={`cr-bar${i === best ? ' is-peak' : ''}`} style={{ height: `${pct(p.minor, ss.up * ss.step)}%` }} />}
                  </span>
                  <span className="rr-down" style={{ flexGrow: ss.down }}>
                    {down ? <span className="cr-bar is-loss" style={{ height: `${pct(p.minor, ss.down * ss.step)}%` }} /> : null}
                  </span>
                </span>
              ) : (
                <span className="cr-bar-slot">
                  <span className={`cr-bar${i === best ? ' is-peak' : ''}`} style={{ height: `${top === 0 || p.minor <= 0 ? 0 : Math.max(2, (p.minor / top) * 100)}%` }} />
                </span>
              )}
              {/* The date, in a box of its own so it can be measured and centred on its bar (`thinTicks`). */}
              <span className="cr-bar-tick rr-xname" aria-hidden="true">
                {isToday || p.tick ? (
                  <span className="rr-tick" data-month={p.month}>
                    {isToday ? (
                      today!.word
                    ) : p.short ? (
                      <>
                        <span className="rr-long">{p.tick}</span>
                        <span className="rr-short">{p.short}</span>
                      </>
                    ) : (
                      p.tick
                    )}
                  </span>
                ) : null}
              </span>
              <span className="sr-only">
                {p.full} {money(p.minor)}
                {down && loss ? ` ${loss}` : null}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * Owner, 2026-11-25 — which hours the busy-times axis names. It named every third hour AND always the last, so once
 * late-night bills stretched the day to all 24 hours, 9 pm and 11 pm printed on top of each other ("91pm") and 12 am ran
 * into 3 am on a phone. Now one step throughout, counted from the first hour: every 3rd hour, every 4th past 15 hours.
 * The last hour is named only when it falls on a step; every bar still says its hour to a screen reader.
 */
export function namedHour(first: number, last: number): (h: number) => boolean {
  const step = last - first > 15 ? 4 : 3;
  return (h) => (h - first) % step === 0;
}

/**
 * Blind QA, 2026-12-27 — which bars of the busy-times chart carry their hour's name. Every 3rd bar from the first named a
 * shop day of 10 am round to 1 am (16 bars) as 10 am, 1 pm, 4 pm, 7 pm, 10 pm and 1 am, and at 344px the last two touched
 * ("10 pm1 am"): a name is wider than its bar, and a phone keeps the first and last names inside the card by aligning them
 * inward, so an edge name reaches a bar further toward its neighbour than a centred one.
 *
 * Every Nth bar from the first, N being a quarter of the bars rounded up and never under 2: at most four names, never on two
 * bars side by side, and at least a quarter of the chart between two — at 344px about 60px, against the 55px an edge name and
 * a centred one need (measured: "10 am" 35px, "1 pm" 29px). 16 bars: 10 am, 2 pm, 6 pm, 10 pm. All 24: 12 am, 6 am, 12 pm,
 * 6 pm. Every bar still says its hour to a screen reader.
 *
 * Code review, 2026-12-27 — the last bar is never named (unless it is the only one): its name is the one aligned inward from
 * the card's edge, and with the phone's text at 150% it can reach the name before it even a quarter of the chart away (13
 * bars, 5 pm round to 5 am, named 5 am).
 */
export function namedBar(count: number): (i: number) => boolean {
  const step = Math.max(2, Math.ceil(count / 4));
  return (i) => i % step === 0 && (i === 0 || i !== count - 1);
}

/**
 * Owner, 2026-12-27 — "enough information, not too much noise": the hours the busy-times chart draws, in order. They ran
 * from the first hour that sold to the last, so one bill at 1 am and one at 11 pm drew 23 bars and 2 am–9 am read ₹0. The
 * day is a circle now: the chart starts after the longest stretch of hours that sold nothing and runs round to the last
 * hour that sold, so a late-night bill follows 11 pm. Unsold hours between two that sold are kept. Where two stretches are
 * as long, the one that keeps the hours in clock order wins. Nothing sold: no hours.
 */
export function busyHourSpan(hours: ReadonlyArray<{ hour: number; salesMinor: number }>): number[] {
  const sold = new Set(hours.filter((h) => h.salesMinor > 0 && h.hour >= 0 && h.hour < 24).map((h) => h.hour));
  if (sold.size === 0) return [];
  let start = 0;
  let gap = 0;
  for (let s = 0; s < 24; s++) {
    // A stretch begins at an unsold hour that follows a sold one.
    if (sold.has(s) || !sold.has((s + 23) % 24)) continue;
    let len = 0;
    while (!sold.has((s + len) % 24)) len++;
    const from = (s + len) % 24;
    const inOrder = from + (24 - len) <= 24;
    if (len > gap || (len === gap && inOrder)) {
      gap = len;
      start = from;
    }
  }
  return Array.from({ length: 24 - gap }, (_, i) => (start + i) % 24);
}

/** A small figure: its name, its amount. */
export function Small({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="rr-small">
      <p className="rr-small-label">{label}</p>
      <p className="rr-small-value">{value}</p>
      {sub ? <p className="rr-small-sub">{sub}</p> : null}
    </div>
  );
}

/** Overview's Expenses figure: built like Small, and a button to the Expenses tab when there is a way there. */
export function SpentFigure({ minor, money, onOpen }: { minor: number; money: Money; onOpen?: () => void }) {
  const e = useTranslations('expenses');
  const inner = (
    <>
      <span className="rr-small-label">{e('title')}</span>
      <span className="rr-small-value">
        {money(minor)}
        {onOpen ? (
          <svg className="rr-spent-go" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="m9 6 6 6-6 6" />
          </svg>
        ) : null}
      </span>
    </>
  );
  return onOpen ? (
    // QA 2026-12-27 (F6) — the Expenses tab opens at its top, with its dates in view, not where the Overview was scrolled to.
    <button
      type="button"
      className="rr-small rr-spent"
      onClick={(ev) => {
        // The screen scrolls inside its page body, not the window.
        const body = ev.currentTarget.closest('.page-body');
        onOpen();
        body?.scrollTo({ top: 0 });
        window.scrollTo({ top: 0 });
      }}
    >
      {inner}
    </button>
  ) : (
    <div className="rr-small rr-spent">{inner}</div>
  );
}

/** A list of up to five rows: a name and an amount. */
export function List({
  title,
  sub,
  rows,
  more,
}: {
  title: string;
  /** Owner, 2026-11-24 — one line under the title saying what the list counts. */
  sub?: string | null;
  rows: Array<{ key: string; name: string; value: string; note?: string | null; tone?: 'up' | 'down' | 'quiet' }>;
  more?: string | null;
}) {
  if (rows.length === 0) return null;
  return (
    <section className="rr-list" aria-label={title}>
      <h3 className="rr-list-title">{title}</h3>
      {sub ? <p className="rr-more rr-list-sub">{sub}</p> : null}
      <ul>
        {rows.map((r) => (
          <li key={r.key}>
            <span className="rr-list-name">
              {r.name}
              {r.note ? <span className="rr-list-note">{r.note}</span> : null}
            </span>
            <span className={`rr-list-value${r.tone ? ` is-${r.tone}` : ''}`}>{r.value}</span>
          </li>
        ))}
      </ul>
      {more ? <p className="rr-more">{more}</p> : null}
    </section>
  );
}

function Freshness({ f, t, locale }: { f: RestaurantFreshness; t: FreshWords; locale: string }) {
  if (!f.builtAt) return null;
  const when = new Intl.DateTimeFormat(intlLocale(locale), { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(f.builtAt));
  return <p className="rr-fresh">{t('freshness', { when })}</p>;
}

/**
 * Owner, 2026-11-24 — "what if someone has not added the cost price?" Profit is worked out only over dishes with a cost
 * price, so the figure says what it covers. No dish with one: no figure at all (a ₹0 profit reads as a bad month), and
 * the way to fix it. Some: the figure, the sales it is over, and how many dishes have none. Never an estimate.
 */
function ProfitFigure({ p, money, spentMinor = null }: { p: NonNullable<RestaurantOverviewPage['profit']>; money: Money; spentMinor?: number | null }) {
  const t = useReportT();
  const e = useTranslations('expenses');
  const mayOpen = useMayOpen();
  const fix = '/stock?show=noCost';
  const missing = p.missingDishes ?? 0;
  const missingWords = t('overview.missingDishes', { n: missing });
  const pr = useTranslations('moneyReports.profit');
  const afterSpent = spentMinor !== null && spentMinor > 0;
  const missingLine = missing > 0 ? (mayOpen(fix) ? <AppLink className="rr-fix" href={fix}>{missingWords}</AppLink> : missingWords) : null;
  if (p.profitMinor === null) {
    return <Small label={t('overview.profit')} value={<span className="rr-none">{t('overview.noCostYet')}</span>} sub={missingLine} />;
  }
  // Review 2026-12-27 — "On ₹X of ₹Y sales" is said once, under the cost figure above (each fact once).
  const lines = [
    missingLine,
    (p.thrownMinor ?? 0) > 0 ? t('overview.thrown', { amount: money(p.thrownMinor!) }) : null,
    // Owner, 2026-12-27 — "profit after removing expenses" is the figure; the profit before them is the line under it.
    afterSpent ? e('beforeExpenses', { amount: money(p.profitMinor) }) : null,
  ].filter((x) => x !== null && x !== '');
  // Review 2026-12-27 — rounded as the screen shows it, and a minus nothing is ₹0, never "-₹0" in red.
  // Blind QA 2026-12-27 — from the shown figures: "Before expenses" − Expenses, each to the rupee, so ₹85,169 − ₹1,660 reads
  // ₹83,509, not ₹83,508 from ₹85,168.60 − ₹1,660.49 rounded once.
  const shown = afterSpent ? toRupee(p.profitMinor) - toRupee(spentMinor!) : toRupee(p.profitMinor);
  return (
    <Small
      label={afterSpent ? pr('afterExpensesLabel') : t('overview.profit')}
      value={shown < 0 ? <span className="rr-loss">{money(shown)}</span> : money(shown)}
      sub={lines.length ? lines.map((l, i) => <span key={i} className="rr-sub-line">{l}</span>) : null}
    />
  );
}

/* ───────────────────────────── Overview ───────────────────────────── */

/** Owner, 2026-12-27 — what the Overview's one chart shows: each day's Sales, or each day's profit. */
export type OverviewChart = 'sales' | 'profit';

/**
 * Owner, 2026-12-27 — each day's bar shows its OWN figure: that day's profit less its expenses, rounded once to the rupee
 * (half a rupee away from zero, the same both sides of ₹0), never "-₹0". The bars are not nudged to add up to the figure
 * above them; a rupee or two apart from it is accepted.
 */
export const dayRupee = (minor: number): number => Math.sign(minor) * Math.round(Math.abs(minor) / 100) * 100 || 0;

export function OverviewTab({
  data,
  todayISO,
  tipCount = null,
  onOpen,
  spentMinor = null,
  spentByDay = null,
  chart: chartProp,
  onChart,
}: {
  data: RestaurantOverviewPage;
  todayISO?: string;
  /** Owner, 2026-12-12 — Reports › Expenses for the same days, for the Profit figure's "After expenses" line. */
  spentMinor?: number | null;
  /**
   * Owner, 2026-12-27 — the same read's spending by day (`YYYY-MM-DD` → paise), for the chart's Profit. Null: none to take
   * off (may not read expenses, or the read failed). `'loading'`: not back yet for these days.
   */
  spentByDay?: Record<string, number> | 'loading' | null;
  /**
   * What the chart shows: Sales (the default) or Profit. Code review 2026-12-27 #1 — held by the screen (with `onChart`),
   * so it outlives the tab being drawn again for other dates or another branch. Without `onChart`, the tab holds it.
   */
  chart?: OverviewChart;
  onChart?: (chart: OverviewChart) => void;
  /** How many tips this week; null while unread, or when the Tips tab cannot be opened. */
  tipCount?: number | null;
  onOpen?: (tab: RestaurantTab) => void;
}) {
  const t = useReportT();
  const pr = useTranslations('moneyReports.profit');
  const locale = useLocale();
  const money: Money = (m) => rupees(m, locale);
  const [ownChart, setOwnChart] = useState<OverviewChart>(chartProp ?? 'sales');
  const chart = onChart ? (chartProp ?? 'sales') : ownChart;
  const setChart = onChart ?? setOwnChart;
  if (data.sales.value === 0 && data.bills.value === 0) {
    // Develop QA 2026-12-16 — a week with rent paid and nothing sold is a loss, not an empty page: what was spent, and
    // what is left after it (below zero), stay on screen. Nothing spent either: the plain empty line.
    if (spentMinor === null || spentMinor <= 0) return <p className="rr-empty">{t('empty')}</p>;
    return (
      <section className="cr-card rr-card" aria-labelledby="rr-sales-h">
        <div className="rr-lead">
          <h2 className="cr-label" id="rr-sales-h">{t('overview.sales')}</h2>
          <p className="cr-hero">{money(0)}</p>
          <p className="rr-empty">{t('empty')}</p>
        </div>
        <div className="rr-smalls">
          <SpentFigure minor={spentMinor} money={money} onOpen={onOpen ? () => onOpen('expenses') : undefined} />
          <Small label={pr('afterExpensesLabel')} value={<span className="rr-loss">{money(-spentMinor)}</span>} />
        </div>
      </section>
    );
  }
  const day = new Intl.DateTimeFormat(intlLocale(locale), { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const weekday = new Intl.DateTimeFormat(intlLocale(locale), { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  const dateOnly = new Intl.DateTimeFormat(intlLocale(locale), { day: 'numeric', timeZone: 'UTC' });
  const asDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
  // Every day is named, with its month ("17 Nov"); up to 8 days, a day between may drop it ("19") where the name before it
  // is in the same month (`shortForms`). Which names fit is measured (`pickTicks`), an even step back from today.
  const last = data.byDay.length - 1;
  const points = data.byDay.map((d, i) => ({
    key: d.day,
    tick: day.format(asDate(d.day)),
    short: i === 0 || i === last || data.byDay.length > 8 ? undefined : dateOnly.format(asDate(d.day)),
    month: d.day.slice(0, 7),
    full: weekday.format(asDate(d.day)),
    minor: d.salesMinor,
    weekend: [0, 6].includes(asDate(d.day).getUTCDay()),
  }));
  const both = points.some((p) => p.weekend) && points.some((p) => !p.weekend);
  /*
   * Owner, 2026-12-27 — "Sales | Profit": one chart, two ways to read it (one chart per tab). Profit is each day's profit
   * less that day's expenses, each day rounded once to the rupee on its own (dayRupee), so a day rent was paid is a red loss below ₹0.
   * The switch is there only when every day has a profit (the viewer sees cost and the days have one). Whoever may not
   * read expenses sees the profit before them, and the words say "Profit", as the figure above does.
   */
  const hasProfit = data.byDay.length > 0 && data.byDay.every((d) => typeof d.profitMinor === 'number') && data.profit?.profitMinor != null;
  // Code review 2026-12-27 #3 — until the expenses for these days are back, Profit cannot be drawn without a jump: its
  // button waits (disabled) and the chart stays on Sales. A failed read is null, and Profit is the profit before expenses.
  // Re-review — with Profit already chosen (new dates, another branch), Profit stays pressed and the chart area waits as a
  // blank of the same height: no flash of Sales, no jump.
  const spendLoading = spentByDay === 'loading';
  const waiting = hasProfit && spendLoading && chart === 'profit';
  const byDaySpent = spentByDay !== null && spentByDay !== 'loading' ? spentByDay : null;
  const afterSpent = spentMinor !== null && spentMinor > 0 && byDaySpent !== null;
  const showing: OverviewChart = hasProfit && !spendLoading ? chart : 'sales';
  const shown =
    showing === 'profit'
      ? points.map((p, i) => ({ ...p, minor: dayRupee(data.byDay[i]!.profitMinor! - (afterSpent ? (byDaySpent![p.key] ?? 0) : 0)) }))
      : points;
  const profitWord = afterSpent || spendLoading ? t('overview.chartProfitAfter') : t('overview.chartProfit');
  return (
    <>
      <section className="cr-card rr-card" aria-labelledby="rr-sales-h">
        <div className="rr-lead">
          <h2 className="cr-label" id="rr-sales-h">{t('overview.sales')}</h2>
          <p className="cr-hero">{money(data.sales.value)}</p>
          <Delta c={data.sales} t={t} />
        </div>
        <div className="rr-smalls">
          <Small label={t('overview.bills')} value={data.bills.value.toLocaleString(intlLocale(locale))} />
          {/* Owner, 2026-12-27 — "under Orders, the total revenue these 103 brought", then the average, the expenses, and the
              profit once they are taken off: the figures read top to bottom as one sum. */}
          <Small label={t('overview.revenue')} value={money(data.sales.value)} />
          {data.averageBillMinor.value !== null ? <Small label={t('overview.average')} value={money(data.averageBillMinor.value)} /> : null}
          {/* Owner, 2026-12-27 — "₹85,000 appears out of nowhere": what was taken off the sales to reach the profit, so
              revenue − cost − expenses = profit reads on screen. It is what the API takes off: the cost price of what sold, food thrown
              away and app commission (restaurant words say so). Only where a profit is shown. When some sales have no cost price, the
              cost and profit cover only the rest, and the line under the cost says so (review 2026-12-27). */}
          {data.profit && data.profit.profitMinor !== null && typeof data.profit.costedSalesMinor === 'number' ? (
            <Small
              label={t('overview.cost')}
              value={money(toRupee(data.profit.costedSalesMinor) - toRupee(data.profit.profitMinor))}
              sub={
                data.profit.uncostedSalesMinor > 0 && data.profit.salesMinor !== undefined
                  ? t('overview.profitOn', { part: money(data.profit.costedSalesMinor), all: money(data.profit.salesMinor) })
                  : null
              }
            />
          ) : null}
          {/* Owner, 2026-12-12 — what the "After expenses" line takes off, one tap from its tab, and Profit under it. Hidden with nothing spent. */}
          {spentMinor !== null && spentMinor > 0 ? <SpentFigure minor={spentMinor} money={money} onOpen={onOpen ? () => onOpen('expenses') : undefined} /> : null}
          {data.profit ? <ProfitFigure p={data.profit} money={money} spentMinor={spentMinor} /> : null}
        </div>
        {hasProfit ? (
          <div className="page-tabs rr-chart-switch" role="group" aria-label={t('overview.chartShows')}>
            {(['sales', 'profit'] as const).map((k) => (
              <button
                key={k}
                type="button"
                className={`page-tab${(waiting ? 'profit' : showing) === k ? ' active' : ''}`}
                aria-pressed={(waiting ? 'profit' : showing) === k}
                disabled={k === 'profit' && spendLoading && !waiting}
                onClick={() => setChart(k)}
              >
                {k === 'sales' ? t('overview.chartSales') : profitWord}
              </button>
            ))}
          </div>
        ) : null}
        {waiting ? (
          // The Sales chart, hidden, holds the exact height the Profit chart will take.
          <div className="rr-chart-wait" aria-busy="true">
            <Bars points={points} money={money} label={profitWord} today={todayISO ? { key: todayISO, word: t('overview.today') } : undefined} />
          </div>
        ) : (
          <Bars
            points={shown}
            money={money}
            label={showing === 'profit' ? (afterSpent ? t('overview.profitAfterByDay') : t('overview.profitByDay')) : t('overview.byDay')}
            today={todayISO ? { key: todayISO, word: t('overview.today') } : undefined}
            loss={t('overview.loss')}
          />
        )}
        {both ? (
          <p className="rr-legend" aria-hidden="true">
            <span className="rr-key">{t('overview.weekdays')}</span>
            <span className="rr-key is-weekend">{t('overview.weekend')}</span>
          </p>
        ) : null}
      </section>
      <OverviewMore data={data} tipCount={tipCount} onOpen={onOpen} money={money} />
      <Freshness f={data.freshness} t={t} locale={locale} />
    </>
  );
}

/**
 * Owner, 2026-11-24 — under the chart: "Where sales came from" (moved here from the Sales tab) and "Worth a look", three
 * one-line highlights that each open their tab. A source split is drawn only with two sources or more (a takeaway-only
 * kitchen with no app has nothing to split); a highlight with nothing to say is left out.
 */
function OverviewMore({ data, tipCount, onOpen, money }: { data: RestaurantOverviewPage; tipCount: number | null; onOpen?: (tab: RestaurantTab) => void; money: Money }) {
  const t = useReportT();
  const words = useContext(ReportWordsContext);
  const locale = useLocale();
  const all = (data.sources ?? []).filter((x) => x.salesMinor > 0);
  const total = all.reduce((n, x) => n + x.salesMinor, 0);
  // Five parts at most: a sixth source and beyond are added up as "Other".
  const parts = all.length > 5 ? [...all.slice(0, 4), { key: 'other', salesMinor: all.slice(4).reduce((n, x) => n + x.salesMinor, 0) }] : all;
  const sourceName = (key: string) =>
    key in TYPE_WORDS ? t(TYPE_WORDS[key as keyof typeof TYPE_WORDS]) : key in SOURCE_WORDS ? t(SOURCE_WORDS[key as keyof typeof SOURCE_WORDS]) : key.charAt(0).toUpperCase() + key.slice(1);
  const hour = new Intl.DateTimeFormat(intlLocale(locale), { hour: 'numeric', timeZone: 'UTC' });
  const hourName = (h: number) => hour.format(new Date(Date.UTC(2026, 0, 5, h % 24)));
  const rows: Array<{ key: string; tab: RestaurantTab; icon: ReactNode; main: string; sub: string }> = [];
  if (data.topDish) {
    rows.push({
      key: 'dish',
      tab: 'items',
      icon: words === 'shopReports' ? <IconStar /> : <IconCutlery />,
      main: t('overview.topDish', { name: data.topDish.name }),
      sub: t('overview.topDishSub', { n: data.topDish.qty, amount: money(data.topDish.salesMinor) }),
    });
  }
  if (data.busiest) {
    rows.push({
      key: 'busy',
      tab: 'sales',
      icon: <IconClock />,
      main: t('overview.busiest', { from: hourName(data.busiest.hour), to: hourName(data.busiest.hour + 1) }),
      sub: t('overview.busiestSub', { n: data.busiest.bills, pct: data.busiest.sharePct }),
    });
  }
  if (tipCount !== null && tipCount > 0) {
    rows.push({ key: 'tips', tab: 'tips', icon: <IconLightbulb />, main: t('overview.tips', { n: tipCount }), sub: t('overview.tipsSub') });
  }
  if (parts.length < 2 && rows.length === 0) return null;
  return (
    <div className="rr-lists rr-more-cards">
      {parts.length >= 2 ? (
        <section className="rr-list rr-sources" aria-labelledby="rr-sources-h">
          <h3 className="rr-list-title" id="rr-sources-h">{t('overview.sources')}</h3>
          <div className="rr-split" aria-hidden="true">
            {parts.map((x) => (
              <span key={x.key} className={`rr-split-part rr-src-${x.key}`} style={{ flexGrow: x.salesMinor }} />
            ))}
          </div>
          <ul>
            {parts.map((x) => (
              <li key={x.key}>
                <span className="rr-list-name rr-source-name">
                  <span className={`rr-split-dot rr-src-${x.key}`} aria-hidden="true" />
                  {sourceName(x.key)}
                </span>
                <span className="rr-list-value">
                  {money(x.salesMinor)} · {total > 0 ? Math.round((x.salesMinor / total) * 100) : 0}%
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {rows.length > 0 ? (
        <section className="rr-list rr-worth" aria-labelledby="rr-worth-h">
          <h3 className="rr-list-title" id="rr-worth-h">{t('overview.worth')}</h3>
          <ul>
            {rows.map((r) => {
              const inner = (
                <>
                  <span className="rr-worth-icon" aria-hidden="true">{r.icon}</span>
                  <span className="rr-worth-text">
                    <span className="rr-worth-main">{r.main}</span>
                    <span className="rr-worth-sub">{r.sub}</span>
                  </span>
                </>
              );
              return (
                <li key={r.key}>
                  {onOpen ? (
                    <button
                      type="button"
                      className="rr-worth-row"
                      onClick={(e) => {
                        // The row is at the foot of the page: the tab it opens is read from its top. The page scrolls
                        // inside `.page-body` (use-fit-rows.ts), not the window.
                        const scroller = e.currentTarget.closest('.page-body');
                        onOpen(r.tab);
                        (scroller ?? window).scrollTo({ top: 0 });
                      }}
                    >
                      {inner}
                      <span className="rr-worth-go" aria-hidden="true"><IconChevronRight /></span>
                    </button>
                  ) : (
                    <div className="rr-worth-row">{inner}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

/* ───────────────────────────── Sales ───────────────────────────── */

export function SalesTab({ data }: { data: RestaurantSalesPage }) {
  const t = useReportT();
  const late = useTranslations('moneyReports.payments');
  const locale = useLocale();
  const money: Money = (m) => rupees(m, locale);
  if (data.moneyIn.value === 0 && data.byOrderType.length === 0) return <p className="rr-empty">{t('empty')}</p>;
  const hour = new Intl.DateTimeFormat(intlLocale(locale), { hour: 'numeric', timeZone: 'UTC' });
  const hourName = (h: number) => hour.format(new Date(Date.UTC(2026, 0, 5, h)));
  const span = busyHourSpan(data.busyHours);
  const by = new Map(data.busyHours.map((h) => [h.hour, h.salesMinor]));
  // The axis counts bars, not clock hours: past midnight the hours start again at 12 am.
  const hourNamed = namedBar(span.length);
  const points = span.map((h, i) => ({ key: String(h), tick: hourNamed(i) ? hourName(h) : '', full: hourName(h), minor: by.get(h) ?? 0 }));
  const named = (group: 'mode' | 'type', key: string) => {
    const words: Record<string, (typeof MODE_WORDS)[keyof typeof MODE_WORDS] | (typeof TYPE_WORDS)[keyof typeof TYPE_WORDS]> = group === 'mode' ? MODE_WORDS : TYPE_WORDS;
    return words[key] ? t(words[key]) : key;
  };
  return (
    <>
      <section className="cr-card rr-card" aria-labelledby="rr-money-h">
        <div className="rr-lead">
          <h2 className="cr-label" id="rr-money-h">{t('sales.moneyIn')}</h2>
          <p className="cr-hero">{money(data.moneyIn.value)}</p>
          <Delta c={data.moneyIn} t={t} />
        </div>
        <div className="rr-smalls">
          {data.discountsMinor > 0 ? <Small label={t('sales.discounts')} value={money(data.discountsMinor)} /> : null}
          {/* Owner rule: three small figures at most — with spend per head and both the others, Refunds makes way. */}
          {data.refundsMinor > 0 && !(data.perHead && data.discountsMinor > 0 && data.deliveryCutMinor > 0) ? <Small label={t('sales.refunds')} value={money(data.refundsMinor)} /> : null}
          {data.deliveryCutMinor > 0 ? <Small label={t('sales.appCut')} value={money(data.deliveryCutMinor)} /> : null}
          {data.perHead ? (
            <Small
              label={t('sales.perHead')}
              value={money(data.perHead.perHeadMinor)}
              sub={t('sales.perHeadSub', { guests: data.perHead.guests, tables: data.perHead.tables })}
            />
          ) : null}
        </div>
        {points.length > 0 ? (
          <>
            <h3 className="rr-list-title">{t('sales.busy')}</h3>
            {/* Owner, 2026-11-25 — with two dates picked above, a chart of hours read as a mistake: say what it adds up. */}
            <p className="rr-more rr-list-sub">{t('sales.busySub')}</p>
            <Bars points={points} money={money} label={t('sales.busy')} />
          </>
        ) : null}
      </section>
      <div className="rr-lists">
        <List
          title={t('sales.byPayment')}
          rows={data.byPayment.filter((p) => p.minor !== 0).slice(0, 5).map((p) => ({ key: p.mode, name: named('mode', p.mode), note: p.mode === 'cash' && (data.lateCashMinor ?? 0) > 0 ? late('lateCash', { value: money(data.lateCashMinor!) }) : null, value: money(p.minor) }))}
        />
        {/* Owner, 2026-11-24 — "How it was eaten" moved to the Overview as "Where sales came from": each fact once. */}
      </div>
      <Freshness f={data.freshness} t={t} locale={locale} />
    </>
  );
}

/* ───────────────────────────── Items ───────────────────────────── */

export function ItemsTab({ data, onOpenCancelled, cancelled }: { data: RestaurantItemsPage; onOpenCancelled?: () => void; cancelled?: RestaurantCancelledPage | 'loading' | 'failed' | null }) {
  const t = useReportT();
  const tTables = useTranslations('posTables');
  const locale = useLocale();
  const money: Money = (m) => rupees(m, locale);
  if (data.dishesSold.value === 0 && data.cancelled.qty === 0) return <p className="rr-empty">{t('empty')}</p>;
  const n = (v: number) => v.toLocaleString(intlLocale(locale));
  const hasProfit = data.top.some((d) => d.profitMinor !== undefined);
  const more = data.sellingCount - data.top.length;
  const when = new Intl.DateTimeFormat(intlLocale(locale), { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  return (
    <>
      <section className="cr-card rr-card" aria-labelledby="rr-dishes-h">
        <div className="rr-lead">
          <h2 className="cr-label" id="rr-dishes-h">{t('items.dishesSold')}</h2>
          <p className="cr-hero">{n(data.dishesSold.value)}</p>
          <Delta c={data.dishesSold} t={t} />
        </div>
        {data.cancelled.qty > 0 ? (
          <details className="rr-cancelled" onToggle={(e) => (e.currentTarget.open ? onOpenCancelled?.() : undefined)}>
            <summary>
              <Small
                label={t('items.cancelled')}
                value={t('items.cancelledValue', { n: data.cancelled.qty, amount: money(data.cancelled.minor) })}
                sub={
                  data.cancelled.thrownQty === 0
                    ? null
                    : data.cancelled.thrownMinor !== undefined && data.cancelled.thrownMinor > 0
                      ? t('items.thrownCost', { n: data.cancelled.thrownQty, amount: money(data.cancelled.thrownMinor) })
                      : t('items.thrown', { n: data.cancelled.thrownQty })
                }
              />
              <span className="rr-see">{t('seeAll')}</span>
            </summary>
            {cancelled === 'loading' || cancelled === undefined || cancelled === null ? (
              <p className="rr-more" aria-busy="true">{t('loading')}</p>
            ) : cancelled === 'failed' ? (
              <p className="rr-more" role="alert">{t('error')}</p>
            ) : (
              <ul className="rr-cancel-rows">
                {cancelled.rows.map((r, i) => (
                  <li key={`${r.at}-${i}`}>
                    <span className="rr-list-name">
                      {r.qty} × {r.name}
                      <span className="rr-list-note">
                        {[r.wholeOrder ? t('items.wholeOrder') : r.reason ? reasonWords(r.reason, tTables) : null, r.by, when.format(new Date(r.at)), r.cooked ? t('items.cooked') : null].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    <span className="rr-list-value">{money(r.minor)}</span>
                  </li>
                ))}
              </ul>
            )}
          </details>
        ) : null}
        {data.top.length > 0 ? <TopDishes data={data} money={money} hasProfit={hasProfit} more={more} /> : null}
      </section>
      <div className="rr-lists rr-items-lists">
        {data.perPlate && data.perPlate.length > 0 ? (
          <List
            title={t('items.perPlate')}
            sub={t('items.perPlateSub')}
            rows={data.perPlate.map((d) => ({ key: d.name, name: d.name, note: t('items.plates', { n: d.qty }), value: money(d.perPlateMinor) }))}
          />
        ) : null}
        {data.movers && data.movers.length > 0 ? (
          <List
            title={t('items.movers')}
            sub={t('items.moversSub')}
            rows={data.movers.map((d) => ({
              key: d.name,
              name: d.name,
              note: t('items.moversNote', { now: d.qty, before: d.previousQty }),
              value: d.diff > 0 ? `↑ ${d.diff}` : `↓ ${-d.diff}`,
              tone: d.diff > 0 ? 'up' : 'down',
            }))}
          />
        ) : null}
        {data.notSelling.count > 0 ? (
          <List
            title={t('items.notSelling')}
            sub={t('items.notSellingSub')}
            rows={(data.notSelling.rows ?? data.notSelling.names.map((name) => ({ name, priceMinor: null as number | null }))).map((r) => ({
              key: r.name,
              name: r.name,
              value: r.priceMinor === null ? '' : money(r.priceMinor),
              tone: 'quiet' as const,
            }))}
            more={data.notSelling.count > data.notSelling.names.length ? t('items.moreNotSelling', { n: data.notSelling.count - data.notSelling.names.length }) : null}
          />
        ) : null}
      </div>
      <Freshness f={data.freshness} t={t} locale={locale} />
    </>
  );
}

/**
 * Owner, 2026-11-24 — the Items tab's chart: the top five dishes as bars, by Sales or by plates. A dish's sizes are one
 * row ("Full 41 · Half 41"). The switch is the Reports tabs' own pill buttons, pressed or not.
 */
function TopDishes({ data, money, hasProfit, more }: { data: RestaurantItemsPage; money: Money; hasProfit: boolean; more: number }) {
  const t = useTranslations(`${useContext(ReportWordsContext)}.items` as 'restaurantReports.items');
  const [by, setBy] = useState<'sales' | 'plates'>('sales');
  const rows = by === 'plates' && data.topByPlates ? data.topByPlates : data.top;
  const value = (d: RestaurantDish) => (by === 'sales' ? d.salesMinor : d.qty);
  const max = Math.max(1, ...rows.map(value));
  const note = (d: RestaurantDish) =>
    [
      d.sizes && d.sizes.length > 0 ? d.sizes.map((s) => `${s.label} ${s.qty}`).join(' · ') : by === 'sales' ? t('plates', { n: d.qty }) : null,
      // A dish Profit cannot cost says so here, where the owner looks for it (owner, 2026-11-24).
      hasProfit && d.profitMinor === null ? t('noCost') : null,
    ]
      .filter(Boolean)
      .join(' · ');
  return (
    <section className="rr-topdishes" aria-label={t('top')}>
      <div className="rr-topdishes-head">
        <h3 className="rr-list-title">{t('top')}</h3>
        {data.topByPlates ? (
          <div className="rr-rank-by" role="group" aria-label={t('rankBy')}>
            {(['sales', 'plates'] as const).map((k) => (
              <button key={k} type="button" className={`srp-nav-tab ${by === k ? 'is-active' : ''}`} aria-pressed={by === k} onClick={() => setBy(k)}>
                {t(k === 'sales' ? 'bySales' : 'byPlates')}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <ul className="cr-rows rr-hbars">
        {rows.map((d) => (
          <li key={`${d.productId ?? ''}|${d.name}`} className="cr-row">
            <span className="cr-row-line">
              <span className="cr-row-name">
                <span className="rr-hbar-name">{d.name}</span>
                {note(d) ? <span className="rr-list-note">{note(d)}</span> : null}
              </span>
              <span className="cr-row-money">{by === 'sales' ? money(d.salesMinor) : t('plates', { n: d.qty })}</span>
            </span>
            <span className="cr-row-track" aria-hidden="true">
              <span className="cr-row-fill" style={{ width: `${Math.max(2, (value(d) / max) * 100)}%` }} />
            </span>
          </li>
        ))}
      </ul>
      {more > 0 ? <p className="rr-more">{t('moreSold', { n: more })}</p> : null}
    </section>
  );
}

/* ───────────────────────────── Inventory ───────────────────────────── */

export function InventoryTab({ data }: { data: FoodCostReportPage | 'too_long' | 'failed' }) {
  const t = useTranslations('restaurantReports');
  if (data === 'too_long') return <p className="rr-empty">{t('inventory.tooLong')}</p>;
  if (data === 'failed') return <p className="rr-empty" role="alert">{t('error')}</p>;
  const pct = data.totals.foodCostPct;
  return (
    <section className="cr-card rr-card" aria-labelledby="rr-food-h">
      <h2 className="cr-label" id="rr-food-h">{t('inventory.foodCost')}</h2>
      {!data.tracking ? (
        <p className="rr-line">{t('inventory.off')}</p>
      ) : pct === null ? (
        <p className="rr-line">{t('inventory.notEnough')}</p>
      ) : (
        <p className="cr-hero">{t('inventory.ofEvery', { amount: `₹${Math.round(pct)}` })}</p>
      )}
      <AppLink href="/inventory/reports" className="btn rr-open">
        {t('inventory.open')}
      </AppLink>
    </section>
  );
}

/* ───────────────────────────── Customers ───────────────────────────── */

/**
 * Jira GRW-761 — guests who came back (the big number), new guests and bills with a number, and the five who came most.
 * Only guests with a phone number are counted as people. Under 30% of bills with a number, the line asking for numbers
 * takes the figures' place. Names only for someone allowed to see guests; anyone else sees "Guest".
 *
 * Owner, 2026-11-28 — a retail shop's Reports › Customers is this tab in the shop's words (`words="shop"`: customers and
 * products, and the shop's own messages). Absent, it is the restaurant's, word for word.
 */
export function CustomersTab({ data, words = 'restaurant' }: { data: RestaurantCustomersPage; words?: CustomerWords }) {
  const t = useTranslations('restaurantReports');
  const w = useCustomersWords(words);
  const locale = useLocale();
  const money: Money = (m) => rupees(m, locale);
  // Review, 2026-11-28 — the overdue, points-waiting and fans lists are counted back from today, not from the picked
  // dates: an empty range (or too few numbers in it) says so, and the lists still follow. Top guests is the range's, so
  // it stays with the figures.
  const lists = (top: boolean) => (
    <div className="rr-lists">
      {data.overdue && data.overdue.count > 0 ? <Overdue overdue={data.overdue} words={words} /> : null}
      {data.pointsWaiting && data.pointsWaiting.count > 0 ? <PointsWaiting waiting={data.pointsWaiting} words={words} /> : null}
      {data.dishFans && data.dishFans.count > 0 ? <DishFans fans={data.dishFans} words={words} /> : null}
      {/* Owner, 2026-11-28 — the shop's three lists that help it grow; the restaurant's tab is unchanged. */}
      {words === 'shop' && data.growth ? <GrowthLists growth={data.growth} /> : null}
      {top ? <TopGuests top={data.top} money={money} words={words} /> : null}
    </div>
  );
  const g = words === 'shop' ? data.growth : undefined;
  const anyGrowth = !!g && (g.boughtOnce.count > 0 || g.spendingLess.count > 0 || (g.lastYearNow?.count ?? 0) > 0);
  const anyList = (data.overdue?.count ?? 0) > 0 || (data.pointsWaiting?.count ?? 0) > 0 || (data.dishFans?.count ?? 0) > 0 || anyGrowth;
  // In the order they always were: no bills, then too few numbers, then no one with a number.
  const instead =
    data.bills === 0 ? (
      <p className="rr-empty">{t('empty')}</p>
    ) : data.lowCapture ? (
      <section className="cr-card rr-card" aria-labelledby="rr-guests-h">
        <h2 className="cr-label" id="rr-guests-h">{w('cameBack')}</h2>
        <p className="rr-line">{w('lowCapture')}</p>
        <p className="rr-more">{w('lowCaptureFrom', { pct: data.capturePct })}</p>
      </section>
    ) : data.guestCount === 0 ? (
      <p className="rr-empty">{w('empty')}</p>
    ) : null;
  if (instead) {
    return (
      <>
        {instead}
        {anyList ? lists(false) : null}
      </>
    );
  }
  return (
    <>
      <section className="cr-card rr-card" aria-labelledby="rr-guests-h">
        <div className="rr-lead">
          <h2 className="cr-label" id="rr-guests-h">{w('cameBack')}</h2>
          <p className="cr-hero">{data.cameBack.value.toLocaleString(intlLocale(locale))}</p>
          <Delta c={data.cameBack} t={t} />
        </div>
        <div className="rr-smalls">
          <Small label={w('newGuests')} value={data.newGuests.value.toLocaleString(intlLocale(locale))} />
          <Small label={w('withNumber')} value={w('withNumberValue', { pct: data.capturePct })} />
          {data.topShare ? <Small label={w('topShare')} value={w('topShareValue', { pct: data.topShare.pct })} /> : null}
        </div>
        {data.returnByMonth && data.returnByMonth.some((m) => m.newGuests > 0) ? <MonthReturns months={data.returnByMonth} words={words} /> : null}
      </section>
      {lists(true)}
    </>
  );
}

/**
 * Owner, 2026-11-24 — the Guests tab's chart: of the new guests each month (by their first visit), the share who came back
 * within 30 days. A month under 10 new guests says so instead of a bar; a month whose guests still have days left is
 * drawn pale and marked, because its share can still rise.
 */
function MonthReturns({ months: all, words }: { months: NonNullable<RestaurantCustomersPage['returnByMonth']>; words: CustomerWords }) {
  const t = useCustomersWords(words);
  const locale = useLocale();
  const monthName = new Intl.DateTimeFormat(intlLocale(locale), { month: 'short', timeZone: 'UTC' });
  const name = (ym: string) => monthName.format(new Date(`${ym}-01T00:00:00Z`));
  // Owner, 2026-11-24 — "build all six" #1: the months before the restaurant had any new guest are left out, so the
  // bars it has get the room.
  const start = all.findIndex((m) => m.newGuests > 0);
  const months = start < 0 ? [] : all.slice(start);
  const best = Math.max(0, ...months.map((m) => m.pct ?? 0));
  // #2: the one number that matters, big, over the months that have settled (else all that can be said).
  const said = months.filter((m) => m.pct !== null);
  const settled = said.filter((m) => !m.partial);
  const over = settled.length > 0 ? settled : said;
  const n = over.reduce((s, m) => s + m.newGuests, 0);
  const inTen = n > 0 ? Math.round((over.reduce((s, m) => s + m.cameBack, 0) / n) * 10) : null;
  return (
    <div className="rr-chart rr-returns">
      <h3 className="rr-list-title">{t('returnTitle')}</h3>
      <p className="rr-more rr-returns-sub">{t('returnSub')}</p>
      <div className="rr-returns-body">
        {inTen !== null ? (
          <div className="rr-returns-stat">
            <p className="rr-stat-big">{inTen === 0 ? t('returnStatLowBig') : t('returnStatBig', { n: inTen })}</p>
            <p className="rr-stat-text">{t('returnStatText')}</p>
            <p className="rr-stat-months">
              {said
                .map((m) => t(m.partial ? 'returnStatMonthOpen' : 'returnStatMonth', { month: name(m.month), back: m.cameBack, n: m.newGuests }))
                .join(' · ')}
            </p>
          </div>
        ) : null}
        <ul className="cr-bars cr-bars-day rr-bars" aria-label={t('returnTitle')}>
          {months.map((m) => (
            <li key={m.month} className={`cr-bar-col${m.partial ? ' is-today' : ''}`}>
              <span className={`cr-bar-top${m.pct !== null && m.pct === best ? ' is-peak' : ''}`} aria-hidden="true">
                {m.pct === null ? '–' : `${m.pct}%`}
              </span>
              <span className="cr-bar-slot">
                <span className={`cr-bar${m.pct !== null && m.pct === best ? ' is-peak' : ''}`} style={{ height: `${m.pct === null ? 0 : Math.max(2, m.pct)}%` }} />
              </span>
              <span className="cr-bar-tick" aria-hidden="true">{m.partial ? `${name(m.month)}*` : name(m.month)}</span>
              <span className="sr-only">
                {name(m.month)}: {m.newGuests === 0 ? t('returnNone') : m.pct === null ? t('returnFew', { n: m.newGuests }) : t('returnSr', { pct: m.pct, back: m.cameBack, n: m.newGuests })}
              </span>
            </li>
          ))}
        </ul>
      </div>
      {months.some((m) => m.partial) ? <p className="rr-more">{t('returnPartial')}</p> : null}
      {months.some((m) => m.pct === null && m.newGuests > 0) ? <p className="rr-more">{t('returnFewNote')}</p> : null}
    </div>
  );
}

/**
 * Owner, 2026-11-24 — regulars away twice as long as they usually are, most valuable first. Five, then "See all". The
 * WhatsApp button only opens a chat with their number and a hello: the owner writes and sends it, nothing is sent for them.
 * Someone who may not see guests is sent the count alone, and sees that.
 */
function Overdue({ overdue, words }: { overdue: NonNullable<RestaurantCustomersPage['overdue']>; words: CustomerWords }) {
  const t = useCustomersWords(words);
  // The guest's line, or the shop customer's (`miss-you.ts`).
  const { missYouFor, missYouTemplate } = missYouIn(words);
  const [all, setAll] = useState(false);
  /* Owner, 2026-11-26 — "missing you" messages: a ready line per guest, sent from the owner's own WhatsApp. */
  const [composing, setComposing] = useState(false);
  const session = useSession();
  const branchContext = useBranch();
  const business = session?.businessName ?? null;
  // The branch whose offers the Comeback treat may name. Every branch picked: none — the list holds every branch's
  // guests, and an offer published to one branch would be refused at the others' tills (review, 2026-11-27).
  const offersAt = branchContext.multi ? branchContext.choice : (session?.branches?.[0]?.id ?? null);
  const today = todayInZone(session?.timezone);
  const messaged = useMessaged(today);
  const title = (
    <h3 className="rr-list-title" id="rr-overdue-h">
      {t('overdueTitle')} <span className="rr-list-count">· {overdue.count}</span>
    </h3>
  );
  if (overdue.rows.length === 0) {
    return (
      <section className="rr-list" aria-labelledby="rr-overdue-h">
        {title}
        <p className="rr-line">{t('overdueCount', { n: overdue.count })}</p>
      </section>
    );
  }
  const rows = all ? overdue.rows : overdue.rows.slice(0, LIST_SHOWN);
  return (
    <section className="rr-list rr-people rr-overdue" aria-labelledby="rr-overdue-h">
      {title}
      <p className="rr-more rr-overdue-sub">{t('overdueSub')}</p>
      <button type="button" className="btn rr-miss-you" onClick={() => setComposing(true)}>
        <IconWhatsApp />
        {t('missYou.open')}
      </button>
      {composing ? (
        <MissYouSheet
          guests={overdue.rows}
          business={business}
          location={offersAt}
          todayISO={today}
          onClose={() => setComposing(false)}
          words={words}
        />
      ) : null}
      <ul>
        {rows.map((g) => (
          <li key={g.customerId}>
            {/* #3 — initials in a colour of their own: the app's Avatar, as on Home. */}
            <Avatar name={g.name ?? g.phone} id={g.customerId} size={36} />
            <span className="rr-list-name">
              {nameOrNumber(g.name, g.phone, t('hidden'))}
              {/* #4 — their habit, and how late they are, at a glance. */}
              <span className="rr-list-note">
                {t('overdueUsual', { gap: g.usualGapDays })}
                <Messaged ago={messaged.daysAgo(g.phone)} />
              </span>
            </span>
            <span className="rr-away">{t('overdueAway', { n: g.lastSeenDaysAgo })}</span>
            {/* #5 — a round button, not a pill: five green pills were the loudest thing on the screen. */}
            <a
              className="rr-wa"
              // Owner, 2026-11-26 — no name and no "Hi": the guest's own row sends the "misses you" line.
              href={whatsappHref(g.phone.replace(/\D/g, ''), missYouFor(missYouTemplate('miss', business), g.favouriteDish))}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t('overdueWaAria', { name: nameOrNumber(g.name, g.phone, t('hidden')) })}
              onClick={() => messaged.mark(g.phone)}
            >
              <IconWhatsApp />
            </a>
          </li>
        ))}
      </ul>
      {!all && overdue.rows.length > LIST_SHOWN ? (
        <button type="button" className="btn btn-ghost rr-see-all" onClick={() => setAll(true)}>
          {t('overdueAll', { n: overdue.count })}
        </button>
      ) : null}
      {all && overdue.count > overdue.rows.length ? <p className="rr-more">{t('overdueMore', { n: overdue.count - overdue.rows.length })}</p> : null}
    </section>
  );
}

/**
 * Owner, 2026-11-27 — "Points waiting to be used": guests who could spend their points today (at least the business's
 * minimum to redeem), points about to die first. A reminder per guest, or the sheet to send them all one by one.
 * Anyone not allowed to see guests gets the count only, like the overdue list.
 */
function PointsWaiting({ waiting, words }: { waiting: RestaurantPointsWaiting; words: CustomerWords }) {
  const t = usePointsWords(words);
  const [all, setAll] = useState(false);
  const [composing, setComposing] = useState(false);
  const session = useSession();
  const business = session?.businessName ?? null;
  const messaged = useMessaged(todayInZone(session?.timezone));
  const cap = waiting.redeemCapPct ?? 100;
  const title = (
    <h3 className="rr-list-title" id="rr-points-h">
      {t('title')} <span className="rr-list-count">· {waiting.count}</span>
    </h3>
  );
  if (waiting.rows.length === 0) {
    return (
      <section className="rr-list" aria-labelledby="rr-points-h">
        {title}
        <p className="rr-line">{t('count', { n: waiting.count })}</p>
      </section>
    );
  }
  const rows = all ? waiting.rows : waiting.rows.slice(0, LIST_SHOWN);
  return (
    <section className="rr-list rr-people rr-overdue rr-points" aria-labelledby="rr-points-h">
      {title}
      <p className="rr-more rr-overdue-sub">{t('sub')}</p>
      <button type="button" className="btn rr-miss-you" onClick={() => setComposing(true)}>
        <IconWhatsApp />
        {t('open')}
      </button>
      {composing ? <PointsSheet guests={waiting.rows} business={business} capPct={cap} onClose={() => setComposing(false)} words={words} /> : null}
      <ul>
        {rows.map((g) => (
          <li key={g.customerId}>
            <Avatar name={g.name ?? g.phone} id={g.customerId} size={36} />
            <span className="rr-list-name">
              {nameOrNumber(g.name, g.phone, t('guest'))}
              <span className="rr-list-note">
                {t('worth', { points: pointsNumber(g.points), worth: pointsRupees(g.worthMinor) })}
                <Messaged ago={messaged.daysAgo(g.phone)} />
              </span>
            </span>
            {g.expiring ? <span className="rr-away">{t('expires', { n: pointsNumber(g.expiring.points), date: shortDay(g.expiring.on) })}</span> : null}
            <a
              className="rr-wa"
              href={whatsappHref(g.phone.replace(/\D/g, ''), pointsFor(pointsTemplate(business, words), g, cap))}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t('waAria', { name: nameOrNumber(g.name, g.phone, t('guest')) })}
              onClick={() => messaged.mark(g.phone)}
            >
              <IconWhatsApp />
            </a>
          </li>
        ))}
      </ul>
      {!all && waiting.rows.length > LIST_SHOWN ? (
        <button type="button" className="btn btn-ghost rr-see-all" onClick={() => setAll(true)}>
          {t('all', { n: waiting.count })}
        </button>
      ) : null}
      {all && waiting.count > waiting.rows.length ? <p className="rr-more">{t('more', { n: waiting.count - waiting.rows.length })}</p> : null}
    </section>
  );
}

/**
 * Owner, 2026-11-27 — "fans of a dish who have not come back in 15 days": pick a dish, see who keeps ordering it and has
 * not been in, and send them one message naming it — row by row, or from the sheet. Anyone not allowed to see guests
 * gets each dish's count only.
 */
function DishFans({ fans, words }: { fans: RestaurantDishFans; words: CustomerWords }) {
  const t = useFansWords(words);
  const [chosen, setChosen] = useState(fans.dishes[0]?.key ?? '');
  const [all, setAll] = useState(false);
  const [composing, setComposing] = useState(false);
  const session = useSession();
  const business = session?.businessName ?? null;
  const messaged = useMessaged(todayInZone(session?.timezone));
  const dish = fans.dishes.find((d) => d.key === chosen) ?? fans.dishes[0];
  if (!dish) return null;
  const name = fanDish(dish.dish);
  const title = (
    <h3 className="rr-list-title" id="rr-fans-h">
      {t('title')} <span className="rr-list-count">· {fans.count}</span>
    </h3>
  );
  const sub = <p className="rr-more rr-overdue-sub">{t('sub', { orders: fans.minOrders, days: fans.awayDays })}</p>;
  const chips = (
    <div className="my-chips rr-fan-dishes" role="radiogroup" aria-label={t('pick')}>
      {fans.dishes.map((d) => (
        <button
          key={d.key}
          type="button"
          role="radio"
          aria-checked={d.key === dish.key}
          className={`my-chip${d.key === dish.key ? ' is-on' : ''}`}
          onClick={() => {
            setChosen(d.key);
            setAll(false);
          }}
        >
          {t('chip', { dish: fanDish(d.dish), n: d.fans })}
        </button>
      ))}
    </div>
  );
  if (dish.rows.length === 0) {
    return (
      <section className="rr-list rr-fans" aria-labelledby="rr-fans-h">
        {title}
        {sub}
        {chips}
      </section>
    );
  }
  const rows = all ? dish.rows : dish.rows.slice(0, LIST_SHOWN);
  const message = dishFansTemplate(dish.dish, business, words);
  return (
    <section className="rr-list rr-people rr-overdue rr-fans" aria-labelledby="rr-fans-h">
      {title}
      {sub}
      {chips}
      <button type="button" className="btn rr-miss-you" onClick={() => setComposing(true)}>
        <IconWhatsApp />
        {t('open', { dish: name })}
      </button>
      {composing ? (
        <GuestMessageSheet
          labels={sheetLabels(t)}
          title={t('sheetTitle', { dish: name })}
          initialText={message}
          hint={t('hint')}
          guests={dish.rows}
          meta={(g) => `${t('orders', { n: g.orders })} · ${t('away', { n: g.lastSeenDaysAgo })}`}
          messageFor={(text) => text}
          onClose={() => setComposing(false)}
        />
      ) : null}
      <ul>
        {rows.map((g) => (
          <li key={g.customerId}>
            <Avatar name={g.name ?? g.phone} id={g.customerId} size={36} />
            <span className="rr-list-name">
              {nameOrNumber(g.name, g.phone, t('guest'))}
              <span className="rr-list-note">
                {t('orders', { n: g.orders })}
                <Messaged ago={messaged.daysAgo(g.phone)} />
              </span>
            </span>
            <span className="rr-away">{t('away', { n: g.lastSeenDaysAgo })}</span>
            <a
              className="rr-wa"
              href={whatsappHref(g.phone.replace(/\D/g, ''), message)}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t('waAria', { name: nameOrNumber(g.name, g.phone, t('guest')), dish: name })}
              onClick={() => messaged.mark(g.phone)}
            >
              <IconWhatsApp />
            </a>
          </li>
        ))}
      </ul>
      {!all && dish.rows.length > LIST_SHOWN ? (
        <button type="button" className="btn btn-ghost rr-see-all" onClick={() => setAll(true)}>
          {t('all', { n: dish.fans })}
        </button>
      ) : null}
      {all && dish.fans > dish.rows.length ? <p className="rr-more">{t('more', { n: dish.fans - dish.rows.length })}</p> : null}
    </section>
  );
}

/** "· Messaged 3 days ago" after a guest's line, when any Guests list sent them something lately (`messaged.ts`). */
function Messaged({ ago }: { ago: number | null }) {
  const t = useTranslations('restaurantReports.customers');
  return ago === null ? null : <>{` · ${t('messaged', { n: ago })}`}</>;
}

/** #6 — Top guests: a rank, their initials, their visits, what they spent; "Most visits in these dates" says the order. */
function TopGuests({ top, money, words }: { top: RestaurantCustomersPage['top']; money: Money; words: CustomerWords }) {
  const t = useCustomersWords(words);
  if (top.length === 0) return null;
  return (
    <section className="rr-list rr-people rr-top-guests" aria-labelledby="rr-top-h">
      <h3 className="rr-list-title" id="rr-top-h">{t('top')}</h3>
      <p className="rr-more rr-overdue-sub">{t('topSub')}</p>
      <ol>
        {top.map((g, i) => (
          <li key={g.customerId ?? String(i)}>
            <span className="rr-rank" aria-hidden="true">{i + 1}</span>
            <Avatar name={g.name ?? g.phone ?? null} id={g.customerId ?? `hidden-${i}`} size={36} nobody={g.name === null && !g.phone} />
            <span className="rr-list-name">
              {nameOrNumber(g.name, g.phone, t('hidden'))}
              <span className="rr-list-note">{t('visits', { n: g.visits })}</span>
            </span>
            {g.salesMinor === null ? null : <span className="rr-list-value">{money(g.salesMinor)}</span>}
          </li>
        ))}
      </ol>
      <p className="rr-more">{t('perBranch')}</p>
    </section>
  );
}

/* ───────────────────────────── Tips ───────────────────────────── */

/** Where a tip's "Open" goes: the tab whose figures it is about. */
const TIP_TAB: Record<TipCard['rule'], RestaurantTab> = {
  sales_change: 'overview',
  busy_shift: 'sales',
  dish_move: 'items',
  cancelled: 'items',
  dish_cost_up: 'inventory',
  food_wasted: 'inventory',
  count_short: 'inventory',
  guests_back: 'customers',
  dish_brings_back: 'items',
};
const UNITS = ['kg', 'l', 'pcs'] as const;
const REASONS = ['spoiled', 'dropped', 'expired', 'other'] as const;

/**
 * Jira GRW-759 — at most three tips, each four short lines: what we saw, the numbers (both weeks), one thing to try, how
 * sure we are. A "why" line only when the numbers alone do not say it. Nothing at all to say: one line.
 */
export function TipsTab({ data, onOpen }: { data: RestaurantTipsPage; onOpen?: (tab: RestaurantTab) => void }) {
  const t = useTranslations('restaurantReports.tips');
  const tabs = useTranslations('restaurantReports.tabs');
  const locale = useLocale();
  const money: Money = (m) => rupees(m, locale);
  const pct = (v: number) => Math.round(Math.abs(v));
  const recipes = data.recipesShort ? <p className="rr-more">{t('recipesShort')}</p> : null;
  if (data.tips.length === 0) {
    return (
      <>
        <p className="rr-empty">{data.bills < data.minBills ? t('notEnough', { n: data.minBills }) : t('normal')}</p>
        {recipes}
      </>
    );
  }
  const unitOf = (u: string) => ((UNITS as readonly string[]).includes(u) ? t(`unit.${u as (typeof UNITS)[number]}`) : u);
  const reasonOf = (r: string) => ((REASONS as readonly string[]).includes(r) ? t(`reason.${r as (typeof REASONS)[number]}`) : r);
  const qtyOf = (thousandths: number) => (Math.abs(thousandths) / 1000).toLocaleString(intlLocale(locale), { maximumFractionDigits: 2 });
  const day = new Intl.DateTimeFormat(intlLocale(locale), { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const asDay = (iso: string) => day.format(new Date(`${iso}T00:00:00Z`));
  const w = data.tips[0]!.windows;
  const card = (tip: TipCard) => {
    const p = tip.payload;
    if (p.rule === 'sales_change') {
      const sameSpend = p.previousAverageBill > 0 && Math.abs(p.averageBill - p.previousAverageBill) / p.previousAverageBill <= 0.05;
      return {
        saw: t(p.pct >= 0 ? 'salesUp' : 'salesDown', { pct: pct(p.pct) }),
        numbers: t('salesNumbers', { now: money(p.sales), before: money(p.previousSales), bills: p.bills, prevBills: p.previousBills }),
        why: sameSpend && p.bills !== p.previousBills ? t(p.bills < p.previousBills ? 'fewerPeople' : 'morePeople') : null,
        tryThis: t(p.pct >= 0 ? 'salesTryUp' : 'salesTryDown'),
      };
    }
    if (p.rule === 'busy_shift') {
      return {
        saw: t(p.pct >= 0 ? 'busyUp' : 'busyDown', { block: t(`block.${p.block}`), pct: pct(p.pct) }),
        numbers: t('busyNumbers', { now: money(p.sales), before: money(p.previousSales) }),
        why: null,
        tryThis: t('busyTry'),
      };
    }
    if (p.rule === 'dish_move') {
      return {
        saw: t(p.pct >= 0 ? 'dishUp' : 'dishDown', { name: p.name }),
        numbers: t('dishNumbers', { qty: p.qty, prevQty: p.previousQty, now: money(p.sales), before: money(p.previousSales) }),
        why: null,
        tryThis: t('dishTry', { name: p.name }),
      };
    }
    if (p.rule === 'dish_cost_up') {
      return {
        saw: t('dishCostTitle', { name: p.name, now: money(p.perPlate), before: money(p.previousPerPlate) }),
        numbers: [
          p.ingredient ? t('dishCostIngredient', { ingredient: p.ingredient.name, before: money(p.ingredient.previousPrice), now: money(p.ingredient.price), unit: unitOf(p.ingredient.unit) }) : null,
          t('dishCostEstimate', { amount: money(p.extraMonthly) }),
        ].filter(Boolean).join(' '),
        why: null,
        tryThis: t('dishCostTry'),
      };
    }
    if (p.rule === 'food_wasted') {
      return {
        saw: t('wastedTitle', { amount: money(p.wastedMinor) }),
        numbers: [t('wastedNumbers', { pct: Math.round(p.pct) }), p.material ? t('wastedMost', { material: p.material, reason: p.reason ? reasonOf(p.reason) : '—' }) : null].filter(Boolean).join(' '),
        why: null,
        tryThis: t('wastedTry'),
      };
    }
    if (p.rule === 'guests_back') {
      return {
        saw: t(p.pct >= 0 ? 'guestsUp' : 'guestsDown', { n: p.cameBack, before: p.previousCameBack }),
        numbers: t('guestsNumbers', { guests: p.guests, prevGuests: p.previousGuests }),
        why: null,
        tryThis: t('guestsTry'),
      };
    }
    if (p.rule === 'count_short') {
      return {
        saw: t('countTitle', { name: p.name, qty: qtyOf(p.diffQty), unit: unitOf(p.unit) }),
        numbers: t('countNumbers', { pct: Math.round(p.pct), expected: qtyOf(p.expectedQty), unit: unitOf(p.unit), amount: money(Math.abs(p.diffMinor)) }),
        why: null,
        tryThis: t('countTry'),
      };
    }
    if (p.rule === 'dish_brings_back') {
      return {
        saw: t('backTitle', { name: p.name }),
        numbers: t('backNumbers', { pct: p.pct, all: p.allPct }),
        why: t('backWhy', { n: p.firstTimers, from: asDay(p.from), to: asDay(p.to) }),
        tryThis: t('backTry'),
      };
    }
    return {
      saw: t('cancelledTitle', { n: p.qty }),
      numbers: [t('cancelledNumbers', { amount: money(p.minor), pct: Math.round(p.pctOfSales) }), p.topReason ? t('cancelledReason', { reason: p.topReason, n: p.topReasonQty }) : null].filter(Boolean).join(' '),
      why: null,
      tryThis: t('cancelledTry'),
    };
  };
  const when = data.builtAt ? new Intl.DateTimeFormat(intlLocale(locale), { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(data.builtAt)) : '';
  return (
    <>
      <p className="rr-more rr-tip-window">{t('window', { from: asDay(w.from), to: asDay(w.to) })}</p>
      {data.stale ? <p className="rr-more">{t('stale', { when })}</p> : null}
      <ol className="rr-tips">
        {data.tips.map((tip) => {
          const c = card(tip);
          return (
            <li key={tip.rule} className="cr-card rr-tip">
              <p className="rr-tip-saw">{c.saw}</p>
              <p className="rr-tip-numbers">{c.numbers}</p>
              {c.why ? <p className="rr-tip-why">{c.why}</p> : null}
              <p className="rr-tip-try">{c.tryThis}</p>
              <div className="rr-tip-foot">
                <span className="rr-tip-sure">{tip.rule === 'dish_brings_back' ? t(`sureGuests.${tip.sure}`, { n: tip.bills }) : t(`sure.${tip.sure}`, { n: tip.bills })}</span>
                {onOpen ? (
                  <button type="button" className="btn btn-ghost rr-tip-open" onClick={() => onOpen(TIP_TAB[tip.rule])}>
                    {t('open')} · {tabs(TIP_TAB[tip.rule])}
                  </button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
      {recipes}
    </>
  );
}

/* ───────────────────────────── The screen ───────────────────────────── */

export function RestaurantReports({ initialTab = 'overview' }: { initialTab?: RestaurantTab }) {
  const t = useTranslations('restaurantReports');
  const session = useSession();
  const mayOpen = useMayOpen();
  const todayISO = todayInZone(session?.timezone);
  const branches = session?.branches ?? [];
  const branchContext = useBranch();
  const branch = branchContext.ready && branchContext.multi ? (branchContext.choice ?? '') : '';
  const ready = branchContext.ready || branches.length <= 1;
  const areas = useAreas();
  const takesDelivery = (areas.deliveryApps ?? []).length > 0;
  const tabs = RESTAURANT_TABS.filter(
    (k) => (k !== 'inventory' || mayOpen('/inventory/reports')) && (k !== 'expenses' || mayOpen('/reports/expenses')) && (k !== 'delivery' || takesDelivery),
  );
  const [tab, setTab] = useState<RestaurantTab>(tabs.includes(initialTab) ? initialTab : 'overview');
  /*
   * UI 2026-12-17 — on a phone the tabs scroll sideways, and a tab opened by its link (Delivery apps, Expenses) sat past the right
   * edge: the screen named nothing the owner could see. The chosen tab is brought into the strip — sideways only, the page stays put.
   */
  const tabsRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const strip = tabsRef.current;
    const on = strip?.querySelector<HTMLElement>('.srp-nav-tab.is-active');
    if (!strip || !on || strip.scrollWidth <= strip.clientWidth) return;
    const left = on.offsetLeft - strip.offsetLeft;
    if (left < strip.scrollLeft || left + on.offsetWidth > strip.scrollLeft + strip.clientWidth) {
      strip.scrollLeft = Math.max(0, left - (strip.clientWidth - on.offsetWidth) / 2);
    }
  }, [tab]);
  const [dates, setDates] = useState(() => defaultReportRange(todayISO));
  const [expSlot, setExpSlot] = useState<HTMLElement | null>(null);
  const spent = useExpensesSpent(dates.fromISO, dates.toISO, branch, tab === 'overview');
  const spentMinor = spent !== null && spent !== 'loading' ? spent.totalMinor : null;
  const spentByDay = spent === 'loading' ? 'loading' : (spent?.byDay ?? null);
  // Code review 2026-12-27 #1 — the Overview chart's Sales | Profit, kept here so new dates or a branch do not reset it.
  const [overviewChart, setOverviewChart] = useState<OverviewChart>('sales');
  /*
   * The data is kept WITH the tab, dates and branch it was read for. Found by the restaurant browser suite: on a tab switch
   * React draws once with the new tab before the effect clears the old data, and the Sales tab drew the Overview's payload
   * (no `moneyIn`) and crashed. Data for another key is never drawn — the placeholder is, until this key's arrives.
   */
  const key = `${tab}|${dates.fromISO}|${dates.toISO}|${branch}`;
  const [loaded, setLoaded] = useState<{ key: string; value: unknown } | null>(null);
  const data = loaded?.key === key ? loaded.value : null;
  const [failed, setFailed] = useState(false);
  const [cancelled, setCancelled] = useState<RestaurantCancelledPage | 'loading' | 'failed' | null>(null);
  const seq = useRef(0);

  /*
   * Owner, 2026-11-24 — what a tab read is kept in memory (report-cache.ts), under who is signed in as well as the tab,
   * dates and branch. Going back to a tab draws it at once with no request; past its freshness it is drawn at once AND
   * read again quietly. "Try again" always reads afresh. Only the tab on screen is ever read.
   */
  // QA #7 — the branches this person may see are part of who they are here: two businesses never share a cache entry even
  // when one phone has the same name and role in both.
  const who = `${session?.phone ?? ''}|${session?.businessName ?? ''}|${session?.role ?? ''}|${branches.map((b) => b.id).sort().join(',')}`;
  const load = useCallback(
    async (force = false) => {
      // Expenses and Delivery apps read their own days and branch: nothing to read here.
      if (!ready || tab === 'expenses' || tab === 'delivery') return;
      const mine = ++seq.current;
      const forKey = key;
      const cacheKey = `${who}|${forKey}`;
      setFailed(false);
      setCancelled(null);
      const hit = force ? undefined : peek<unknown>(cacheKey);
      if (hit) {
        setLoaded({ key: forKey, value: hit.value });
        if (isFresh(hit, freshFor(dates.toISO, todayISO))) return;
      }
      const q = { from: dates.fromISO, to: dates.toISO, location: branch || undefined };
      const read = async (): Promise<unknown> => {
        if (tab === 'tips') return api.restaurantReport<RestaurantTipsPage>('tips', q);
        if (tab === 'customers') return api.restaurantReport<RestaurantCustomersPage>('customers', q);
        if (tab === 'inventory') {
          const days = Math.round((Date.parse(dates.toISO) - Date.parse(dates.fromISO)) / 86_400_000) + 1;
          return days > 92 ? 'too_long' : api.foodCostReport(q);
        }
        return api.restaurantReport(tab, q);
      };
      try {
        const res = await fetchOnce(cacheKey, read);
        if (mine === seq.current) setLoaded({ key: forKey, value: res });
      } catch {
        // A failed quiet refresh keeps the figures already on screen; only a first read shows the error.
        if (mine !== seq.current || hit) return;
        if (tab === 'inventory') setLoaded({ key: forKey, value: 'failed' });
        else setFailed(true);
      }
    },
    [ready, dates.fromISO, dates.toISO, branch, tab, key, who, todayISO],
  );
  useEffect(() => {
    void load();
  }, [load]);

  /*
   * Owner, 2026-11-24 — the Overview's "Worth a look" says how many tips there are this week. Read with the Tips tab's
   * own cache key, so opening Tips afterwards draws at once; a failed read simply leaves the line out.
   */
  const [tipCount, setTipCount] = useState<number | null>(null);
  useEffect(() => {
    if (!ready || tab !== 'overview' || !tabs.includes('tips')) return;
    let gone = false;
    const tipsKey = `${who}|tips|${dates.fromISO}|${dates.toISO}|${branch}`;
    const hit = peek<RestaurantTipsPage>(tipsKey);
    if (hit) setTipCount(hit.value.tips.length);
    if (hit && isFresh(hit, freshFor(dates.toISO, todayISO))) return;
    fetchOnce(tipsKey, () => api.restaurantReport<RestaurantTipsPage>('tips', { from: dates.fromISO, to: dates.toISO, location: branch || undefined }))
      .then((r) => {
        if (!gone) setTipCount(r.tips.length);
      })
      .catch(() => {});
    return () => {
      gone = true;
    };
    // `tabs` is derived each render; whether it holds Tips is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, tab, who, dates.fromISO, dates.toISO, branch, todayISO, tabs.includes('tips')]);

  // The tab is in the address, so a reload or a shared link opens the same one.
  const choose = (k: RestaurantTab) => {
    setTab(k);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('view', k);
      window.history.replaceState(null, '', url.toString());
    } catch {
      /* the tab still changes */
    }
  };

  const openCancelled = async () => {
    if (cancelled !== null && cancelled !== 'failed') return;
    const cacheKey = `${who}|cancelled|${dates.fromISO}|${dates.toISO}|${branch}`;
    const hit = peek<RestaurantCancelledPage>(cacheKey);
    if (hit && isFresh(hit, freshFor(dates.toISO, todayISO))) return setCancelled(hit.value);
    setCancelled('loading');
    try {
      setCancelled(
        await fetchOnce(cacheKey, () =>
          api.restaurantReport<RestaurantCancelledPage>('cancelled', { from: dates.fromISO, to: dates.toISO, location: branch || undefined }),
        ),
      );
    } catch {
      setCancelled('failed');
    }
  };

  const changeDates = (fromISO: string, toISO: string, changed: ChangedEnd) => {
    const iso = /^\d{4}-\d{2}-\d{2}$/;
    if (!iso.test(fromISO) || !iso.test(toISO)) return;
    setDates(clampReportRange(fromISO, toISO, todayISO, changed));
  };

  return (
    <div className="cr rr">
      <nav ref={tabsRef} className="srp-nav srp-nav-links rr-tabs" aria-label={t('tabsLabel')}>
        {tabs.map((k) => (
          <button key={k} type="button" className={`srp-nav-tab ${k === tab ? 'is-active' : ''}`} aria-current={k === tab ? 'page' : undefined} onClick={() => choose(k)}>
            {t(`tabs.${k}`)}
          </button>
        ))}
      </nav>
      {/* Tips are always the last 7 finished days against the 7 before: no dates to pick. */}
      {/* Jira GRW-794 — Delivery apps picks a checked file's week instead of typed dates. */}
      <div className="cr-toolbar" hidden={tab === 'tips' || tab === 'delivery'}>
        <ReportDates from={dates.fromISO} to={dates.toISO} today={todayISO} labels={{ group: t('rangeLabel'), from: t('from'), to: t('to') }} onChange={changeDates} />
        {/* Owner, 2026-12-12 — Expenses' Add button sits beside the dates (ExpensesReport puts it here). */}
        {tab === 'expenses' ? <span ref={setExpSlot} className="exp-slot" /> : null}
      </div>
      {tab === 'expenses' ? (
        <ExpensesReport from={dates.fromISO} to={dates.toISO} addSlot={expSlot} />
      ) : tab === 'delivery' ? (
        <DeliveryPayoutReport />
      ) : failed ? (
        <div className="ord-state" role="alert">
          <p>{t('error')}</p>
          <button type="button" className="btn" onClick={() => void load(true)}>
            {t('retry')}
          </button>
        </div>
      ) : data === null ? (
        <div className="cr-card cr-skeleton" aria-busy="true" />
      ) : tab === 'overview' ? (
        <OverviewTab data={data as RestaurantOverviewPage} todayISO={todayISO} tipCount={tipCount} onOpen={choose} spentMinor={spentMinor} spentByDay={spentByDay} chart={overviewChart} onChart={setOverviewChart} />
      ) : tab === 'sales' ? (
        <SalesTab data={data as RestaurantSalesPage} />
      ) : tab === 'items' ? (
        <ItemsTab data={data as RestaurantItemsPage} cancelled={cancelled} onOpenCancelled={() => void openCancelled()} />
      ) : tab === 'customers' ? (
        <CustomersTab data={data as RestaurantCustomersPage} />
      ) : tab === 'tips' ? (
        <TipsTab data={data as RestaurantTipsPage} onOpen={choose} />
      ) : (
        <InventoryTab data={data as FoodCostReportPage | 'too_long' | 'failed'} />
      )}
    </div>
  );
}
