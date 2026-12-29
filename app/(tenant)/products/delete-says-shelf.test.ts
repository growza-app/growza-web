import { readFileSync } from 'node:fs';
import { createTranslator } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';
import { api } from '../lib/api';
import { localiseApiMessage } from '../lib/api-messages';
import { formatMoney } from '../lib/format';
import type { SizesRead } from './delete-says-shelf';
import { afterThrowAway, categoryChanged, categoryDeleteCount, categoryDeleteTakes, categoryDeletedLine, categoryGone, deleteProductLine, deleteShelfLine, productChanged, productGone, productShown, shelfGoing, shelfShown, shownChanged, shownChangedLine, shownFailedLine, shownGoneLine, shownGoneIds, whoDeleted } from './delete-says-shelf';

/**
 * Retail QA, 29 Dec 2026 — Stock → a product with 50 on the shelf → Delete said only "₹60 · 0 sold". The 50 went with it and the
 * confirm never said so. The confirm now says how many leave the shelf, and what they were bought for when that is known.
 */
const words = (locale: 'en' | 'hi') => {
  const t = createTranslator({ locale, messages: locale === 'en' ? en : hi, namespace: 'products' });
  return (products: Parameters<typeof shelfGoing>[0]) => deleteShelfLine(shelfGoing(products), t, (minor) => formatMoney(minor, 'INR', locale));
};
const say = words('en');
const soap = { stock: 50, costMinor: '4000', variantCount: 0 };

describe('what a delete takes off the shelf', () => {
  it('50 on the shelf bought for ₹40 each: the count and what they were bought for', () => {
    expect(shelfGoing([soap])).toEqual({ pieces: 50, worthMinor: 200_000, noCost: 0 });
    expect(say([soap])).toBe('50 on the shelf will be removed from stock. You bought them for ₹2,000.');
  });

  it('1 on the shelf: "it", not "them"; paise are kept', () => {
    expect(say([{ stock: 1, costMinor: '349', variantCount: 0 }])).toBe('1 on the shelf will be removed from stock. You bought it for ₹3.49.');
  });

  it('nothing on the shelf: the confirm reads as before', () => {
    expect(say([{ stock: 0, costMinor: '4000', variantCount: 0 }])).toBeUndefined();
    expect(say([{ stock: -2, costMinor: '4000', variantCount: 0 }])).toBeUndefined();
    expect(say([])).toBeUndefined();
  });

  it.each([
    ['a role that is not sent the cost', { stock: 50, variantCount: 0 }],
    ['a product with sizes, from an API that does not send what its sizes cost', { stock: 50, costMinor: '4000', variantCount: 2 }],
  ])('%s: the count alone, never a made-up figure', (_why, product) => {
    expect(say([product])).toBe('50 on the shelf will be removed from stock.');
  });

  it('"Edit / Delete": one total for every product shown; one with nothing on the shelf is not spoken of', () => {
    const tea = { stock: 24, costMinor: '11000', variantCount: 0 };
    const empty = { stock: 0, costMinor: null, variantCount: 0 };
    expect(say([soap, tea, empty])).toBe('74 on the shelf will be removed from stock. You bought them for ₹4,640.');
  });

  it('Hindi says the same two things', () => {
    const kahe = words('hi');
    expect(kahe([soap])).toBe('शेल्फ़ पर रखे 50 स्टॉक से हट जाएँगे। इनका खरीद दाम ₹2,000 था।');
    expect(kahe([{ stock: 50, variantCount: 0 }])).toBe('शेल्फ़ पर रखे 50 स्टॉक से हट जाएँगे।');
  });
});

/**
 * Blind QA, 29 Dec 2026 (2) — one product with no cost hid the whole figure: "214 on the shelf will be removed from stock."
 * though about ₹61,000 of it was known. The line now gives what is known and says how many items have no cost, in the Stock
 * screen's own words ("1 item has no cost, left out"). A single product with no cost says so too.
 */
describe('a product with no cost does not hide what the others cost', () => {
  const kahe = words('hi');
  const rice = { stock: 200, costMinor: '30500', variantCount: 0 };
  const tea = { stock: 24, costMinor: '11000', variantCount: 0 };
  const noCost = (stock: number) => ({ stock, costMinor: null, variantCount: 0 });
  const zeroCost = { stock: 3, costMinor: '0', variantCount: 0 };
  /** 5 of S at the product's ₹180 and 10 of M at ₹210, as the API works it out. */
  const shirt = { stock: 5, stockAllSizes: 15, costMinor: '18000', costAllSizesMinor: '300000', piecesNoCost: 0, variantCount: 2 };

  it('200 pieces with a cost and 14 with none: ₹61,000 is said, and that it does not count 14 pieces', () => {
    expect(shelfGoing([rice, noCost(14)])).toEqual({ pieces: 214, worthMinor: 6_100_000, noCost: 14 });
    expect(say([rice, noCost(14)])).toBe('214 on the shelf will be removed from stock. You bought them for ₹61,000. Cost not counted for 14 pieces with no cost.');
  });

  it('two with no cost (6, and 3 at ₹0): "9 pieces"; one with none on the shelf is not counted', () => {
    expect(say([soap, tea, noCost(6), zeroCost, noCost(0)])).toBe('83 on the shelf will be removed from stock. You bought them for ₹4,640. Cost not counted for 9 pieces with no cost.');
  });

  it.each([
    ['no cost typed', noCost(50)],
    ['a cost of ₹0', { stock: 50, costMinor: '0', variantCount: 0 }],
  ])('a single product, %s: the count, and that it has no cost — never a made-up figure', (_why, product) => {
    expect(say([product])).toBe('50 on the shelf will be removed from stock. Cost not counted for 50 pieces with no cost.');
  });

  it('none of them has a cost: no figure, and how many; one piece is said as one', () => {
    expect(say([noCost(6), noCost(4), zeroCost])).toBe('13 on the shelf will be removed from stock. Cost not counted for 13 pieces with no cost.');
    expect(say([noCost(1)])).toBe('1 on the shelf will be removed from stock. Cost not counted for 1 piece with no cost.');
  });

  // Blind QA, 29 Dec 2026 — "12 on the shelf … Sizes: S (5), M (4), L (3)." and no cost, though the Stock value counts ₹3,000 for it.
  it('a product with sizes is in the figure, as the Stock value counts it', () => {
    expect(say([shirt])).toBe('15 on the shelf will be removed from stock. You bought them for ₹3,000.');
    expect(shelfGoing([soap, shirt])).toEqual({ pieces: 65, worthMinor: 500_000, noCost: 0 });
    expect(say([soap, shirt, noCost(6)])).toBe('71 on the shelf will be removed from stock. You bought them for ₹5,000. Cost not counted for 6 pieces with no cost.');
    for (const m of [en, hi]) expect(JSON.stringify(m.products)).not.toMatch(/deleteShelfUncosted|LeftOut/);
  });

  it('sizes with no cost: the known ones are said, and how many pieces are not; none known, with nothing else costed, says so too', () => {
    expect(say([{ ...shirt, costMinor: null, costAllSizesMinor: '105000', piecesNoCost: 10 }])).toBe('15 on the shelf will be removed from stock. You bought them for ₹1,050. Cost not counted for 10 pieces with no cost.');
    expect(say([{ ...shirt, costMinor: null, costAllSizesMinor: null, piecesNoCost: 15 }, noCost(6)])).toBe('21 on the shelf will be removed from stock. Cost not counted for 21 pieces with no cost.');
  });

  it('a login that is not sent costs sees the count alone: no money, and no word about cost', () => {
    const hidden = (stock: number) => ({ stock, variantCount: 0 });
    expect(shelfGoing([hidden(200), hidden(14)])).toEqual({ pieces: 214, worthMinor: null, noCost: 0 });
    expect(say([hidden(200), hidden(14)])).toBe('214 on the shelf will be removed from stock.');
    expect(say([hidden(200), { stock: 5, stockAllSizes: 15, variantCount: 2 }])).toBe('215 on the shelf will be removed from stock.');
  });

  it('Hindi says the same', () => {
    expect(kahe([rice, noCost(14)])).toBe('शेल्फ़ पर रखे 214 स्टॉक से हट जाएँगे। इनका खरीद दाम ₹61,000 था। बिना खरीद दाम वाले 14 पीस का दाम नहीं गिना गया।');
    expect(kahe([noCost(50)])).toBe('शेल्फ़ पर रखे 50 स्टॉक से हट जाएँगे। बिना खरीद दाम वाले 50 पीस का दाम नहीं गिना गया।');
    expect(kahe([shirt])).toBe('शेल्फ़ पर रखे 15 स्टॉक से हट जाएँगे। इनका खरीद दाम ₹3,000 था।');
  });

  it('the four questions use the one line: a product, a row, many shown, a category', () => {
    const list = readFileSync(new URL('./ProductsList.tsx', import.meta.url), 'utf8');
    const bulk = readFileSync(new URL('./BulkEditProductsModal.tsx', import.meta.url), 'utf8');
    expect(list).toContain('const productLine = deleting && counted ? deleteProductLine(deleting, deletingSizes, t, formatMoney) : undefined;');
    expect(list).toContain('detail={productLine}');
    expect(list).toContain('const categoryLine = deletingCategory ? shelfLine(categoryDeleteTakes(deletingCategory, rows)) : undefined;');
    expect(list).toContain('detail={categoryLine}');
    expect(bulk).toContain('deleteShelfLine(shelfGoing(confirmRows), t, formatMoney)');
    expect(bulk).toContain('deleteProductLine(asking, askingSizes, t, formatMoney)');
  });
});

/**
 * Blind QA, 29 Dec 2026 (3) — a category with one product asked "Delete Hair oil and all 1 items inside it". One item is said as
 * one item, in the Stock list's question, on its two buttons and in "Edit / Delete".
 */
describe('one item is said as one item', () => {
  const t = createTranslator({ locale: 'en', messages: en, namespace: 'products' });
  const h = createTranslator({ locale: 'hi', messages: hi, namespace: 'products' });

  it('the category question and its two buttons', () => {
    expect(t('categories.deleteWithProductsAsk', { name: 'Hair oil', n: 1 })).toBe('Delete Hair oil and the 1 item inside it, or keep the item with no category?');
    expect(t('categories.deleteWithProductsAsk', { name: 'Hair oil', n: 3 })).toBe('Delete Hair oil and all 3 items inside it, or keep the items with no category?');
    expect(t('categories.deleteWithProducts', { name: 'Hair oil', n: 1 })).toBe('Delete Hair oil & 1 item');
    expect(t('categories.deleteWithProducts', { name: 'Hair oil', n: 3 })).toBe('Delete Hair oil & 3 items');
    expect(t('categories.keepProductsUnassigned', { n: 1 })).toBe('Delete category only (keep 1 item)');
    expect(t('categories.keepProductsUnassigned', { n: 3 })).toBe('Delete category only (keep 3 items)');
  });

  it('"Edit / Delete": a category, and everything shown', () => {
    expect(t('bulkTable.confirmDeleteCategory', { name: 'Hair oil', count: 1 })).toBe('Delete category "Hair oil" and the 1 item inside it?');
    expect(t('bulkTable.confirmDeleteCategory', { name: 'Hair oil', count: 3 })).toBe('Delete category "Hair oil" and all 3 items inside it?');
    expect(t('bulkTable.confirmDeleteCategory', { name: 'Hair oil', count: 0 })).toBe('Delete category "Hair oil"? Nothing is inside it.');
    expect(t('bulkTable.confirmDeleteShown', { count: 1 })).toBe('Permanently delete the 1 shown item? Bills that sold it keep their own copy.');
    expect(t('bulkTable.confirmDeleteShown', { count: 3 })).toBe('Permanently delete all 3 shown items? Bills that sold them keep their own copy.');
  });

  it('Hindi', () => {
    expect(h('categories.deleteWithProductsAsk', { name: 'तेल', n: 1 })).toBe('तेल और इसका 1 आइटम मिटाएँ, या आइटम बिना श्रेणी के रखें?');
    expect(h('categories.deleteWithProductsAsk', { name: 'तेल', n: 3 })).toBe('तेल और इसके सभी 3 आइटम मिटाएँ, या आइटम बिना श्रेणी के रखें?');
    expect(h('bulkTable.confirmDeleteCategory', { name: 'तेल', count: 1 })).toBe('श्रेणी "तेल" और इसका 1 आइटम मिटाएँ?');
    expect(h('bulkTable.confirmDeleteCategory', { name: 'तेल', count: 3 })).toBe('श्रेणी "तेल" और इसके सभी 3 आइटम मिटाएँ?');
    expect(h('bulkTable.confirmDeleteCategory', { name: 'तेल', count: 0 })).toBe('श्रेणी "तेल" मिटाएँ? इसमें कुछ नहीं है।');
    expect(h('bulkTable.confirmDeleteShown', { count: 1 })).toBe('दिख रहा 1 आइटम हमेशा के लिए मिटाएँ? जिन बिलों में यह बिका है वे अपनी कॉपी रखते हैं।');
    expect(h('bulkTable.confirmDeleteShown', { count: 3 })).toBe('दिख रहे सभी 3 आइटम हमेशा के लिए मिटाएँ? जिन बिलों में ये बिके हैं वे अपनी कॉपी रखते हैं।');
  });
});

/**
 * Blind QA, 29 Dec 2026 (1) — Kavita read "1 item, 6 on the shelf, ₹1,140"; Imran filed a second product under the category; she
 * confirmed and his 7 pieces (₹3,150) went too. The delete now sends the products the question named; when the category holds
 * others the API answers 409 `category_changed` and deletes nothing, and the screen reads the list and asks again.
 */
describe('a category deleted with its products takes only what the question named', () => {
  const list = readFileSync(new URL('./ProductsList.tsx', import.meta.url), 'utf8');
  const bulk = readFileSync(new URL('./BulkEditProductsModal.tsx', import.meta.url), 'utf8');
  const client = readFileSync(new URL('../lib/api.ts', import.meta.url), 'utf8');

  it('knows the API’s "this category has changed" from any other refusal', () => {
    expect(categoryChanged({ status: 409, body: { error: 'This category has changed. Look again before you delete.', code: 'category_changed' } })).toBe(true);
    expect(categoryChanged({ status: 409, body: { error: 'Something by that name is already on your list' } })).toBe(false);
    expect(categoryChanged({ status: 400, body: { code: 'category_changed' } })).toBe(false);
    expect(categoryChanged(new Error('network'))).toBe(false);
    expect(categoryChanged(null)).toBe(false);
  });

  it('the Stock list sends the products its question named — the same ones its line counted', () => {
    expect(list).toContain('const named = deleteProducts ? categoryDeleteTakes(gone, rows).map((p) => p.id) : undefined;');
    expect(list).toContain('await api.deleteProductCategory(branchId, gone.id, { deleteProducts, productIds: named, shown });');
  });

  it('the Stock list, refused: reads the products and the categories again and asks again with the new numbers', () => {
    expect(list).toContain('if (deleteProducts && categoryChanged(err)) await askCategoryAgain(gone, err);');
    expect(list).toContain('const [nextRows, nextCategories] = await Promise.all([api.productsAll(branchId), api.productCategories(branchId)]);');
    expect(list).toContain('const now = next.categories.find((c) => c.id === gone.id) ?? null;');
    expect(list).toContain('setDeletingCategory(now);');
    expect(list).toContain("setError(t('categories.changedLookAgain'));");
  });

  /*
   * Code review, 29 Dec 2026 (4) — the category was gone at the second read: the question closed and the refusal stayed set, so
   * the NEXT delete question opened with "This category has changed" on it. A gone category leaves a notice and no error, and a
   * delete question never opens with the last one's refusal.
   */
  it('the category is gone at the second read: the question closes with a notice, and no refusal is left behind', () => {
    expect(list).toContain("if (now) setError(t('categories.changedLookAgain'));");
    expect(list).toMatch(/else \{\s*setError\(null\);[^}]*setNotice\(\{ text: t\('categories\.goneNotice', \{ name: gone\.name \}\) \}\);\s*\}/);
    expect(bulk).toContain("if (next.categories.some((c) => c.id === gone.id)) setError(t('categories.changedLookAgain'));");
    expect(bulk).toMatch(/else \{\s*setError\(null\);\s*setConfirmMode\(null\);\s*setCatFilter\('all'\);\s*setDeletedNote\(t\('categories\.goneNotice', \{ name: gone\.name \}\)\);\s*\}/);
    expect(en.products.categories.goneNotice).toBe('Somebody already deleted the category {name}.');
    expect(hi.products.categories.goneNotice).toBe('श्रेणी {name} कोई पहले ही मिटा चुका है।');
  });

  it('a category that is gone leaves the list’s filter: not an empty list under a filter with nothing ticked', () => {
    // Every read of the list does it; a brand and "no category" ride in the same filter and stay.
    const read = list.slice(list.indexOf('const readShelfAgain'), list.indexOf('const productIsGone'));
    expect(read).toContain('setSelectedCategories((prev) => prev.filter((id) => there.has(id) || id === NO_CATEGORY || id.startsWith(BRAND_PREFIX)));');
    expect(list.slice(list.indexOf('const askCategoryAgain'), list.indexOf('const forgetRefusal'))).toContain('await readShelfAgain();');
    // Deleted inside "Edit / Delete": the list behind it lets go of it too.
    expect(list).toContain('const left = new Set(categories.filter((c) => !next.some((n) => n.id === c.id)).map((c) => c.id));');
    expect(list).toContain('if (left.size > 0) setSelectedCategories((prev) => prev.filter((id) => !left.has(id)));');
  });

  it('a delete question opens without the last one’s refusal', () => {
    // The Stock list: a product, from the list and from its sheet; a category. Only the "counts may be out of date" warning stays.
    expect(list).toContain("const forgetRefusal = () => setError((e) => (e === t('shelfMayBeOld') ? e : null));");
    expect(list.match(/onDelete=\{askDelete\}/g)).toHaveLength(2);
    expect(list).toContain('onDelete={writable ? askDeleteCategory : undefined}');
    expect(list).not.toMatch(/onDelete=\{[^}]*=> setDeleting/);
    // "Edit / Delete": everything shown, and a whole category.
    expect(bulk).toMatch(/rowFlow\.cancel\(\);\s*setError\(null\);\s*readFirst\.fresh\(\);\s*setConfirmMode\('category'\);/);
    expect(bulk).toMatch(/rowFlow\.cancel\(\);\s*setError\(null\);\s*readFirst\.fresh\(\);\s*setConfirmMode\('shown'\);/);
  });

  /*
   * Code review, 29 Dec 2026 (3) — when the second read fails the screen shows the API's own sentence, and a Hindi page showed it
   * in English: it had no line in the table of the API's sentences.
   */
  it('the API’s own sentence is in Hindi on a Hindi page, in the words the screen uses', () => {
    expect(localiseApiMessage('This category has changed. Look again before you delete.', 'hi')).toBe(hi.products.categories.changedLookAgain);
    expect(localiseApiMessage('This category has changed. Look again before you delete.', 'en')).toBe('This category has changed. Look again before you delete.');
  });

  it('"Edit / Delete" sends the products its question named, and asks again the same way', () => {
    expect(bulk).toContain('const named = products.filter((p) => p.categoryId === catId).map((p) => p.id);');
    expect(bulk).toContain('await api.deleteProductCategory(branchId, catId, { deleteProducts: true, productIds: named, shown });');
    expect(bulk).toContain('else if (categoryChanged(err)) await askCategoryAgain(selectedCategoryObj, err);');
    expect(bulk).toContain("setError(t('categories.changedLookAgain'));");
  });

  it('the request carries them in its body; "keep the items" and an older call name nothing', () => {
    expect(client).toContain('opts?.deleteProducts && opts.productIds && opts.productIds.length <= NAMED_PRODUCTS_MAX ? { productIds: opts.productIds, ...opts.shown } : undefined,');
    // `send` puts a body (and its Content-Type) on the request only when there is one.
    expect(client).toContain('body: body !== undefined ? JSON.stringify(body) : undefined,');
  });

  it('the words, in English and Hindi', () => {
    expect(en.products.categories.changedLookAgain).toBe('This category has changed. Look again before you delete.');
    expect(hi.products.categories.changedLookAgain).toBe('यह श्रेणी बदल गई है। मिटाने से पहले दोबारा देखें।');
  });
});

/**
 * Code review, 29 Dec 2026 (3) — the list's `stock` adds up the sizes ON SALE; a delete takes every live size. The API now sends
 * `stockAllSizes` for exactly that, and the confirm reads it. An API from before the field falls back to `stock`.
 */
describe('the pieces a delete removes are every live size, not only the ones on sale', () => {
  it('S on sale with 5 and M off sale with 10: the confirm says 15, not 5', () => {
    expect(shelfGoing([{ stock: 5, stockAllSizes: 15, costMinor: '18000', variantCount: 2 }]).pieces).toBe(15);
    expect(say([{ stock: 5, stockAllSizes: 15, costMinor: '18000', variantCount: 2 }])).toBe('15 on the shelf will be removed from stock.');
  });

  it('only the size off sale holds pieces: `stock` is 0 and the confirm still says 10', () => {
    expect(say([{ stock: 0, stockAllSizes: 10, variantCount: 2 }])).toBe('10 on the shelf will be removed from stock.');
  });

  it('no sizes: the two are the same number, and the bought-for figure is worked out from it', () => {
    expect(say([{ ...soap, stockAllSizes: 50 }])).toBe('50 on the shelf will be removed from stock. You bought them for ₹2,000.');
  });

  it('an API from before the field: falls back to `stock`', () => {
    expect(shelfGoing([{ stock: 5, variantCount: 2 }]).pieces).toBe(5);
    expect(shelfGoing([soap])).toEqual({ pieces: 50, worthMinor: 200_000, noCost: 0 });
  });

  it('`stockAllSizes` of 0 is a real 0, not a missing field', () => {
    expect(say([{ stock: 0, stockAllSizes: 0, variantCount: 0 }])).toBeUndefined();
  });
});

/**
 * Code review, 29 Dec 2026 (1) — a category's `count` is its products ON SALE, and Confirm deletes products only when that is above
 * 0. "Old soaps" with one retired product holding 50 has a count of 0: Confirm deletes the category alone, the products "stay on
 * the shelf with no category" — and the new line said "50 on the shelf will be removed from stock". When Confirm does delete
 * products, the server takes every product in the category, retired ones too, so the total covers exactly those.
 */
describe('a category: the line is there only when Confirm deletes its products', () => {
  const retiredSoap = { id: 'p1', categoryId: 'old', active: false, stock: 50, stockAllSizes: 50, costMinor: '4000', variantCount: 0 };
  const liveSoap = { id: 'p2', categoryId: 'old', active: true, stock: 24, stockAllSizes: 24, costMinor: '11000', variantCount: 0 };
  const elsewhere = { id: 'p3', categoryId: 'tea', active: true, stock: 9, stockAllSizes: 9, costMinor: '100', variantCount: 0 };
  const loose = { id: 'p4', categoryId: null, active: true, stock: 7, stockAllSizes: 7, costMinor: '100', variantCount: 0 };

  it('only a retired product in it (count 0): nothing is deleted, so no line', () => {
    const takes = categoryDeleteTakes({ id: 'old', count: 0 }, [retiredSoap, elsewhere, loose]);
    expect(takes).toEqual([]);
    expect(say(takes)).toBeUndefined();
  });

  it('a product on sale in it (count 1): Confirm deletes all of it, the retired one too — 74, not 24', () => {
    const takes = categoryDeleteTakes({ id: 'old', count: 1 }, [retiredSoap, liveSoap, elsewhere, loose]);
    expect(takes.map((p) => p.id)).toEqual(['p1', 'p2']);
    expect(say(takes)).toBe('74 on the shelf will be removed from stock. You bought them for ₹4,640.');
  });

  it('an empty category: no line', () => {
    expect(say(categoryDeleteTakes({ id: 'none-in-it', count: 0 }, [retiredSoap, liveSoap]))).toBeUndefined();
  });
});

/** Code review, 29 Dec 2026 (2 and 5) — after a category is deleted the screen says which of the two things happened. */
describe('what the screen says after a category is deleted', () => {
  const t = createTranslator({ locale: 'en', messages: en, namespace: 'products' });
  const h = createTranslator({ locale: 'hi', messages: hi, namespace: 'products' });

  it('the category and its items', () => {
    expect(categoryDeletedLine('Cold drinks', 2, t)).toBe('Deleted Cold drinks and its 2 items.');
    expect(categoryDeletedLine('Cold drinks', 1, t)).toBe('Deleted Cold drinks and its 1 item.');
  });

  it('the category only — its items kept, or none in it: never "0 items deleted."', () => {
    expect(categoryDeletedLine('Old soaps', 0, t)).toBe('Deleted the category Old soaps.');
    expect(en.products.bulkTable.deletedCount).not.toContain('=0');
  });

  it('Hindi says the same two things', () => {
    expect(categoryDeletedLine('ठंडे पेय', 2, h)).toBe('ठंडे पेय और इसके 2 आइटम मिट गए।');
    expect(categoryDeletedLine('पुराने साबुन', 0, h)).toBe('श्रेणी पुराने साबुन मिट गई।');
  });
});

/**
 * Re-review, 29 Dec 2026 (1) — the confirm said "Delete Old soaps & 2 items" (the two on sale) and the notice then said "Deleted
 * Old soaps and its 3 items." (the retired one went too). The question, its button and the "keep" button now carry the number
 * Confirm really deletes — which is also the number "keep" really keeps: the server un-files every product, retired ones too.
 */
describe('a category: the number in the question is the number Confirm deletes', () => {
  const inOld = (id: string, active: boolean) => ({ id, categoryId: 'old', active, stock: 1, variantCount: 0 });
  const rows = [inOld('p1', true), inOld('p2', true), inOld('p3', false), { id: 'p4', categoryId: 'tea', active: true, stock: 1, variantCount: 0 }];

  it('2 on sale and 1 retired: 3, the same 3 the notice then reports', () => {
    expect(categoryDeleteCount({ id: 'old', count: 2 }, rows)).toBe(3);
    expect(categoryDeleteCount({ id: 'old', count: 2 }, rows)).toBe(categoryDeleteTakes({ id: 'old', count: 2 }, rows).length);
  });

  it('nothing on sale in it: 0 — Confirm deletes the category only, whatever is retired in it', () => {
    expect(categoryDeleteCount({ id: 'old', count: 0 }, rows)).toBe(0);
  });

  it('a list behind the category’s own count never says fewer than the count', () => {
    expect(categoryDeleteCount({ id: 'old', count: 2 }, [])).toBe(2);
  });

  it('the screen uses it in the question, on Confirm and on "keep"', () => {
    const list = readFileSync(new URL('./ProductsList.tsx', import.meta.url), 'utf8');
    expect(list).toContain("t('categories.deleteWithProductsAsk', { name: deletingCategory.name, n: categoryGoing })");
    expect(list).toContain("t('categories.deleteWithProducts', { name: deletingCategory.name, n: categoryGoing })");
    expect(list).toContain("t('categories.keepProductsUnassigned', { n: categoryGoing })");
    expect(list).not.toContain('n: deletingCategory.count');
    // Whether Confirm deletes products is still the category's own count.
    expect(list).toContain('onConfirm={() => void removeCategory(deletingCategory.count > 0)}');
  });
});

/**
 * Re-review, 29 Dec 2026 (3) — after a throw-away the sheet patched `stock` and dropped `stockAllSizes` for a product with sizes.
 * S on sale 5, M off sale 10 with 4 expired; throw away the 4: the delete then said 15 and the server removed 11. The batches
 * answer lists every live size with its count, so both numbers are worked out from it.
 */
describe('after a throw-away the product carries both counts again', () => {
  const size = (stock: number, active: boolean) => ({ stock, active });
  const shirt = { id: 's', stock: 5, stockAllSizes: 15, variantCount: 2 };

  it('4 thrown away from the size that is off sale: `stock` stays 5, a delete now removes 11', () => {
    const next = afterThrowAway(shirt, { stock: 5, groups: [size(5, true), size(6, false)] });
    expect(next).toEqual({ id: 's', stock: 5, stockAllSizes: 11, variantCount: 2 });
    expect(shelfGoing([next!]).pieces).toBe(11);
  });

  it('thrown away from the size on sale: both move', () => {
    expect(afterThrowAway(shirt, { stock: 3, groups: [size(3, true), size(10, false)] })).toMatchObject({ stock: 3, stockAllSizes: 13 });
  });

  it('no sizes: one group, and the two are the same number', () => {
    expect(afterThrowAway({ id: 'c', stock: 12, stockAllSizes: 12, variantCount: 0 }, { stock: 8, groups: [size(8, true)] })).toMatchObject({ stock: 8, stockAllSizes: 8 });
  });

  it('the cost of its sizes and its key were of the count before: they are not kept', () => {
    const next = afterThrowAway({ ...shirt, costAllSizesMinor: '300000', piecesNoCost: 0, shelfKey: '0000000000aa' }, { stock: 5, groups: [size(5, true), size(6, false)] });
    expect(next).toEqual({ id: 's', stock: 5, stockAllSizes: 11, variantCount: 2 });
  });

  it('nothing moved: null, so the screen is not told of a change', () => {
    expect(afterThrowAway(shirt, { stock: 5, groups: [size(5, true), size(10, false)] })).toBeNull();
  });

  it('no groups in the answer (dates switched off): only `stock` is known, and a stale total is not kept', () => {
    const next = afterThrowAway(shirt, { stock: 4, groups: [] });
    expect(next).toMatchObject({ stock: 4 });
    expect(next!.stockAllSizes).toBeUndefined();
    expect(afterThrowAway(shirt, { stock: 5, groups: [] })).toBeNull();
  });

  it('the sheet uses it', () => {
    // By way of `productAfterBatches`: the product as the API has it now, and this when it cannot be read.
    expect(readFileSync(new URL('./product-again.ts', import.meta.url), 'utf8')).toContain('now ?? (batches ? afterThrowAway(product, batches) : null)');
    expect(readFileSync(new URL('./ExpiryPanel.tsx', import.meta.url), 'utf8')).toContain('const next = await productAfterBatches(product, now);');
  });
});

/**
 * QA, 29 Dec 2026 — Football Studs (6: 4, 7: 5, 8: 0, 9: 3) asked only "12 on the shelf will be removed from stock.": the list
 * carries a product's total and not its sizes. The question reads the sizes when it opens and names the ones that hold pieces.
 */
describe('a product with sizes: the question says which sizes hold the pieces', () => {
  const size = (option1: string, stock: number, option2: string | null = null) => ({ option1, option2, stock });
  const { costMinor: _paid, ...studs } = { stock: 12, stockAllSizes: 12, costMinor: '90000', variantCount: 4 };
  const ask = (locale: 'en' | 'hi', product: Parameters<typeof deleteProductLine>[0], sizes: SizesRead['variants'] | null) =>
    deleteProductLine(product, sizes && { variants: sizes }, createTranslator({ locale, messages: locale === 'en' ? en : hi, namespace: 'products' }), (minor) => formatMoney(minor, 'INR', locale));

  it('6 (4), 7 (5), 9 (3): the empty size 8 is not spoken of', () => {
    const sizes = [size('6', 4), size('7', 5), size('8', 0), size('9', 3)];
    expect(ask('en', studs, sizes)).toBe('12 on the shelf will be removed from stock. Sizes: 6 (4), 7 (5), 9 (3).');
    expect(ask('hi', studs, sizes)).toBe('शेल्फ़ पर रखे 12 स्टॉक से हट जाएँगे। साइज़: 6 (4), 7 (5), 9 (3)।');
  });

  it('a size and a colour are said as the till says them', () => {
    expect(ask('en', { ...studs, stock: 3, stockAllSizes: 3 }, [size('30', 3, 'White')])).toBe('3 on the shelf will be removed from stock. Sizes: 30 / White (3).');
  });

  it('nine sizes: the first six and "and 3 more"; six are all named', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => size(String(i + 4), 1));
    expect(ask('en', studs, many(9))).toBe('9 on the shelf will be removed from stock. Sizes: 4 (1), 5 (1), 6 (1), 7 (1), 8 (1), 9 (1) and 3 more.');
    expect(ask('hi', studs, many(9))).toContain('9 (1) और 3 अन्य।');
    expect(ask('en', studs, many(6))).toBe('6 on the shelf will be removed from stock. Sizes: 4 (1), 5 (1), 6 (1), 7 (1), 8 (1), 9 (1).');
  });

  it('the total is the sum of the sizes just read, so the two never disagree', () => {
    expect(ask('en', studs, [size('6', 4), size('7', 1)])).toBe('5 on the shelf will be removed from stock. Sizes: 6 (4), 7 (1).');
    expect(ask('en', studs, [size('6', 0)])).toBeUndefined();
  });

  it('sizes not read (on their way, or the read failed): the count alone, as before', () => {
    expect(ask('en', studs, null)).toBe('12 on the shelf will be removed from stock.');
    expect(ask('en', soap, null)).toBe('50 on the shelf will be removed from stock. You bought them for ₹2,000.');
  });

  // Blind QA, 29 Dec 2026 — each size at its own cost, else the product's; a login that is not sent costs reads the count and the sizes.
  it('the cost is said with the sizes, worked out from the sizes just read', () => {
    const paid = { ...studs, costMinor: '20000', costAllSizesMinor: '1', piecesNoCost: 0 };
    const sizes = [size('S', 5), { ...size('M', 4), costMinor: '35000' }, { ...size('L', 3), costMinor: null }];
    expect(ask('en', paid, sizes)).toBe('12 on the shelf will be removed from stock. You bought them for ₹3,000. Sizes: S (5), M (4), L (3).');
    expect(ask('en', { ...paid, costMinor: null }, sizes)).toBe('12 on the shelf will be removed from stock. You bought them for ₹1,400. Cost not counted for 8 pieces with no cost. Sizes: S (5), M (4), L (3).');
    expect(ask('en', { ...paid, costMinor: null }, [size('S', 5)])).toBe('5 on the shelf will be removed from stock. Cost not counted for 5 pieces with no cost. Sizes: S (5).');
    expect(ask('en', studs, [size('S', 5)])).toBe('5 on the shelf will be removed from stock. Sizes: S (5).');
  });

  it('both questions read them: the product’s own, and the row trash of "Edit / Delete"', () => {
    const list = readFileSync(new URL('./ProductsList.tsx', import.meta.url), 'utf8');
    const bulk = readFileSync(new URL('./BulkEditProductsModal.tsx', import.meta.url), 'utf8');
    const hook = readFileSync(new URL('./use-sizes-going.ts', import.meta.url), 'utf8');
    expect(list).toContain('const deletingSizes = useSizesGoing(deleting, counted, looks);');
    expect(bulk).toContain('const askingSizes = useSizesGoing(asking, counted, looks);');
    expect(hook).toContain('api.productSizes(id)');
  });
});

/**
 * QA judge, 29 Dec 2026 — the category question said 10 pieces, 4 were sold (or the stock was raised to 60) and Delete went through
 * at once; for one product, 8 were shown, 3 were sold, and Delete took the rest. Both now send the pieces the question showed; the
 * API refuses another count, and the question asks again with the new one.
 */
describe('a delete is held to the pieces its question showed', () => {
  const list = readFileSync(new URL('./ProductsList.tsx', import.meta.url), 'utf8');
  const bulk = readFileSync(new URL('./BulkEditProductsModal.tsx', import.meta.url), 'utf8');
  const client = readFileSync(new URL('../lib/api.ts', import.meta.url), 'utf8');
  const CHANGED = 'This product has changed. Look again before you delete.';

  it('the number sent is the number the line says: the sizes just read when there are any, else the list’s count; none below zero', () => {
    expect(productShown(soap, null)).toEqual({ pieces: 50, worthMinor: 200_000 });
    expect(productShown({ stock: 5, stockAllSizes: 15, variantCount: 2 }, null)).toEqual({ pieces: 15 });
    expect(productShown({ stock: 5, stockAllSizes: 15, variantCount: 2 }, { variants: [{ option1: 'S', option2: null, stock: 5 }, { option1: 'M', option2: null, stock: 4 }] })).toEqual({ pieces: 9 });
    expect(productShown({ stock: -2, variantCount: 0 }, null)).toEqual({ pieces: 0 });
  });

  /* Black-box QA, 29 Dec 2026 — ₹90 was agreed, the cost went from ₹30 to ₹50, and Reports said ₹150: the worth goes with the count. */
  it('the worth the line says goes with it: 0 with no cost typed, none where the line has no word of cost', () => {
    const rope = { stock: 3, variantCount: 0, costMinor: '3000' };
    expect(productShown(rope, null)).toEqual({ pieces: 3, worthMinor: 9_000 });
    expect(shelfShown([rope, { stock: 4, variantCount: 0, costMinor: null }])).toEqual({ pieces: 7, worthMinor: 9_000 });
    expect(shelfShown([{ stock: 4, variantCount: 0, costMinor: null }])).toEqual({ pieces: 4, worthMinor: 0 });
    expect(shelfShown([rope, { stock: 4, variantCount: 0 }])).toEqual({ pieces: 7 });
    const shirt = { stock: 9, stockAllSizes: 9, variantCount: 2, costMinor: '20000', costAllSizesMinor: '180000', piecesNoCost: 0 };
    expect(productShown(shirt, null)).toEqual({ pieces: 9, worthMinor: 180_000 });
    const sizes = [{ option1: 'S', option2: null, stock: 5, costMinor: null }, { option1: 'M', option2: null, stock: 4, costMinor: '30000' }];
    expect(productShown(shirt, { variants: sizes })).toEqual({ pieces: 9, worthMinor: 220_000 });
  });

  /*
   * Blind QA, 29 Dec 2026 — S 5 and M 4 shown, S 6 and M 3 now: 9 all the same, and the delete went through. The key of the shelf that
   * was shown goes with the count. An API from before the key sends none and is sent none.
   */
  it('the key of the shelf that was shown goes with the count: of the sizes just read when there are any, else the list’s', () => {
    const shirt = { stock: 9, variantCount: 2, shelfKey: '0000000000aa' };
    expect(productShown(shirt, null)).toEqual({ pieces: 9, shelfKey: '0000000000aa' });
    expect(productShown(shirt, { variants: [{ option1: 'S', option2: null, stock: 9 }], shelfKey: '0000000000bb' })).toEqual({ pieces: 9, shelfKey: '0000000000bb' });
    // Sizes read from an API without the key: the list's key is of another moment, so only the count is sent.
    expect(productShown(shirt, { variants: [{ option1: 'S', option2: null, stock: 9 }] })).toEqual({ pieces: 9 });
  });

  it('many products: one key, the same in any order and as the API adds them; one product without a key, none', () => {
    const p = (shelfKey?: string) => ({ stock: 2, variantCount: 0, shelfKey });
    expect(shelfShown([p('ffffffffffff'), p('000000000003')])).toEqual({ pieces: 4, shelfKey: '000000000002' });
    expect(shelfShown([p('000000000003'), p('ffffffffffff')])).toEqual({ pieces: 4, shelfKey: '000000000002' });
    expect(shelfShown([p('000000000003'), p()])).toEqual({ pieces: 4 });
    expect(shelfShown([])).toEqual({ pieces: 0, shelfKey: '000000000000' });
  });

  it('knows the API’s "this product has changed" from any other refusal', () => {
    expect(productChanged({ status: 409, body: { error: CHANGED, code: 'product_changed', pieces: 5 } })).toBe(true);
    expect(productChanged({ status: 409, body: { code: 'category_changed' } })).toBe(false);
    expect(productChanged({ status: 400, body: { code: 'product_changed' } })).toBe(false);
    expect(productChanged(null)).toBe(false);
  });

  it('both category questions send the pieces of the products they name; nothing where stock is not counted', () => {
    expect(list).toContain('const shown = deleteProducts && counted ? shelfShown(categoryDeleteTakes(gone, rows)) : undefined;');
    expect(bulk).toContain('const shown = counted ? shelfShown(products.filter((p) => p.categoryId === catId)) : undefined;');
  });

  it('the product’s own question sends its count; refused, it reads the list and the sizes again and asks again', () => {
    expect(client).toContain('deleteProduct: (id: string, shown?: ShelfShown) => delWith<void>(`/api/v1/products/${id}`, shown),');
    expect(list).toContain('await api.deleteProduct(deleting.id, counted ? productShown(deleting, deletingSizes) : undefined);');
    expect(list).toContain('else if (productChanged(err)) await askProductAgain(gone, err);');
    const again = list.slice(list.indexOf('const askProductAgain'), list.indexOf('const remove = async'));
    expect(again).toContain('setLooks((n) => n + 1);');
    expect(again).toContain('setDeleting(now);');
    expect(again).toContain("setError(t('changedLookAgain'));");
    expect(again).toContain('await productIsGone(gone);');
  });

  it('the sizes are read again for the same product, and the old ones are not shown meanwhile', () => {
    const hook = readFileSync(new URL('./use-sizes-going.ts', import.meta.url), 'utf8');
    expect(hook).toContain('}, [id, looks]);');
    expect(hook).toContain('read !== null && read.id === id && read.looks === looks ? read.sizes : null');
  });

  it('the words, in English and Hindi, on the screen and from the API', () => {
    expect(en.products.changedLookAgain).toBe(CHANGED);
    expect(hi.products.changedLookAgain).toBe('यह सामान बदल गया है। मिटाने से पहले दोबारा देखें।');
    expect(localiseApiMessage(CHANGED, 'hi')).toBe(hi.products.changedLookAgain);
  });
});

/**
 * Review, 29 Dec 2026 — "Delete all shown" said "N on the shelf will be removed" and sent only the ids, 100 at a time: stock received
 * meanwhile went with no second question. Each request now carries the pieces of its own products; a refused one stops the rest.
 */
describe('"Delete all shown" is held to the pieces its question showed', () => {
  const bulk = readFileSync(new URL('./BulkEditProductsModal.tsx', import.meta.url), 'utf8');
  const CHANGED = 'These products have changed. Look again before you delete.';
  afterEach(() => vi.unstubAllGlobals());

  /** `count` products of 2 pieces each; the server's answers, one for each request. */
  const run = async (count: number, answers: Array<{ status: number; body: unknown }>, counted = true) => {
    const ids = Array.from({ length: count }, (_, i) => `p${i}`);
    const sent: Array<{ ids: string[]; body: unknown }> = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      sent.push({ ids: new URL(String(url), 'http://localhost').searchParams.get('ids')!.split(','), body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const a = answers[sent.length - 1]!;
      return new Response(JSON.stringify(a.body), { status: a.status, headers: { 'content-type': 'application/json' } });
    });
    const done: string[] = [];
    let asked: readonly string[] = [];
    const err = await api.deleteProducts('b1', ids, { onDeleted: (some) => done.push(...some), shownOf: counted ? (some) => ({ pieces: some.length * 2 }) : undefined, onSend: (some) => (asked = some) }).then(() => null, (e: unknown) => e);
    return { ids, sent, done, err, asked };
  };
  const ok = { status: 200, body: { ok: true, deleted: 100 } };

  it('each request of 100 sends the pieces of its own products; where stock is not counted, none', async () => {
    const r = await run(250, [ok, ok, ok]);
    expect(r.sent.map((s) => [s.ids.length, s.body])).toEqual([[100, { pieces: 200 }], [100, { pieces: 200 }], [50, { pieces: 100 }]]);
    expect(r.done).toEqual(r.ids);
    expect((await run(2, [ok], false)).sent.map((s) => s.body)).toEqual([undefined]);
  });

  it('the second request is refused: the third is not sent, and the first 100 are known to be gone', async () => {
    const r = await run(250, [ok, { status: 409, body: { error: CHANGED, code: 'products_changed', pieces: 260 } }]);
    expect(r.sent).toHaveLength(2);
    expect(shownChanged(r.err)).toBe(true);
    expect(r.done).toEqual(r.ids.slice(0, 100));
  });

  /*
   * Review, 29 Dec 2026 (2) — the second request failed for another reason: the 100 that went stayed on the screen and nothing said
   * they had gone; after a second try the person read that somebody else had deleted them.
   */
  it('250 products and the second request fails, on a 500, a lost connection or one already deleted: the first 100 are known, and said', async () => {
    const t = createTranslator({ locale: 'en', messages: en, namespace: 'products' });
    const h = createTranslator({ locale: 'hi', messages: hi, namespace: 'products' });
    const gone = { status: 400, body: { error: "Some of those are not on this branch's shelf", field: 'ids', productIds: ['p100', 'p101'] } };
    for (const second of [{ status: 500, body: { error: 'x' } }, gone, undefined]) {
      const r = await run(250, second ? [ok, second] : [ok]); // no answer: the fake server falls over, as a lost connection does
      expect(r.err).not.toBeNull();
      expect(r.sent).toHaveLength(2);
      expect(r.done).toEqual(r.ids.slice(0, 100));
    }
    expect(shownFailedLine(100, 'Something went wrong.', t)).toBe('100 items deleted. Something went wrong.');
    expect(shownFailedLine(1, 'कुछ गड़बड़ हुई।', h)).toBe('1 आइटम मिट गया। कुछ गड़बड़ हुई।');
    expect(shownFailedLine(0, 'Something went wrong.', t)).toBe('Something went wrong.');
    expect(shownGoneLine(2, 148, t, 100)).toBe('100 items deleted. Somebody already deleted 2 of these items. 148 items are not deleted. Look again.');
    expect(shownGoneLine(2, 148, h, 100)).toBe('100 आइटम मिट गए। इनमें से 2 आइटम कोई पहले ही मिटा चुका है। 148 आइटम नहीं मिटे। दोबारा देखें।');
    // Nothing left: never "somebody already deleted these items" for the 100 that went here.
    expect(shownGoneLine(2, 0, t, 100)).toBe('100 items deleted. Somebody already deleted 2 of these items.');
  });

  it('the screen takes the ones that went off the list in every one of those paths', () => {
    expect(bulk).toContain('if (goneIds.length > 0) await shownAreGone(ids, goneIds, done);');
    expect(bulk).toContain('dropRows([...done, ...gone]);');
    expect(bulk).toContain("await shownStopped(ids, done, answered ? [] : sent, answered ? err.message : tc('actionFailed'));");
    const stopped = bulk.slice(bulk.indexOf('const shownStopped'), bulk.indexOf('const handleDeleteShown'));
    // At once, before the list is asked for: with no connection the button still counts only what is left.
    expect(stopped.indexOf('dropRows(done);')).toBeGreaterThan(0);
    expect(stopped.indexOf('dropRows(done);')).toBeLessThan(stopped.indexOf('await readShelfAgain()'));
    expect(stopped).toContain("setError(shownFailedLine(done.length, lost.length > 0 ? t('deleteNoAnswerMany') : reason, t));");
  });

  /*
   * Blind QA, 29 Dec 2026 — the answer of the second request was lost and its 100 had gone: the next try said "Somebody already deleted
   * 100 of these items" to the person who deleted them.
   */
  it('the answer to the second request is lost, though it went: the next try says "100 items deleted.", not "Somebody already deleted"', async () => {
    const t = createTranslator({ locale: 'en', messages: en, namespace: 'products' });
    const lost = await run(250, [ok]);
    expect(lost.asked).toEqual(lost.ids.slice(100, 200));
    const again = await run(150, [{ status: 400, body: { error: "Some of those are not on this branch's shelf", field: 'ids', productIds: lost.asked } }]);
    const who = whoDeleted(shownGoneIds(again.err), new Set(lost.asked));
    expect(who).toEqual({ here: lost.asked, elsewhere: [] });
    expect(shownGoneLine(who.elsewhere.length, 50, t, who.here.length)).toBe('100 items deleted. 50 items are not deleted. Look again.');
    expect(shownGoneLine(0, 0, t, 100)).toBe('100 items deleted.');
    // One that this person never asked for is still somebody else's.
    expect(whoDeleted(['p100', 'x'], new Set(lost.asked))).toEqual({ here: ['p100'], elsewhere: ['x'] });
  });

  it('knows that answer from any other refusal', () => {
    expect(shownChanged({ status: 409, body: { code: 'product_changed' } })).toBe(false);
    expect(shownChanged({ status: 400, body: { code: 'products_changed' } })).toBe(false);
    expect(shownChanged(null)).toBe(false);
  });

  it('the words: how many were deleted before it stopped, if any, and that the rest has changed', () => {
    const t = createTranslator({ locale: 'en', messages: en, namespace: 'products' });
    const h = createTranslator({ locale: 'hi', messages: hi, namespace: 'products' });
    expect(shownChangedLine(0, t)).toBe('These items have changed. Look again before you delete.');
    expect(shownChangedLine(1, t)).toBe('1 item deleted. The rest has changed. Look again before you delete.');
    expect(shownChangedLine(100, t)).toBe('100 items deleted. The rest has changed. Look again before you delete.');
    expect(shownChangedLine(0, h)).toBe('ये आइटम बदल गए हैं। मिटाने से पहले दोबारा देखें।');
    expect(shownChangedLine(100, h)).toBe('100 आइटम मिट गए। बाकी बदल गए हैं। मिटाने से पहले दोबारा देखें।');
    expect(localiseApiMessage(CHANGED, 'hi')).toBe('ये सामान बदल गए हैं। मिटाने से पहले दोबारा देखें।');
  });

  it('the screen counts the pieces from the rows its line counted, takes out what went, and stays open on what is left', () => {
    expect(bulk).toContain('shownOf: counted ? (some) => shelfShown(shownRows.filter((p) => some.includes(p.id))) : undefined,');
    expect(bulk).toContain('onDeleted: (some) => done.push(...some),');
    expect(bulk).toContain('else if (shownChanged(err)) await askShownAgain(ids, done);');
    const again = bulk.slice(bulk.indexOf('const askShownAgain'), bulk.indexOf('const handleDeleteShown'));
    expect(again).toContain('dropRows(done);');
    expect(again).toContain('const now = await readShelfAgain();');
    expect(again).toContain('const words = shownChangedLine(done.length, t);');
    // The list could not be read: both things are said, and the old numbers are refused again.
    expect(again).toContain("setError(words);");
  });

  it('none of them is under the filter any more: the question closes, so it never turns into one about the whole shelf', () => {
    const again = bulk.slice(bulk.indexOf('const askShownAgain'), bulk.indexOf('const handleDeleteShown'));
    expect(again).toMatch(/if \(now\.some\(\(p\) => asked\.includes\(p\.id\) && underFilter\(p\)\)\) setError\(words\);\s*else \{\s*setConfirmMode\(null\);\s*setDeletedNote\(words\);\s*\}/);
  });
});

/** QA judge, 29 Dec 2026 — an empty category in "Edit / Delete" asked with a button that said "Yes, delete 0". */
describe('the button of "Edit / Delete" never says 0', () => {
  it('nothing inside: "Yes, delete"; else the number', () => {
    const t = createTranslator({ locale: 'en', messages: en, namespace: 'products' });
    const h = createTranslator({ locale: 'hi', messages: hi, namespace: 'products' });
    expect([0, 1, 3].map((count) => t('bulkTable.confirmYes', { count }))).toEqual(['Yes, delete', 'Yes, delete 1', 'Yes, delete 3']);
    expect([0, 1, 3].map((count) => h('bulkTable.confirmYes', { count }))).toEqual(['हाँ, मिटाएँ', 'हाँ, 1 मिटाएँ', 'हाँ, 3 मिटाएँ']);
  });
});

/**
 * QA, 29 Dec 2026 — a product or a category that somebody else had already deleted answered "Product not found" / "Category not
 * found": the question stayed open, and after Cancel the filter and the deleted products stayed until a reload.
 */
describe('somebody else already deleted it: the question says so, closes, and the list is read again', () => {
  const list = readFileSync(new URL('./ProductsList.tsx', import.meta.url), 'utf8');
  const bulk = readFileSync(new URL('./BulkEditProductsModal.tsx', import.meta.url), 'utf8');
  const t = createTranslator({ locale: 'en', messages: en, namespace: 'products' });
  const h = createTranslator({ locale: 'hi', messages: hi, namespace: 'products' });

  it('knows "already deleted" from any other 404', () => {
    expect(categoryGone({ status: 404, body: { error: 'Category not found' } })).toBe(true);
    expect(productGone({ status: 404, body: { error: 'Product not found' } })).toBe(true);
    for (const err of [{ status: 404, body: { error: 'No such branch' } }, { status: 409, body: { error: 'Product not found' } }, { status: 404 }, new Error('network'), null]) {
      expect(categoryGone(err)).toBe(false);
      expect(productGone(err)).toBe(false);
    }
    expect(shownGoneIds({ status: 400, body: { error: "Some of those are not on this branch's shelf", field: 'ids', productIds: ['p1'] } })).toEqual(['p1']);
    for (const err of [{ status: 400, body: { error: 'Choose the products to delete', field: 'ids' } }, { status: 404, body: { productIds: ['p1'] } }, null]) expect(shownGoneIds(err)).toEqual([]);
  });

  it('a category: Confirm and "Delete category only" both go the same way, in the Stock list and in "Edit / Delete"', () => {
    expect(list).toMatch(/if \(categoryGone\(err\)\) await categoryIsGone\(gone\);\s*else if \(deleteProducts && categoryChanged/);
    const gone = list.slice(list.indexOf('const categoryIsGone'), list.indexOf('const removeCategory'));
    expect(gone).toContain('setDeletingCategory(null);');
    expect(gone).toContain('setSelectedCategories((prev) => prev.filter((id) => id !== gone.id));');
    expect(gone).toContain(": t('categories.goneNotice', { name: gone.name }) });");
    expect(gone).toContain('await readShelfAgain();');
    expect(bulk).toMatch(/if \(categoryGone\(err\)\) await categoryIsGone\(selectedCategoryObj\);/);
  });

  it('a product: Delete and "Stop selling instead" close the question and the sheet, and read the list again', () => {
    expect(list.match(/if \(productGone\(err\)\) await productIsGone\((gone|deleting)\);\s*(else if \(productChanged\(err\)\) await askProductAgain\(gone, err\);\s*else \{\s*deleteFailed\(err, \[gone\.id\]\);|else fail\(err\);)/g)).toHaveLength(2);
    const gone = list.slice(list.indexOf('const productIsGone'), list.indexOf('const askProductAgain'));
    for (const does of ['setDeleting(null);', 'setEditing(null);', "'goneNotice', { name: gone.name }) });", 'await readShelfAgain();']) expect(gone).toContain(does);
  });

  it('a list that could not be read again says its counts may be old', () => {
    expect(list.slice(list.indexOf('const readShelfAgain'))).toMatch(/^[\s\S]*?catch \{\s*readFailed\(read\);/);
    expect(bulk.slice(bulk.indexOf('const readBoth'))).toMatch(/^[\s\S]*?setMayBeOld\(next === null\);/);
  });

  it('"Delete all shown": how many were already deleted, and how many are not deleted', () => {
    expect(shownGoneLine(1, 5, t)).toBe('Somebody already deleted 1 of these items. 5 items are not deleted. Look again.');
    expect(shownGoneLine(2, 1, t)).toBe('Somebody already deleted 2 of these items. 1 item is not deleted. Look again.');
    expect(shownGoneLine(1, 0, t)).toBe('Somebody already deleted this item.');
    expect(shownGoneLine(3, 0, t)).toBe('Somebody already deleted these items.');
    // The list could not be read again: nothing is said of the rest.
    expect(shownGoneLine(1, null, t)).toBe('Somebody already deleted 1 of these items.');
    expect(shownGoneLine(1, 5, h)).toBe('इनमें से 1 आइटम कोई पहले ही मिटा चुका है। 5 आइटम नहीं मिटे। दोबारा देखें।');
    expect(shownGoneLine(3, 0, h)).toBe('ये आइटम कोई पहले ही मिटा चुका है।');
    expect(bulk).toContain('if (goneIds.length > 0) await shownAreGone(ids, goneIds, done);');
  });

  it('the words for one product', () => {
    expect(t('goneNotice', { name: 'Vim bar' })).toBe('Somebody already deleted Vim bar.');
    expect(h('goneNotice', { name: 'Vim bar' })).toBe('Vim bar कोई पहले ही मिटा चुका है।');
  });
});

/** QA, 29 Dec 2026 — "Delete Clothing & its 4" ended early, and the Hindi title "मिटाएँ सामान" had the verb first. */
describe('the button and the title are whole sentences', () => {
  const t = createTranslator({ locale: 'en', messages: en, namespace: 'products' });
  const h = createTranslator({ locale: 'hi', messages: hi, namespace: 'products' });

  it('"Edit / Delete" with a category chosen', () => {
    const say = (tr: typeof t | typeof h, count: number) => (tr as typeof t)('bulkTable.deleteCategoryAndItems', { name: 'Clothing', count });
    expect([4, 1, 0].map((n) => say(t, n))).toEqual(['Delete Clothing and its 4 items', 'Delete Clothing and its 1 item', 'Delete Clothing']);
    expect([4, 1, 0].map((n) => say(h, n))).toEqual(['Clothing और इसके 4 आइटम मिटाएँ', 'Clothing और इसका 1 आइटम मिटाएँ', 'Clothing मिटाएँ']);
  });

  it('the delete question’s title, for a product and for any other noun', () => {
    expect(t('deleteTitle', { product: 'product' })).toBe('Delete product');
    expect(t('deleteTitle', { product: 'dish' })).toBe('Delete dish');
    expect(h('deleteTitle', { product: hi.nouns.product })).toBe('सामान मिटाएँ');
    const list = readFileSync(new URL('./ProductsList.tsx', import.meta.url), 'utf8');
    expect(list).toContain("title={t('deleteTitle', { product: nouns.product })}");
  });
});

describe('the screens say it', () => {
  const list = readFileSync(new URL('./ProductsList.tsx', import.meta.url), 'utf8');
  const bulk = readFileSync(new URL('./BulkEditProductsModal.tsx', import.meta.url), 'utf8');

  it('the product delete confirm carries the line, and "Stop selling instead" stays beside it', () => {
    expect(list).toContain('detail={productLine}');
    expect(list).toContain("t('retireInstead', { action: t('retire') })");
    expect(en.products.retire).toBe('Stop selling');
  });

  it('a category deleted with its products, and the "Edit / Delete" confirm, carry the same total', () => {
    expect(list).toContain('detail={categoryLine}');
    expect(bulk).toContain('deleteShelfLine(shelfGoing(confirmRows), t, formatMoney)');
  });

  it('after a delete the screen says "Deleted": no Undo, the API has no way to bring a product back', () => {
    expect(list).toContain("setNotice({ text: t('deletedNotice', { name: gone.name }) });");
    expect(en.products.deletedNotice).toBe('Deleted {name}.');
    expect(hi.products.deletedNotice).toContain('{name}');
    expect(bulk).toContain("setDeletedNote(t('bulkTable.deletedCount', { count: ids.length }))");
  });

  it('after a category is deleted, both screens say which: with its items, or the category only', () => {
    expect(list).toContain('setNotice({ text: categoryDeletedLine(gone.name, deleteProducts ? inIt : 0, t) });');
    expect(bulk).toContain('setDeletedNote(categoryDeletedLine(gone.name, inIt, t))');
  });
});
