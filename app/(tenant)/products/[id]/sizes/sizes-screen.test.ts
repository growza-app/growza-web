import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fromDashboard } from '../../../lib/dashboard-root';

/**
 * Jira GRW-598 — what the Sizes screen promises, pinned in its source.
 *
 * The grid rules are tested where they live (`grid-model.test.ts`); this file pins the things a later edit could undo
 * without a test noticing: one request per save, the switch that hides it, copy in both languages, sizes in rem, targets
 * a thumb can hit, and a grid that scrolls in its own box rather than the page.
 */
const read = (rel: string) => readFileSync(fromDashboard(rel), 'utf8');
const grid = read('app/(tenant)/products/[id]/sizes/SizesGrid.tsx');
const page = read('app/(tenant)/products/[id]/sizes/page.tsx');
const sheet = read('app/(tenant)/products/ProductSheet.tsx');
const css = read('app/(tenant)/styles/99-sizes.css');
const en = JSON.parse(read('messages/en.json')) as { products: { sizes: Record<string, string> } };
const hi = JSON.parse(read('messages/hi.json')) as { products: { sizes: Record<string, string> } };

describe('one save, one request (AC-01)', () => {
  it('the screen calls the grid write exactly once, and never from inside a loop', () => {
    expect(grid.match(/api\.saveSizeGrid\(/g)).toHaveLength(1);
    expect(grid).not.toMatch(/\.(map|forEach)\([^)]*saveSizeGrid/);
  });

  it('the request is built by the model, so what is sent is what the tests say', () => {
    expect(grid).toContain('toRequest(state, baseline)');
  });

  it('a save that the model says is not dirty, or that has a bad cell, never reaches the network', () => {
    const save = grid.slice(grid.indexOf('const save = async'));
    expect(save.indexOf('!dirty')).toBeGreaterThan(-1);
    expect(save.indexOf('problems(state)')).toBeLessThan(save.indexOf('api.saveSizeGrid'));
  });
});

describe('the switch (sizes are off for every business until turned on)', () => {
  it('the page sends a business without sizes back to Products', () => {
    expect(page).toMatch(/capabilities\?\.sizes === true/);
    expect(page).toMatch(/redirect\('\/products'\)/);
  });

  it('the product sheet draws the Sizes row and the Open button only while sizes are on', () => {
    expect(sheet).toContain('const sizesOn = useSizesOn()');
    expect(sheet).toMatch(/\{product && sizesOn \? \(/);
    expect(sheet).toMatch(/\{sizesOn \? \(\s*<AppLink/);
  });

  it('the Stock tab of a product with sizes does not offer a count of the style', () => {
    expect(sheet).toMatch(/part === 'stock' && product && sizeCount > 0/);
  });
});

describe('words, in both languages', () => {
  const used = [...grid.matchAll(/\bt\(\s*'([A-Za-z.]+)'/g), ...grid.matchAll(/\bt\(\s*(?:i === 0 \? )?'([A-Za-z]+)'\s*:\s*'([A-Za-z]+)'/g)].flatMap((m) => m.slice(1)).filter(Boolean);
  const dynamic = ['badPrice', 'optionNamePlaceholder', 'secondNamePlaceholder', 'moveUp', 'moveDown', 'moveLeft', 'moveRight'];

  it('every key the screen asks for is in English and in Hindi', () => {
    for (const key of new Set([...used, ...dynamic])) {
      expect(en.products.sizes[key], `en ${key}`).toBeTruthy();
      expect(hi.products.sizes[key], `hi ${key}`).toBeTruthy();
    }
  });

  it('the two languages have the same keys', () => {
    expect(Object.keys(hi.products.sizes).sort()).toEqual(Object.keys(en.products.sizes).sort());
  });

  it('the owner reads "Sizes" and never "variant" or "SKU" on this screen (UX-03)', () => {
    for (const text of Object.values(en.products.sizes)) expect(text).not.toMatch(/variant|SKU/i);
  });
});

describe('phone first (344px)', () => {
  it('the grid scrolls in its own box, with the size column pinned', () => {
    expect(css).toMatch(/\.szg-scroll\s*{[^}]*overflow-x:\s*auto/);
    expect(css).toMatch(/\.szg-rowhead[\s\S]*?position:\s*sticky/);
  });

  it('type is in tokens and rem: no px font-size', () => {
    expect(css).not.toMatch(/font-size:\s*\d+(\.\d+)?px/);
  });

  it('every control is at least 44px tall (2.75rem), counts are 16px so a phone does not zoom on focus', () => {
    expect(css).toMatch(/\.szg-input\s*{[^}]*min-height:\s*2\.75rem/);
    expect(css).toMatch(/\.szg-input\s*{[^}]*font-size:\s*var\(--fs-5\)/);
    expect(css).toMatch(/\.szg-icon\s*{[^}]*width:\s*2\.75rem;[^}]*height:\s*2\.75rem/);
    expect(css).toMatch(/\.szg-card input\[type='text'\]\s*{[^}]*min-height:\s*2\.75rem/);
  });

  it('QA 2026-12-29: a long size name wraps in its column and its chip, so neither the grid nor the page slides sideways', () => {
    const phone = css.slice(css.indexOf('.szg-save.is-saved'), css.indexOf('.prd-sizes-row'));
    // Two classes: `.szg-table th` says nowrap, and one class loses to it.
    expect(phone).toMatch(/\.szg-table \.szg-corner,\s*\.szg-table \.szg-rowhead\s*{[^}]*white-space:\s*normal;[^}]*overflow-wrap:\s*anywhere/);
    expect(css).toMatch(/\.szg-val-chip-text,\s*\.szg-preset-chip\s*{[^}]*min-width:\s*0;[^}]*overflow-wrap:\s*anywhere/);
  });

  it('QA 2026-12-29: the Quick add chips are 44px on a phone', () => {
    const phone = css.slice(css.indexOf('.szg-save.is-saved'), css.indexOf('.prd-sizes-row'));
    expect(phone).toMatch(/@media \(max-width: 860px\)[\s\S]*\.szg-preset-chip\s*{\s*min-height:\s*2\.75rem;/);
  });

  it('no raw colour: only the design tokens', () => {
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it('the count box asks for the number pad', () => {
    expect(grid).toMatch(/inputMode="numeric"/);
    expect(grid).toMatch(/pattern="\[0-9\]\*"/);
  });

  it('Save is the pinned bar the Settings screens use, under the thumb', () => {
    expect(grid).toContain('settings-savebar settings-savebar-pinned');
  });
});

/**
 * QA, 29 Dec 2026 — "2.5" in a count box had no word beside it; the words came only after Save, under the table, where at 344px the
 * Save bar covered them. Now it is said as on "Add a product" (growza-web#683), with its helper and its words.
 */
describe('a count that is not one is refused beside its box, at once', () => {
  it('the box keeps what was typed: no minus, letter or point is taken out', () => {
    expect(grid).not.toContain('cleanCount');
    expect(grid).toContain('counts: { ...s.counts, [key]: text }');
  });

  it('the words are under the box, tied to it, and are the ones "Add a product" uses', () => {
    expect(grid).toContain('const problem = countProblem(val);');
    expect(grid).toContain('aria-invalid={problem !== null || undefined}');
    expect(grid).toContain("const said = [problem !== null ? errId : ''");
    expect(grid).toContain('aria-describedby={said || undefined}');
    expect(grid).toMatch(/<span id=\{errId\} className="field-error szg-count-error" role="alert">\s*\{countWords\(problem\)\}/);
    expect(grid).toContain("why === 'notWhole' ? tp('ledger.wholeOnly') : tp('form.countTooLarge', { max: MAX_COUNT })");
  });

  it('Save is off while a count is refused, and the bar says which size and why', () => {
    expect(grid).toContain('disabled={busy || !dirty || badCount !== undefined}');
    expect(grid).toContain('if (busy || !dirty || badCount) return;');
    expect(grid).toContain("tp('form.countFieldWhy', { field: badCount.label, why: countWords(countProblem(state.counts[badCount.key] ?? '') ?? 'notWhole') })");
  });

  it('the words wrap under the box, so they do not push a 344px grid sideways', () => {
    expect(css).toMatch(/\.szg-count-error\s*{[^}]*max-width:\s*12rem;[^}]*white-space:\s*normal/);
  });

  it('a refused count is in no total', () => {
    expect(grid).not.toMatch(/Number\((raw|val|state\.counts)/);
  });
});

describe('what the owner typed is never lost to an error', () => {
  it('a refused save keeps the grid as it was; when somebody else changed the sizes, what was typed is put on top of theirs, and it says so', () => {
    const save = grid.slice(grid.indexOf('const save = async'));
    expect(save).toContain("(err.field === 'version' || err.field === 'counts')");
    const refused = save.slice(save.indexOf("err.field === 'version'"));
    expect(refused).toContain('const next = putOnTop(state, baseline, current);');
    expect(refused).toContain('if (left || next.clashes.length > 0) sayClashes(next.clashes, clashWords(next.clashes, left, current.axes));');
    expect(refused).toMatch(/clashWords\(next\.clashes, left, current\.axes\)\);\s*else setJustSaved\(true\);/);
    expect(refused).not.toContain('initialState(');
    // The other refusals set a message and touch nothing else.
    const other = save.slice(save.indexOf('else if (err instanceof ApiError && (err.status < 500'));
    expect(other.slice(0, other.indexOf('} finally'))).not.toMatch(/setState|setBaseline/);
  });
});

/** QA, 29 Dec 2026 — what the screen must say, beside the rules in grid-model.test.ts. */
describe('the page tells the truth', () => {
  it('a size changed by somebody else is named with its number now, in the owner’s words', () => {
    expect(en.products.sizes.countNow).toBe('Size {name} is now {count}.');
    expect(en.products.sizes.lookAgain).toBe('Look again before you save.');
    expect(css).toMatch(/\.szg-cell-note\s*{[^}]*white-space:\s*normal/);
  });

  it('a size off sale says so in words with its pieces, and one 44px button sells it again with the same number', () => {
    expect(en.products.sizes.offWords).toContain('Off, not sold. # still on the shelf.');
    expect(grid).toContain('onClick={() => setCount(key, String(offSize.stock))}');
    expect(css).toMatch(/\.szg-sell-again\s*{[^}]*min-height:\s*2\.75rem/);
  });

  it('a product that holds stock of its own says so before there is a box to type in, with its true count and the way to clear it', () => {
    expect(grid).toContain('counted ? (sizes.product.stock ?? 0) : 0');
    expect(grid.indexOf('if (blocked) {')).toBeLessThan(grid.indexOf('{optionCard(0)}'));
    expect(grid).toContain("t('summaryUnits', { count: blocked ? ownStock : grandTotal })");
    expect(grid).toMatch(/href="\/products" aria-describedby=[^>]* onClick=\{\(\) => rememberSheet\(sizes\.product\.id\)\}/);
    // Refused at Save, with counts typed: the words come onto the screen, and say the counts are lost before the link that loses them.
    expect(grid).toContain('setStockRefusals((n) => n + 1);');
    expect(grid).toContain('ownStockRef.current?.scrollIntoView(');
    expect(grid.indexOf("t('ownStockLost')")).toBeLessThan(grid.indexOf("t('ownStockOpen')"));
    expect(en.products.sizes.ownStockLost).toBe('The counts you typed here are not saved. They are lost when you leave this page.');
    // The way is told with the words that are on those buttons.
    for (const m of [en, hi] as unknown as Array<{ products: { sizes: Record<string, string>; ledger: { actions: { remove: string }; kind: { adjusted: string } }; form: { part: { details: string } } } }>) {
      const { sizes, ledger, form } = m.products;
      for (const word of [ledger.actions.remove, ledger.kind.adjusted, form.part.details, sizes.openRow!]) expect(sizes.ownStockHow).toContain(word);
    }
  });
});

describe('a kitchen gets portions, not clothes sizes (stock not counted)', () => {
  it('the page passes the business switch, never the vertical', () => {
    expect(page).toMatch(/counted = me\.capabilities\?\.stockCounted !== false/);
    expect(page).toContain('counted={counted}');
    expect(page).not.toMatch(/restaurant|kitchen'/);
  });

  it('marketplace codes need marketplaces switched on, not just a shop', () => {
    expect(page).toMatch(/marketplaceCodes = me\.surface === 'shop' && me\.capabilities\?\.marketplaces !== false/);
    expect(page).toMatch(/\{marketplaceCodes \? \(/);
  });

  it('without a count: no How many column, no stock totals, no Colour option, Half / Full presets', () => {
    expect(grid).toMatch(/\(counted \? columns : \[\]\)\.map\(\(col, at\)/);
    expect(grid).toMatch(/\(counted \? columns : \[\]\)\.map\(\(col\) =>/);
    expect(grid).toMatch(/\{counted \? \(\s*<tfoot>/);
    expect(grid).toMatch(/\{counted \? <span className="szg-summary-pill is-stock">/);
    expect(grid).toMatch(/: !counted \? null : \(/);
    expect(grid).toContain('(counted ? SIZE_PRESET_GROUPS : PORTION_PRESET_GROUPS)');
    expect(grid).toContain('fillUncounted(change(s), baseline)');
  });

  it('the kitchen words exist in English and Hindi', () => {
    for (const k of ['presetHalfFull', 'presetCups', 'addPortionsPlaceholder', 'pricesTitle', 'pricesHint', 'pricePlaceholderDish', 'noPortions']) {
      expect(en.products.sizes[k], k).toBeTruthy();
      expect(hi.products.sizes[k], k).toBeTruthy();
      expect(hi.products.sizes[k], k).not.toBe(en.products.sizes[k]);
    }
  });
});

/** QA, 29 Dec 2026 — typed counts, then Back, a bottom tab or a menu link: the page closed with no question and the counts were gone. */
describe('leaving with typed changes asks first', () => {
  it('while there is something to save, in the words the product sheet already asks with', () => {
    expect(grid).toContain('<LeaveAsk when={typed} />');
    // Review, 29 Dec 2026 — a size still in the "Add to Size" box is typed too; a count the page filled in by itself is not.
    expect(grid).toContain("const typed = isDirty(counted ? state : withoutFilled(state, baseline), baseline) || draft !== '';");
    expect(grid).toContain('const draft = state.axes.map((_, i) => drafts[i]!.trim())');
    const ask = read('app/(tenant)/components/LeaveAsk.tsx');
    expect(ask).toContain('<ConfirmDialog');
    // The product sheet's own question, word for word.
    for (const key of ['discardChangesTitle', 'discardChangesBody', 'discardConfirm', 'discardKeep']) {
      expect(ask).toContain(`t('${key}')`);
      expect(sheet).toContain(`t('${key}')`);
    }
  });

  it('closing or reloading the tab asks in the browser’s own words, only while there is something to save and Discard was not chosen', () => {
    const ask = read('app/(tenant)/components/LeaveAsk.tsx');
    const unload = ask.slice(ask.indexOf('const onUnload'), ask.indexOf("removeEventListener('beforeunload'"));
    expect(unload).toMatch(/if \(going\.current\) return;\s*e\.preventDefault\(\);/);
    expect(ask).toMatch(/if \(!when\) return;\s*const onUnload/);
  });
});

it('a size the other person took out is named in the refusal', () => {
  expect(grid).toContain("t('goneNow', { name:");
  expect(en.products.sizes.goneNow).toBe('Someone else took out {name}. What you typed is kept.');
  expect(hi.products.sizes.goneNow).toContain('{name}');
});
