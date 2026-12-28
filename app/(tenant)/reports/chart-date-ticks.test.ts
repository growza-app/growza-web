import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Bars, chartFitter, pickTicks, printTicks, shortForms, thinTicks, watchChart, watchPrinting, pagePrint, type ChartEnv, type TickBox } from './RestaurantReports';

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

/** The step between the shown names, counted back from the last; the first name may sit off the step. */
const steps = (shown: number[]) => {
  const back = [...shown].reverse();
  const d = back.slice(1).map((i, n) => back[n]! - i);
  return d.length > 1 && d[d.length - 1] !== d[0] ? d.slice(0, -1) : d;
};

describe('pickTicks — every day named, an even step of them shown (blind QA re-test)', () => {
  it('14 days at 1440px (87px a day, names 38px): all fourteen show', () => {
    const wide = { left: 0, right: 1218 };
    const boxes = Array.from({ length: 14 }, (_, i) => ({ left: 87 * i + 24, right: 87 * i + 62 }));
    expect(shownOf(pickTicks(boxes, 4, wide, [13]))).toEqual(Array.from({ length: 14 }, (_, i) => i));
  });

  it('a week at 344px and 150% text: not "22, 24, 25, 26, Today" but every 2nd day back from today; the wide first day, touching, goes', () => {
    // 34px a day; "22 दिस॰" 72px from the left edge (reaching day 2's name), the days' "23"… 27px, "Today" 34px.
    const boxes = Array.from({ length: 7 }, (_, i) => at(i, 7, i === 0 ? 72 : i === 6 ? 34 : 27));
    const s = pickTicks(boxes, 6, PLOT, [6]);
    expect(shownOf(s)).toEqual([2, 4, 6]);
    expect(new Set(steps(shownOf(s))).size).toBe(1);
  });

  it('31 days, every day named "1 Dec"…: the smallest even step that fits, today kept, the first added only when clear', () => {
    for (const [width, gap] of [[36, 4], [40, 4], [54, 6], [60, 6]] as const) {
      const boxes = Array.from({ length: 31 }, (_, i) => at(i, 31, width));
      const s = pickTicks(boxes, gap, PLOT, [30]);
      const shown = shownOf(s);
      expect(s[30], `${width}px`).toBe(true);
      expect(apart(boxes, s, gap), `${width}px`).toBe(true);
      expect(new Set(steps(shown)).size, `${width}px: ${shown}`).toBe(1);
      // The step is the smallest: one less would make two of them touch.
      const k = steps(shown)[0]!;
      const tighter = Array.from({ length: 31 }, (_, i) => i).filter((i) => (30 - i) % (k - 1) === 0);
      if (k > 1) expect(tighter.some((i, n) => n > 0 && boxes[tighter[n - 1]!]!.right + gap > boxes[i]!.left), `${width}px: step ${k - 1} would fit`).toBe(true);
    }
  });
});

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

  it('five names, "21 Dec" running into "Today": every 2nd one back from today stays (even), the first day is on that step', () => {
    // 240px plot, 7.7px columns; "1 Dec" 40px from the left edge, "Today" 36px to the right edge, weeks 40px centred.
    const boxes = boxes31(40, 36);
    const s = pickTicks(boxes, 4, PLOT, [30]);
    expect(s[30]).toBe(true);
    expect(s[0]).toBe(true);
    expect(s[23]).toBe(false);
    expect(s[9]).toBe(false);
    expect(apart(boxes, s, 4)).toBe(true);
    expect(shownOf(s)).toEqual([0, 16, 30]);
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

  it('a week of dates in Hindi at 150%: the wide first date touching its neighbour is dropped, not the whole step', () => {
    // 7 columns of 34px; "22 दिस॰" 64px from the left edge, the days' "23"… 18px, "आज" 26px.
    const boxes = Array.from({ length: 7 }, (_, i) => at(i, 7, i === 0 ? 64 : i === 6 ? 26 : 18));
    const s = pickTicks(boxes, 6, PLOT, [6]);
    expect(shownOf(s)).toEqual([1, 2, 3, 4, 5, 6]);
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
  it('31 days at 344px: hides every other name back from today, evenly; a later fit starts afresh', () => {
    const c = laidOut(31, [0, 9, 16, 23, 30], 40);
    thinTicks(c.ul, 4);
    expect(c.hidden()).toEqual([9, 23]);
    // Measured again (a wider window): the old choice is cleared before measuring.
    for (const t of c.ticks.values()) t.classList.add('is-thinned');
    thinTicks(c.ul, 4);
    expect(c.hidden()).toEqual([9, 23]);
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
    expect(c.hidden()).toEqual([9, 23]);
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

describe('chartFitter while printing — the paper’s choice, also for dates added or a chart mounted then', () => {
  it('a fit while printing print-thins the dates (dates React added during print are not left on the screen’s rules)', () => {
    const c = laidOut(31, [0, 9, 16, 23, 30], 10);
    // Printing already, before this chart ever fitted: its first fit gives the first date and today only.
    chartFitter(c.ul, { printing: true }, { gap: () => 4, later: () => {} }).fit();
    expect(c.hidden()).toEqual([9, 16, 23]);
  });

  it('the print media alone (no beforeprint seen) prints the first date and today too', () => {
    const c = laidOut(31, [0, 9, 16, 23, 30], 10);
    chartFitter(c.ul, { printing: false }, { gap: () => 4, later: () => {}, printMedia: () => true }).fit();
    expect(c.hidden()).toEqual([9, 16, 23]);
  });

  it('the page-wide flag: set by beforeprint, cleared by afterprint, listened for once', () => {
    const heard: Record<string, Array<() => void>> = {};
    const win = { addEventListener: (type: string, fn: () => void) => (heard[type] ??= []).push(fn) } as unknown as Window;
    watchPrinting(win);
    watchPrinting(win);
    expect(heard.beforeprint).toHaveLength(1);
    heard.beforeprint![0]!();
    expect(pagePrint.printing).toBe(true);
    // A chart that mounts now (watchChart reads the page-wide flag by default) prints at once.
    const c = laidOut(31, [0, 9, 16, 23, 30], 10);
    const stop = watchChart(c.ul, fakeEnv().env);
    expect(c.hidden()).toEqual([9, 16, 23]);
    heard.afterprint![0]!();
    expect(pagePrint.printing).toBe(false);
    stop();
  });
});

/** A stand-in browser: counts observers, observes and timers, and lets a test run the late calls by hand. */
function fakeEnv(opts: { resize?: boolean; intersect?: boolean } = {}) {
  const n = { observers: 0, observes: 0, timers: 0, cleared: 0 };
  const timers: Array<() => void> = [];
  let fonts!: () => void;
  const listeners = new Map<string, Set<() => void>>();
  class IO {
    constructor(public cb: (seen: Array<{ isIntersecting: boolean }>) => void) {
      n.observers++;
      ios.push(this);
    }
    observe() {
      n.observes++;
    }
    disconnect() {}
  }
  const ios: IO[] = [];
  class RO {
    constructor(public cb: () => void) {}
    observe() {}
    disconnect() {}
  }
  const env: ChartEnv = {
    ResizeObserver: opts.resize ? RO : null,
    IntersectionObserver: opts.intersect ? IO : null,
    setTimeout: (fn) => (n.timers++, timers.push(fn)),
    clearTimeout: () => void n.cleared++,
    on: (type, fn) => void (listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(fn),
    off: (type, fn) => void listeners.get(type)?.delete(fn),
    fontsReady: new Promise<void>((r) => (fonts = r)),
    rootPx: () => 16,
    printMedia: () => false,
  };
  return { env, n, timers, ios, listeners, fontsLoad: () => fonts() };
}

describe('watchChart — after its cleanup, a late call does nothing', () => {
  it('no IntersectionObserver: the pending timer is cleared, and a late fit (fonts, the old timer) adds no timer', async () => {
    const c = laidOut(31, [0, 9, 16, 23, 30], 40, 30, { hidden: true });
    const f = fakeEnv();
    const stop = watchChart(c.ul, f.env, { printing: false });
    expect(f.n.timers).toBe(1);
    stop();
    expect(f.n.cleared).toBe(1);
    expect([...f.listeners.values()].every((l) => l.size === 0)).toBe(true);
    f.fontsLoad();
    await Promise.resolve();
    await Promise.resolve();
    f.timers[0]!();
    expect(f.n.timers).toBe(1);
    expect(c.hidden()).toEqual([]);
  });

  it('with IntersectionObserver: a late fit, or the old observer firing, observes nothing more', async () => {
    const c = laidOut(31, [0, 9, 16, 23, 30], 40, 30, { hidden: true });
    const f = fakeEnv({ intersect: true });
    const stop = watchChart(c.ul, f.env, { printing: false });
    expect([f.n.observers, f.n.observes]).toEqual([1, 1]);
    stop();
    f.fontsLoad();
    await Promise.resolve();
    await Promise.resolve();
    c.drawn.hidden = false;
    f.ios[0]!.cb([{ isIntersecting: true }]);
    expect([f.n.observers, f.n.observes]).toEqual([1, 1]);
    // Nothing measured after the cleanup either.
    expect(c.hidden()).toEqual([]);
  });

  it('while live, the observer measures the chart once it comes into view', () => {
    const c = laidOut(31, [0, 9, 16, 23, 30], 40, 30, { hidden: true });
    const f = fakeEnv({ intersect: true });
    const stop = watchChart(c.ul, f.env, { printing: false });
    c.drawn.hidden = false;
    f.ios[0]!.cb([{ isIntersecting: true }]);
    expect(c.hidden()).toEqual([9, 23]);
    stop();
  });
});

describe('the month on the dates — the first shown and every change of month carry it (code review)', () => {
  // 27 Nov … 4 Dec, 8 days at 344px: 30px a day; "28 Nov" 40px, "28" 16px.
  const days = ['2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'];
  const crossing = (long: number, short: number): TickBox[] =>
    days.map((d, i) => {
      const b = at(i, 8, long);
      const mid = (b.left + b.right) / 2;
      const edge = i === 0 || i === 7;
      return { ...b, month: d.slice(0, 7), short: edge ? undefined : { left: mid - short / 2, right: mid + short / 2 } };
    });

  it('shortForms: the first shown keeps its month, a change of month keeps it, the rest drop it', () => {
    const b = crossing(40, 16);
    expect(shortForms(b, [1, 3, 5, 7])).toEqual([false, false, false, true, false, false, false, false]);
    expect(shortForms(b, [0, 2, 4, 6, 7])).toEqual([false, false, true, false, false, false, true, false]);
  });

  it('8 days across a month at 344px: "28 · 30 · 2 · Today" is never drawn — the first shown and 1st/2nd Dec carry the month', () => {
    const b = crossing(40, 16);
    const s = pickTicks(b, 4, PLOT, [7]);
    const shown = shownOf(s);
    const short = shortForms(b, shown);
    expect(s[7]).toBe(true);
    expect(short[shown[0]!]).toBe(false);
    for (const [n, i] of shown.entries()) if (n > 0 && b[i]!.month !== b[shown[n - 1]!]!.month) expect(short[i], `day ${i}`).toBe(false);
    // Measured in the form each is drawn in: apart.
    const drawn = shown.map((i) => (short[i] ? b[i]!.short! : b[i]!));
    expect(drawn.every((x, n) => n === 0 || drawn[n - 1]!.right + 4 <= x.left)).toBe(true);
  });
});

describe('pickTicks — the smallest step, dropping only what touches at the ends (code review)', () => {
  it('31 days at 344px, names 36px, "आज" 20px: step 6 without the touching first day, not step 7 because the first day touched', () => {
    const boxes = Array.from({ length: 31 }, (_, i) => at(i, 31, i === 30 ? 20 : 36));
    expect(shownOf(pickTicks(boxes, 4, PLOT, [30]))).toEqual([6, 12, 18, 24, 30]);
  });
});

describe('Bars — a name that can drop its month carries both forms; the server page is not fitted yet', () => {
  it('writes the long and short form, the month, and no is-fitted (only the first and last date show until the script runs)', () => {
    const html = renderToStaticMarkup(
      createElement(Bars, {
        points: [
          { key: '2026-11-30', tick: '30 Nov', month: '2026-11', full: 'Mon 30 Nov', minor: 1 },
          { key: '2026-12-01', tick: '1 Dec', short: '1', month: '2026-12', full: 'Tue 1 Dec', minor: 2 },
          { key: '2026-12-02', tick: '2 Dec', month: '2026-12', full: 'Wed 2 Dec', minor: 3 },
        ],
        money: (m: number | null) => `₹${m ?? 0}`,
        label: 'Sales by day',
      }),
    );
    expect(html).toContain('<span class="rr-tick" data-month="2026-12"><span class="rr-long">1 Dec</span><span class="rr-short">1</span></span>');
    expect(html).toContain('<span class="rr-tick" data-month="2026-11">30 Nov</span>');
    expect(html).not.toContain('is-fitted');
  });
});

describe('the thinning rule stands alone', () => {
  it('.rr-tick.is-thinned is never in one selector list with a :not() list, which old browsers drop whole', async () => {
    const { readFileSync } = await import('node:fs');
    const css = readFileSync(new URL('../styles/99-restaurant-reports.css', import.meta.url), 'utf8');
    const plain = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const preludes = [...plain.matchAll(/([^{}]*)\{/g)].map((m) => m[1]?.trim() ?? '').filter((p) => p.includes('.rr-tick.is-thinned'));
    expect(preludes).toEqual(['.rr-tick.is-thinned']);
  });
});
