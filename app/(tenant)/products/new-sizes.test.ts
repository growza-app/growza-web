import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { addTyped, has, newSizeGrid, toggleValue } from './new-sizes';

const sheet = readFileSync(join(__dirname, 'ProductSheet.tsx'), 'utf8');

describe('sizes and colours on Add a product (owner, 25 Dec 2026)', () => {
  it('a tap adds a size, a second tap takes it away, whatever the case', () => {
    expect(toggleValue([], 'M')).toEqual(['M']);
    expect(toggleValue(['S', 'M'], 'm')).toEqual(['S']);
    expect(toggleValue(['S'], '  ')).toEqual(['S']);
    expect(has(['Free size'], 'free SIZE')).toBe(true);
  });

  it('typed values are split on commas, kept once each, in the order typed', () => {
    expect(addTyped(['S'], 'xs, S, 3XL,  ,3xl')).toEqual(['S', 'xs', '3XL']);
  });

  it('never holds more than the server takes (40)', () => {
    const forty = Array.from({ length: 40 }, (_, i) => String(i));
    expect(toggleValue(forty, 'x')).toHaveLength(40);
    expect(addTyped(forty, 'a, b')).toHaveLength(40);
  });

  it('sizes × colours become every combination, each stocked with none counted yet', () => {
    const g = newSizeGrid(['S', 'M'], ['Black', 'Navy'])!;
    expect(g.axes).toEqual([
      { name: 'Size', values: ['S', 'M'] },
      { name: 'Colour', values: ['Black', 'Navy'] },
    ]);
    expect(g.cells).toEqual([
      { option1: 'S', option2: 'Black', stock: 0 },
      { option1: 'S', option2: 'Navy', stock: 0 },
      { option1: 'M', option2: 'Black', stock: 0 },
      { option1: 'M', option2: 'Navy', stock: 0 },
    ]);
  });

  it('colours alone are the only option; nothing picked sends nothing', () => {
    expect(newSizeGrid([], ['Red'])).toEqual({ axes: [{ name: 'Colour', values: ['Red'] }], cells: [{ option1: 'Red', option2: null, stock: 0 }] });
    expect(newSizeGrid([], [])).toBeNull();
  });

  it('the form saves the grid right after making the product, then opens the sizes screen', () => {
    expect(sheet).toContain('const grid = !target ? newSizeGrid(newSizes, newColours) : null;');
    expect(sheet).toContain('await api.saveSizeGrid(saved.id, grid);');
    // A product with sizes is counted size by size: no opening count is sent for it.
    expect(sheet).toMatch(/stock: grid \? 0 : /);
  });
});
