import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { addTyped, addTypedSizes, enterAction, has, MANY_SIZES, newSizeGrid, toggleSize, toggleValue } from './new-sizes';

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

  it('the form saves the grid, with the counts typed beside it, right after making the product', () => {
    expect(sheet).toContain('const grid = !target ? newSizeGrid(addTypedSizes(newSizes, sizeTyped), addTyped(newColours, colourTyped), newCounts) : null;');
    expect(sheet).toContain('await api.saveSizeGrid(saved.id, grid).catch(() => api.saveSizeGrid(saved.id, grid));');
    // A product with sizes is counted size by size: no opening count is sent for it.
    expect(sheet).toMatch(/stock: grid \? 0 : /);
  });
});

describe('UX review of Add a product, 25 Dec 2026', () => {
  it('Free size is one size for everyone: it clears the others, and another size clears it', () => {
    expect(toggleSize(['M', 'L'], 'Free size')).toEqual(['Free size']);
    expect(toggleSize(['Free size'], 'M')).toEqual(['M']);
    expect(toggleSize(['Free size'], 'free size')).toEqual([]);
    expect(MANY_SIZES).toBe(30);
  });

  it('Esc, a tap beside the sheet and Cancel ask before throwing a typed product away', () => {
    expect(sheet).toContain('if (typedSomething()) setDiscardAsk(true);');
    // In the desk's side panel Esc is Cancel too — but not an Esc that a dialog opened from the sheet is handling.
    expect(sheet).toContain("(host === null || host === sheetRef.current)");
    expect(sheet).toContain('<div className="modal-backdrop" onClick={busy ? undefined : close}>');
  });

  it('Save & add next keeps what products share and clears what is each one’s own', () => {
    const next = sheet.slice(sheet.indexOf('if (addNext && !product) {'), sheet.indexOf("if (!inline) onClose();\n    } catch"));
    for (const cleared of ["setName('')", "setPrice('')", "setCost('')", "setStock('')", "setSku('')", "setBarcode('')", 'setNewSizes([])'])
      expect(next).toContain(cleared);
    for (const kept of ['setCategoryId', 'setBrand', 'setUsual', 'setGstRateBp', 'setHsn', 'setLowAt']) expect(next).not.toContain(kept);
  });

  it('the sizes are asked before the opening count', () => {
    expect(sheet).toContain('{sizePicker}\n              {!product ? stockBlock : null}');
  });
});

describe('code review of the UX fixes, 25 Dec 2026', () => {
  it('a size typed in Other keeps Free size exclusive too', () => {
    expect(addTypedSizes(['Free size'], 'M')).toEqual(['M']);
    expect(addTypedSizes(['M'], 'Free size, L')).toEqual(['L']);
    expect(addTypedSizes(['S'], 's, XL')).toEqual(['S', 'XL']);
  });

  it('Enter moves on, saves from the last box, and never saves from the barcode box (a scanner ends with Enter)', () => {
    expect(enterAction(0, 5, false)).toBe('next');
    expect(enterAction(4, 5, false)).toBe('save');
    expect(enterAction(4, 5, true)).toBe('stay');
    expect(enterAction(2, 5, true)).toBe('next');
    expect(enterAction(-1, 5, false)).toBe('ignore');
    expect(sheet).toContain('e.nativeEvent.isComposing');
  });

  it('a new product opened on an empty shelf stays the modal through Save & add next', () => {
    const list = readFileSync(join(__dirname, 'ProductsList.tsx'), 'utf8');
    expect(list).toContain('if (desk && rows.length > 0 && !newOnEmptyShelf.current) {');
  });

  it('Save & add next survives a failed photo upload (the retry is still a new product)', () => {
    expect(sheet).toContain('if (addNext && !product) {');
    expect(sheet).toContain('onSaved(saved, { next: addNext && !product && !openSizesAfter });');
  });
});
