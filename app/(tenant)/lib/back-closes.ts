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
  pushState(data: unknown, unused: string): void;
  back(): void;
  forward?(): void;
}
export interface BackWindow {
  addEventListener(type: 'popstate', fn: () => void): void;
  removeEventListener(type: 'popstate', fn: () => void): void;
  setTimeout(fn: () => void, ms: number): unknown;
}

const MARK = 'growzaSheet';
let nextId = 0;

/**
 * True when Back has a page to go to. `history.length` also counts what is ahead: in a new tab, the entry a closed sheet left there
 * made it 2, and the header's arrow did nothing. A browser without the Navigation API (Safari before 26.2) is asked for `pages` instead.
 */
export const pageBehind = (pages = window.history.length): boolean =>
  (window as { navigation?: { canGoBack?: boolean } }).navigation?.canGoBack ?? pages > 1;

/** True on an entry a sheet added: just after a load, one from before it, with this same page right behind. */
export const onSheetEntry = (history: BackHistory): boolean => (history.state as Record<string, unknown> | null)?.[MARK] !== undefined;

/**
 * The plain machine behind the hook, so a test can drive it with a fake history. `stepsBackOn` is for one that stays through many Backs:
 * it goes forward to its entry in place of adding another, because Chrome's Back jumps over an entry added with no tap since the last Back.
 */
export function backCloser(history: BackHistory, win: BackWindow, closeNow: () => (() => void) | undefined, stepsBackOn = false) {
  const id = `s${++nextId}`;
  const ours = () => (history.state as Record<string, unknown> | null)?.[MARK] === id;
  let gone = false;
  let returning = false;
  let leaving: (() => void) | null = null;
  history.pushState({ [MARK]: id }, '');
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
      return;
    }
    const close = closeNow();
    if (!close && stepsBackOn) {
      returning = true;
      history.forward?.();
      return;
    }
    if (!close) {
      // Busy: keep the sheet, and the entry Back just took off.
      history.pushState({ [MARK]: id }, '');
      return;
    }
    gone = true;
    close();
  };
  win.addEventListener('popstate', onPop);
  return {
    onPop,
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
