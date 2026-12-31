'use client';

import { useCallback, useEffect, useRef } from 'react';
import { samePage } from './order-type-url';

/**
 * QA round 3 (#8) — the phone's Back closes an open sheet instead of leaving the page and losing what was typed. Escape already
 * closed it; Back is the phone's Escape.
 *
 * Opening the sheet adds one history entry at the same address. Back takes the person off it: the sheet closes (`onClose`), the page
 * stays. Closed any other way (Cancel, Escape, the backdrop), the entry is taken back off so the next Back leaves the page as before.
 * While the sheet is busy (`onClose` undefined, as `useDialog` reads it) a Back puts the entry back and the sheet stays.
 *
 * `leave()` is for a save that may move to another page next: it takes the entry off and waits until the browser has, so a
 * navigation after it is never undone by a late Back.
 *
 * Jira GRW-800 — a page can have more than one: a till that asks before it is left (`LeaveAsk`), a sheet over it, one more over that. The
 * entries are all of the same address, so they belong to nobody: there are as many as things are open, and each entry says how many. Back is
 * for the one on top, a sheet before a question; a step the page takes itself, to take an entry off or to go back on one, is for nobody.
 *
 * Nor is a step between them for Next's router. It draws what the entry says, and after a reload with no internet that is another page: the
 * till of the service worker (`TillShell`) over an entry of the dashboard, or the other way round. Another root layout, so it loaded the page
 * anew, under an open bill. The router does not hear these steps, and the entry is given the page that is there, and its address: a till's
 * order type is written on the entry on top only.
 */
export interface BackHistory {
  readonly state: unknown;
  readonly length?: number;
  pushState(data: unknown, unused: string): void;
  replaceState?(data: unknown, unused: string, url?: string): void;
  back(): void;
  forward?(): void;
}
export interface BackWindow {
  addEventListener(type: 'popstate', fn: (e?: PopStateEvent) => void): void;
  /** Heard before Next's router: see `instrumentation-client.ts`. */
  growzaFirstPop?: ((e: PopStateEvent) => void) | null;
  readonly growzaAddress?: string;
  removeEventListener(type: 'popstate', fn: () => void): void;
  setTimeout(fn: () => void, ms: number): unknown;
  readonly location?: { readonly href: string };
  readonly sessionStorage?: { setItem(key: string, value: string): void; getItem?(key: string): string | null };
  readonly performance?: { readonly timeOrigin: number };
}
/** The Navigation API, where the browser has it (Safari before 26.2 does not). */
type WithNavigation = { navigation?: { canGoBack?: boolean; currentEntry?: { key: string } | null } };

/** On an entry of ours: which one it is, counted from the page. */
const MARK = 'growzaSheet';
/** What Next's router keeps on an entry (app-router.js, `HistoryUpdater`): the page it draws there. */
const TREE = '__PRIVATE_NEXTJS_INTERNALS_TREE';
/** The address this tab was opened on, kept when a sheet adds its entry to that first one. */
const FIRST = 'growzaFirstPage';
/** When this tab last added an entry of ours. */
const ADDED = 'growzaAddedAt';
/**
 * QA, 30 Dec 2026 — the page loaded again in the moment an entry was added: Chrome shows the added entry's state, but stands on the one
 * before it. A step back then left the till, open bill and all. So close to a load, the entry is the page's own: at worst, one Back more.
 */
const TOO_CLOSE_MS = 1_000;

/** True on an entry a sheet added: just after a load, one from before it, with this same page right behind. */
export const onSheetEntry = (history: BackHistory): boolean => (history.state as Record<string, unknown> | null)?.[MARK] !== undefined;

/**
 * True when Back has a page to go to. `history.length` also counts what is ahead: in a new tab, the entry a closed sheet left there
 * made it 2, and the header's arrow did nothing. Without the Navigation API, that is told by the address the tab was opened on.
 */
export function pageBehind(): boolean {
  const { history, location, sessionStorage } = window;
  const known = (window as WithNavigation).navigation?.canGoBack;
  if (known !== undefined) return known;
  return onSheetEntry(history) || history.length > 2 || (history.length === 2 && sessionStorage.getItem(FIRST) !== location.href);
}

interface Open {
  closeNow: () => (() => void) | undefined;
  /** One that stays through many Backs, under every sheet: a page that asks before it is left. */
  stays: boolean;
}
function entriesOf(history: BackHistory, win: BackWindow) {
  const open: Open[] = [];
  /** A step of ours that the browser has not answered yet, and the entry it goes to. */
  let step: { to: number } | null = null;
  let landed: Array<() => void> = [];
  /** The entry the person was last seen on: a refresh of the page (Next) writes `history.state` anew, and our mark is gone. */
  let at = 0;
  let seen = { key: undefined as string | undefined, href: undefined as string | undefined, length: 0 };
  const place = () => ({ key: (win as WithNavigation).navigation?.currentEntry?.key, href: win.location?.href, length: history.length ?? 0 });
  /** The page that is there now, as the router wrote it on the entry. */
  let tree: unknown;
  /** Pages that say they are there with nothing open, too. */
  let watchers = 0;
  const stateNow = () => history.state as Record<string, unknown> | null;
  const addedAt = Number(win.sessionStorage?.getItem?.(ADDED) ?? 0);
  if (onSheetEntry(history) && win.performance && win.performance.timeOrigin - addedAt < TOO_CLOSE_MS) {
    const { [MARK]: _ours, ...rest } = stateNow()!;
    history.replaceState?.(rest, '');
  }
  const isAt = (n: number) => {
    at = n;
    seen = place();
    tree = stateNow()?.[TREE] ?? tree;
  };
  const here = (popped = false): number => {
    const mark = stateNow()?.[MARK];
    if (mark !== undefined) return typeof mark === 'number' ? mark : 1;
    const now = place();
    return samePage(now.href, seen.href) && (now.key !== undefined ? now.key === seen.key : !popped && now.length === seen.length) ? at : 0;
  };
  const mark = () => {
    const n = here();
    if (n > 0 && !onSheetEntry(history)) history.replaceState?.({ [MARK]: n }, '');
    if (n > 0 || samePage(win.location?.href, seen.href)) isAt(n);
  };
  /** A step from one entry of this page to another. */
  const stays = (e?: PopStateEvent) => {
    if (!step && open.length === 0 && watchers === 0) return;
    const from = win.growzaAddress ?? seen.href;
    const to = win.location?.href;
    // Our own step never goes to another view of the page; the person's may (`?mode=queue`), and that one is the router's.
    if (step ? from?.split('?')[0] !== to?.split('?')[0] : !samePage(from, to)) return;
    e?.stopImmediatePropagation?.();
    const n = stateNow()?.[MARK];
    if (tree) history.replaceState?.({ __NA: true, [TREE]: tree, ...(n === undefined ? {} : { [MARK]: n }) }, '', from);
  };
  const go = (to: number, how: () => void) => {
    const mine = (step = { to });
    how();
    // A browser that never answers (it should) holds nothing up.
    win.setTimeout(() => {
      if (step === mine) answered();
    }, 400);
  };
  const answered = () => {
    step = null;
    const waiting = landed;
    landed = [];
    for (const done of waiting) done();
  };
  /** As many entries as things are open. */
  const settle = () => {
    if (step) return;
    const n = here();
    if (n > open.length) return go(n - 1, () => history.back());
    if (n === open.length) return answered();
    mark();
    if (history.length === 1 && win.location) win.sessionStorage?.setItem(FIRST, win.location.href);
    // Counted, not read back from the browser after each one: it adds what is missing and ends.
    for (let next = n + 1; next <= open.length; next += 1) {
      history.pushState({ [MARK]: next }, '');
      isAt(next);
      win.sessionStorage?.setItem(ADDED, String(Date.now()));
    }
    answered();
  };
  const onPop = (e?: PopStateEvent) => {
    stays(e);
    if (step) {
      const { to } = step;
      step = null;
      isAt(to);
      mark();
      return settle();
    }
    const n = here(true);
    isAt(n);
    if (open.length === 0) return;
    const top = open.filter((o) => !o.stays).at(-1) ?? open.at(-1)!;
    // Not off one of ours: forward, onto one that a closed sheet left there.
    if (n >= open.length) return settle();
    const close = top.closeNow();
    if (close) {
      open.splice(open.indexOf(top), 1);
      close();
    }
    // Forward to the entry in place of adding another: Chrome's Back jumps over one added with no tap since the last Back. A sheet that is
    // busy has its entry put back.
    if (n < open.length && history.forward && (close || top.stays)) go(n + 1, () => history.forward!());
    else settle();
  };
  if (win.growzaFirstPop === undefined) win.addEventListener('popstate', onPop);
  else win.growzaFirstPop = onPop;
  return {
    open,
    settle,
    mark,
    watch: () => {
      watchers += 1;
      isAt(here());
      return () => void (watchers -= 1);
    },
    /** Resolves when the entries are off, or at once when there are none. */
    off: () =>
      new Promise<void>((resolve) => {
        landed.push(resolve);
        settle();
      }),
  };
}
const known = new WeakMap<BackHistory, ReturnType<typeof entriesOf>>();

const entriesFor = (history: BackHistory, win: BackWindow) => {
  const entries = known.get(history) ?? entriesOf(history, win);
  known.set(history, entries);
  return entries;
};
/** While a page is there that may have entries of an earlier load behind or ahead of it. Returns how to stop. */
export const watchEntries = (history: BackHistory, win: BackWindow): (() => void) => entriesFor(history, win).watch();

/** The plain machine behind the hook, so a test can drive it with a fake history. `stays`: see `Open`. */
export function backCloser(history: BackHistory, win: BackWindow, closeNow: () => (() => void) | undefined, stays = false) {
  const entries = entriesFor(history, win);
  const { open } = entries;
  const mine: Open = { closeNow, stays };
  open.push(mine);
  entries.settle();
  return {
    /** The mark again after a refresh took it, so a reload still finds this entry (`onSheetEntry`). */
    mark: () => entries.mark(),
    /** Take the entry off before moving on; resolves once the browser has. The page is left when what guards it goes: then all of them. */
    leave(): Promise<void> {
      if (!open.includes(mine)) return Promise.resolve();
      if (stays) open.length = 0;
      else open.splice(open.indexOf(mine), 1);
      return entries.off();
    },
    /** It went away without Back: the entry comes off, unless another one opens in the same moment and has it. */
    dispose(): void {
      if (!open.includes(mine)) return;
      open.splice(open.indexOf(mine), 1);
      win.setTimeout(entries.settle, 0);
    },
  };
}

export function useBackCloses(onClose: (() => void) | undefined, active = true): { leave: () => Promise<void> } {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const machine = useRef<ReturnType<typeof backCloser> | null>(null);
  useEffect(() => {
    if (!active || typeof window === 'undefined') return;
    const m = backCloser(window.history, window, () => closeRef.current);
    machine.current = m;
    return () => {
      m.dispose();
      if (machine.current === m) machine.current = null;
    };
  }, [active]);
  const leave = useCallback(() => machine.current?.leave() ?? Promise.resolve(), []);
  return { leave };
}
