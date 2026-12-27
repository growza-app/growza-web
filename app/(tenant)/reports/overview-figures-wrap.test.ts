import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * Black-box QA 2026-12-28 — at 861px (and up to about 1024px) a shop owner's Reports › Overview scrolled sideways: on a laptop
 * the six small figures were one grid row of `max-content` columns (`grid-auto-flow: column`) that could never wrap, 814px wide
 * in a 520px column, and the tabs were a `flex: 0 0 auto; flex-wrap: nowrap` row 758px wide in a 729px page.
 *
 * No layout here (vitest runs in node, no jsdom): this reads the sheets for the contract that makes the layout work. The
 * measured check, every width from 320px to 1920px, 100% and 150% text, English and Hindi, is growza's
 * e2e/verticals/specs/43-overview-no-sideways.spec.ts.
 */
const sheet = (name: string) => readFileSync(fileURLToPath(new URL(`../styles/${name}`, import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** The body of the `@media (<query>)` block that holds `selector`, with its nested braces. */
function mediaBlock(css: string, query: string, selector: string): string {
  let from = 0;
  for (;;) {
    const at = css.indexOf(`@media (${query})`, from);
    if (at < 0) throw new Error(`no @media (${query}) holds ${selector}`);
    const open = css.indexOf('{', at);
    let depth = 1;
    let i = open + 1;
    while (depth > 0) {
      if (css[i] === '{') depth++;
      else if (css[i] === '}') depth--;
      i++;
    }
    const body = css.slice(open + 1, i - 1);
    if (body.includes(selector)) return body;
    from = i;
  }
}

/** The declarations of the rule whose selector list is exactly `selector`, as a name → value map. */
function rule(css: string, selector: string): Record<string, string> {
  const re = new RegExp(`(^|[}\\s])${selector.replace(/[.*+?^${}()|[\]\\>:]/g, '\\$&')}\\s*\\{([^}]*)\\}`);
  const m = css.match(re);
  if (!m) throw new Error(`no rule ${selector}`);
  return Object.fromEntries(
    m[2]!
      .split(';')
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()]),
  );
}

const rr = sheet('99-restaurant-reports.css');
const laptop = mediaBlock(rr, 'min-width: 861px', '.rr-card > .rr-smalls:not(:empty)');

describe('Overview — the small figures wrap on a laptop instead of running past the page', () => {
  it('the figures are a wrapping row, not columns that never wrap', () => {
    const row = rule(laptop, '.rr-card > .rr-smalls:not(:empty)');
    expect(row.display).toBe('flex');
    expect(row['flex-wrap']).toBe('wrap');
    expect(row['grid-auto-flow']).toBeUndefined();
    expect(laptop).not.toMatch(/grid-auto-columns:\s*max-content/);
  });

  it('a figure is never wider than its line, and the phone’s full-width Expenses button keeps its own width', () => {
    const fig = rule(laptop, '.rr-card > .rr-smalls > .rr-small');
    expect(fig['flex']).toBe('0 1 auto');
    expect(fig['min-width']).toBe('0');
    expect(fig['max-width']).toBe('100%');
    expect(fig.width).toBe('auto');
    // Every figure draws its own line: the first one is the line beside the big number, at the start of every line.
    expect(fig['border-left']).toBe('1px solid var(--border)');
    expect(laptop).not.toContain('.rr-small + .rr-small');
  });

  it('each number stands on the big number’s baseline: the empty line in its row is the big number’s own size', () => {
    const strut = rule(laptop, '.rr-card > .rr-smalls > .rr-small::before');
    const fig = rule(laptop, '.rr-card > .rr-smalls > .rr-small');
    const hero = rule(sheet('99-counter-report.css'), '.cr-hero');
    const emerald = sheet('99-z-emerald-v2.css');
    const heroLaptop = rule(mediaBlock(emerald, 'min-width: 861px', '.cr-hero'), '.cr-hero');
    expect(strut['font-size']).toBe(heroLaptop['font-size']);
    expect(strut['line-height']).toBe(hero['line-height']);
    expect(strut['margin-block']).toBe(hero.margin!.split(/\s+/)[0]);
    expect(strut['grid-area']).toBe(rule(laptop, '.rr-card > .rr-smalls > .rr-small > .rr-small-value')['grid-area']);
    // The gap under the name is the card's, as under the big number's name.
    expect(fig['row-gap']).toBe(rule(rr, '.rr-card').gap);
    // Nothing read out loud: an empty alternative text where the browser has it.
    expect(strut.content).toBe("'\\200b' / ''");
    expect(laptop).toMatch(/\.rr-card > \.rr-smalls > \.rr-small::before\s*\{\s*align-self: last baseline;/);
  });

  it('a card with no big number (Salon "No visits", rebook with no rate) has no strut to push its numbers down', () => {
    const none = rule(laptop, '.rr-card:not(:has(> .rr-lead > .cr-hero)) > .rr-smalls > .rr-small::before');
    expect(none.content).toBe('none');
  });

  it('no type is made smaller to make room: rem sizes only', () => {
    expect(laptop).not.toMatch(/font-size:\s*[\d.]+px/);
  });

  it('the tabs wrap to a second row where one row does not fit, never wider than the page', () => {
    const tabs = rule(laptop, '.cr.rr > .rr-tabs');
    expect(tabs.flex).toBe('0 1 auto');
    expect(tabs['flex-wrap']).toBe('wrap');
    expect(tabs['max-width']).toBe('100%');
    expect(rule(laptop, '.cr.rr > .cr-toolbar')['max-width']).toBe('100%');
  });
});
