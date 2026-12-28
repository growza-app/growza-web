import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Bars, chartFitter, pickTicks, printTicks, thinTicks } from './RestaurantReports';

/**
 * Blind QA, 2026-12-28 — on a long range the dates under the day chart ran into each other ("21 DeToday" at 344px), and a
 * one-day chart's date sat about 108px from its bar. Which dates show is measured; each sits under its own bar.
 */
const PLOT = { left: 60, right: 300 };
/** A date `width` px wide centred on column `i` of `n` columns across the plot, or held inside it at the edges. */
const at = (i: number, n: number, width: number) => {
  const col = (PLOT.right - PLOT.left) / n;
  const centre = PLOT.left + col * (i + 0.5);
  if (i === 0 && width > col) return { left: PLOT.left, right: PLOT.left + width };
  if (i === n - 1 && width > col) return { left: PLOT.right - width, right: PLOT.right };
  return { left: centre - width / 2, right: centre + width / 2 };
};
const shownOf = (s: boolean[]) => s.flatMap((x, i) => (x ? [i] : []));
const apart = (boxes: ReadonlyArray<{ left: number; right: number } | null>, s: boolean[], gap: number) => {
  const kept = shownOf(s).map((i) => boxes[i]!);
  return kept.every((b, n) => n === 0 || kept[n - 1]!.right + gap <= b.left);
};

describe('pickTicks — which dates fit under the bars', () => {
  // 31 days, named as the Overview names them: the first, every 7th back from the last (never within 3 of the first), today.
  const named31 = [0, 9, 16, 23, 30];
  const boxes31 = (width: number, today = width) => Array.from({ length: 31 }, (_, i) => (named31.includes(i) ? at(i, 31, i === 30 ? today : width) : null));

  it('keeps every date when all of them fit (a wide laptop chart)', () => {
    const wide = { left: 0, right: 1200 };
    const boxes = Array.from({ length: 31 }, (_, i) => {
      if (!named31.includes(i)) return null;
      const c = (1200 / 31) * (i + 0.5);
      return { left: Math.max(0, c - 20), right: Math.min(1200, c + 20) };
    });
    expect(shownOf(pickTicks(boxes, 4, wide, [30]))).toEqual(named31);
  });

  it('31 days at 344px: "21 Dec" ran into "Today" — it alone is dropped; the first day and the other weeks stay', () => {
    // 240px plot, 7.7px columns; "1 Dec" 40px from the left edge, "Today" 36px to the right edge, weeks 40px centred.
    const boxes = boxes31(40, 36);
    const s = pickTicks(boxes, 4, PLOT, [30]);
    expect(s[30]).toBe(true);
    expect(s[0]).toBe(true);
    expect(s[23]).toBe(false);
    expect(apart(boxes, s, 4)).toBe(true);
    expect(shownOf(s)).toEqual([0, 9, 16, 30]);
  });

  it('at 150% text the dates are wider: fewer stay, never today, never touching', () => {
    const boxes = boxes31(60, 54);
    const s = pickTicks(boxes, 6, PLOT, [30]);
    expect(s[30]).toBe(true);
    expect(apart(boxes, s, 6)).toBe(true);
    expect(shownOf(s).length).toBeGreaterThanOrEqual(2);
  });

  it('never drops today or the last day, even when the first day would touch it — the first one goes', () => {
    const boxes = [{ left: 60, right: 200 }, { left: 150, right: 300 }];
    expect(pickTicks(boxes, 4, PLOT, [1])).toEqual([false, true]);
  });

  it('a gap of exactly the least space is apart; one pixel less touches', () => {
    expect(pickTicks([{ left: 60, right: 100 }, { left: 104, right: 140 }], 4, PLOT)).toEqual([true, true]);
    expect(pickTicks([{ left: 60, right: 100 }, { left: 103, right: 140 }], 4, PLOT)).toEqual([false, true]);
  });

  it('drops a date between that would hang over the scale or past the card', () => {
    const boxes = [{ left: 60, right: 90 }, { left: 40, right: 140 }, null, { left: 280, right: 310 }, { left: 260, right: 300 }];
    expect(pickTicks(boxes, 4, PLOT)).toEqual([true, false, false, false, true]);
  });

  it('nothing named: nothing shown; one bar: its date shown', () => {
    expect(pickTicks([null, null], 4, PLOT)).toEqual([false, false]);
    expect(pickTicks([at(0, 1, 40)], 4, PLOT)).toEqual([true]);
  });

  it('a week of dates in Hindi at 150%: the wide first date drops its neighbour, the rest stay evenly spaced back from today', () => {
    // 7 columns of 34px; "22 दिस॰" 64px from the left edge, the days' "23"… 18px, "आज" 26px.
    const boxes = Array.from({ length: 7 }, (_, i) => at(i, 7, i === 0 ? 64 : i === 6 ? 26 : 18));
    const s = pickTicks(boxes, 6, PLOT, [6]);
    expect(s[0]).toBe(true);
    expect(s[6]).toBe(true);
    expect(s[1]).toBe(false);
    expect(apart(boxes, s, 6)).toBe(true);
  });
});

/** A chart as the browser lays it out: `n` columns across the plot, a date in the columns `named` names. */
const laidOut = (n: number, named: number[], width: number, todayAt = n - 1, drawn = { hidden: false }) => {
  const col = (PLOT.right - PLOT.left) / n;
  const rect = (left: number, right: number) => ({ left, right, width: right - left });
  const ticks = new Map<number, { classList: Set<string> & { add: (c: string) => void; remove: (c: string) => void; toggle: (c: string, on: boolean) => void }; getBoundingClientRect: () => ReturnType<typeof rect>; closest: (q: string) => unknown }>();
  const cols = Array.from({ length: n }, (_, i) => {
    const li = {
      classList: { contains: (c: string) => c === 'is-today' && i === todayAt },
      getBoundingClientRect: () => rect(PLOT.left + col * i, PLOT.left + col * (i + 1)),
      querySelector: () => ticks.get(i) ?? null,
    };
    if (named.includes(i)) {
      const b = at(i, n, width);
      const cls = new Set<string>() as Set<string> & { add: (c: string) => void; remove: (c: string) => void; toggle: (c: string, on: boolean) => void };
      cls.remove = (c: string) => void cls.delete(c);
      cls.toggle = (c: string, on: boolean) => void (on ? cls.add(c) : cls.delete(c));
      ticks.set(i, { classList: cls, getBoundingClientRect: () => (drawn.hidden ? rect(0, 0) : rect(b.left, b.right)), closest: (q: string) => (q === '.is-today' && i === todayAt ? li : null) });
    }
    return li;
  });
  const ul = {
    querySelectorAll: (q: string) =>
      q === '.cr-bar-col:not(.rr-ycol)' ? cols : q === '.cr-bar-col:not(.rr-ycol) .rr-tick' ? [...ticks.entries()].sort(([a], [b]) => a - b).map(([, t]) => t) : [],
  };
  const hidden = () => [...ticks.entries()].filter(([, t]) => t.classList.has('is-thinned')).map(([i]) => i);
  return { ul: ul as unknown as HTMLElement, hidden, ticks, drawn };
};

describe('thinTicks — measures the drawn dates and hides the ones that would touch, from sight only', () => {
  it('31 days at 344px: hides the week that touches today, keeps the first day and today; a later fit starts afresh', () => {
    const c = laidOut(31, [0, 9, 16, 23, 30], 40);
    thinTicks(c.ul, 4);
    expect(c.hidden()).toEqual([23]);
    // Measured again (a wider window): the old choice is cleared before measuring.
    for (const t of c.ticks.values()) t.classList.add('is-thinned');
    thinTicks(c.ul, 4);
    expect(c.hidden()).toEqual([23]);
  });

  it('printing shows only the first date and today', () => {
    const c = laidOut(31, [0, 9, 16, 23, 30], 10);
    thinTicks(c.ul, 4);
    expect(c.hidden()).toEqual([]);
    printTicks(c.ul);
    expect(c.hidden()).toEqual([9, 16, 23]);
  });
});

describe('Bars — each date in a box of its own, still read in full by a screen reader', () => {
  const day = (d: number, tick: string) => ({ key: `2026-12-${d}`, tick, full: `Mon ${d} Dec`, minor: d * 10_000 });

  it('a date (and today) is wrapped for measuring; a column with no name has no box; every day keeps its full date', () => {
    const html = renderToStaticMarkup(
      createElement(Bars, { points: [day(26, '26 Dec'), day(27, ''), day(28, '28 Dec')], money: (m: number | null) => `₹${(m ?? 0) / 100}`, label: 'Sales by day', today: { key: '2026-12-28', word: 'Today' } }),
    );
    expect(html).toContain('<span class="cr-bar-tick rr-xname" aria-hidden="true"><span class="rr-tick">26 Dec</span></span>');
    expect(html).toContain('<span class="cr-bar-tick rr-xname" aria-hidden="true"></span>');
    expect(html).toContain('<span class="rr-tick">Today</span>');
    expect(html).not.toContain('28 Dec</span></span>');
    for (const d of [26, 27, 28]) expect(html).toContain(`Mon ${d} Dec`);
  });
});

describe('chartFitter — when the chart is measured', () => {
  const fitter = (c: ReturnType<typeof laidOut>, state = { printing: false }) => {
    const queued: Array<() => void> = [];
    const f = chartFitter(c.ul, state, { gap: () => 4, later: (again) => queued.push(again), retries: 3 });
    return { ...f, queued, state };
  };

  it('printing: a fit while the page prints (a ResizeObserver on the print layout) keeps the first and last date', () => {
    const c = laidOut(31, [0, 9, 16, 23, 30], 10);
    const f = fitter(c);
    f.fit();
    expect(c.hidden()).toEqual([]);
    f.beforePrint();
    expect(c.hidden()).toEqual([9, 16, 23]);
    f.fit();
    expect(c.hidden()).toEqual([9, 16, 23]);
    expect(f.state.printing).toBe(true);
    f.afterPrint();
    expect(f.state.printing).toBe(false);
    expect(c.hidden()).toEqual([]);
  });

  it('a new fitter on a render during printing reads the same flag, so it keeps the print choice too', () => {
    const c = laidOut(31, [0, 9, 16, 23, 30], 10);
    const state = { printing: false };
    fitter(c, state).beforePrint();
    fitter(c, state).fit();
    expect(c.hidden()).toEqual([9, 16, 23]);
  });

  it('a chart drawn hidden (every date 0 wide) is measured again later, and thinned once it shows', () => {
    const c = laidOut(31, [0, 9, 16, 23, 30], 40, 30, { hidden: true });
    const f = fitter(c);
    f.fit();
    expect(c.hidden()).toEqual([]);
    expect(f.queued).toHaveLength(1);
    c.drawn.hidden = false;
    f.queued.shift()!();
    expect(c.hidden()).toEqual([23]);
    expect(f.queued).toHaveLength(0);
  });

  it('a chart that stays hidden asks again at most `retries` times in a row', () => {
    const c = laidOut(7, [0, 1, 2, 3, 4, 5, 6], 20, 6, { hidden: true });
    const f = fitter(c);
    f.fit();
    while (f.queued.length) f.queued.shift()!();
    // The first fit and three more.
    expect(f.queued).toHaveLength(0);
    const calls: number[] = [];
    const counted = chartFitter(c.ul, { printing: false }, { gap: () => 4, later: (again) => (calls.push(1), calls.length < 10 ? again() : undefined), retries: 3 });
    counted.fit();
    expect(calls).toHaveLength(3);
  });
});
