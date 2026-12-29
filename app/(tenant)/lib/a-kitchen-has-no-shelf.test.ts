import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';
import { areaAllows, areasOf, DIARY_AREAS, type Areas } from './areas';
import { notOffered } from '../products/product-import';

/**
 * A kitchen's dashboard: the shop's app, with every count left out rather than drawn at nought.
 *
 * The restaurant vertical reuses the shop's screens whole — Orders, the till, the Menu, roles, attendance, every
 * sales report. The one thing it does not have is a count: a dish is cooked when it is ordered. So the screens that
 * exist ONLY to read or change a count are closed, and the ones that merely show a number beside a thing draw the
 * thing without it. These read the source the way the rest of this repo's screen tests do.
 */
const src = (p: string) => readFileSync(resolve(import.meta.dirname, '..', p), 'utf8');
const list = src('products/ProductsList.tsx');
const sheet = src('products/ProductSheet.tsx');
const home = src('components/home/ShopHome.tsx');
const ret = src('sales/ReturnProductSheet.tsx');
const order = src('orders/[id]/OrderClient.tsx');
const review = src('products/ImportProductReview.tsx');
const sheet2 = src('products/ProductSheet.tsx');

const KITCHEN: Areas = { bookings: false, services: false, shop: true, stock: false };
const SHOP: Areas = { ...KITCHEN, stock: true };

describe('`/me` says whether there is a count, and only an explicit no takes it away', () => {
  it('reads `capabilities.stockCounted`', () => {
    expect(areasOf({ surface: 'shop', capabilities: { stockCounted: false } }).stock).toBe(false);
    expect(areasOf({ surface: 'shop', capabilities: { stockCounted: true } }).stock).toBe(true);
  });

  it('an API a deploy behind — no key at all — leaves every business the shelf it has', () => {
    expect(areasOf({ surface: 'shop', capabilities: {} }).stock).toBe(true);
    expect(areasOf({}).stock).toBe(true);
    expect(areasOf(null).stock).toBe(true);
    expect(DIARY_AREAS.stock).toBe(true);
  });
});

describe('the screens that are only a count are closed', () => {
  it('what the shelf is worth, and what to order before it runs out', () => {
    expect(areaAllows('/stock/report', KITCHEN)).toBe(false);
    expect(areaAllows('/stock/order', KITCHEN)).toBe(false);
    expect(areaAllows('/stock/report', SHOP)).toBe(true);
    expect(areaAllows('/stock/order', SHOP)).toBe(true);
  });

  it('but the menu is not one of them: `/stock` IS the catalogue screen, and a kitchen has a menu', () => {
    expect(areaAllows('/stock', KITCHEN)).toBe(true);
    expect(areaAllows('/products', KITCHEN)).toBe(true);
    expect(areaAllows('/products/sell', KITCHEN)).toBe(true);
  });

  it('nor are the sales reports under the same address: what sold is not a count', () => {
    expect(areaAllows('/stock/sellers', KITCHEN)).toBe(true);
    expect(areaAllows('/stock/channels', KITCHEN)).toBe(true);
  });

  it('a diary business is untouched by any of it', () => {
    for (const href of ['/appointments', '/services', '/sales', '/providers']) expect(areaAllows(href, DIARY_AREAS), href).toBe(true);
    expect(DIARY_AREAS.stock).toBe(true);
  });
});

describe('the Menu screen draws a dish without a count', () => {
  it('asks the one question once, from the areas', () => {
    expect(list).toMatch(/const counted = areas\.stock;/);
  });

  it('leaves out the three filters and the one sort that are a count', () => {
    expect(list).toMatch(/UNCOUNTED_FILTERS: readonly ShelfFilter\[\] = \['all', 'retired'\]/);
    expect(list).toMatch(/UNCOUNTED_SORTS: readonly ShelfSort\[\] = \['name', 'sold', 'price', 'cost', 'status'\]/);
    // QA 2026-11-30 (D4) — a shelf draws All · Low · Out (plus the chosen one); a kitchen its own two.
    expect(list).toMatch(/\(counted \? shelfChipFilters : UNCOUNTED_FILTERS\)\.map/);
    // QA 2026-11-14 — and the cost sort only for a viewer who is sent the cost (cost-is-the-owners.test.ts).
    expect(list).toMatch(/\(counted \? SHELF_SORTS : UNCOUNTED_SORTS\)\.(filter|map)\(/);
  });

  it('a filter about a count can never be the one in force, even arriving by address', () => {
    // Owner, 2026-11-20 — a kitchen's filter follows its tab, which is only ever all or taken off: never a count.
    expect(list).toMatch(/useState<ShelfFilter>\(counted \? initialFilter : menuTab === 'retired' \? 'retired' : 'all'\)/);
  });

  it('shows two figures instead of four: stock value, running low and out of stock are all a count', () => {
    // QA 2026-11-30 (D5) — a counted shelf draws no strip at all (one line under its chips); the strip is the kitchen's.
    expect(list).toMatch(/const strip = uncountedStrip;/);
    expect(list).toContain('{!counted ? strip : null}');
    expect(list).toMatch(/prd-strip prd-strip-2/);
    expect(list).toMatch(/strip\.onMenu/);
    // Taken off is the Menu's tab now (owner, 2026-11-20); its row chip says it in MenuTable.
    // Owner, 2026-11-24 — and "No cost price" for whoever may see costs (Reports' Profit links to it).
    expect(list).toMatch(/\['all', \.\.\.\(recipesOn \? \(\['noRecipe'\] as const\) : \[\]\), \.\.\.\(seesCost \? \(\['noCost'\] as const\) : \[\]\), 'retired'\] as const/);
  });

  it('drops the Stock column from the desk table and the count pill from the phone row', () => {
    // QA 2026-11-30 (D8) — the stock table is the counted shelf's alone; a kitchen's laptop draws MenuTable, with no Stock column.
    const menuHead = list.slice(list.indexOf('const menuTable'), list.indexOf('const importRow'));
    expect(menuHead).not.toMatch(/col="stock"/);
    expect(list).toMatch(/\) : \(\s*<>\s*<div className="prd-desk-tools prd-toolbar">[\s\S]*?\{table\}/);
    expect(list).toMatch(/if \(!counted\) return <span className=\{`prd-pill prd-pill-\$\{p\.active \? 'ok' : 'off'\}`\}/);
  });

  it('offers neither the stock take nor the stock report from its header', () => {
    // QA 2026-11-30 (D3/D6) — the report, the reorder list and Count stock are in the shelf's menu, built only when counted.
    expect(list).toMatch(/const shelfTools: KebabItem\[\] = counted\s*\?/);
    expect(list).toContain('const mayCount = counted && live.length > 0 && canStockTake && writable;');
  });

  it('says plainly what the screen is, instead of a subtitle about counts', () => {
    expect(list).toMatch(/!counted \? t\('uncountedSubtitle'\)/);
    expect(en.products.uncountedSubtitle).toContain('made when it is ordered');
    expect(hi.products.uncountedSubtitle.length).toBeGreaterThan(10);
  });
});

describe('the dish sheet has no Stock tab (Jira GRW-737: a kitchen keeping kitchen stock gets Recipe in its place)', () => {
  it('no Stock tab, and no stock panel behind it', () => {
    expect(sheet).toMatch(/const counted = useAreas\(\)\.stock;/);
    expect(sheet).toMatch(/const recipesOn = recipesAllowed && !counted;/);
    expect(sheet).toMatch(/prd-seg prd-seg-\$\{counted \|\| recipesOn \? 3 : 2\}/);
    expect(sheet).toMatch(
      /counted \? \(\['details', 'stock', 'sales'\] as const\) : recipesOn \? \(\['details', 'recipe', 'sales'\] as const\) : \(\['details', 'sales'\] as const\)/,
    );
    expect(sheet).toMatch(/\) : counted && part === 'stock' && product \? \(\s*<StockPanel/);
  });

  it('no opening count on a new dish and no low-stock line on any', () => {
    // Retail QA, 25 Dec 2026 — both boxes live in one block that only a counted product draws.
    expect(sheet).toMatch(/const stockBlock = counted \? \(/);
    const block = sheet.slice(sheet.indexOf('const stockBlock = counted ? ('), sheet.indexOf('const sheet = ('));
    expect(block).toContain('htmlFor="prd-stock"');
    expect(block).toContain('htmlFor="prd-low"');
    expect(block).toMatch(/\) : !product \? \(\s*<div className="prd-field">\s*<label className="prd-field-label" htmlFor="prd-stock">/);
  });
});

describe('Home and the return sheet', () => {
  it('Home drops the Stock worth card and the stock attention card, and the rows close up', () => {
    // The row's width follows how many boxes it draws; a kitchen has no Stock box (final check 2026-11-14).
    expect(home).toContain('const kpiCount = 2 + (showSellers ? 1 : 0) + (areas.stock ? 1 : 0);');
    expect(home).toContain("<div className={`hm-v3-kpis${kpiCount === 4 ? '' : ` hm-v3-kpis-${kpiCount}`}`}>");
    // Two: the desk Stock KPI and the phone "Running out" card. The desk stock-attention card went on
    // 13 Nov 2026 into one Needs attention card, whose shelf counts are gated on `counted` (areas.stock and a count).
    expect(home).toContain('{!areas.stock ? null : kpiBox(');
    expect(home.match(/\{!areas\.stock \? null : \(/g) ?? []).toHaveLength(1);
    expect(home).toContain('const counted = areas.stock && !!data?.running.counted;');
    expect(home).not.toContain('shp-kpi-strip');
    expect(home).toMatch(/data\.running\.counted \|\| !areas\.stock \? s\.noOrdersBody : s\.countFirst/);
    const css = src('styles/83-role-home.css');
    expect(css).toMatch(/\.hm-v3-kpis-3 \{\s*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/);
    expect(css).toMatch(/\.hm-v3-bot-2 \{\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
  });

  it('a return still refunds and is still recorded; only "put it back or write it off" is not asked', () => {
    expect(ret).toMatch(/const counted = useAreas\(\)\.stock;/);
    /*
     * NOT the `hidden` attribute, which this test used to assert and which did not work: `.sls-ret-condition`
     * sets `display: flex`, and a class beats the user agent's `[hidden] { display: none }`. The attribute was
     * there, the test passed, and the block was on the screen. A guard that a stylesheet can undo is not a guard.
     */
    expect(ret).toMatch(/\{!counted \|\| comingBack\.length === 0 \? null : \(\s*<div className="sls-ret-condition">/);
    // On the ELEMENT, not in the comment above it that explains why it is gone.
    expect(ret).not.toMatch(/<div className="sls-ret-condition" hidden=/);
    // The rule that caused it, pinned: if this ever stops setting `display`, the reason above still holds.
    expect(src('styles/99-sales.css')).toMatch(/\.sls-ret-condition \{[^}]*display:/);
    // The refund method and the reason are NOT a count, and are still asked for.
    expect(ret).toMatch(/refundModeLabel/);
    expect(ret).toMatch(/reasonCode/);
  });
});

/*
 * Code review, 2026-10-23. Five things the first cut of this vertical got wrong, each with the test that would
 * have caught it. Four are about drawing a kitchen's screen; the fifth is a retail regression.
 */
describe('what the review found', () => {
  it('the Menu table has one header per cell — the Stock column becomes Sold, it does not vanish', () => {
    // The body ALWAYS renders a cell in that position, in BOTH arms of its ternary, so a header dropped
    // outright leaves one more cell than headings and shifts every row left by one under the wrong word.
    const head = list.slice(list.indexOf('<thead>'), list.indexOf('</thead>'));
    const body = list.slice(list.indexOf('<tbody>'), list.indexOf('</tbody>'));
    // Stock redesign 2026-11-30 — six columns; the two that may be left out (the SKU, the cost) are left out of the head
    // and the body under the same question, so every row keeps a cell under each heading. The sizes row under a style
    // is one cell spanning them all (`colSpan={tableCols}`), counted apart.
    const row = body.slice(0, body.indexOf('{open ? ('));
    expect((head.match(/<SortableTh |<th /g) ?? []).length).toBe((row.match(/<td[ >]/g) ?? []).length);
    expect(head).toMatch(/\{skuCol \? <th className="prd-col-sku">/);
    expect(row).toMatch(/\{skuCol \? <td className="prd-col-sku prd-td-muted">/);
    expect(head).toMatch(/\{seesCost \? <SortableTh col="cost"/);
    expect(row).toMatch(/\{seesCost \? \(\s*<td className="prd-td-num prd-td-muted prd-col-cost prd-col-money">/);
    expect(body).toContain('<td colSpan={tableCols}>{sizesPanel(p)}</td>');
    expect(list).toContain('const tableCols = 4 + (skuCol ? 1 : 0) + (seesCost ? 1 : 0) + (rowMenuOn ? 1 : 0);');
    expect(head).toContain('{rowMenuOn ? <th className="prd-col-act"');
    expect(row).toContain('{rowMenuOn ? (\n                      <td className="prd-col-act">');
    expect(head).toMatch(/<SortableTh col="sold" label=\{t\('cols\.sold'\)\}/);
    expect(en.products.cols.sold).toBe('Sold');
    expect(hi.products.cols.sold.length).toBeGreaterThan(0);
  });

  it('the Menu strip of two has a rule of its own, not the three-column default', () => {
    const css = src('styles/96-products.css');
    expect(list).toMatch(/className="prd-strip prd-strip-2 mnu-strip"/);
    expect(css).toMatch(/\.prd-strip\.prd-strip-2 \{\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
  });

  it('a kitchen\'s return is never called damaged: the API says `restocked: false` for want of a shelf, not for damage', () => {
    expect(ret).toMatch(/\{counted \? <> · \{it\.restocked \? t\('restockShelf'\) : nothingWentBack\(selectedBill\.products, it, restock\) \? t\('productGoneDone'\) : t\('damagedOpened'\)\}<\/> : null\}/);
    expect(order).toMatch(/const counted = useAreas\(\)\.stock;/);
    expect(order).toMatch(/\{counted && !r\.restocked \? <span className="ord-d-quiet"> · \{t\('detail\.notRestocked'\)\}<\/span> : null\}/);
  });
});

describe('the food graphics do not reach into another vertical', () => {
  it('a garment is a garment: the savoury rules come after the apparel rule', async () => {
    const { resolveProductGraphic } = await import('../components/ProductPhoto');
    // Each of these is a real retail name carrying a word the restaurant rules claim.
    expect(resolveProductGraphic({ name: 'Chinese Collar Shirt', categoryName: 'Shirts' }).kind).toBe('shirt');
    expect(resolveProductGraphic({ name: 'Tea Rose Top', categoryName: 'Tops' }).kind).toBe('shirt');
    expect(resolveProductGraphic({ name: 'Masala Tikka Kurta', categoryName: 'Kurtas' }).kind).toBe('shirt');
    // And the kitchen still gets its own, because a dish is not named after a garment.
    expect(resolveProductGraphic({ name: 'Chicken Tikka', categoryName: 'Starters' }).kind).toBe('skewer');
    expect(resolveProductGraphic({ name: 'Masala Chai', categoryName: 'Beverages' }).kind).toBe('drink');
    expect(resolveProductGraphic({ name: 'Veg Hakka Noodles', categoryName: 'Chinese' }).kind).toBe('noodles');
  });
});

describe('a menu can be imported; a count cannot', () => {
  it('the file lands, and its Stock column is dropped in one place before anything reads it', () => {
    // Import itself stays open — a menu is exactly what a kitchen would upload.
    expect(list).toMatch(/canStockTake && writable \? \(\s*<div className="prd-import-row">/);
    expect(review).toMatch(/const counted = useAreas\(\)\.stock;/);
    expect(review).toMatch(/const rows = useMemo\(\(\) => \(counted \? drafts : drafts\.map\(\(d\) => \(\{ \.\.\.d, stock: '' \}\)\)\), \[counted, drafts\]\);/);
    expect(review).toMatch(/const adding = counted && addStock;/);
    // Everything downstream reads the dropped copy, not the raw drafts — the review, the counts and what is sent.
    expect(review).toMatch(/reviewProblems\(rows, shelf, \{ addStock: adding, sizesOn, sizes, today \}\)/);
    expect(review).toMatch(/toItems\(rows, adding, \{ size:/);
    // No count to decide about, and no count or low-stock cell to edit.
    expect(review).toMatch(/const stockChoice = counted && hasStockToChoose\(rows, sizes\);/);
    /*
     * The keys, not the line. This was a single regex over the source, so it went red when the filter grew
     * `barcode`, `sku` and `hsn` and prettier wrapped it over seven lines — a change that made the rule
     * STRONGER, while the assertion read as though the rule had gone. `develop` carried the red build
     * through three merges. What matters is that a business with no shelf is offered neither cell.
     */
    // Code review 2026-12-29, sixth pass #2 — the cells are those of ONE list (`notOffered`), the list the columns step and the
    // match use: the review had its own, and the three did not agree. Asked of the list itself, not of a line of the screen.
    expect(review).toMatch(/EDITABLE\.filter\(\(f\) => ROW_RULED\.has\(f\.field\) \|\| !notHere\.includes\(f\.field\)\)/);
    expect(review).toMatch(/without \?\? notOffered\(\{ sizesOn, suppliersOn: true, expiryOn: true, counted, seesCost: true \}\)/);
    const dropped = notOffered({ sizesOn: true, suppliersOn: true, expiryOn: true, counted: false, seesCost: true });
    for (const key of ['stock', 'lowStock']) expect(dropped).toContain(key);
  });
});

describe('the words a count brings with it', () => {
  it('no heading or summary says "stock" or "shelf" to a business that keeps neither', () => {
    expect(sheet2).toMatch(/t\(counted \? 'secPricing' : 'secPricingUncounted'\)/);
    // The summary has two shapes (some products change nothing, or none does); a kitchen gets its own words for both.
    expect(review).toContain("t(`${counts.same > 0 ? 'summarySame' : 'summary'}${counted ? '' : 'Uncounted'}`, { create:");
    for (const m of [en, hi] as const) {
      expect(m.products.form.secPricingUncounted.toLowerCase()).not.toContain('stock');
      expect(m.products.import.summaryUncounted.toLowerCase()).not.toContain('shelf');
      expect(m.products.import.summarySameUncounted.toLowerCase()).not.toMatch(/shelf|product|शेल्फ़|प्रोडक्ट/);
    }
    expect(en.products.form.secPricingUncounted).toBe('Pricing');
    expect(en.products.import.summaryUncounted).toContain('on your menu');
  });
});

/** QA 2026-11-14, F19 — a kitchen's "Add a dish" suggested "Water bottle 1 litre" as the name. */
describe("the add form's example name follows the shelf", () => {
  it('a counted shelf keeps the shop example; a kitchen gets a dish, in both languages', () => {
    expect(sheet).toContain("placeholder={t(counted ? 'namePlaceholder' : 'namePlaceholderUncounted')}");
    expect(en.products.form.namePlaceholder).toContain('Water bottle');
    expect(en.products.form.namePlaceholderUncounted).not.toMatch(/bottle|litre/i);
    expect(hi.products.form.namePlaceholderUncounted).not.toContain('बोतल');
  });
});
