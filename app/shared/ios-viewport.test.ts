import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isShortIosStandalone, type ViewportMetrics } from './ios-viewport';

/** Measured 2026-12-27: iPhone 16 Pro Max, iOS 18.6, Growza added to the home screen with a black-translucent bar. */
const SHORT: ViewportMetrics = { ios: true, standalone: true, insetTop: 62, innerHeight: 894, largeHeight: 956 };
/** The same phone, added again with the `default` bar: the page starts under the status bar and the height is right. */
const FIXED: ViewportMetrics = { ios: true, standalone: true, insetTop: 0, innerHeight: 894, largeHeight: 956 };

describe('the installed iPhone app that iOS reports 62pt short (2026-12-27)', () => {
  it('is recognised', () => {
    expect(isShortIosStandalone(SHORT)).toBe(true);
  });

  it('leaves a new install, a Safari tab and every Android phone alone', () => {
    expect(isShortIosStandalone(FIXED)).toBe(false);
    expect(isShortIosStandalone({ ...SHORT, standalone: false })).toBe(false);
    expect(isShortIosStandalone({ ...SHORT, ios: false })).toBe(false);
  });

  it('does not fire when the heights already agree', () => {
    expect(isShortIosStandalone({ ...SHORT, innerHeight: 956 })).toBe(false);
  });
});

describe('the layout asks iOS for the status bar that reports the right height', () => {
  const root = resolve(__dirname, '..');
  it('uses `default` in both installable layouts', () => {
    for (const file of ['(tenant)/layout.tsx', '(auth)/layout.tsx']) {
      const src = readFileSync(resolve(root, file), 'utf8');
      expect(src).toMatch(/statusBarStyle: 'default'/);
      expect(src).not.toMatch(/statusBarStyle: 'black-translucent'/);
    }
  });

  it('keeps a screen with no page header clear of the status bar, and only that screen', () => {
    const shell = readFileSync(resolve(root, '(tenant)/styles/01-shell.css'), 'utf8');
    expect(shell).toMatch(/\.content:not\(:has\(\.topbar, \.hm-head\)\) \{[^}]*padding-top: max\(0px, env\(safe-area-inset-top, 0px\)\);/);
  });
});
