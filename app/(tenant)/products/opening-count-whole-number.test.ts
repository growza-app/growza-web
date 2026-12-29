import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';
import { addTyped, addTypedSizes, badNewCount, countKey, countProblem, lowAtText, makesSizes, MAX_COUNT, newSizeGrid, openingCount, readNewCount } from './new-sizes';

/**
 * QA, 29 Dec 2026 — Stock › + › Add a product: "2.5" in Opening count saved with no word and the list said "2 left"; "7.9"
 * gave "7 left". The sheet cut the decimal off (`Math.trunc(Number(stock))`) before the API could refuse it. Now the box
 * refuses it in the words of the Add stock sheet, and "Warn me at" follows the same rule. The screen's rules are pinned on
 * the source, as the rest of this folder does (no component renderer here).
 */
const sheet = readFileSync(new URL('./ProductSheet.tsx', import.meta.url), 'utf8');

describe('a typed count: what is refused, and why', () => {
  it('refuses a number that is not whole', () => {
    for (const bad of ['2.5', '7.9', '2.0', '.5', '5.']) {
      expect(countProblem(bad), bad).toBe('notWhole');
      expect(readNewCount(bad), bad).toBeNull();
    }
  });

  it('refuses a minus, letters, an exponent and signs — nothing is read out of them', () => {
    for (const bad of ['-3', '-0', 'abc', '1O', '1e3', '+5', '1,000', '5 0', '0x10', 'Infinity', 'NaN']) {
      expect(countProblem(bad), bad).toBe('notWhole');
      expect(readNewCount(bad), bad).toBeNull();
    }
  });

  it('takes a whole number, with spaces round it, leading zeros or Hindi digits', () => {
    expect(countProblem('5')).toBeNull();
    expect(readNewCount('5')).toBe(5);
    expect(countProblem(' 5 ')).toBeNull();
    expect(readNewCount(' 5 ')).toBe(5);
    expect(readNewCount('007')).toBe(7);
    expect(readNewCount('0')).toBe(0);
    expect(countProblem('१२')).toBeNull();
    expect(readNewCount('१२')).toBe(12);
  });

  it('an empty box is no count, and is allowed', () => {
    for (const blank of ['', '   ']) {
      expect(countProblem(blank), `"${blank}"`).toBeNull();
      expect(readNewCount(blank), `"${blank}"`).toBe(0);
    }
  });

  it('stops at the most the API takes, and says "too large" — not "not whole" — past it', () => {
    expect(MAX_COUNT).toBe(1_000_000);
    expect(countProblem('1000000')).toBeNull();
    expect(readNewCount('1000000')).toBe(1_000_000);
    for (const big of ['1000001', '99999999999999999999999999']) {
      expect(countProblem(big), big).toBe('tooLarge');
      expect(readNewCount(big), big).toBeNull();
    }
  });
});

describe('Add a product: Opening count and Warn me at', () => {
  it('no longer cut a decimal off: what is sent is what the rule read', () => {
    expect(sheet).not.toContain('Math.trunc(Number(stock))');
    expect(sheet).not.toContain('Math.trunc(Number(lowAt))');
    expect(sheet).toContain('stock: grid ? 0 : opening,');
    expect(sheet).toContain('lowStockAt: lowAtNow,');
    expect(sheet).toContain('const lowAtNow = readNewCount(lowAt) ?? 0;');
  });

  it('a count that is not one holds Save back — only for a box that is on the screen', () => {
    expect(sheet).toContain('const stockProblem = !product && counted && openingCount(stock, picked) === null ? countProblem(stock) : null;');
    expect(sheet).toContain('const lowProblem = counted ? countProblem(lowAt) : null;');
    expect(sheet).toContain('&& !stockProblem && !lowProblem && !barcodeBad && !countsBad && !sizeEdit.bad;');
  });

  it('says it beside the box, in the words of the Add stock sheet, and beside Save with the box’s name', () => {
    expect(sheet).toContain("why === 'notWhole' ? tp('ledger.wholeOnly') : t('countTooLarge', { max: MAX_COUNT })");
    expect(sheet).toMatch(/<span id="prd-stock-bad" className="field-error" role="alert">\s*\{countWords\(stockProblem\)\}/);
    expect(sheet).toMatch(/<span id="prd-low-bad" className="field-error" role="alert">\s*\{countWords\(lowProblem\)\}/);
    expect(sheet).toContain("aria-describedby={stockProblem ? 'prd-stock-bad prd-stock-hint' : 'prd-stock-hint'}");
    expect(sheet).toContain("aria-describedby={lowProblem ? 'prd-low-bad prd-low-hint' : 'prd-low-hint'}");
    expect(sheet).toContain("t('countFieldWhy', { field: t('stock'), why: countWords(stockProblem) })");
    expect(sheet).toContain("t('countFieldWhy', { field: t('lowAt'), why: countWords(lowProblem) })");
  });

  it('the two boxes are text boxes with the number keys, so letters are seen and not read as an empty box', () => {
    for (const id of ['prd-stock', 'prd-low']) {
      const box = sheet.slice(sheet.indexOf(`id="${id}"`), sheet.indexOf('/>', sheet.indexOf(`id="${id}"`)));
      expect(box, id).toContain('type="text"');
      expect(box, id).toContain('inputMode="numeric"');
      expect(box, id).not.toContain('type="number"');
    }
  });

  it('has the words in English and Hindi', () => {
    expect(en.products.ledger.wholeOnly).toBe('Type a whole number, like 2 or 3');
    expect(hi.products.ledger.wholeOnly).toBe('पूरी संख्या लिखें, जैसे 2 या 3');
    for (const m of [en, hi]) {
      expect(m.products.form.countTooLarge).toContain('{max, number}');
      expect(m.products.form.countFieldWhy).toBe('{field}: {why}');
      expect(m.products.form.stock).toBeTruthy();
      expect(m.products.form.lowAt).toBeTruthy();
    }
    expect(hi.products.form.countTooLarge).not.toBe(en.products.form.countTooLarge);
  });
});

/**
 * QA, 29 Dec 2026 — "How many of each?": 99999999999 said "Type a whole number, like 10", and the product's own box says "Type a
 * number up to 1,000,000". One rule, one set of words.
 */
describe('Add a product: each size’s count is refused in the words of Opening count', () => {
  const counts = (text: string) => ({ [countKey('7', null)]: text });

  it('the first refused size, and why', () => {
    expect(badNewCount(counts('99999999999'), ['6', '7'], [])).toEqual({ label: '7', why: 'tooLarge' });
    expect(badNewCount(counts('2.5'), ['6', '7'], [])).toEqual({ label: '7', why: 'notWhole' });
    expect(badNewCount({ [countKey('7', 'Red')]: '-3' }, ['7'], ['Red'])).toEqual({ label: '7 / Red', why: 'notWhole' });
    expect(badNewCount(counts('5'), ['6', '7'], [])).toBeNull();
    // A bad box for a size taken off again is not on the screen.
    expect(badNewCount(counts('2.5'), ['6'], [])).toBeNull();
  });

  it('the words are beside the box, and beside Save with the size’s name', () => {
    expect(sheet).toMatch(/<span id=\{errId\} className="field-error" role="alert">\s*\{countWords\(problem\)\}/);
    expect(sheet).toContain("t('countFieldWhy', { field: sizeBad.label, why: countWords(sizeBad.why) })");
    for (const m of [en, hi]) {
      expect(m.products.form).not.toHaveProperty('newCountBad');
      expect(m.products.form).not.toHaveProperty('newCountsBad');
    }
  });
});

/**
 * Code review, 29 Dec 2026 — the check looked at "is there any text in Other size", the send at "does Save make sizes".
 * "2.5" in Opening count and "," in Other size: the box was hidden and unchecked, no size was made, and 0 was sent with no word.
 * One condition now decides the box, the check and the send: does Save make sizes.
 */
describe('one condition for the box, the check and the send: does Save make sizes', () => {
  const cases: Array<{ sizes: string[]; colours: string[]; sizeTyped: string; colourTyped: string; makes: boolean }> = [
    { sizes: [], colours: [], sizeTyped: '', colourTyped: '', makes: false },
    { sizes: [], colours: [], sizeTyped: ',', colourTyped: '', makes: false },
    { sizes: [], colours: [], sizeTyped: ' , ,', colourTyped: ' ,', makes: false },
    { sizes: [], colours: [], sizeTyped: '   ', colourTyped: '', makes: false },
    { sizes: [], colours: [], sizeTyped: 'XL', colourTyped: '', makes: true },
    { sizes: [], colours: [], sizeTyped: ', 6', colourTyped: '', makes: true },
    { sizes: [], colours: [], sizeTyped: '', colourTyped: 'Black', makes: true },
    { sizes: ['M'], colours: [], sizeTyped: ',', colourTyped: '', makes: true },
    { sizes: [], colours: ['Red'], sizeTyped: '', colourTyped: '', makes: true },
  ];

  it('text with no size in it (",") makes no sizes; a typed size or colour does', () => {
    for (const c of cases) expect(makesSizes(c.sizes, c.colours, c.sizeTyped, c.colourTyped), JSON.stringify(c)).toBe(c.makes);
  });

  it('is the very condition Save sends a size grid on', () => {
    for (const c of cases) {
      const grid = newSizeGrid(addTypedSizes(c.sizes, c.sizeTyped), addTyped(c.colours, c.colourTyped), {});
      expect(grid !== null, JSON.stringify(c)).toBe(makesSizes(c.sizes, c.colours, c.sizeTyped, c.colourTyped));
    }
  });

  it('the count that is sent: 0 with sizes, the box without — and null (send nothing) for a count the check refuses', () => {
    expect(openingCount('2.5', false)).toBeNull();
    expect(openingCount('abc', false)).toBeNull();
    expect(openingCount('1000001', false)).toBeNull();
    expect(openingCount(' 5 ', false)).toBe(5);
    expect(openingCount('', false)).toBe(0);
    // With sizes there is no Opening count box: whatever it still holds is not checked and not sent.
    expect(openingCount('2.5', true)).toBe(0);
    expect(openingCount('5', true)).toBe(0);
    // "2.5" and "," in Other size: no sizes are made, so the count is checked — refused, never sent as 0.
    expect(openingCount('2.5', makesSizes([], [], ',', ''))).toBeNull();
  });

  it('the sheet shows the box, checks it and sends it by that one condition, and never sends a refused count as 0', () => {
    expect(sheet).toContain('const picked = !product && makesSizes(newSizes, newColours, sizeTyped, colourTyped);');
    expect(sheet).not.toContain("sizeTyped.trim() !== '' || colourTyped.trim() !== '')");
    // Only a create sends the count. After the product is made and its photo fails, the second Save updates it: a refused
    // count left in the box the sizes hid must not stop that (code review, 29 Dec 2026).
    expect(sheet).toContain('const opening = target ? 0 : openingCount(stock, grid !== null);');
    expect(sheet).toMatch(/if \(opening === null\) \{\s*setError\([^\n]*\n\s*return;/);
    expect(sheet).not.toContain('readNewCount(stock) ?? 0');
  });
});

/**
 * Code review, 29 Dec 2026 — "१२" or "012" in Warn me at, Save & add next, then Cancel on the untouched next product asked
 * "Discard this product?": the box was set to the saved number ("12") and compared with the text as typed.
 */
describe('Save & add next keeps the warn line as the box shows it', () => {
  it('the saved number as text: "१२" and "012" are "12", and 0 (off) is an empty box', () => {
    expect(lowAtText(readNewCount('१२') ?? 0)).toBe('12');
    expect(lowAtText(readNewCount('012') ?? 0)).toBe('12');
    expect(lowAtText(readNewCount(' 5 ') ?? 0)).toBe('5');
    expect(lowAtText(0)).toBe('');
    expect(lowAtText(readNewCount('0') ?? 0)).toBe('');
  });

  it('the box after Save and what is kept for the next product are the same text', () => {
    expect(sheet).toContain('setLowAt(lowAtText(saved.lowStockAt));');
    expect(sheet).toContain('keptForNext.current = { lowAt: lowAtText(saved.lowStockAt), brand: brand.trim(), hsn: hsn.trim() };');
    expect(sheet).not.toContain('keptForNext.current = { lowAt: lowAt.trim()');
  });
});
