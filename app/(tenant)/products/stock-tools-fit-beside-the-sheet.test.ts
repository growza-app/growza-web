import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * QA, 29 Dec 2026 — 1440px, a product's sheet open, a shop with expiry dates: the tools were held to one row, so the search's box lay over
 * "All 10" (a tap on All went into the search), Sort was cut and "To buy" was outside the list. Measured in Chromium from 1101px to
 * 1920px, English and Hindi; what made it so was these rules, and spec 60 checks the boxes in a browser.
 */
const css = readFileSync(new URL('../styles/96-products.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rule = (selector: string) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1]!.trim() === selector).map((m) => m[2]!).join(' ');

describe('the Stock tools beside an open product', () => {
  it('wrap when they do not fit, and are never held to one row', () => {
    expect(rule('.prd-desk-tools')).toContain('flex-wrap: wrap;');
    expect(css).not.toMatch(/\.has-sheet \.prd-toolbar \{[^}]*nowrap/);
  });
  it('the search keeps room for its words, and its input never sticks out of it', () => {
    expect(rule('.prd-desk-grid.has-sheet .prd-toolbar .prd-search')).toBe('');
    expect(rule('.prd-desk-mid .prd-search')).toContain('min-width: 12rem;');
    expect(rule('.prd-desk-grid.has-sheet .prd-toolbar .prd-search input')).toContain('min-width: 0;');
  });
  it('Sort is as wide as its longest choice', () => {
    expect(rule('.prd-desk-grid.has-sheet .prd-toolbar .prd-sort select')).toMatch(/width: auto;[\s\S]*max-width: 100%;/);
  });
});
