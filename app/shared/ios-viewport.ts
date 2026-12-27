/**
 * 2026-12-27 — the installed iPhone app that iOS reports as shorter than its screen.
 *
 * Until this date the dashboard asked iOS for a `black-translucent` status bar. iOS keeps that choice from the moment
 * the app is added to the home screen, and in that mode it draws the page under the status bar while still reporting
 * the screen as shorter by the status bar's height. Measured on an iPhone 16 Pro Max, iOS 18.6: `innerHeight` and
 * `100dvh` 894, `100lvh` and the screen 956, top inset 62. So everything laid out to the bottom of the window stopped
 * 62pt above the bottom of the screen.
 *
 * The layouts now ask for `default`, which a new install gets right. An app added before that keeps the old mode until
 * it is removed and added again — and the page cannot make up the difference: iOS paints nothing below the height it
 * reports (tried: a shell sized to the full screen was cut off at 894). So this only tells such an app apart, to ask
 * once that it be added again (`iconNoteFor`): on an iPhone, running installed, with a top inset, and a reported
 * height short of the large viewport by exactly that inset. Android never matches: it is not an iPhone.
 */

import { platformOf } from './install/install-logic';

export interface ViewportMetrics {
  ios: boolean;
  standalone: boolean;
  /** `env(safe-area-inset-top)`, in CSS px. */
  insetTop: number;
  /** `window.innerHeight`. */
  innerHeight: number;
  /** `100lvh`: the window with every bit of browser chrome hidden — here, the whole screen. */
  largeHeight: number;
}

/** Rounding of the probes, and nothing more: a real mismatch is a whole status bar, 20pt or more. */
const TOLERANCE_PX = 2;

export function isShortIosStandalone(m: ViewportMetrics): boolean {
  if (!m.ios || !m.standalone || m.insetTop <= 0) return false;
  return Math.abs(m.largeHeight - m.innerHeight - m.insetTop) <= TOLERANCE_PX;
}

/** Reads the browser. Kept apart from the decision above so that stays a plain function of numbers. */
export function readViewportMetrics(): ViewportMetrics {
  const probe = (css: string) => {
    const el = document.createElement('div');
    el.style.cssText = `position:fixed;visibility:hidden;pointer-events:none;width:1px;${css}`;
    document.body.appendChild(el);
    const h = Math.round(el.getBoundingClientRect().height);
    el.remove();
    return h;
  };
  return {
    ios: platformOf(navigator.userAgent, navigator.maxTouchPoints ?? 0) === 'ios',
    standalone:
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true,
    insetTop: probe('height:env(safe-area-inset-top, 0px)'),
    innerHeight: window.innerHeight,
    largeHeight: probe('height:100lvh'),
  };
}
