import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ProductSizes, Size } from '../../../lib/api-types';
import { fromDashboard } from '../../../lib/dashboard-root';
import { cleanPrice, priceOk } from './grid-model';
import { addPreset, firstProblem, portionsChanged, portionsFrom, portionsOnTop, portionsRequest, priceProblem, type PortionRow } from './portions-model';

/**
 * A dish's portions (owner, 2026-11-23): one list of names and prices for a business that does not count what it sells.
 * What the owner is promised: every portion on the list is sold at the price shown; one taken off is retired, not lost;
 * nothing ever sends a count over an existing one.
 */
const size = (o: Partial<Size> & Pick<Size, 'option1'>): Size => ({
  id: `id-${o.option1}`,
  productId: 'p1',
  option2: null,
  priceMinor: null,
  sku: null,
  barcode: null,
  active: true,
  stock: 0,
  ...o,
});
const dish = (variants: Size[], values = variants.map((v) => v.option1)): ProductSizes => ({
  product: { id: 'p1', name: 'Chicken Biryani', priceMinor: '21000' },
  axes: values.length > 0 ? [{ name: 'Size', values }] : [],
  variants,
  version: 'v1',
});
const row = (name: string, price: string, saved = false): PortionRow => ({ id: `r-${name}`, name, price, saved });

describe('what the list shows', () => {
  it('the portions on sale, in the dish order, each with the price it sells at', () => {
    const rows = portionsFrom(dish([size({ option1: 'Full', priceMinor: '21000' }), size({ option1: 'Half', priceMinor: '14000' })], ['Half', 'Full']));
    expect(rows.map((r) => [r.name, r.price, r.saved])).toEqual([
      ['Half', '140', true],
      ['Full', '210', true],
    ]);
  });

  it('a portion with no price of its own shows the dish price, so nothing on the screen is hidden', () => {
    expect(portionsFrom(dish([size({ option1: 'Half' })]))[0]!.price).toBe('210');
  });

  it('a retired portion is not on the list', () => {
    expect(portionsFrom(dish([size({ option1: 'Half', active: false }), size({ option1: 'Full', priceMinor: '21000' })])).map((r) => r.name)).toEqual(['Full']);
  });

  it('a dish with no portions starts empty', () => {
    expect(portionsFrom(dish([]))).toEqual([]);
  });
});

describe('the presets', () => {
  it('Half and Full adds two rows to fill in, in that order', () => {
    expect(addPreset([], ['Half', 'Full']).map((r) => [r.name, r.price, r.saved])).toEqual([
      ['Half', '', false],
      ['Full', '', false],
    ]);
  });

  it('a name already on the list is not added twice, any case', () => {
    expect(addPreset([row('half', '140', true)], ['Half', 'Full']).map((r) => r.name)).toEqual(['half', 'Full']);
  });
});

describe('what Save refuses, first problem first', () => {
  it('an empty list: keep at least one', () => {
    expect(firstProblem([])).toEqual({ kind: 'none' });
  });

  it('a row with no name', () => {
    expect(firstProblem([row('', '100')])).toMatchObject({ kind: 'name' });
  });

  it('a row with no price, or a zero, or junk — every portion needs its own price', () => {
    expect(firstProblem([row('Half', '')])).toMatchObject({ kind: 'price', name: 'Half' });
    expect(firstProblem([row('Half', '0')])).toMatchObject({ kind: 'price' });
    expect(firstProblem([row('Half', '1.2.3')])).toMatchObject({ kind: 'price' });
    expect(firstProblem([row('Half', '1.234')])).toMatchObject({ kind: 'price' });
  });

  it('the same name twice, any case or spacing', () => {
    expect(firstProblem([row('Half', '140'), { ...row('half ', '150'), id: 'x' }])).toMatchObject({ kind: 'twice' });
  });

  it('a name longer than the server takes', () => {
    expect(firstProblem([row('x'.repeat(41), '100')])).toMatchObject({ kind: 'tooLong' });
  });

  it('a good list passes', () => {
    expect(firstProblem([row('Half', '140'), row('Full', '210.50')])).toBeNull();
  });
});

describe('the one request', () => {
  it('new portions: each a cell with its price and a count of 0', () => {
    const req = portionsRequest([row('Half', '140'), row('Full', '210')], dish([]));
    expect(req.axes).toEqual([{ name: 'Size', values: ['Half', 'Full'] }]);
    expect(req.cells).toEqual([
      { option1: 'Half', priceMinor: 14000, stock: 0 },
      { option1: 'Full', priceMinor: 21000, stock: 0 },
    ]);
  });

  it('an existing portion never gets a count, so whatever the server holds stays', () => {
    const req = portionsRequest([row('Half', '150', true)], dish([size({ option1: 'Half', stock: 7, priceMinor: '14000' })]));
    expect(req.cells).toEqual([{ option1: 'Half', priceMinor: 15000 }]);
    expect(req.version).toBe('v1');
  });

  it('a portion taken off has no cell (the server retires it) but keeps its name in the option, which the server requires', () => {
    const req = portionsRequest([row('Full', '210', true)], dish([size({ option1: 'Half' }), size({ option1: 'Full' })]));
    expect(req.axes[0]!.values).toEqual(['Half', 'Full']);
    expect(req.cells.map((c) => c.option1)).toEqual(['Full']);
  });

  it('typing a retired name brings that size back, with its own spelling, instead of making a second one', () => {
    const req = portionsRequest([row('half', '140')], dish([size({ option1: 'Half', active: false })]));
    expect(req.axes[0]!.values).toEqual(['Half']);
    expect(req.cells).toEqual([{ option1: 'Half', priceMinor: 14000 }]);
  });

  it('a decimal price is sent in paise, rounded', () => {
    expect(portionsRequest([row('Half', '140.5')], dish([])).cells[0]!.priceMinor).toBe(14050);
  });
});

describe('the Save bar lights only for a real change', () => {
  const loaded = [row('Half', '140', true), row('Full', '210', true)];
  it('as loaded: no change', () => expect(portionsChanged(loaded, loaded)).toBe(false));
  it('a price typed the same, written differently: no change', () => expect(portionsChanged([row('Half', '140.00', true), row('Full', '210', true)], loaded)).toBe(false));
  it('a new price, a row removed, a row added: changed', () => {
    expect(portionsChanged([row('Half', '150', true), row('Full', '210', true)], loaded)).toBe(true);
    expect(portionsChanged([row('Full', '210', true)], loaded)).toBe(true);
    expect(portionsChanged([...loaded, row('Family', '')], loaded)).toBe(true);
  });
});

/** QA, 29 Dec 2026 — "-5" was saved as ₹5, and 99999999 said "Type a price for Half." */
describe('a price that cannot be one is refused beside its box', () => {
  it('says why: not a price, or too high for the server (₹10,00,000)', () => {
    for (const p of ['-5', '2-5', 'abc', '1.234', '1.2.3']) expect(priceProblem(p), p).toBe('notPrice');
    for (const p of ['99999999', '1000001', '1000000.50']) expect(priceProblem(p), p).toBe('tooHigh');
    // Blank, 0 and a price half typed ("12.") are said by Save, not while the person types.
    for (const p of ['', '0', '12.', '210', '210.50', '1000000']) expect(priceProblem(p), p).toBeNull();
  });

  it('the box keeps a minus; only the sign of rupees, commas and spaces go', () => {
    expect(cleanPrice('-5')).toBe('-5');
    expect(cleanPrice('₹ 1,200.50')).toBe('1200.50');
  });

  it('Hindi digits are a price, as they are a count (review, 29 Dec 2026)', () => {
    expect(cleanPrice('२५०')).toBe('250');
    expect(cleanPrice('₹१,२००.५०')).toBe('1200.50');
    expect(priceProblem(cleanPrice('२५०'))).toBeNull();
    expect(priceOk(cleanPrice('२५०'))).toBe(true);
  });

  it('Save stops on the first one, and a price ending in a dot is that price', () => {
    expect(firstProblem([row('Half', '99999999')])).toMatchObject({ kind: 'price', name: 'Half' });
    expect(firstProblem([row('Half', '1000001')])).toMatchObject({ kind: 'price', name: 'Half' });
    expect(firstProblem([row('Half', '-5')])).toMatchObject({ kind: 'price', name: 'Half' });
    expect(firstProblem([row('Half', '12.')])).toBeNull();
  });
});

/** QA, 29 Dec 2026 — two devices: one saved Full 350; the other's Half 210 and new Quarter 110 were wiped by the refusal. */
describe('a refused save keeps what was typed and names what the other person changed', () => {
  const was = () => dish([size({ option1: 'Half', priceMinor: '20000' }), size({ option1: 'Full', priceMinor: '34000' })]);
  const now = (variants: Size[]) => ({ ...dish(variants), version: 'v2' });
  const half = size({ option1: 'Half', priceMinor: '20000' });
  const full = size({ option1: 'Full', priceMinor: '34000' });
  const priced = (rows: PortionRow[], name: string, price: string) => rows.map((r) => (r.name === name ? { ...r, price } : r));
  const shown = (rows: PortionRow[]) => rows.map((r) => [r.name, r.price]);

  it('Full is 350 now; Half 210 and the new Quarter 110 stay, and the next save sends all three', () => {
    const mine = [...priced(portionsFrom(was()), 'Half', '210'), row('Quarter', '110')];
    const latest = now([half, { ...full, priceMinor: '35000' }]);
    const next = portionsOnTop(mine, was(), latest);
    expect(shown(next.rows)).toEqual([['Half', '210'], ['Full', '350'], ['Quarter', '110']]);
    expect(next.changes).toEqual([{ name: 'Full', kind: 'price', priceMinor: '35000' }]);
    expect(portionsRequest(next.rows, latest).cells).toEqual([
      { option1: 'Half', priceMinor: 21000 },
      { option1: 'Full', priceMinor: 35000 },
      { option1: 'Quarter', priceMinor: 11000, stock: 0 },
    ]);
  });

  it('both priced the same portion: mine stays in the box, theirs is named', () => {
    const next = portionsOnTop(priced(portionsFrom(was()), 'Full', '360'), was(), now([half, { ...full, priceMinor: '35000' }]));
    expect(shown(next.rows)).toEqual([['Half', '200'], ['Full', '360']]);
    expect(next.changes).toEqual([{ name: 'Full', kind: 'price', priceMinor: '35000' }]);
  });

  it('one they took off goes and is named; with a price typed here it stays', () => {
    const latest = now([half, { ...full, active: false }]);
    const untouched = portionsOnTop(priced(portionsFrom(was()), 'Half', '210'), was(), latest);
    expect(shown(untouched.rows)).toEqual([['Half', '210']]);
    expect(untouched.changes).toEqual([{ name: 'Full', kind: 'off' }]);
    const touched = portionsOnTop(priced(portionsFrom(was()), 'Full', '360'), was(), latest);
    expect(shown(touched.rows)).toEqual([['Half', '200'], ['Full', '360']]);
    expect(portionsChanged(touched.rows, portionsFrom(latest))).toBe(true);
  });

  it('one I took off stays off; one they added is there and named; one both added keeps my price', () => {
    const family = size({ option1: 'Family', priceMinor: '60000' });
    const off = portionsFrom(was()).filter((r) => r.name !== 'Full');
    const next = portionsOnTop(off, was(), now([half, full, family]));
    expect(shown(next.rows)).toEqual([['Half', '200'], ['Family', '600']]);
    expect(next.changes).toEqual([{ name: 'Family', kind: 'price', priceMinor: '60000' }]);
    const both = portionsOnTop([...portionsFrom(was()), row('family', '550')], was(), now([half, full, family]));
    expect(shown(both.rows)).toEqual([['Half', '200'], ['Full', '340'], ['Family', '550']]);
    expect(both.changes).toEqual([{ name: 'Family', kind: 'price', priceMinor: '60000' }]);
  });

  it('a save whose answer was lost: nothing to name and nothing left to save', () => {
    const latest = now([{ ...half, priceMinor: '21000' }, full]);
    const next = portionsOnTop(priced(portionsFrom(was()), 'Half', '210'), was(), latest);
    expect(next.changes).toEqual([]);
    expect(portionsChanged(next.rows, portionsFrom(latest))).toBe(false);
  });
});

describe('the screen', () => {
  const read = (rel: string) => readFileSync(fromDashboard(rel), 'utf8');
  const screen = read('app/(tenant)/products/[id]/sizes/PortionsList.tsx');
  const page = read('app/(tenant)/products/[id]/sizes/page.tsx');
  const css = read('app/(tenant)/styles/99-sizes.css');
  const en = JSON.parse(read('messages/en.json')) as { products: { sizes: Record<string, string> } };
  const hi = JSON.parse(read('messages/hi.json')) as { products: { sizes: Record<string, string> } };

  it('a kitchen (stock not counted) with one option gets the list; everyone else keeps the grid', () => {
    expect(page).toContain('<SizesScreen sizes={sizes} counted={counted} />');
    expect(read('app/(tenant)/products/[id]/sizes/SizesScreen.tsx')).toContain('portions: counted === false && shown.axes.length <= 1');
    expect(page).toContain("t(portions ? 'portionsTitle' : 'title')");
  });

  it('a refused price is said under its row at once and Save is off; a save refused for another person’s change keeps the rows', () => {
    expect(screen).toContain('const problem = priceProblem(r.price);');
    expect(screen).toMatch(/className="field-error prt-price-error" role="alert"/);
    expect(screen).toContain('disabled={busy || !changed || badPrice}');
    expect(screen).toContain('portionsOnTop(rows, current, latest)');
    expect(screen).not.toContain("t('changedUnder')");
    expect(screen).toContain('<LeaveAsk when={changed} />');
  });

  it('no reordering, no option name, no count, one save request', () => {
    expect(screen).not.toMatch(/moveValue|Arrow(Up|Down)|optionName|countOf|stock:/);
    expect(screen.match(/api\.saveSizeGrid\(/g)).toHaveLength(1);
    expect(screen).toContain('portionsRequest(rows, current)');
  });

  it('every target a thumb can hit, and the fields at 1rem so iOS does not zoom them', () => {
    expect(css).toMatch(/\.prt-remove\s*{[^}]*width:\s*2\.75rem;[^}]*height:\s*2\.75rem/);
    expect(css).toMatch(/\.prt-price-input\s*{[^}]*min-height:\s*2\.75rem/);
    expect(css).toMatch(/\.prt-big\s*{[^}]*min-height:\s*3rem/);
    expect(css).toMatch(/\.prt-price-input\s*{[^}]*font-size:\s*var\(--fs-5\)/);
    expect(css).toMatch(/\.prt-name-input\s*{[^}]*font-size:\s*var\(--fs-5\)/);
  });

  it('every word in English and Hindi', () => {
    const keys = [...screen.matchAll(/t\('([a-zA-Z]+)'/g)].map((m) => m[1]!);
    expect(keys.length).toBeGreaterThan(10);
    for (const k of keys) {
      expect(en.products.sizes[k], k).toBeTruthy();
      expect(hi.products.sizes[k], k).toBeTruthy();
    }
  });
});
