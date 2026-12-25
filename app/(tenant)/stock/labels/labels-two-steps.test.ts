import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Product } from '../../lib/api-types';
import { KINDS, PER_SHEET, PRESETS, clampCount, kindOf, labelItems, printableItem, readPaper, sizeText, toMake } from './LabelsClient';

/**
 * Owner, 2026-12-01 — Print labels in two steps: products and how many, then paper, price and a picture of the label.
 * A product with no barcode gets one when Print is tapped ("auto-make is fine"): saved first, then printed.
 */
const src = readFileSync(new URL('./LabelsClient.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../../styles/99-labels-prices.css', import.meta.url), 'utf8');
const en = JSON.parse(readFileSync(new URL('../../../../messages/en.json', import.meta.url), 'utf8'));
const hi = JSON.parse(readFileSync(new URL('../../../../messages/hi.json', import.meta.url), 'utf8'));

const product = (over: Partial<Product>): Product => ({ id: 'p', name: 'Ball', active: true, priceMinor: 79900, barcode: null, stock: 3, sizes: [], variantCount: 0, ...over }) as unknown as Product;

describe('which labels can be printed', () => {
  const items = labelItems([product({ id: 'a', name: 'Ball', barcode: null }), product({ id: 'b', name: 'Bat', barcode: '8901234567890' }), product({ id: 'c', name: 'Cap', barcode: 'ABC-1' })]);
  it('a product with no code can be chosen (its code is made at Print), a drawable EAN-13 can, any other code cannot', () => {
    expect(items.map((i) => [i.name, printableItem(i)])).toEqual([
      ['Ball', true],
      ['Bat', true],
      ['Cap', false],
    ]);
  });
  it('carries the product id on every item, sizes included, so codes are made for the right products', () => {
    const sized = labelItems([product({ id: 's', name: 'Shoe', sizes: [{ id: 'v1', option1: '7', option2: null, barcode: null, stock: 2, priceMinor: null }] as never })]);
    expect(sized).toEqual([expect.objectContaining({ key: 's|v1', productId: 's', size: '7' })]);
  });
});

describe('the count box', () => {
  it('shows a plain number — "1", never "01" — and keeps to 0–500', () => {
    expect(clampCount('01')).toBe(1);
    expect(clampCount('007')).toBe(7);
    expect(clampCount('')).toBe(0);
    expect(clampCount('abc')).toBe(0);
    expect(clampCount('-3')).toBe(3);
    expect(clampCount('9999')).toBe(500);
    expect(src).toContain('value={String(n)}');
    expect(src).toContain('inputMode="numeric"');
    expect(src).not.toMatch(/type="number"/);
  });
  it('has a − and a + of 44px each side of it, each named for its product', () => {
    expect(css).toMatch(/\.lbl-step-btn \{\s*width: 2\.75rem;\s*height: 2\.75rem;/);
    expect(src).toContain("aria-label={t('less', { name: label })}");
    expect(src).toContain("aria-label={t('more', { name: label })}");
  });
});

describe('making codes before printing', () => {
  const all = labelItems([product({ id: 'a', name: 'Ball', barcode: null }), product({ id: 'b', name: 'Bat', barcode: null }), product({ id: 'c', name: 'Cap', barcode: '8901234567890' })]);
  it('makes every code at the branch in one request when every product missing one is chosen', () => {
    expect(toMake(all, all)).toEqual({ all: true, productIds: ['a', 'b'] });
  });
  it('makes only the chosen products’ codes otherwise', () => {
    expect(
      toMake(
        all.filter((i) => i.productId !== 'b'),
        all,
      ),
    ).toEqual({ all: false, productIds: ['a'] });
  });
  it('makes nothing when every chosen product has a code', () => {
    expect(
      toMake(
        all.filter((i) => i.productId === 'c'),
        all,
      ),
    ).toEqual({ all: false, productIds: [] });
  });
  it('prints (or makes the PDF) only once the shelf is read again, so the labels carry the new codes', () => {
    expect(src).toMatch(/await load\(\);\s*setAfterLoad\(how\);/);
    expect(src).toMatch(/if \(!afterLoad\) return;\s*setAfterLoad\(null\);\s*void deliver\(afterLoad, true\);/);
  });
});

describe('the two steps', () => {
  it('opens on the products with no code, with nothing ticked (owner, 2026-12-12)', () => {
    expect(src).toContain("if (items.some((i) => !i.code)) setFilter('missing');");
    expect(src).not.toMatch(/setCounts\(Object\.fromEntries\(none\.map/);
  });
  it('keeps the count and its button in a bar at the screen’s foot on both steps', () => {
    expect((src.match(/className="ro-bar lbl-bar"/g) ?? []).length).toBe(2);
    expect(src).toContain("{t('next')}");
  });
  it('says how many sheets before printing: 65 or 24 on an A4 sheet, one at a time on a roll', () => {
    expect(PER_SHEET).toEqual({ a4_65: 65, a4_24: 24, a4_cut: 24, roll_50x25: 1, roll_38x25: 1, roll_30x55: 1, roll_57: 1 });
    expect(Object.keys(PER_SHEET).sort()).toEqual(Object.keys(PRESETS).sort());
  });
  it('names each paper in plain words, in English and Hindi', () => {
    for (const m of [en, hi])
      for (const k of Object.keys(PRESETS)) {
        expect(m.products.labels.papers[k].name, k).toBeTruthy();
        expect(m.products.labels.papers[k].detail, k).toMatch(/× \d+/);
      }
    expect(en.products.labels.papers.a4_65.name).toBe('Small stickers on A4');
  });
  it('has every word in both languages', () => {
    const keys = Object.keys(en.products.labels);
    expect(Object.keys(hi.products.labels).sort()).toEqual([...keys].sort());
  });
});

describe('Owner, 2026-12-01 — the A4 sheet, after the first print', () => {
  it('puts the name and the price on one line and gives the barcode the rest of the height', () => {
    expect(src).toContain('<LabelTop item={i} price={showPrice ? money(i.priceMinor) : null} />');
    expect(css).toMatch(/\.lbl-print \.lbl-code \{\s*flex: 1 1 auto;/);
    expect(css).toMatch(/\.lbl-l-top \{\s*display: flex;\s*justify-content: space-between;/);
  });
  it('draws the digits as text under the bars, not inside the stretched picture', () => {
    expect(src).toContain('<span className="lbl-digits" aria-hidden="true">');
    expect(src).toMatch(/<svg className="lbl-bars"[^>]*preserveAspectRatio="none"/);
    const svg = src.slice(src.indexOf('<svg className="lbl-bars"'), src.indexOf('</svg>'));
    expect(svg).not.toContain('<text');
    expect(css).toContain('grid-template-columns: 9fr 3fr 42fr 5fr 42fr 3fr 9fr;');
  });
  it('sets the size in bold beside the name', () => {
    expect(src).toContain('{item.size ? <b className="lbl-l-size"> {item.size}</b> : null}');
  });
  it('can start further down a half-used sheet: the used stickers are left empty and count towards the sheets', () => {
    expect(src).toContain('const skip = perSheet > 1 ? Math.min(startAt, perSheet) - 1 : 0;');
    expect(src).toContain('const sheets = Math.ceil((skip + total) / perSheet);');
    expect(src).toMatch(/Array\.from\(\{ length: skip \}[\s\S]*?className="lbl-label is-skipped"/);
    // A roll has no used stickers to skip; a smaller sheet keeps the start inside it.
    expect(src).toContain('{perSheet > 1 ? (');
    expect(src).toContain('setStartAt((n) => Math.min(n, PER_SHEET[k]));');
    for (const m of [en, hi]) expect(m.products.labels.startSkipped, 'startSkipped').toMatch(/\{n/);
  });
});

describe('Owner, 2026-12-01 — plain paper, cut with scissors', () => {
  it('is its own paper: 3 × 8 labels of 64 × 33 mm with a 2 mm gap that fits on A4 with room at the edges', () => {
    const c = PRESETS.a4_cut;
    expect(c).toMatchObject({ page: 'A4', cols: 3, w: 64, h: 33, gap: 2, rowGap: 2, cut: true });
    expect(c.left * 2 + c.cols * c.w + (c.cols - 1) * c.gap).toBeCloseTo(210, 5);
    const rows = PER_SHEET.a4_cut / c.cols;
    expect(c.top * 2 + rows * c.h + (rows - 1) * c.rowGap).toBeCloseTo(297, 5);
    expect(c.top).toBeGreaterThanOrEqual(5);
  });
  it('draws a dashed line in the middle of the gap, and only on that paper — a pre-cut sticker sheet gets none', () => {
    expect(css).toMatch(/\.lbl-print\.is-cut \.lbl-label:not\(\.is-skipped\) \{[^}]*outline: 0\.2mm dashed #888;[^}]*outline-offset: 1mm;/);
    for (const k of ['a4_65', 'a4_24', 'roll_50x25', 'roll_38x25', 'roll_30x55'] as const) expect(PRESETS[k].cut, k).toBe(false);
    expect(src).toContain("${p.cut ? 'is-cut' : ''}");
  });
  it('says it is for plain paper or an uncut sticker sheet, in both languages', () => {
    expect(en.products.labels.papers.a4_cut.name).toBe('A4 paper or uncut sticker sheet');
    expect(hi.products.labels.papers.a4_cut.name).toBeTruthy();
  });
});

describe('Owner, 2026-12-12 — step 2: how you print, then the size, with the label drawn to its real shape', () => {
  it('splits the six papers into two kinds of three, every paper in exactly one', () => {
    expect([...KINDS.sheet, ...KINDS.printer].sort()).toEqual(Object.keys(PRESETS).sort());
    for (const k of KINDS.sheet) expect(kindOf(k), k).toBe('sheet');
    for (const k of KINDS.printer) expect(kindOf(k), k).toBe('printer');
  });
  it('says each size in whole millimetres, and gives each a short name in both languages', () => {
    expect(sizeText('a4_65')).toBe('38 × 21');
    expect(sizeText('roll_30x55')).toBe('30 × 55');
    for (const m of [en, hi]) for (const k of Object.keys(PRESETS)) expect(m.products.labels.papers[k].short, k).toBeTruthy();
  });
  it('draws the picture from the paper’s own width and height, on one scale', () => {
    expect(src).toContain("style={{ '--lw': p.w, '--lh': p.h } as CSSProperties}");
    expect(css).toMatch(/\.lbl-card \{[^}]*width: calc\(var\(--lw\) \* var\(--mm\)\);[^}]*height: calc\(var\(--lh\) \* var\(--mm\)\);/);
  });
  it('remembers the paper for the business, and ignores a saved value it does not know', () => {
    expect(readPaper(JSON.stringify({ last: 'roll_30x55', sheet: 'a4_24', printer: 'roll_30x55' }))).toEqual({ last: 'roll_30x55', sheet: 'a4_24', printer: 'roll_30x55' });
    // A size saved under the wrong kind falls back to that kind's first size.
    expect(readPaper(JSON.stringify({ last: 'a4_24', sheet: 'roll_50x25', printer: 'a4_65' }))).toEqual({ last: 'a4_24', sheet: 'a4_65', printer: 'roll_50x25' });
    expect(readPaper(JSON.stringify({ last: 'roll_99' }))).toBeNull();
    expect(readPaper('not json')).toBeNull();
    expect(readPaper(null)).toBeNull();
    expect(src).toContain("const paperKey = (tenantId: string | null | undefined) => `growza.labels.paper.${tenantId ?? ''}`;");
  });
  it('puts the two Fill all choices behind one button, and says what they did', () => {
    expect(src).toContain('aria-expanded={fillOpen}');
    expect(src).toMatch(/<p className="lbl-meta lbl-filled" role="status">/);
    // The key and the count are kept, never the sentence, so the line changes language with the page.
    expect(src).toContain('{t(filled.key, { n: filled.n })}');
    for (const m of [en, hi]) {
      expect(m.products.labels.filledOne, 'filledOne').toMatch(/\{n, plural/);
      expect(m.products.labels.filledStock, 'filledStock').toMatch(/\{n, plural/);
    }
  });
  it('keeps the barcode note to one sentence beside the count, and the GS1 detail in the page’s information', () => {
    expect(en.products.labels.note).toBeUndefined();
    expect(en.products.labels.subtitle).toContain('GS1');
    expect(hi.products.labels.subtitle).toContain('GS1');
  });
});

describe('Owner, 2026-12-12 — pick a product with a tick, and clear them all', () => {
  it('puts a tick and the name in one label: ticked is 1 label, unticked is none, and the − n + still sets how many', () => {
    expect(src).toMatch(/<label className=\{`lbl-pick \$\{ok \? '' : 'is-off'\}`\}>/);
    expect(src).toContain('<input type="checkbox" checked={n > 0} onChange={(e) => setCount(i.key, e.target.checked ? 1 : 0)} />');
    expect(src).toContain("aria-label={t('more', { name: label })}");
    expect(css).toMatch(/\.lbl-pick \{[^}]*min-height: 2\.75rem;/);
  });
  it('gives a product that cannot be drawn no tick, only a space, so the names stay in one line', () => {
    expect(src).toContain('<span className="lbl-pick-gap" aria-hidden="true" />');
  });
  it('clears only the products on screen, is off when none of them is chosen, and says how many it cleared', () => {
    expect(src).toContain('const shownChosen = shown.filter((i) => countOf(i) > 0);');
    expect(src).toContain('disabled={shownChosen.length === 0} onClick={clearAll}');
    for (const m of [en, hi]) {
      expect(m.products.labels.cleared, 'cleared').toMatch(/\{n, plural/);
      expect(m.products.labels.clearAll, 'clearAll').toBeTruthy();
    }
    expect(en.products.labels.fillOne).toMatch(/^Select all/);
    expect(en.products.labels.fillStock).toMatch(/^Select all/);
  });
});

describe('printing: the labels alone, no blank pages after them (QA 2026-12-12)', () => {
  // 2 labels on a 30 × 55 roll came out as 7 pages: the app was only made invisible, so it kept its height.
  it('the sheet is portalled straight under <body>, after mount', () => {
    expect(src).toMatch(/import \{ createPortal \} from 'react-dom';/);
    expect(src).toMatch(/\{mounted\s*\?\s*createPortal\(\s*<div\s+className=\{`lbl-print /);
    expect(src).toMatch(/<\/div>,\s*document\.body,\s*\)\s*: null\}/);
  });
  it('in print every other child of <body> is display: none, never visibility: hidden', () => {
    expect(css).toMatch(/body:has\(> \.lbl-print\) > \*:not\(\.lbl-print\) \{\s*display: none !important;/);
    expect(css).not.toMatch(/body \* \{\s*visibility: hidden;/);
    // 00-base.css: html, body { height: 100%; overflow: hidden } — in print that clipped every label after the first page.
    expect(css).toMatch(/html:has\(> body > \.lbl-print\),\s*body:has\(> \.lbl-print\) \{\s*height: auto;\s*overflow: visible;/);
    expect(css).not.toMatch(/\.lbl-print \{[^}]*position: absolute/);
  });
});

describe('QA 2026-12-12 — no branch chosen: the branches as buttons, not "at the top"', () => {
  const prices = readFileSync(new URL('../prices/PricesClient.tsx', import.meta.url), 'utf8');
  const here = readFileSync(new URL('../../components/ChooseBranchHere.tsx', import.meta.url), 'utf8');
  it('labels and prices both offer the branches in place', () => {
    expect(src).toMatch(/if \(!branch\) return <ChooseBranchHere text=\{t\('chooseBranch'\)\} \/>;/);
    expect(prices).toMatch(/if \(!branch\) return <ChooseBranchHere text=\{t\('chooseBranch'\)\} \/>;/);
    expect(here).toMatch(/branch\.branches\.map\(\(b\) => \(\s*<button key=\{b\.id\} type="button" className="btn" onClick=\{\(\) => go\(b\.id\)\}>/);
    expect(css).toMatch(/\.choose-branch-list \.btn \{\s*min-height: 2\.75rem;/);
  });
  it('no longer sends anyone to "the top", in English or Hindi', () => {
    expect(en.products.labels.chooseBranch).toBe('Choose a branch to print its labels.');
    expect(JSON.stringify(en)).not.toMatch(/Choose a branch at the top/);
    expect(JSON.stringify(hi)).not.toMatch(/ऊपर ब्रांच चुनें/);
  });
});
