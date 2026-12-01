import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Owner's review 2026-11-13 — the reorder list (`/stock/order`) had four doors and none of them was the shelf, which is
 * where you notice you are short; the Stock screen got one.
 *
 * QA 2026-11-30 (D3/D6) — by then the shelf had six such doors drawn as equal buttons on a phone (the first product
 * 46% down the screen) and seven in a laptop's header. They are words in ONE menu now: ⋮ beside the search on a
 * phone, "More" in a laptop's header. Each is still drawn once per width, only on a shop's counted shelf (a kitchen
 * has no reorder list — `/stock/order` is a COUNT_ROUTE), and only for a role that may read a report.
 *
 * Stock redesign 2026-11-30 — the owner asked for Reorder low stock to be easy to find: it left the menu for a link of
 * its own, at the end of the laptop's toolbar and under the phone's filters. The rest stay in the menu.
 */
const list = readFileSync(new URL('./ProductsList.tsx', import.meta.url), 'utf8');
const kebab = readFileSync(new URL('./MenuKebab.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../styles/99-menu-manager.css', import.meta.url), 'utf8');
const en = JSON.parse(readFileSync(new URL('../../../messages/en.json', import.meta.url), 'utf8'));
const hi = JSON.parse(readFileSync(new URL('../../../messages/hi.json', import.meta.url), 'utf8'));

describe('the reorder list is a door on the Stock screen', () => {
  it('is a link in the tools, under the reporting gate, and no longer a word in the menu', () => {
    expect(list).toMatch(/const reorderLink =\s*counted && isStock && canStockTake \? \(\s*<Link className="prd-reorder-link" href="\/stock\/order">/);
    // The laptop's toolbar ends with it; a phone's ⋮ carries it (its tools row has no room for a link).
    expect(list).toMatch(/\{sortBox\}\s*\{reorderLink\}\s*<\/div>/);
    expect((list.match(/\{reorderLink\}/g) ?? []).length).toBe(1);
    expect(list).toContain("...(counted && isStock && canStockTake ? [{ label: t('reorderLow'), onSelect: go('/stock/order') }] : []),");
    // Owner, 2026-12-01 — one plain name for the list everywhere: "To buy", the word the kitchen's Inventory already uses.
    expect(en.products.reorderLow).toBe('To buy');
    expect(hi.products.reorderLow.length).toBeGreaterThan(0);
  });

  it('keeps the less frequent jobs in the shelf menu, under the reporting gate', () => {
    const tools = list.slice(list.indexOf('const shelfTools: KebabItem[]'), list.indexOf('const phoneTools'));
    expect(tools).toMatch(/\.\.\.\(isStock && canStockTake\s*\?/);
    for (const [word, href] of [
      ['pricesLink', '/stock/prices'],
      ['stockReport.open', '/stock/report'],
    ]) {
      expect(tools, word).toContain(`{ label: t('${word}'), onSelect: go('${href}') }`);
    }
    expect(tools).not.toContain("t('reorder.title')");
    // Print labels opens on THIS branch's shelf, whatever the header's shared choice says (stock redesign, phone).
    expect(tools).toContain("{ label: t('labelsLink'), onSelect: go(`/stock/labels?location=${encodeURIComponent(branchId)}`) },");
    // Set-up jobs follow, for whoever may write: Edit / Delete and Import from file.
    expect(tools).toContain("{ label: t('bulkTable.open'), onSelect: () => setBulkEditOpen(true) }");
    expect(tools).toContain("{ label: t('import.open'), onSelect: openImport }");
  });

  it('is drawn once per width: "More" in the laptop header, ⋮ beside the search on a phone', () => {
    expect(list).toContain("<MenuKebab className=\"desktop-only prd-more\" text={t('moreButton')} label={tm('moreTools')} items={shelfTools} />");
    expect(list).toContain("<MenuKebab className=\"prd-tools-kebab\" label={tm('moreTools')} items={phoneTools} />");
    // A phone's menu leads with Count stock (a laptop keeps it as a header button) — and no row of tiles is left.
    expect(list).toMatch(/const phoneTools: KebabItem\[\] = \[\s*\.\.\.\(mayCount \? \[\{ label: t\('stockTake\.open'\), onSelect: openCount \}\] : \[\]\),/);
    expect(list).not.toContain('prd-report-links');
    expect(list).not.toContain('{reportLinks}');
    // The laptop's "More" is the same menu behind a word.
    expect(kebab).toContain('text?: string;');
    expect(kebab).toMatch(/\{text \? \(\s*<button type="button" className="btn btn-ghost mnu-kebab-text" aria-haspopup="menu"/);
  });

  it('gives the phone menu a 44px button and lets the chips wrap rather than run off the edge', () => {
    expect(css).toMatch(/\.prd-search-row \.prd-tools-kebab \.kebab-btn \{[^}]*width: 2\.75rem;[^}]*height: 2\.75rem;/);
    expect(css).toMatch(/\.prd-filter-row\.prd-filter-wrap \{[^}]*flex-wrap: wrap;/);
  });
});
