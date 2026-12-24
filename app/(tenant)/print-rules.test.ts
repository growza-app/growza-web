import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import postcss, { type AtRule, type Rule } from 'postcss';
import { describe, expect, it } from 'vitest';

/**
 * A print rule in a stylesheet holds on EVERY screen's print, because every sheet loads on every screen.
 *
 * Retail QA, 25 Dec 2026 — the supplier order's print sheet said `@media print { body * { visibility: hidden } }` and showed
 * only its own order again. Every other print in the dashboard came out blank: the shelf labels printed as empty pages.
 * Its `@page { size: A4; margin: 15mm }` set the paper for every screen too.
 *
 * So, in a stylesheet's print block:
 *  - a rule that reaches the whole page (`*`, `body *`, `body > *`, `html *`) says which page it is for: `:has(...)`, or a
 *    class the screen puts on `<html>`/`<body>` while it prints (`html.tp-printing`);
 *  - no `@page`: the paper is the screen's own `<style>` (LabelsClient, OrderView), rendered only there.
 */
const root = __dirname;
const sheets: string[] = [];
const walk = (d: string) => {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    if (statSync(p).isDirectory()) walk(p);
    else if (n.endsWith('.css')) sheets.push(p);
  }
};
walk(root);

/** A selector whose subject is anything on the page, written from the top of the document rather than inside a block of its own. */
const reachesWholePage = (selector: string): boolean => /^(\*|html\b|body\b)/.test(selector.trim()) && selector.includes('*');
const saysWhichPage = (selector: string): boolean => selector.includes(':has(') || /^(html|body)\./.test(selector.trim());

describe('print rules hold only on the page that prints', () => {
  it('there are sheets with print rules to check', () => {
    expect(sheets.filter((s) => readFileSync(s, 'utf8').includes('@media print')).length).toBeGreaterThan(0);
  });

  for (const sheet of sheets) {
    const css = readFileSync(sheet, 'utf8');
    if (!css.includes('@media print')) continue;
    it(`${sheet.slice(root.length + 1)}: no print rule blanks every other screen, and no @page`, () => {
      const loose: string[] = [];
      const pages: string[] = [];
      postcss.parse(css, { from: sheet }).walkAtRules('media', (media: AtRule) => {
        if (!/\bprint\b/.test(media.params)) return;
        media.walkAtRules('page', (page) => {
          pages.push(page.toString().replace(/\s+/g, ' '));
        });
        media.walkRules((rule: Rule) => {
          for (const s of rule.selectors) if (reachesWholePage(s) && !saysWhichPage(s)) loose.push(s);
        });
      });
      expect(loose).toEqual([]);
      expect(pages).toEqual([]);
    });
  }
});
