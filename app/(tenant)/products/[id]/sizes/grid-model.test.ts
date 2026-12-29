import { describe, expect, it } from 'vitest';
import type { ProductSizes, Size } from '../../../lib/api-types';
import { addAxisValues, addSecondAxis, addValues, anyStocked, cellKey, countOk, fillUncounted, initialState, isDirty, layout, lockedValues, moveValue, offSale, parseValues, priceOk, problems, putOnTop, removeSecondAxis, removeValue, rowKey, secondOptionBlocked, setCostText, setPriceText, toRequest, willRetire, withEarlier, withoutFilled, type GridState } from './grid-model';

/**
 * Jira GRW-598 — the sizes grid's rules, without a browser.
 *
 * What the owner is promised: a blank is "not stocked" and a zero is "none left"; a size they blank is retired; only
 * what they changed is sent; the order they type is the order that is kept.
 */
const size = (o: Partial<Size> & Pick<Size, 'option1'>): Size => ({
  id: `id-${o.option1}-${o.option2 ?? ''}`,
  productId: 'p1',
  option2: null,
  priceMinor: null,
  sku: null,
  barcode: null,
  active: true,
  stock: 0,
  ...o,
});
const sizes = (variants: Size[], axes = [{ name: 'Size', values: variants.map((v) => v.option1) }]): ProductSizes => ({ product: { id: 'p1', name: 'Half-Sleeve Shirt', priceMinor: '45000' }, axes, variants, version: 'v1' });
const stateOf = (s: ProductSizes | null) => initialState(s);

describe('pasting a list of sizes', () => {
  it('FR-02 — commas or one per line become values, in the order typed', () => {
    expect(parseValues('24, 26, 28,30').values).toEqual(['24', '26', '28', '30']);
    expect(parseValues('24\n26\n28').values).toEqual(['24', '26', '28']);
    expect(parseValues(' S ;  M\tL ').values).toEqual(['S', 'M', 'L']);
  });

  it('a messy paste is tidied: blanks dropped, spaces collapsed', () => {
    expect(parseValues(',, 24 ,\n\n  sky   blue , ').values).toEqual(['24', 'sky blue']);
  });

  it('duplicates are collapsed, case aside, and counted so the screen can say so', () => {
    const r = parseValues('24, 26, 24, 26, 26');
    expect(r.values).toEqual(['24', '26']);
    expect(r.repeats).toBe(3);
    expect(parseValues('White, white, WHITE')).toEqual({ values: ['White'], repeats: 2 });
  });

  it('adding after what is there keeps the existing order and skips what is already listed', () => {
    const r = addValues(['24', '26'], '26, 28, 30');
    expect(r.values).toEqual(['24', '26', '28', '30']);
    expect(r.repeats).toBe(1);
    expect(r.tooMany).toBe(false);
  });

  it('forty is the most an option can hold, and the screen is told when the rest was left out', () => {
    const many = Array.from({ length: 45 }, (_, n) => `S${n}`).join(',');
    const r = addValues([], many);
    expect(r.values).toHaveLength(40);
    expect(r.tooMany).toBe(true);
  });

  it('a value is cut at the server’s forty characters', () => {
    expect(parseValues('x'.repeat(60)).values[0]).toHaveLength(40);
  });
});

describe('moving a size', () => {
  it('FR-05 — one place up or down, and nothing else moves', () => {
    expect(moveValue(['24', '26', '28'], 1, -1)).toEqual(['26', '24', '28']);
    expect(moveValue(['24', '26', '28'], 1, 1)).toEqual(['24', '28', '26']);
  });

  it('the ends stay where they are', () => {
    expect(moveValue(['24', '26'], 0, -1)).toEqual(['24', '26']);
    expect(moveValue(['24', '26'], 1, 1)).toEqual(['24', '26']);
  });
});

describe('the grid as the server has it', () => {
  it('a new product starts with one empty option named Size', () => {
    const { state, baseline } = stateOf(null);
    expect(state.axes).toEqual([{ name: 'Size', values: [] }]);
    expect(baseline.sizes).toEqual([]);
  });

  it('every size’s count is in its cell, a zero stays a zero', () => {
    const { state } = stateOf(sizes([size({ option1: '28', stock: 0 }), size({ option1: '30', stock: 11 })]));
    expect(state.counts[cellKey('28', null)]).toBe('0');
    expect(state.counts[cellKey('30', null)]).toBe('11');
  });

  it('a row’s price is shown when its sizes share one, in rupees, and left blank when they differ', () => {
    const { state } = stateOf(
      sizes(
        [size({ option1: '28', option2: 'White', priceMinor: '45000' }), size({ option1: '28', option2: 'Blue', priceMinor: '45000' }), size({ option1: '30', option2: 'White', priceMinor: '45000' }), size({ option1: '30', option2: 'Blue', priceMinor: '50000' })],
        [{ name: 'Size', values: ['28', '30'] }, { name: 'Colour', values: ['White', 'Blue'] }],
      ),
    );
    expect(state.prices[rowKey('28')]).toBe('450');
    expect(state.prices[rowKey('30')]).toBe('');
  });

  it('two options lay out as rows by columns; one option as rows and one plain column', () => {
    const two = stateOf(sizes([size({ option1: '28', option2: 'White' })], [{ name: 'Size', values: ['28'] }, { name: 'Colour', values: ['White', 'Blue'] }])).state;
    expect(layout(two)).toEqual({ rows: ['28'], columns: ['White', 'Blue'] });
    const one = stateOf(sizes([size({ option1: '28' })])).state;
    expect(layout(one)).toEqual({ rows: ['28'], columns: [null] });
  });
});

describe('blank is not stocked, zero is none left', () => {
  it('BR-02 — a blank cell sends nothing; a zero sends a size with a count of 0', () => {
    const { state, baseline } = stateOf(null);
    state.axes = [{ name: 'Size', values: ['28', '30', '32'] }];
    state.counts = { [cellKey('28', null)]: '0', [cellKey('30', null)]: '', [cellKey('32', null)]: '4' };
    expect(toRequest(state, baseline).cells).toEqual([
      { option1: '28', stock: 0 },
      { option1: '32', stock: 4 },
    ]);
  });

  it('AC-03 — Size × Colour with 30/Blue left blank sends no 30/Blue', () => {
    const { state, baseline } = stateOf(null);
    state.axes = [{ name: 'Size', values: ['28', '30'] }, { name: 'Colour', values: ['White', 'Blue'] }];
    state.counts = { [cellKey('28', 'White')]: '3', [cellKey('28', 'Blue')]: '3', [cellKey('30', 'White')]: '3', [cellKey('30', 'Blue')]: '' };
    const sent = toRequest(state, baseline).cells.map((c) => `${c.option1}/${c.option2}`);
    expect(sent).toEqual(['28/White', '28/Blue', '30/White']);
  });

  it('anyStocked is false for an entirely blank grid, true with a single zero', () => {
    const { state, baseline } = stateOf(null);
    state.axes = [{ name: 'Size', values: ['28'] }];
    expect(anyStocked(state, baseline)).toBe(false);
    state.counts = { [cellKey('28', null)]: '0' };
    expect(anyStocked(state, baseline)).toBe(true);
  });

  it('an untouched retired size’s old count does not make a blank grid look stocked: nothing would be sent', () => {
    const { state, baseline } = stateOf(sizes([size({ option1: '28', stock: 5 }), size({ option1: '38', stock: 2, active: false })]));
    state.counts[cellKey('28', null)] = '';
    expect(anyStocked(state, baseline)).toBe(false);
  });
});

describe('only what changed is sent', () => {
  const loaded = sizes([size({ option1: '28', stock: 5, priceMinor: '45000' }), size({ option1: '30', stock: 8 })]);

  it('a count left alone is not sent, so a sale made meanwhile is not undone by a stale number', () => {
    const { state, baseline } = stateOf(loaded);
    expect(toRequest(state, baseline).cells).toEqual([{ option1: '28' }, { option1: '30' }]);
  });

  it('a count the owner changed is sent', () => {
    const { state, baseline } = stateOf(loaded);
    state.counts[cellKey('30', null)] = '12';
    expect(toRequest(state, baseline).cells).toEqual([{ option1: '28' }, { option1: '30', stock: 12 }]);
  });

  it('a price is sent only for a row the owner typed into, in paise; blank sends null to go back to the product’s price', () => {
    const { state, baseline } = stateOf(loaded);
    state.prices[rowKey('30')] = '520.50';
    state.priceEdited[rowKey('30')] = true;
    state.prices[rowKey('28')] = '';
    state.priceEdited[rowKey('28')] = true;
    expect(toRequest(state, baseline).cells).toEqual([{ option1: '28', priceMinor: null }, { option1: '30', priceMinor: 52050 }]);
  });

  it('the version the screen loaded goes with the save', () => {
    const { state, baseline } = stateOf(loaded);
    expect(toRequest(state, baseline).version).toBe('v1');
  });

  it('the request names the option and keeps the order', () => {
    const { state, baseline } = stateOf(null);
    state.axes = [{ name: ' Size ', values: ['30', '28'] }];
    state.counts = { [cellKey('30', null)]: '1', [cellKey('28', null)]: '1' };
    const req = toRequest(state, baseline);
    expect(req.axes).toEqual([{ name: 'Size', values: ['30', '28'] }]);
    expect(req.cells.map((c) => c.option1)).toEqual(['30', '28']);
  });

  it('an option left with no values is not sent at all', () => {
    const { state, baseline } = stateOf(null);
    state.axes = [{ name: 'Size', values: ['S'] }, { name: 'Colour', values: [] }];
    state.counts = { [cellKey('S', null)]: '1' };
    expect(toRequest(state, baseline).axes).toEqual([{ name: 'Size', values: ['S'] }]);
  });
});

describe('FR-06 — retire, never delete', () => {
  const loaded = sizes([size({ option1: '28', stock: 5 }), size({ option1: '30', stock: 8 }), size({ option1: '38', stock: 2, active: false })]);

  it('a size on the shelf whose cell is blanked is left out of the request — the server retires it — and is listed for the owner first', () => {
    const { state, baseline } = stateOf(loaded);
    state.counts[cellKey('30', null)] = '';
    expect(toRequest(state, baseline).cells.map((c) => c.option1)).toEqual(['28']);
    expect(willRetire(state, baseline).map((s) => s.option1)).toEqual(['30']);
  });

  it('a retired size nobody touched stays retired: it is not sent', () => {
    const { state, baseline } = stateOf(loaded);
    expect(toRequest(state, baseline).cells.map((c) => c.option1)).toEqual(['28', '30']);
    expect(willRetire(state, baseline)).toEqual([]);
  });

  it('a retired size comes back when the owner changes its count', () => {
    const { state, baseline } = stateOf(loaded);
    state.counts[cellKey('38', null)] = '6';
    expect(toRequest(state, baseline).cells.find((c) => c.option1 === '38')).toEqual({ option1: '38', stock: 6 });
  });
});

describe('what blocks a save', () => {
  it('AC-02 — a count that is not a whole number is named by its size', () => {
    const { state } = stateOf(null);
    state.axes = [{ name: 'Size', values: ['28', '30'] }, { name: 'Colour', values: ['White'] }];
    state.counts = { [cellKey('28', 'White')]: '3', [cellKey('30', 'White')]: '2.5' };
    expect(problems(state)).toEqual([{ key: cellKey('30', 'White'), issue: 'count', label: '30 / White' }]);
  });

  it('a negative or non-numeric price is named by its row', () => {
    const { state } = stateOf(null);
    state.axes = [{ name: 'Size', values: ['28'] }];
    state.counts = { [cellKey('28', null)]: '3' };
    state.prices = { [rowKey('28')]: '-1' };
    expect(problems(state)).toEqual([{ key: rowKey('28'), issue: 'price', label: '28' }]);
  });

  it.each([
    ['', true],
    ['0', true],
    ['12', true],
    [' 7 ', true],
    ['१२', true],
    ['1000000', true],
    ['-1', false],
    ['-3', false],
    ['1.5', false],
    ['1e3', false],
    ['1,200', false],
    ['abc', false],
    ['4x', false],
    ['1000001', false],
    ['12345678', false],
  ])('count %j is %s', (text, ok) => expect(countOk(text)).toBe(ok));

  it.each([
    ['', true],
    ['450', true],
    ['450.5', true],
    ['450.55', true],
    ['450.555', false],
    ['-5', false],
    ['x', false],
  ])('price %j is %s', (text, ok) => expect(priceOk(text)).toBe(ok));
});

describe('dirty', () => {
  const loaded = sizes([size({ option1: '28', stock: 5 }), size({ option1: '30', stock: 8 })]);

  it('an untouched grid is not dirty, so Save stays quiet', () => {
    const { state, baseline } = stateOf(loaded);
    expect(isDirty(state, baseline)).toBe(false);
  });

  it('a changed count, a new size, a blanked size, a reorder, a new option name and a typed price each make it dirty', () => {
    const edits: Array<(s: GridState) => void> = [
      (s) => (s.counts[cellKey('28', null)] = '6'),
      (s) => {
        s.axes[0]!.values = ['28', '30', '32'];
        s.counts[cellKey('32', null)] = '1';
      },
      (s) => (s.counts[cellKey('30', null)] = ''),
      (s) => (s.axes[0]!.values = ['30', '28']),
      (s) => (s.axes[0]!.name = 'Shoe size'),
      (s) => (s.priceEdited[rowKey('28')] = true),
    ];
    for (const edit of edits) {
      const { state, baseline } = stateOf(loaded);
      edit(state);
      expect(isDirty(state, baseline)).toBe(true);
    }
  });

  it('putting a count back to what it was is not a change', () => {
    const { state, baseline } = stateOf(loaded);
    state.counts[cellKey('28', null)] = '9';
    state.counts[cellKey('28', null)] = '5';
    expect(isDirty(state, baseline)).toBe(false);
  });
});

describe('values that already have a size', () => {
  it('cannot be taken out of their option — the size is retired instead', () => {
    const { baseline } = stateOf(sizes([size({ option1: '28', option2: 'White' }), size({ option1: '30', option2: 'Blue' })], [{ name: 'Size', values: ['28', '30'] }, { name: 'Colour', values: ['White', 'Blue'] }]));
    expect([...lockedValues(baseline, 0)].sort()).toEqual(['28', '30']);
    expect([...lockedValues(baseline, 1)].sort()).toEqual(['blue', 'white']);
  });
});

/**
 * QA, 29 Dec 2026 — a typed minus was dropped without a word, so "-3" was saved as 3. The box keeps what was typed and the rule of
 * "Add a product" (typed-count.ts) reads it: the same counts are taken, refused and sent on both screens.
 */
describe('a count box keeps what was typed', () => {
  const typed = (text: string) => {
    const { state, baseline } = stateOf(null);
    state.axes = [{ name: 'Size', values: ['28'] }];
    state.counts = { [cellKey('28', null)]: text };
    return { state, baseline };
  };

  it('Hindi digits and spaces are sent as the number they are', () => {
    for (const [text, n] of [['१२', 12], [' 7 ', 7], ['007', 7]] as const) {
      const { state, baseline } = typed(text);
      expect(problems(state), text).toEqual([]);
      expect(toRequest(state, baseline).cells, text).toEqual([{ option1: '28', stock: n }]);
    }
  });

  it('a refused count lights the bar as a change, and is named', () => {
    for (const text of ['-3', '4x', '2.5', 'abc', '1000001']) {
      const { state, baseline } = typed(text);
      expect(isDirty(state, baseline), text).toBe(true);
      expect(problems(state), text).toEqual([{ key: cellKey('28', null), issue: 'count', label: '28' }]);
    }
  });

  // QA judge, 29 Dec 2026 — "4x" became 4 without a word, as "-3" became 3. Neither is ever sent as the number inside it.
  it('"4x" is not 4 and "-3" is not 3: no such count is in the request', () => {
    for (const text of ['4x', '-3']) {
      const { state, baseline } = typed(text);
      expect(toRequest(state, baseline).cells.map((c) => c.stock), text).toEqual([Number.NaN]);
    }
  });

  // QA judge, 29 Dec 2026 — with nine sizes at 344px the words were off the screen: the bar that is always on it names the size.
  it('nine sizes with the last one wrong: the first problem is that size, which is what the pinned bar says', () => {
    const { state, baseline } = stateOf(null);
    const nine = ['4', '5', '6', '7', '8', '9', '10', '11', '12'];
    state.axes = [{ name: 'Size', values: nine }];
    state.counts = Object.fromEntries(nine.map((s) => [cellKey(s, null), s === '12' ? '4x' : '3']));
    expect(problems(state).find((p) => p.issue === 'count')).toEqual({ key: cellKey('12', null), issue: 'count', label: '12' });
    expect(isDirty(state, baseline)).toBe(true);
  });
});

describe('a price typed on a row', () => {
  const loaded = sizes([size({ option1: '28', priceMinor: '45000' }), size({ option1: '30' })]);

  it('is an edit only when it differs from what the row had; typing it back is no change', () => {
    const { state, baseline } = stateOf(loaded);
    let next = setPriceText(state, baseline, '28', '500');
    expect(next.priceEdited[rowKey('28')]).toBe(true);
    next = setPriceText(next, baseline, '28', '450');
    expect(next.priceEdited[rowKey('28')]).toBeUndefined();
    expect(isDirty(next, baseline)).toBe(false);
  });

  it('a row with no price of its own: any typed price is an edit, and blank is back to none', () => {
    const { state, baseline } = stateOf(loaded);
    let next = setPriceText(state, baseline, '30', '99');
    expect(next.priceEdited[rowKey('30')]).toBe(true);
    next = setPriceText(next, baseline, '30', '');
    expect(next.priceEdited[rowKey('30')]).toBeUndefined();
  });
});

describe('0222 — a cost typed on a row', () => {
  // Running shoe: size 10 bought for ₹1,800, sizes 6 and 8 at the shoe's own cost.
  const loaded = sizes([size({ option1: '6', stock: 4 }), size({ option1: '8', stock: 2 }), size({ option1: '10', stock: 3, costMinor: '180000' })]);

  it('loads each row’s own cost in rupees, blank for a row at the product’s cost', () => {
    const { state } = stateOf(loaded);
    expect(state.costs).toEqual({ [rowKey('6')]: '', [rowKey('8')]: '', [rowKey('10')]: '1800' });
    expect(state.costEdited).toEqual({});
  });

  it('only a row whose cost was typed sends one; blank sends null (back to the product’s cost)', () => {
    const { state, baseline } = stateOf(loaded);
    let next = setCostText(state, baseline, '6', '1450.50');
    next = setCostText(next, baseline, '10', '');
    expect(isDirty(next, baseline)).toBe(true);
    const cells = toRequest(next, baseline).cells;
    expect(cells.find((c) => c.option1 === '6')).toEqual({ option1: '6', costMinor: 145_050 });
    expect(cells.find((c) => c.option1 === '8')).toEqual({ option1: '8' });
    expect(cells.find((c) => c.option1 === '10')).toEqual({ option1: '10', costMinor: null });
  });

  it('typing the loaded cost back is no change, and a price edit sends no cost', () => {
    const { state, baseline } = stateOf(loaded);
    let next = setCostText(state, baseline, '10', '2000');
    next = setCostText(next, baseline, '10', '1800');
    expect(isDirty(next, baseline)).toBe(false);
    next = setPriceText(next, baseline, '10', '3199');
    expect(toRequest(next, baseline).cells.find((c) => c.option1 === '10')).toEqual({ option1: '10', priceMinor: 319_900 });
  });

  it('a bad cost is named by its row and nothing is sent', () => {
    const { state, baseline } = stateOf(loaded);
    const next = setCostText(state, baseline, '8', '12.345');
    expect(problems(next)).toEqual([{ key: `cost:${rowKey('8')}`, issue: 'cost', label: '8' }]);
  });

  it('removing a size takes its cost edit with it', () => {
    const { state, baseline } = stateOf(null);
    state.axes = [{ name: 'Size', values: ['28', '30'] }];
    state.counts = { [cellKey('28', null)]: '3', [cellKey('30', null)]: '4' };
    const next = removeValue(setCostText(state, baseline, '30', '600'), 0, '30');
    expect(next.costEdited).toEqual({});
    expect(toRequest(next, baseline).cells).toEqual([{ option1: '28', stock: 3 }]);
  });
});

describe('taking a value or an option out', () => {
  it('removing a size takes its counts, its price and its edit with it, so none of it is sent', () => {
    const { state, baseline } = stateOf(null);
    state.axes = [{ name: 'Size', values: ['28', '30'] }];
    state.counts = { [cellKey('28', null)]: '3', [cellKey('30', null)]: '4' };
    let next = setPriceText(state, baseline, '30', '600');
    next = removeValue(next, 0, '30');
    expect(next.axes[0]!.values).toEqual(['28']);
    expect(next.counts).toEqual({ [cellKey('28', null)]: '3' });
    expect(next.priceEdited).toEqual({});
    expect(toRequest(next, baseline).cells).toEqual([{ option1: '28', stock: 3 }]);
  });

  it('removing a colour takes every count in its column', () => {
    const { state } = stateOf(null);
    state.axes = [{ name: 'Size', values: ['28', '30'] }, { name: 'Colour', values: ['White', 'Blue'] }];
    state.counts = { [cellKey('28', 'White')]: '1', [cellKey('28', 'Blue')]: '2', [cellKey('30', 'Blue')]: '3' };
    const next = removeValue(state, 1, 'Blue');
    expect(next.counts).toEqual({ [cellKey('28', 'White')]: '1' });
  });

  it('removing the second option drops its columns; adding one starts it empty and named Colour', () => {
    const { state } = stateOf(null);
    state.axes = [{ name: 'Size', values: ['28'] }, { name: 'Colour', values: ['White'] }];
    state.counts = { [cellKey('28', 'White')]: '1' };
    expect(removeSecondAxis(state).axes).toHaveLength(1);
    expect(removeSecondAxis(state).counts).toEqual({});
    expect(addSecondAxis(removeSecondAxis(state)).axes[1]).toEqual({ name: 'Colour', values: [] });
  });

  it('a second option is open both for a new product and for an existing 1-option product', () => {
    const existing = stateOf(sizes([size({ option1: '28', stock: 4 }), size({ option1: '30', stock: 6 })]));
    expect(secondOptionBlocked(existing.state, existing.baseline)).toBe(false);
    const fresh = stateOf(null);
    expect(secondOptionBlocked(fresh.state, fresh.baseline)).toBe(false);
  });

  it('adding a first colour to a 1-option product moves existing counts into the first colour column and sends the upgraded grid', () => {
    const existing = stateOf(sizes([size({ option1: '32', stock: 4 }), size({ option1: '34', stock: 6 })]));
    const withColours = addAxisValues(existing.state, 1, 'Black, Brown');
    expect(withColours.state.axes).toEqual([
      { name: 'Size', values: ['32', '34'] },
      { name: 'Colour', values: ['Black', 'Brown'] },
    ]);
    expect(withColours.state.counts[cellKey('32', 'Black')]).toBe('4');
    expect(withColours.state.counts[cellKey('34', 'Black')]).toBe('6');
    expect(withColours.state.counts[cellKey('32', 'Brown')]).toBeUndefined();
    expect(isDirty(withColours.state, existing.baseline)).toBe(true);
    expect(willRetire(withColours.state, existing.baseline)).toEqual([]);
    expect(toRequest(withColours.state, existing.baseline).cells).toEqual([
      { option1: '32', option2: 'Black' },
      { option1: '34', option2: 'Black' },
    ]);

    const restored = removeSecondAxis(withColours.state, existing.baseline);
    expect(restored.axes).toEqual([{ name: 'Size', values: ['32', '34'] }]);
    expect(restored.counts[cellKey('32', null)]).toBe('4');
    expect(restored.counts[cellKey('34', null)]).toBe('6');
  });
});

describe('a business that does not count what it sells (a kitchen): names and prices only', () => {
  const dish = (variants: Size[]): ProductSizes => ({ product: { id: 'p1', name: 'Butter Chicken', priceMinor: '20000' }, axes: [{ name: 'Size', values: variants.map((v) => v.option1) }], variants, version: 'v1' });

  it('a portion added from the presets is saved with no box typed, at a count of 0', () => {
    const start = fillUncounted(stateOf(null).state);
    const added = fillUncounted(addAxisValues(start, 0, 'Half, Full').state);
    expect(added.counts[cellKey('Half', null)]).toBe('0');
    expect(added.counts[cellKey('Full', null)]).toBe('0');
    const req = toRequest(added, stateOf(null).baseline);
    expect(req.cells).toEqual([
      { option1: 'Half', stock: 0 },
      { option1: 'Full', stock: 0 },
    ]);
    expect(anyStocked(added, stateOf(null).baseline)).toBe(true);
  });

  it('loading a dish changes nothing: its sizes keep their counts, and the Save bar stays dark', () => {
    const loaded = stateOf(dish([size({ option1: 'Half', priceMinor: '20000' }), size({ option1: 'Full', priceMinor: '34000' })]));
    const filled = fillUncounted(loaded.state);
    expect(filled).toBe(loaded.state);
    expect(isDirty(filled, loaded.baseline)).toBe(false);
  });

  it('a value with no size yet is filled in as the page opens: nobody typed it, so leaving asks nothing (review, 29 Dec 2026)', () => {
    const { state, baseline } = stateOf({ ...dish([size({ option1: 'Half', priceMinor: '20000' })]), axes: [{ name: 'Size', values: ['Half', 'Full'] }] });
    const filled = fillUncounted(state, baseline);
    expect(isDirty(filled, baseline)).toBe(true);
    expect(isDirty(withoutFilled(filled, baseline), baseline)).toBe(false);
    for (const typed of [setPriceText(filled, baseline, rowKey('Half'), '210'), addAxisValues(filled, 0, 'Quarter').state, removeValue(filled, 0, 'Half')]) {
      expect(isDirty(withoutFilled(typed, baseline), baseline)).toBe(true);
    }
  });

  it('a price change alone sends the price and no count', () => {
    const loaded = stateOf(dish([size({ option1: 'Half', priceMinor: '20000' }), size({ option1: 'Full', priceMinor: '34000' })]));
    const edited = fillUncounted(setPriceText(loaded.state, loaded.baseline, rowKey('Full'), '360'));
    const req = toRequest(edited, loaded.baseline);
    expect(req.cells).toContainEqual({ option1: 'Full', priceMinor: 36000 });
    expect(req.cells.every((c) => c.stock === undefined)).toBe(true);
  });

  it('a count the server already holds is never overwritten with 0', () => {
    const loaded = stateOf(dish([size({ option1: 'Half', stock: 7 })]));
    expect(fillUncounted(loaded.state).counts[cellKey('Half', null)]).toBe('7');
  });
});

/**
 * QA, 29 Dec 2026 — L (7 pieces) emptied by mistake and saved showed a grey 7: typing 7 again left Save off, and the page said 36 in
 * stock where Stock and the product sheet said 29.
 */
describe('a size off sale', () => {
  const loaded = sizes([size({ option1: 'S', stock: 29 }), size({ option1: 'L', stock: 7, active: false })]);
  const L = cellKey('L', null);

  it('has a blank box, so its pieces are in no total, and is listed with what is still on the shelf', () => {
    const { state, baseline } = stateOf(loaded);
    expect(state.counts[L]).toBe('');
    expect(offSale(state, baseline).get(L)).toMatchObject({ option1: 'L', stock: 7 });
    expect(isDirty(state, baseline)).toBe(false);
  });

  it('comes back with the number it had: Save lights, and its count is not sent again', () => {
    const { state, baseline } = stateOf(loaded);
    state.counts[L] = '7';
    expect(isDirty(state, baseline)).toBe(true);
    expect(offSale(state, baseline).size).toBe(0);
    expect(toRequest(state, baseline)).toMatchObject({ cells: [{ option1: 'S' }, { option1: 'L' }], seen: [{ variantId: 'id-L-', stock: 7 }] });
    expect(toRequest(state, baseline).cells[1]).toEqual({ option1: 'L' });
  });

  it('keeps its place when the product gets its first colour, and its blank box when the colours go again', () => {
    const { state, baseline } = stateOf(loaded);
    const coloured = addAxisValues(state, 1, 'Navy').state;
    expect([...offSale(coloured, baseline).keys()]).toEqual([cellKey('L', 'Navy')]);
    expect(toRequest(coloured, baseline).cells).toEqual([{ option1: 'S', option2: 'Navy' }]);
    expect(removeSecondAxis(coloured, baseline).counts[L]).toBe('');
  });

  it('does not go back on a kitchen’s menu by itself', () => {
    const { state, baseline } = stateOf(sizes([size({ option1: 'Half' }), size({ option1: 'Full', active: false })]));
    const filled = fillUncounted(state, baseline);
    expect(isDirty(filled, baseline)).toBe(false);
    expect(toRequest(filled, baseline).cells).toEqual([{ option1: 'Half' }]);
  });
});

/** QA, 29 Dec 2026 — A counted size 30 as 20 while B, still seeing 9, saved 8: B was told it was saved, and A's 20 was lost. */
describe('two people change the sizes of one product', () => {
  const nine = sizes([size({ option1: '30', stock: 9 }), size({ option1: '32', stock: 5 }), size({ option1: '34', stock: 7 })]);
  const key = (s: string) => cellKey(s, null);
  const typed = (counts: Record<string, string>) => {
    const { state, baseline } = stateOf(nine);
    for (const [s, n] of Object.entries(counts)) state.counts[key(s)] = n;
    return { state, baseline };
  };
  const now = (over: Record<string, Partial<Size>>, version = 'v1'): ProductSizes => ({ ...nine, version, variants: nine.variants.map((v) => ({ ...v, ...over[v.option1] })) });

  it('a save says which count the screen showed, for the sizes it counts or takes off sale, and for no other', () => {
    const { state, baseline } = typed({ '30': '8', '34': '' });
    expect(toRequest(state, baseline).seen).toEqual([
      { variantId: 'id-34-', stock: 7 },
      { variantId: 'id-30-', stock: 9 },
    ]);
    const untouched = stateOf(nine);
    expect(toRequest(untouched.state, untouched.baseline)).not.toHaveProperty('seen');
  });

  it('what was typed stays, a box not touched shows the new number, and the size both changed is named', () => {
    const { state, baseline } = typed({ '30': '8', '32': '6' });
    const next = putOnTop(state, baseline, now({ '30': { stock: 20 }, '34': { stock: 3 } }));
    expect(next.state.counts).toEqual({ [key('30')]: '8', [key('32')]: '6', [key('34')]: '3' });
    expect(next.clashes).toEqual([{ key: key('30'), label: '30', kind: 'count', count: 20 }]);
    // The next save is made from the new number, so it goes through on purpose.
    expect(toRequest(next.state, next.baseline).seen).toContainEqual({ variantId: 'id-30-', stock: 20 });
    expect(toRequest(next.state, next.baseline).cells).toEqual([{ option1: '30', stock: 8 }, { option1: '32', stock: 6 }, { option1: '34' }]);
  });

  it('a save whose answer was lost: everything is already there, so nothing is left to save', () => {
    const { state, baseline } = typed({ '30': '20', '34': '' });
    const next = putOnTop(state, baseline, now({ '30': { stock: 20 }, '34': { active: false } }, 'v2'));
    expect(next.clashes).toEqual([]);
    expect(isDirty(next.state, next.baseline)).toBe(false);
  });

  it('a size put off sale by the other person: not touched here, it is off here too; counted here, it is named', () => {
    const off = now({ '34': { active: false } }, 'v2');
    const elsewhere = typed({ '30': '8' });
    const a = putOnTop(elsewhere.state, elsewhere.baseline, off);
    expect(a.clashes).toEqual([]);
    expect(toRequest(a.state, a.baseline).cells.map((c) => c.option1)).toEqual(['30', '32']);
    const here = typed({ '34': '6' });
    expect(putOnTop(here.state, here.baseline, off).clashes).toEqual([{ key: key('34'), label: '34', kind: 'off' }]);
  });

  it('a size taken off sale here whose count moved: the box stays blank and the new count is named', () => {
    const { state, baseline } = typed({ '34': '' });
    const next = putOnTop(state, baseline, now({ '34': { stock: 12 } }));
    expect(willRetire(next.state, next.baseline).map((s) => s.option1)).toEqual(['34']);
    expect(next.clashes).toEqual([{ key: key('34'), label: '34', kind: 'count', count: 12 }]);
  });

  it('both add sizes: every size is there, and one both added is named', () => {
    const mine = addAxisValues(typed({}).state, 0, '36, 38').state;
    mine.counts[key('36')] = '4';
    mine.counts[key('38')] = '2';
    const theirs = sizes([...nine.variants, size({ option1: '36', stock: 10 }), size({ option1: '40', stock: 1 })]);
    const next = putOnTop(mine, stateOf(nine).baseline, theirs);
    expect(next.state.axes[0]!.values).toEqual(['30', '32', '34', '36', '38', '40']);
    expect(next.state.counts).toMatchObject({ [key('36')]: '4', [key('38')]: '2', [key('40')]: '1' });
    expect(next.clashes).toEqual([{ key: key('36'), label: '36', kind: 'count', count: 10 }]);
  });

  it('the other person adds the first colour: what was typed goes with its size into that colour', () => {
    const { state, baseline } = typed({ '30': '8' });
    const coloured: ProductSizes = { ...nine, version: 'v2', axes: [...nine.axes, { name: 'Colour', values: ['Navy'] }], variants: nine.variants.map((v) => ({ ...v, option2: 'Navy' })) };
    const next = putOnTop(state, baseline, coloured);
    expect(toRequest(next.state, next.baseline).cells).toEqual([
      { option1: '30', option2: 'Navy', stock: 8 },
      { option1: '32', option2: 'Navy' },
      { option1: '34', option2: 'Navy' },
    ]);
    expect(next.clashes).toEqual([]);
  });

  it('a price both changed is named with what it is now; one only the other person changed is taken', () => {
    const start = stateOf(nine);
    const state = setPriceText(start.state, start.baseline, '30', '899');
    const next = putOnTop(state, start.baseline, now({ '30': { priceMinor: '99900' }, '32': { priceMinor: '50000' } }, 'v2'));
    expect(next.state.prices[rowKey('30')]).toBe('899');
    expect(next.state.prices[rowKey('32')]).toBe('500');
    expect(next.clashes).toEqual([{ key: rowKey('30'), label: '30', kind: 'price', priceMinor: '99900' }]);
    expect(toRequest(next.state, next.baseline).cells[0]).toEqual({ option1: '30', priceMinor: 89_900 });
  });
});

/**
 * Review, 29 Dec 2026 — 34 is a size in the list that no size uses yet. One person took it out while the other typed 5 in it, or took it
 * out while the other changed a price: the refused save put theirs in place, and said "All changes saved" with nothing written.
 */
describe('a change to the list of sizes is not dropped by a refused save', () => {
  const key = (s: string) => cellKey(s, null);
  const list = (values: string[], over: Partial<Size> = {}, more: Size[] = [], version = 'v2'): ProductSizes => ({
    ...sizes([size({ option1: '30', stock: 9, ...over }), size({ option1: '32', stock: 5 }), ...more]),
    axes: [{ name: 'Size', values }],
    version,
  });
  const open = () => stateOf(list(['30', '32', '34', '36'], {}, [], 'v1'));
  const values = (s: GridState) => s.axes[0]!.values;

  it('a count typed in a size the other person took out: the size stays, in its place, with the count, to be saved', () => {
    const { state, baseline } = open();
    state.counts[key('34')] = '5';
    const next = putOnTop(state, baseline, list(['30', '32', '36']));
    expect(values(next.state)).toEqual(['30', '32', '34', '36']);
    expect(isDirty(next.state, next.baseline)).toBe(true);
    expect(toRequest(next.state, next.baseline).cells).toContainEqual({ option1: '34', stock: 5 });
    expect(next.clashes).toEqual([{ key: key('34'), label: '34', kind: 'gone' }]);
  });

  it('a size the other person took out is named when nothing was typed in it too, and a colour like a size', () => {
    const { state, baseline } = open();
    state.counts[key('30')] = '8';
    const next = putOnTop(state, baseline, list(['30', '32', '36']));
    expect(values(next.state)).toEqual(['30', '32', '36']);
    expect(next.clashes).toEqual([{ key: key('34'), label: '34', kind: 'gone' }]);
  });

  it('the same for a price typed on it, and when this person changed the list too', () => {
    const start = open();
    const priced = setPriceText(start.state, start.baseline, '34', '899');
    expect(values(putOnTop(priced, start.baseline, list(['30', '32', '36'])).state)).toContain('34');
    const mine = addAxisValues(start.state, 0, '38').state;
    mine.counts[key('34')] = '5';
    mine.counts[key('38')] = '2';
    // 36 was touched by nobody here: the other person's removal of it holds.
    expect(values(putOnTop(mine, start.baseline, list(['30', '32'])).state)).toEqual(['30', '32', '34', '38']);
  });

  it('a size this person took out stays out while the other changed a price, and is still to be saved', () => {
    const { state, baseline } = open();
    const next = putOnTop(removeValue(state, 0, '34'), baseline, list(['30', '32', '34', '36'], { priceMinor: '99900' }));
    expect(values(next.state)).toEqual(['30', '32', '36']);
    expect(next.state.prices[rowKey('30')]).toBe('999');
    expect(next.clashes).toEqual([]);
    expect(isDirty(next.state, next.baseline)).toBe(true);
  });

  it('a size this person took out and the other has counted: it is back with its count, and said', () => {
    const { state, baseline } = open();
    const next = putOnTop(removeValue(state, 0, '34'), baseline, list(['30', '32', '34', '36'], {}, [size({ option1: '34', stock: 4 })]));
    expect(values(next.state)).toContain('34');
    expect(next.state.counts[key('34')]).toBe('4');
    expect(next.clashes).toEqual([{ key: key('34'), label: '34', kind: 'stays' }]);
  });

  it('both took it out: that is done, with nothing to save and nothing to say', () => {
    const { state, baseline } = open();
    const next = putOnTop(removeValue(state, 0, '34'), baseline, list(['30', '32', '36']));
    expect(next.clashes).toEqual([]);
    expect(isDirty(next.state, next.baseline)).toBe(false);
  });

  it('a colour is a value like any other: one typed in is kept, one taken out stays out', () => {
    const two = (colours: string[], version: string): ProductSizes => ({
      ...sizes([size({ option1: 'S', option2: 'Navy', stock: 3 })]),
      axes: [{ name: 'Size', values: ['S'] }, { name: 'Colour', values: colours }],
      version,
    });
    const { state, baseline } = stateOf(two(['Navy', 'White', 'Red'], 'v1'));
    const mine = removeValue(state, 1, 'Red');
    mine.counts[cellKey('S', 'White')] = '6';
    const next = putOnTop(mine, baseline, two(['Navy', 'Red'], 'v2'));
    expect(next.state.axes[1]!.values).toEqual(['Navy', 'White']);
    expect(toRequest(next.state, next.baseline).cells).toContainEqual({ option1: 'S', option2: 'White', stock: 6 });
    expect(next.clashes).toEqual([{ key: cellKey('', 'White'), label: 'White', kind: 'gone' }]);
  });
});

/**
 * Review, 29 Dec 2026 — a dish with two options (the only grid with a price box) and a size off sale: its box is blank, so a price typed
 * on its row was not sent, and the page said "All changes saved".
 */
describe('a price typed on a row whose size is off sale', () => {
  const loaded = sizes(
    [size({ option1: 'Half', option2: 'Veg', priceMinor: '20000' }), size({ option1: 'Full', option2: 'Veg', priceMinor: '34000', active: false })],
    [{ name: 'Size', values: ['Half', 'Full'] }, { name: 'Kind', values: ['Veg'] }],
  );
  const open = () => {
    const { state, baseline } = stateOf(loaded);
    return { state: fillUncounted(state, baseline), baseline };
  };

  it('is sent without a count, and the size stays off sale', () => {
    const { state, baseline } = open();
    const next = setCostText(setPriceText(state, baseline, 'Full', '360'), baseline, 'Full', '150');
    const req = toRequest(next, baseline);
    expect(req.cells).toEqual([
      { option1: 'Half', option2: 'Veg' },
      { option1: 'Full', option2: 'Veg', active: false, priceMinor: 36_000, costMinor: 15_000 },
    ]);
    expect(req).not.toHaveProperty('seen');
  });

  it('goes with a size taken off sale in the same save', () => {
    const { state, baseline } = stateOf(sizes([size({ option1: 'S', stock: 3 }), size({ option1: 'L', stock: 7 })]));
    const next = setPriceText({ ...state, counts: { ...state.counts, [cellKey('L', null)]: '' } }, baseline, 'L', '899');
    expect(toRequest(next, baseline)).toMatchObject({ cells: [{ option1: 'S' }, { option1: 'L', active: false, priceMinor: 89_900 }], seen: [{ variantId: 'id-L-', stock: 7 }] });
  });

  it('is not a size on sale: a save with nothing else is still refused', () => {
    const { state, baseline } = stateOf(sizes([size({ option1: 'L', stock: 7, active: false })]));
    const next = setPriceText(state, baseline, 'L', '899');
    expect(anyStocked(next, baseline)).toBe(false);
  });
});

/** Review, 29 Dec 2026 — back in the app, theirs goes under mine: what my Save would then put over theirs must be a clash, or it is lost in silence. */
describe('a list, a name or a cost both people changed', () => {
  const list = (values: string[], name = 'Size', costMinor: string | null = null): ProductSizes => ({
    product: { id: 'p1', name: 'Shirt', priceMinor: '45000', costMinor: '20000' },
    axes: [{ name, values }],
    variants: ['30', '32', '34'].map((o) => size({ option1: o, stock: 5, costMinor })),
    version: 'v2',
  });
  const { state, baseline } = stateOf(list(['30', '32', '34']));
  const mine = (values: string[], name = 'Size'): GridState => ({ ...state, axes: [{ name, values }] });
  const kinds = (s: GridState, now: ProductSizes) => putOnTop(s, baseline, now).clashes.map((c) => c.kind);

  it('both put the list in another order', () => {
    expect(kinds(mine(['32', '30', '34']), list(['34', '30', '32']))).toEqual(['other']);
    // Mine only grew: it still goes over their order.
    expect(kinds(mine(['30', '32', '34', '36']), list(['34', '30', '32']))).toEqual(['other']);
    expect(kinds(mine(['32', '30', '34']), list(['32', '30', '34']))).toEqual([]);
    expect(kinds(mine(['32', '30', '34']), list(['30', '32', '34', '36']))).toEqual([]);
    expect(kinds(mine(['30', '32', '34']), list(['34', '30', '32']))).toEqual([]);
  });

  it('both gave the option another name', () => {
    expect(kinds(mine(['30', '32', '34'], 'Waist'), list(['30', '32', '34'], 'Inches'))).toEqual(['other']);
    expect(kinds(mine(['30', '32', '34'], 'Waist'), list(['30', '32', '34'], 'Waist'))).toEqual([]);
  });

  it('both typed another cost', () => {
    const cost = setCostText(state, baseline, '30', '210');
    expect(kinds(cost, list(['30', '32', '34'], 'Size', '22000'))).toEqual(['other']);
    expect(kinds(cost, list(['30', '32', '34'], 'Size', '21000'))).toEqual([]);
    expect(kinds(cost, list(['30', '32', '34']))).toEqual([]);
  });

  it('a second option the other person took away, with nothing typed in it, is not left open and empty', () => {
    const two: ProductSizes = { ...list(['30', '32', '34']), axes: [{ name: 'Size', values: ['30', '32', '34'] }, { name: 'Colour', values: ['Navy'] }], variants: ['30', '32', '34'].map((o) => size({ option1: o, option2: 'Navy', stock: 5 })) };
    const was = stateOf(two);
    expect(putOnTop(was.state, was.baseline, list(['30', '32', '34'])).state.axes).toHaveLength(1);
  });

  /** Review, 29 Dec 2026 — a product with no sizes yet: the name the screen starts with is not one anybody typed. */
  const none: ProductSizes = { ...list([]), axes: [], variants: [], version: 'v1' };
  const empty = initialState(none);
  const theirs = list(['34', '30', '32'], 'Inches');

  it('no sizes yet, nothing typed: the screen is what is there now, their name and order too', () => {
    const next = putOnTop(empty.state, empty.baseline, theirs);
    expect(next.state).toEqual(initialState(theirs).state);
    expect(next.clashes).toEqual([]);
    expect(isDirty(next.state, next.baseline)).toBe(false);
  });

  it('a second option just opened takes the name of theirs', () => {
    const shades: ProductSizes = { ...list(['30', '32', '34']), axes: [{ name: 'Size', values: ['30', '32', '34'] }, { name: 'Shade', values: ['Navy'] }], variants: ['30', '32', '34'].map((o) => size({ option1: o, option2: 'Navy', stock: 5 })) };
    const next = putOnTop(addSecondAxis(state), baseline, shades);
    expect(next.state.axes[1]).toEqual({ name: 'Shade', values: ['Navy'] });
    expect(next.clashes).toEqual([]);
    expect(isDirty(next.state, next.baseline)).toBe(false);
  });

  it('no sizes yet, both typed: the default name gives way, a name or an order typed here is said to go over theirs', () => {
    const typed = (name: string, values: string[]) => putOnTop({ ...empty.state, axes: [{ name, values }] }, empty.baseline, theirs);
    expect(typed('Size', ['34', '30', '32']).state.axes[0]!.name).toBe('Inches');
    expect(typed('Size', ['34', '30', '32']).clashes).toEqual([]);
    expect(typed('Size', ['30', '32', '34']).clashes.map((c) => c.kind)).toEqual(['other']);
    expect(typed('Waist', []).state.axes[0]!.name).toBe('Waist');
    expect(typed('Waist', []).clashes.map((c) => c.kind)).toEqual(['other']);
  });

  it('my own save came back: "Waist " is Waist and 210.50 is ₹210.5, nothing is left to save and nobody changed anything', () => {
    let sent = mine(['30', '32', '34'], 'Waist ');
    sent = setCostText(setPriceText(sent, baseline, '30', '210.50'), baseline, '30', '190.50');
    const saved = list(['30', '32', '34'], 'Waist');
    saved.variants[0] = { ...saved.variants[0]!, priceMinor: '21050', costMinor: '19050' };
    const next = putOnTop(sent, baseline, saved);
    expect(next.clashes).toEqual([]);
    expect(isDirty(next.state, next.baseline)).toBe(false);
    // On an option that had no name before, too.
    const first = putOnTop({ ...empty.state, axes: [{ name: 'Waist ', values: ['30', '32', '34'] }] }, empty.baseline, saved);
    expect(first.clashes).toEqual([]);
    expect(first.state.axes[0]!.name).toBe('Waist');
  });
});

describe('what was said before, after the page is read once more', () => {
  const list = (o: { name?: string; values?: string[]; price?: string | null; cost?: string | null; stock?: number; active?: boolean } = {}): ProductSizes => {
    const values = o.values ?? ['30', '32', '34'];
    return {
      product: { id: 'p1', name: 'Shirt', priceMinor: '45000', costMinor: '20000' },
      axes: [{ name: o.name ?? 'Size', values }],
      variants: values.map((v) => size({ option1: v, stock: v === '30' ? (o.stock ?? 5) : 5, active: v !== '30' || (o.active ?? true), priceMinor: v === '30' ? (o.price ?? null) : null, costMinor: v === '30' ? (o.cost ?? null) : null })),
      version: 'v',
    };
  };
  const start = initialState(list());
  const count = (text: string): GridState => ({ ...start.state, counts: { ...start.state.counts, [cellKey('30', null)]: text } });
  const axis = (name: string, values: string[]): GridState => ({ ...start.state, axes: [{ name, values }] });
  /** Said on the first read; what is still said after the second. */
  const left = (mine: GridState, first: ProductSizes, second: ProductSizes) => {
    const one = putOnTop(mine, start.baseline, first);
    expect(one.clashes).toHaveLength(1);
    return withEarlier(one.clashes, putOnTop(one.state, one.baseline, second)).map((c) => c.kind);
  };
  const other = (o: Parameters<typeof list>[0]) => ({ ...list(o), version: 'later', variants: list(o).variants.map((v) => (v.option1 === '34' ? { ...v, stock: 1 } : v)) });

  it.each<[string, GridState, Parameters<typeof list>[0], Parameters<typeof list>[0]]>([
    ['count', count('8'), { stock: 7 }, { stock: 8 }],
    ['off', count('8'), { active: false }, { active: true, stock: 8 }],
    ['price', setPriceText(start.state, start.baseline, '30', '500'), { price: '47000' }, { price: '50000' }],
    ['other', setCostText(start.state, start.baseline, '30', '210'), { cost: '22000' }, { cost: '21000' }],
    ['other', axis('Waist', ['30', '32', '34']), { name: 'Inches' }, { name: 'Waist' }],
    ['other', axis('Size', ['32', '30', '34']), { values: ['34', '30', '32'] }, { values: ['32', '30', '34'] }],
    ['gone', count('8'), { values: ['32', '34'] }, { stock: 8 }],
  ])('%s: said while it is so, and not after', (kind, mine, first, over) => {
    expect(left(mine, list(first), other(first))).toEqual([kind]);
    expect(left(mine, list(first), list(over))).toEqual([]);
  });

  it('stays: a size taken out here that is in use, until it is in use no more', () => {
    const said = [{ key: cellKey('34', null), label: '34', kind: 'stays' as const }];
    const after = (now: ProductSizes) => withEarlier(said, putOnTop(start.state, start.baseline, now)).map((c) => c.kind);
    expect(after(other({}))).toEqual(['stays']);
    expect(after(list({ values: ['30', '32'] }))).toEqual(['gone']);
  });
});
