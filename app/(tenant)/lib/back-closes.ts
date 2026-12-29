'use client';

import { useCallback, useEffect, useRef } from 'react';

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
 */
export interface BackHistory {
  readonly state: unknown;
  readonly length?: number;
  pushState(data: unknown, unused: string): void;
  replaceState?(data: unknown, unused: string): void;
  back(): void;
  forward?(): void;
}
export interface BackWindow {
  addEventListener(type: 'popstate', fn: () => void): void;
  removeEventListener(type: 'popstate', fn: () => void): void;
  setTimeout(fn: () => void, ms: number): unknown;
  readonly location?: { readonly href: string };
  readonly sessionStorage?: { setItem(key: string, value: string): void };
}
/** The Navigation API, where the browser has it (Safari before 26.2 does not). */
type WithNavigation = { navigation?: { canGoBack?: boolean; currentEntry?: { key: string } | null } };

const MARK = 'growzaSheet';
/** The address this tab was opened on, kept when a sheet adds its entry to that first one. */
const FIRST = 'growzaFirstPage';
let nextId = 0;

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

/**
 * The plain machine behind the hook, so a test can drive it with a fake history. `stepsBackOn` is for one that stays through many Backs:
 * it goes forward to its entry in place of adding another, because Chrome's Back jumps over an entry added with no tap since the last Back.
 */
export function backCloser(history: BackHistory, win: BackWindow, closeNow: () => (() => void) | undefined, stepsBackOn = false) {
  const id = `s${++nextId}`;
  const place = () => ({ key: (win as WithNavigation).navigation?.currentEntry?.key, href: win.location?.href, length: history.length });
  /** Our entry, and whether the person is on it: a refresh of the page (Next) writes `history.state` anew, and our mark is gone. */
  let entry = place();
  let onIt = true;
  const add = () => {
    history.pushState({ [MARK]: id }, '');
    entry = place();
    onIt = true;
  };
  const ours = () => {
    const mark = (history.state as Record<string, unknown> | null)?.[MARK];
    if (mark !== undefined) return mark === id;
    const now = place();
    return now.href === entry.href && (entry.key !== undefined ? now.key === entry.key : onIt && now.length === entry.length);
  };
  let gone = false;
  let returning = false;
  let leaving: (() => void) | null = null;
  if (history.length === 1 && entry.href) win.sessionStorage?.setItem(FIRST, entry.href);
  add();
  const onPop = () => {
    if (gone) return;
    if (leaving) {
      const done = leaving;
      leaving = null;
      gone = true;
      done();
      return;
    }
    if (returning) {
      returning = false;
      onIt = true;
      return;
    }
    onIt = false;
    const close = closeNow();
    if (!close && stepsBackOn) {
      returning = true;
      history.forward?.();
      return;
    }
    if (!close) {
      // Busy: keep the sheet, and the entry Back just took off.
      add();
      return;
    }
    gone = true;
    close();
  };
  win.addEventListener('popstate', onPop);
  return {
    onPop,
    /** The mark again after a refresh took it, so a reload still finds this entry (`onSheetEntry`). */
    mark(): void {
      if (!gone && !onSheetEntry(history) && ours()) history.replaceState?.({ [MARK]: id }, '');
    },
    /** Take the entry off before moving on; resolves once the browser has (or at once when it is not on top). */
    leave(): Promise<void> {
      if (gone || !ours()) {
        gone = true;
        return Promise.resolve();
      }
      return new Promise<void>((resolve) => {
        leaving = resolve;
        history.back();
        // A browser that never answers (it should) does not hold the save up.
        win.setTimeout(() => {
          if (leaving === resolve) {
            leaving = null;
            gone = true;
            resolve();
          }
        }, 400);
      });
    },
    /** The sheet went away without Back: take the entry off once nothing else has replaced it (a remount pushes its own). */
    dispose(): void {
      win.removeEventListener('popstate', onPop);
      if (gone) return;
      gone = true;
      win.setTimeout(() => {
        if (ours()) history.back();
      }, 0);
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
