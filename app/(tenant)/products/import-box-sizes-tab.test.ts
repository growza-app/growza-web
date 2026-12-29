import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';
import type { Product, ProductImportResult, ShelfSize } from '../lib/api-types';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));
import { ImportProductDone } from './ImportProductDone';
import { ImportProductReview } from './ImportProductReview';
import { ApiError } from '../lib/api';
import { afterSend, bodyPrint, keepFileSend, newFileSend, openFileSend, planSend, readFileSend, savedNotSeen, sendOutcome, sentBefore, setAside, type FileSend } from './import-once';
import { answeredRows, buildDrafts, codeHolder, countDrafts, differingCell, matchExisting, problemField, rematch, reviewProblems, stockToAdd, suggest, toItems, turnedToShelf, type ProductDraft } from './product-import';
import { drawnCells } from './review-cells';

/**
 * Black-box QA of the import, 2026-12-29 (third round). Each was seen twice.
 *
 * 1. SERIOUS. A wrong value corrected in the review closed its box after the first good key: "abc" → "1", and the row was ₹1 with
 *    Import green. The box is held until the person leaves it, with its fields where they were.
 * 2. A row with the right size and that size's own barcode was "1 new product… This barcode is on Puma Cleats, 9".
 * 3. The tab closed while Import ran, or the page reloaded in the moment the answer came: the same file was counted twice.
 * 4. "+" and brackets were not part of a name; the expiry date was asked before the name; "Updates Horlicks" and "nothing changes"
 *    were said together; a file that was saved already said "15 → 20" and "Stock added"; the summary counted rows that wait.
 */
const product = (over: Partial<Product>): Product => ({
  id: 'p1', name: 'Horlicks', priceMinor: '24000', currency: 'INR', stock: 15, imageUrl: null, active: true, locationId: 'loc', sold: 0, costMinor: null,
  lowStockAt: 0, categoryId: null, categoryName: null, sku: null, barcode: null, gstRateBp: null, hsn: null, ...over,
});
const puma = product({ id: 'puma', name: 'Puma Cleats', stock: 7, variantCount: 2, optionAxes: [{ name: 'Size', values: ['9', '10'] }] });
const tee = product({ id: 'tee', name: 'Champion Tee', stock: 4, variantCount: 1, optionAxes: [{ name: 'Size', values: ['M'] }, { name: 'Colour', values: ['Red'] }] });
const size = (over: Partial<ShelfSize>): ShelfSize => ({ id: 'v', productId: 'puma', option1: '9', option2: null, active: true, sku: null, barcode: null, priceMinor: '24000', costMinor: null, stock: 3, ...over });
const sizes = [size({ id: 'v9', barcode: '8900000000901' }), size({ id: 'v10', option1: '10', barcode: '8900000001007', sku: 'PC-10' }), size({ id: 'vm', productId: 'tee', option1: 'M', option2: 'Red', barcode: '8900000000475' })];
const shelf = [puma, tee];
const SIZED = ['Product name', 'Size', 'Colour', 'Price', 'Stock', 'Barcode'];
const PLAIN = ['Product name', 'Price', 'Stock', 'Barcode'];
const options = { addStock: true, sizesOn: true, sizes };
const src = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
const inIntl = (child: ReactElement, locale: 'en' | 'hi' = 'en') =>
  renderToStaticMarkup(createElement(NextIntlClientProvider, { locale, messages: locale === 'en' ? en : hi, timeZone: 'UTC', children: child }));
const review = (drafts: ProductDraft[], on: Product[], over: object = {}, locale: 'en' | 'hi' = 'en') =>
  inIntl(createElement(ImportProductReview, { drafts, setDrafts: () => {}, shelf: on, categories: [], branchId: 'loc', addStock: false, setAddStock: () => {}, sizesOn: true, onBack: () => {}, onImported: () => {}, ...over }), locale);

describe('1 — the box of a row stays as it is while the person types in it', () => {
  const every = ['name', 'size', 'price', 'stock', 'barcode', 'expiry'].map((key) => ({ key }));
  const keys = (r: { drawn: { key: string }[] }) => r.drawn.map((f) => f.key);
  const about = (...bad: string[]) => (f: { key: string }) => bad.includes(f.key);
  const held = { at: 0, keys: ['price'], compact: true, renames: true };

  it('opened by its problem: the price only. The first good key takes the problem away, and the price stays, alone', () => {
    expect(drawnCells(every, every, about('price'), { held: null, onlyBad: true, showAll: false })).toEqual({ drawn: [{ key: 'price' }], compact: true });
    expect(drawnCells(every, every, about(), { held, onlyBad: false, showAll: false })).toEqual({ drawn: [{ key: 'price' }], compact: true });
  });

  it('with all fields shown the order holds too: a field that moves takes the keyboard with it', () => {
    const first = drawnCells(every, every, about('price'), { held: null, onlyBad: true, showAll: true });
    expect(keys(first)).toEqual(['price', 'name', 'size', 'stock', 'barcode', 'expiry']);
    const all = { ...held, keys: keys(first), compact: false };
    for (const bad of [[], ['price'], ['barcode']]) expect(keys(drawnCells(every, every, about(...bad), { held: all, onlyBad: bad.length > 0, showAll: true }))).toEqual(keys(first));
  });

  it('a next problem of the row brings its own field, after the held one; "Show all fields" brings the rest', () => {
    expect(keys(drawnCells(every, every, about('barcode'), { held, onlyBad: true, showAll: false }))).toEqual(['price', 'barcode']);
    expect(keys(drawnCells(every, every, about(), { held, onlyBad: false, showAll: true }))).toEqual(['price', 'name', 'size', 'stock', 'barcode', 'expiry']);
  });

  it('a field that would go when its cell is empty (the only date of a file) stays while it is typed again', () => {
    const noDate = every.filter((f) => f.key !== 'expiry');
    expect(keys(drawnCells(every, noDate, about(), { held: { ...held, keys: ['expiry'] }, onlyBad: false, showAll: false }))).toEqual(['expiry']);
  });

  it('the review holds the row from the focus of a field, and lets go of it only when the person goes elsewhere', () => {
    const screen = src('./ImportProductReview.tsx');
    expect(screen).toContain('onFocus={hold}');
    expect(screen).toContain('const open = !d.skip && (editing === i || mine !== null || problem !== null);');
    // Not when the field loses the focus: the list would move under a tap on its way to Import.
    expect(screen).not.toContain('onBlur');
  });
});

describe('2 — a size\u2019s own barcode finds its product, by the same name rule', () => {
  const read = (rows: string[][]) => buildDrafts(rows, suggest(SIZED), shelf, sizes);

  it('the product\u2019s name with the size, a dash or small letters: that product, nothing asked', () => {
    const rows = read([
      ['Puma Cleats 9', '9', '', '250', '2', '8900000000901'],
      ['Puma Cleats - 10', '10', '', '250', '1', '8900000001007'],
      ['Champion Tee Red', 'M', 'Red', '250', '1', '8900000000475'],
    ]);
    expect(rows.map((d) => d.existing?.id)).toEqual(['puma', 'puma', 'tee']);
    expect(reviewProblems(rows, shelf, options)).toEqual([null, null, null]);
    expect(countDrafts(rows, [null, null, null], sizes, true)).toMatchObject({ create: 0, update: 2 });
    expect(toItems(rows, true, undefined, sizes)).toMatchObject([
      { mode: 'update', existingId: 'puma', sizes: [{ row: 1, option1: '9', addStock: 2 }, { row: 2, option1: '10', addStock: 1 }] },
      { mode: 'update', existingId: 'tee', sizes: [{ row: 3, option1: 'M', option2: 'Red', addStock: 1 }] },
    ]);
    expect(reviewProblems(read([['puma-cleats', '9', '', '250', '2', '8900000000901']]), shelf, options)).toEqual([null]);
    // By the size's SKU too, and "M / Red" in one cell.
    expect(matchExisting({ name: 'x', barcode: '', sku: 'pc-10', size: '10', colour: '' }, shelf, sizes)?.id).toBe('puma');
    expect(read([['Champion Tee', 'M / Red', '', '250', '1', '8900000000475']])[0]).toMatchObject({ size: 'M', colour: 'Red', existing: { id: 'tee' } });
  });

  it('another name with that size and barcode is asked about: "Update Puma Cleats", or Skip', () => {
    const rows = read([['Adidas Runner', '9', '', '250', '2', '8900000000901']]);
    expect(reviewProblems(rows, shelf, options)).toEqual(['codeOnOther']);
    expect(problemField('codeOnOther', rows[0]!, sizes)).toBe('barcode');
    expect(codeHolder(rows[0]!, shelf, sizes)).toEqual({ field: 'barcode', name: 'Puma Cleats', same: true });
    const html = review(rows, shelf, { sizes });
    expect(html).toContain('This barcode is on Puma Cleats. Update Puma Cleats with this row, or skip the row.');
    expect(html).toContain('>Update Puma Cleats</button>');
    expect(html).toMatch(/<button type="button" class="btn">Fix 1 row first<\/button>/);
    expect(reviewProblems([{ ...rows[0]!, sameAs: 'puma' }], shelf, options)).toEqual([null]);
  });

  it('a barcode of ANOTHER size is still named with its size, and a row with no size, or a size switched off, is not matched by it', () => {
    const wrong = read([['Puma Cleats 10', '10', '', '250', '2', '8900000000901']]);
    expect(reviewProblems(wrong, shelf, options)).toEqual(['barcodeTaken']);
    expect(codeHolder(wrong[0]!, shelf, sizes)).toEqual({ field: 'barcode', name: 'Puma Cleats, 9', same: false });
    expect(reviewProblems(read([['Adidas Runner', '11', '', '250', '2', '8900000000901']]), shelf, options)).toEqual(['barcodeTaken']);
    expect(read([['Adidas Runner', '', '', '250', '2', '8900000000901']])[0]!.existing).toBeNull();
    expect(matchExisting({ name: 'Puma Cleats 9', barcode: '8900000000901', sku: '', size: '9', colour: '' }, shelf, [size({ barcode: '8900000000901', active: false })])).toBeNull();
  });

  it('rows matched before the sizes were read are matched when they are, and did not "turn up" on the shelf', () => {
    const early = buildDrafts([['Puma Cleats 9', '9', '', '250', '2', '8900000000901']], suggest(SIZED), shelf);
    expect(early[0]!.existing).toBeNull();
    const now = rematch(early, shelf, sizes);
    expect(now[0]!.existing?.id).toBe('puma');
    expect(turnedToShelf(rematch(early, shelf, sizes), now, [], sizes)).toEqual([]);
    expect(src('./ImportProducts.tsx')).toContain('const was = sizesRead.current ? before.drafts : rematch(before.drafts, shelfNow, known);');
  });
});

describe('3 — what stops a second count outlives the tab, and the answer nobody saw', () => {
  const T0 = Date.UTC(2026, 11, 29, 12, 0, 0);
  const store = () => {
    const kept = new Map<string, string>();
    return { kept, getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
  };
  const send = (s: ReturnType<typeof store>, file: FileSend, body = 'rows') => {
    const plan = planSend(file, body, T0);
    keepFileSend(s, 'loc', file);
    return plan;
  };

  it('it is kept on the device, not in the tab, and written before the request goes', () => {
    expect(src('./import-once.ts')).toContain('window.localStorage');
    expect(src('./import-once.ts')).not.toContain('window.sessionStorage');
    const screen = src('./ImportProductReview.tsx');
    expect(screen.slice(screen.indexOf('const plan = planSend('), screen.indexOf('await api.importProducts('))).toContain('onSentChange?.();');
  });

  /* Code review 2026-12-29 (HIGH) — the print was of the ITEMS: saved, the new product of the file is a correction, and the file was not known. */
  const FILE = [['Football', '240', '4', ''], ['Hockey Stick', '899', '6', '']];
  const map = suggest(PLAIN);
  const football = product({ id: 'f', name: 'Football', stock: 10 });
  const stick = product({ id: 's', name: 'Hockey Stick', stock: 6, priceMinor: '89900' });
  const items = (rows: string[][], shelfNow: Product[]) => JSON.stringify({ branchId: 'loc', items: toItems(buildDrafts(rows, map, shelfNow), true) });
  const idOf = (rows: string[][]) => bodyPrint(JSON.stringify(['loc', PLAIN, rows]));
  const open = (s: ReturnType<typeof store>, rows: string[][], file = newFileSend()) => {
    openFileSend(file, s, 'loc', idOf(rows), null, T0 + 1_000);
    return file;
  };
  const savedAndClosed = () => {
    const s = store();
    const file = newFileSend();
    const plan = planSend(file, items(FILE, [football]), T0, idOf(FILE)) as { send: true; key: string };
    keepFileSend(s, 'loc', file);
    savedNotSeen(file, items(FILE, [football]), idOf(FILE));
    keepFileSend(s, 'loc', file);
    return { s, key: plan.key };
  };

  it('saved, the tab closed on "Import finished": the same file is known, though its new product is on the shelf now', () => {
    const { s, key } = savedAndClosed();
    const now = items(FILE, [{ ...football, stock: 14 }, stick]);
    expect(now).not.toBe(items(FILE, [football]));
    const next = open(s, FILE);
    expect(sentBefore(next, idOf(FILE))).toBe(true);
    expect(planSend(next, now, T0 + 1_000, idOf(FILE))).toEqual({ send: true, key, changed: true });
    // "Leave counts as they are" is the same file too.
    expect(planSend(open(s, FILE), `${now} left`, T0 + 1_000, idOf(FILE))).toEqual({ send: true, key, changed: true });
  });

  it('a file with other rows is a new import, and what was kept of the first one stays', () => {
    const { s, key } = savedAndClosed();
    const OTHER = [FILE[0]!, ['Hockey Stick', '899', '7', '']];
    const next = open(s, OTHER);
    expect(next.key).toBeNull();
    const plan = planSend(next, items(OTHER, [football]), T0 + 1_000, idOf(OTHER)) as { send: true; key: string };
    expect(plan.send).toBe(true);
    expect(plan.key).not.toBe(key);
    keepFileSend(s, 'loc', next);
    expect(open(s, FILE).key).toBe(key);
  });

  it('the dialog prints the file’s own headings and rows, not the matched cells, and the review sends and asks by that print', () => {
    expect(src('./ImportProducts.tsx')).toMatch(/const id = bodyPrint\(JSON\.stringify\(\[branchId, headers, rows\]\)\);\s*setFileId\(id\);\s*openFileSend\(sent\.current, deviceStorage\(\), branchId, id, who\);/);
    expect(src('./ImportProductReview.tsx')).toContain('planSend(slot, bodyOf(items), Date.now(), fileId)');
    expect(src('./ImportProductReview.tsx')).toContain('savedNotSeen(slot, bodyOf(items), fileId)');
  });

  it.each([401, 403, 408, 413, 429])('the answer was lost, then %i: the id stays, in memory and on the device', (status) => {
    const s = store();
    const file = newFileSend();
    const first = send(s, file);
    afterSend(file, sendOutcome(new TypeError('Failed to fetch')));
    planSend(file, 'rows', T0 + 1);
    afterSend(file, sendOutcome(new ApiError(status, 'x', 'x')));
    keepFileSend(s, 'loc', file);
    expect(planSend(file, 'rows', T0 + 2)).toEqual(first);
    expect(planSend(readFileSend(s, 'loc', T0 + 2), 'rows', T0 + 2)).toEqual(first);
    // Nothing was sent before it: it wrote nothing, and the next Import is a new one.
    const fresh = newFileSend();
    planSend(fresh, 'rows', T0);
    afterSend(fresh, sendOutcome(new ApiError(status, 'x', 'x')));
    expect(fresh).toEqual(newFileSend());
  });

  it('"already saved", and the shelf could not be read: the id stays "not sure" until it is, in memory and on the device', () => {
    const { s, key } = savedAndClosed();
    const now = items(FILE, [{ ...football, stock: 14 }, stick]);
    const file = open(s, FILE);
    planSend(file, now, T0 + 1_000, idOf(FILE));
    afterSend(file, sendOutcome(new ApiError(409, 'x', 'x', undefined, undefined, { code: 'already_saved' })));
    keepFileSend(s, 'loc', file);
    expect(file).toMatchObject({ key, unsure: true, saving: false });
    expect(planSend(open(s, FILE), now, T0 + 1_000, idOf(FILE))).toEqual({ send: true, key, changed: true });
    // Read, and told: it is over.
    afterSend(file, 'refused');
    keepFileSend(s, 'loc', file);
    expect(s.kept.size).toBe(0);
  });

  it('"the counts in the file will not be added" goes when the other choice is made', () => {
    const screen = src('./ImportProductReview.tsx');
    expect(screen).toContain("if (on !== addStock && (error === t('importMaySaved') || error === t('importWasSaved'))) say(null);");
    expect(screen.match(/onClick=\{\(\) => chooseStock\((true|false)\)\}/g)).toHaveLength(2);
  });

  /* Security review 2026-12-29 — what is kept is one person's, and it does not lie on the device for ever. */
  const device = () =>
    Object.create({
      getItem(this: Record<string, string>, k: string) { return this[k] ?? null; },
      setItem(this: Record<string, string>, k: string, v: string) { this[k] = v; },
      removeItem(this: Record<string, string>, k: string) { delete this[k]; },
    }) as Record<string, string> & Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  const keep = (s: ReturnType<typeof device>, branch: string, who: string | null, at = T0) => {
    const file = newFileSend();
    planSend(file, 'rows', at);
    keepFileSend(s, branch, file, who);
    return file.key;
  };

  it('an entry of another person is not read, and is removed; the same person finds theirs', () => {
    const s = device();
    const key = keep(s, 'loc', 'user-1');
    expect(readFileSend(s, 'loc', T0 + 1, bodyPrint('rows'), 'user-1').key).toBe(key);
    // A page that could not learn who is signed in: neither read nor removed.
    expect(readFileSend(s, 'loc', T0 + 1, bodyPrint('rows'), null).key).toBeNull();
    expect(readFileSend(s, 'loc', T0 + 1, bodyPrint('rows'), 'user-1').key).toBe(key);
    expect(readFileSend(s, 'loc', T0 + 1, bodyPrint('rows'), 'user-2').key).toBeNull();
    expect(Object.keys(s)).toEqual([]);
  });

  it('entries over 10 minutes old go when the list is read, of any branch', () => {
    const s = device();
    keep(s, 'old-branch', 'user-1');
    const young = keep(s, 'young-branch', 'user-1', T0 + 5 * 60_000);
    s['growza.other'] = 'stays';
    expect(readFileSend(s, 'loc', T0 + 10 * 60_000, undefined, 'user-1')).toEqual(newFileSend());
    expect(Object.keys(s).sort()).toEqual(['growza.importSent.young-branch', 'growza.other']);
    expect(readFileSend(s, 'young-branch', T0 + 10 * 60_000, undefined, 'user-1').key).toBe(young);
  });

  it('the dialog keeps and reads by the id of the person signed in, which comes with the session', () => {
    expect(src('./ImportProducts.tsx')).toContain('const who = session?.userId ?? null;');
    expect(src('../layout.tsx')).toContain('userId: memberUserId,');
  });

  it('a row that is refused still ends it: the API looked, and wrote nothing', () => {
    const file = newFileSend();
    planSend(file, 'rows', T0);
    afterSend(file, 'noAnswer');
    afterSend(file, sendOutcome(new ApiError(400, 'x', 'x')));
    expect(file).toEqual(newFileSend());
  });

  it('"Import finished" closed: the id goes, and the same file is a new import again', () => {
    const s = store();
    const file = newFileSend();
    const first = send(s, file);
    savedNotSeen(file, 'rows');
    afterSend(file, 'saved');
    keepFileSend(s, 'loc', file);
    expect(s.kept.size).toBe(0);
    expect(planSend(readFileSend(s, 'loc', T0 + 1), 'rows', T0 + 1)).not.toEqual(first);
    expect(src('./ImportProducts.tsx')).toMatch(/if \(step !== 'done'\) return;\s*const file = sent\.current;\s*return \(\) => \{\s*afterSend\(file, 'saved'\);\s*keepFileSend\(deviceStorage\(\), branchId, file, who\);/);
  });

  it('two tabs: one takes away its own id only', () => {
    const s = store();
    const [a, b] = [newFileSend(), newFileSend()];
    send(s, b, 'b');
    send(s, a, 'a');
    afterSend(b, 'refused');
    keepFileSend(s, 'loc', b);
    expect(readFileSend(s, 'loc', T0 + 1).key).toBe(a.key);
  });

  it('two tabs: one that only read an id neither takes it away nor writes over it', () => {
    const s = store();
    const running = newFileSend();
    send(s, running, 'a');
    const reader = readFileSend(s, 'loc', T0 + 1);
    expect(reader.key).toBe(running.key);
    afterSend(reader, 'refused');
    keepFileSend(s, 'loc', reader);
    expect(readFileSend(s, 'loc', T0 + 1).key).toBe(running.key);
    // Another file in that tab: told once that the first may be saved, then sent under its own id. Both are kept.
    const other = readFileSend(s, 'loc', T0 + 1);
    expect(planSend(other, 'b', T0 + 1)).toEqual({ send: false });
    setAside(other);
    keepFileSend(s, 'loc', other);
    planSend(other, 'b', T0 + 1);
    keepFileSend(s, 'loc', other);
    expect(readFileSend(s, 'loc', T0 + 2, bodyPrint('a')).key).toBe(running.key);
    expect(readFileSend(s, 'loc', T0 + 2, bodyPrint('b')).key).toBe(other.key);
    // Each has its own time.
    expect(readFileSend(s, 'loc', T0 + 10 * 60_000, bodyPrint('a')).key).toBe(other.key);
  });
});

describe('4 — the words of the review and of "Import finished"', () => {
  const named = (inFile: string, onShelf: string) => reviewProblems(buildDrafts([[inFile, '250', '2', '111']], suggest(PLAIN), [product({ name: onShelf, barcode: '111' })]), [product({ name: onShelf, barcode: '111' })], true);

  it('(a) only spaces, dashes, dots and capitals may differ: "+", brackets and other marks are part of a name', () => {
    for (const [a, b] of [['Vitamin C', 'Vitamin C+'], ['Vitamin C+', 'Vitamin C'], ['Pen Blue', 'Pen (Blue)'], ['Half & Half', 'Half Half'], ['Oil 50%', 'Oil 50'], ['Size 1/2 Nut', 'Size 1 2 Nut']] as const) expect(named(a, b), `${a} / ${b}`).toEqual(['codeOnOther']);
    for (const [a, b] of [['VITAMIN-C+', 'Vitamin C+'], ['pen  (blue)', 'Pen (Blue)'], ['Dr. Oil', 'dr oil'], ['T\u2013Shirt', 'T-Shirt'], ['Horlicks\u200b', 'Horlicks']] as const) expect(named(a, b), `${a} / ${b}`).toEqual([null]);
  });

  it('(a) a name of 4,000 words is another name, and is said to be one at once', () => {
    const long = Array.from({ length: 4_000 }, (_, i) => `word${i}`).join(' ');
    const at = performance.now();
    expect(named(long, 'Horlicks')).toEqual(['codeOnOther']);
    expect(performance.now() - at).toBeLessThan(250);
    // 120 letters is a name still.
    expect(named('a b '.repeat(30).trim(), 'ab'.repeat(30))).toEqual([null]);
  });

  const horlicks = product({ barcode: '111', hasExpiry: true });
  it('(b) a wrong barcode of a product that keeps dates, with no date: the name is asked first, then the date', () => {
    const rows = buildDrafts([['Boost', '250', '2', '111']], suggest(PLAIN), [horlicks]);
    expect(reviewProblems(rows, [horlicks], true)).toEqual(['codeOnOther']);
    expect(reviewProblems([{ ...rows[0]!, sameAs: 'p1' }], [horlicks], true)).toEqual(['expiryNeeded']);
  });

  it('(b) and what a waiting row says is not held against the product\u2019s own row', () => {
    const heads = ['Product name', 'Size', 'Price', 'Barcode', 'Brand'];
    const rows = buildDrafts([['Adidas Runner', '9', '250', '8900000000901', 'Adidas'], ['Puma Cleats', '10', '250', '8900000001007', 'Puma']], suggest(heads), shelf, sizes);
    expect(reviewProblems(rows, shelf, options)).toEqual(['codeOnOther', null]);
  });

  it('(b) nor does it choose the cell that is marked on a later row', () => {
    const heads = ['Product name', 'Size', 'Price', 'Barcode', 'Brand', 'HSN'];
    const rows = buildDrafts(
      [['Adidas Runner', '9', '250', '8900000000901', 'Adidas', '6402'], ['Puma Cleats', '10', '250', '', 'Puma', '6402'], ['Puma Cleats', '11', '250', '', 'Puma', '6403']],
      suggest(heads), shelf, sizes,
    );
    expect(reviewProblems(rows, shelf, options)[0]).toBe('codeOnOther');
    expect(differingCell(rows, 2)).toBe('hsn');
  });

  it('a name typed again takes back "Update Horlicks", which was said of the name before it', () => {
    expect(src('./ImportProductReview.tsx')).toContain("if ('name' in patch) next.sameAs = undefined;");
    const rows = buildDrafts([['Boost', '250', '2', '111']], suggest(PLAIN), [product({ barcode: '111' })]).map((d) => ({ ...d, sameAs: 'p1' }));
    expect(reviewProblems(rows, [product({ barcode: '111' })], true)).toEqual([null]);
    expect(reviewProblems(rows.map((d) => ({ ...d, name: 'Bournvita', sameAs: undefined })), [product({ barcode: '111' })], true)).toEqual(['codeOnOther']);
  });

  it('(c) a row that was said to be Horlicks and changes nothing says only that', () => {
    const rows = buildDrafts([['Boost', '240', '', '111']], suggest(PLAIN), [horlicks]).map((d) => ({ ...d, sameAs: 'p1' }));
    const html = review(rows, [horlicks]);
    expect(html).toContain('nothing changes');
    expect(html).not.toContain('Updates Horlicks');
    expect(review(rows.map((d) => ({ ...d, price: '250' })), [horlicks])).toContain('Updates Horlicks');
  });

  const plain = product({ barcode: '111' });
  const five = buildDrafts([['Horlicks', '250', '5', '111']], suggest(PLAIN), [plain]);
  it('(d) a file that was sent before promises no "15 → 20", in both languages', () => {
    const sent = newFileSend();
    planSend(sent, JSON.stringify({ branchId: 'loc', items: toItems(five, true) }));
    expect(review(five, [plain], { addStock: true, sent })).toContain('+5 to stock · 15 on your shelf now → 20');
    sent.unsure = true;
    const html = review(five, [plain], { addStock: true, sent });
    expect(html).toContain('This file was sent a few minutes ago. If it was saved then, nothing in it is saved or added a second time.');
    expect(html).toContain('15 on your shelf now');
    for (const not of ['→ 20', '+5 to stock', 'more in stock', 'will be updated']) expect(html).not.toContain(not);
    const hindi = review(five, [plain], { addStock: true, sent }, 'hi');
    expect(hindi).toContain(hi.products.import.sentBefore);
    // Another choice is another request: the review says what it will do.
    expect(review(five, [plain], { addStock: false, sent })).toContain('will be updated');
  });

  it('(d) "Import finished" of a file that was saved before says that nothing was added now', () => {
    const result: ProductImportResult = { created: 0, updated: 1, stockAdded: 1, unitsAdded: 5, categoriesCreated: 0, categoryNames: [] };
    const done = (r: ProductImportResult, locale: 'en' | 'hi' = 'en') => inIntl(createElement(ImportProductDone, { result: r, drafts: five, addStock: true, headers: PLAIN, map: suggest(PLAIN), onClose: () => {} }), locale);
    expect(done(result)).not.toContain('already saved');
    const again = done({ ...result, savedBefore: true });
    expect(again).toContain('This file was already saved the first time you sent it. Nothing was added again now. The first time, it did this:');
    expect(again).toContain('To add the same counts once more, import the file again after 10 minutes.');
    expect(done({ ...result, savedBefore: true }, 'hi')).toContain(hi.products.import.doneSavedBefore);
    for (const k of ['sentBefore', 'haveItSent', 'haveItSentUncounted', 'doneSavedBefore', 'doneFirstTime', 'doneOnceMore'] as const) expect(hi.products.import[k].replace('{price}', '')).not.toMatch(/[A-Za-z]{2,}/);
  });

  it('(e) a row that waits for an answer is not in the summary, and its pieces are not in "more in stock"', () => {
    const bat = product({ id: 'bat', name: 'Bat', barcode: '222' });
    const rows = buildDrafts([['Boost', '250', '14', '111'], ['Bat', '250', '5', '222']], suggest(PLAIN), [plain, bat]);
    const problems = reviewProblems(rows, [plain, bat], true);
    expect(countDrafts(rows, problems, [], true)).toMatchObject({ create: 0, update: 1, fix: 1 });
    expect(stockToAdd(answeredRows(rows))).toEqual({ count: 1, units: 5 });
    const html = review(rows, [plain, bat], { addStock: true });
    expect(html).toContain('1 already on your shelf, will be updated');
    expect(html).toContain('1 product gets 5 more in stock');
    expect(html).not.toContain('19 more');
    // Only waiting rows: no "none already on your shelf" beside "This barcode is on Horlicks", and the button still leads to the row.
    const only = review([rows[0]!], [plain, bat], { addStock: true });
    expect(only).not.toContain('already on your shelf');
    expect(only).not.toContain('No stock to add');
    expect(only).toMatch(/<button type="button" class="btn">Fix 1 row first<\/button>/);
  });
});
