import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { branchInAddress, oneBranchOnly } from '../lib/branch-routes';

/**
 * Owner's review 2026-11-13 — the shop's Stock screen on a phone put its first product at 591px of 844: a
 * banner contradicting the header, four tiles that repeated the chips, a selects row and a chips row, and a
 * WhatsApp share on every row. Four changes, all on the counted shelf only (a kitchen's Menu is byte-equivalent):
 *   1. `/stock` is a one-branch screen like `/products`, so the header names the branch and the banner goes.
 *   2. The four tiles become one line (count · worth); Low / Out live in the chips.
 *   3. One scroller holds the chips, Categories, the sort and Bulk edit; the Categories menu is pinned to the
 *      viewport so the scroller cannot clip it.
 *   4. The share moves into the product sheet.
 */
const list = readFileSync(new URL('./ProductsList.tsx', import.meta.url), 'utf8');
const sheet = readFileSync(new URL('./ProductSheet.tsx', import.meta.url), 'utf8');
const dropdown = readFileSync(new URL('./DeskProductCategories.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../styles/96-products.css', import.meta.url), 'utf8');
const en = JSON.parse(readFileSync(new URL('../../../messages/en.json', import.meta.url), 'utf8'));
const hi = JSON.parse(readFileSync(new URL('../../../messages/hi.json', import.meta.url), 'utf8'));

describe('the shelf on a phone, compacted', () => {
  it('names the branch in the header on /stock, and the banner is the kitchen’s only', () => {
    expect(oneBranchOnly('/stock')).toBe(true);
    expect(branchInAddress('/stock')).toBe(true);
    // The reports under it follow the shared choice and still offer "All".
    for (const p of ['/stock/report', '/stock/order', '/stock/sellers', '/stock/channels']) {
      expect(oneBranchOnly(p)).toBe(false);
      expect(branchInAddress(p)).toBe(false);
    }
    expect(list).toContain('{shownBranchName && !counted ? <div className="banner banner-info prd-branch-note">');
  });

  it('draws one card of two money figures on the phone (the tabs carry the counts) and five figures on the laptop', () => {
    // Stock redesign, phone, 2026-11-30 — the counts line repeated All · Low · Out; the money is one card of two cells …
    const phone = list.slice(list.indexOf('const phoneSummary = ('), list.indexOf('const reorderLink ='));
    expect(phone).not.toContain('sumLow');
    expect(phone).toContain("{costValue?.valueMinor ? (");
    expect(phone).toContain("<span className=\"prd-psum-l\">{t('strip.atCost')}</span>");
    expect(phone).toContain("<span className=\"prd-psum-l\">{t('strip.worth')}</span>");
    expect(list).toContain('{counted ? phoneSummary : null}');
    // … and the laptop a one-row summary, each figure with its word and its mark, the cost only for whoever is sent it.
    expect(list).toContain('{!counted ? strip : summary}');
    expect(list).toMatch(/const mayValueAtCost = counted && seesCost && canStockTake;/);
    expect(list).toContain("api\n      .stockReport({ location: branchId, page: 1, pageSize: 1 })");
    expect(list).not.toContain('className="prd-strip prd-strip-4"');
    for (const m of [en, hi]) expect(m.products.psum).toBeUndefined();
  });

  it('puts the search across the width, All · Low · Out as tabs, and Category and sort behind one button', () => {
    const phone = list.slice(list.indexOf('{counted ? phoneSummary : null}'));
    expect(phone.indexOf('{searchBox}')).toBeLessThan(phone.indexOf('<div className="prd-tabs-row">'));
    expect(phone).toContain('className={`prd-tab ${filter === f ? \'is-on\' : \'\'}`}');
    expect(phone).toContain('aria-pressed={filter === f}');
    // The panel opens from the button and says it is open; a dot says a category or a sort is chosen while it is closed.
    expect(phone).toContain('aria-expanded={filtersOpen}');
    expect(phone).toContain("selectedCategories.length > 0 || sort !== 'name' || sortDir !== 'asc' ? 'is-set' : ''");
    expect(phone).toMatch(/\{filtersOpen \? \(\s*<div className="prd-filter-panel prd-filter-row prd-filter-wrap" id="prd-filter-panel">\s*\{categoriesDropdown\}\s*\{sortBox\}/);
    expect(phone).toContain('<MenuKebab className="prd-tools-kebab" label={tm(\'moreTools\')} items={phoneTools} />');
    expect(list).toContain("const shelfChipFilters: ShelfFilter[] = ['all', 'low', 'out', ...(filter === 'inStock' || filter === 'retired' ? [filter] : [])];");
    expect(list).toContain('fixedMenu={desk === false && counted}');
    expect(dropdown).toContain('fixedMenu?: boolean;');
    expect(dropdown).toContain('setMenuTop(wrapRef.current.getBoundingClientRect().bottom + 6)');
    expect(dropdown).toContain('maxHeight: `calc(100dvh - ${menuTop}px - 16px)`');
    expect(css).toMatch(/\.prd-filter-row \.sls-dd-menu\.is-fixed \{[^}]*position: fixed;/);
    expect(css).toMatch(/\.prd-filter-row \.sls-dd-menu\.is-fixed \{[^}]*overflow-y: auto;/);
  });

  it('shares from the product sheet, not from every row — on the laptop table too (QA 2026-11-30, D8)', () => {
    const table = list.slice(list.indexOf('const table ='), list.indexOf('const menuCostCol'));
    expect(table).not.toContain('ShareOnWhatsAppButton');
    const row = list.slice(list.indexOf('<ul className="prd-list">'), list.indexOf('const table ='));
    expect(row).not.toContain('ShareOnWhatsAppButton');
    expect(row).not.toContain('prd-row-share');
    expect(sheet).toContain('const shareItem = product && counted ? productShareItem(product, { counted }) : null;');
    expect(sheet).toContain('className="prd-sheet-share"');
    // The kitchen's menu cards keep theirs.
    expect(list).toContain('{shareItem ? <ShareOnWhatsAppButton item={shareItem} branchId={p.locationId} bookable={false} photoUrl={p.imageUrl} /> : null}');
  });
});
