import { isTooFarDate, MAX_BATCH_NO, parsePackDate } from '@growza-app/shared';
import type { ProductImportResult, Product, ProductImportItem, ProductImportSize, ShelfSize } from '../lib/api-types';
import { csvCell } from '../lib/csv';
import { belowCost } from './below-cost';

/**
 * Owner, 2026-10-18 — a shelf loaded from a spreadsheet.
 *
 * Pure, because what goes wrong with a file of three hundred products is a column read as the wrong thing, a code
 * Excel has quietly turned into a number, or two rows that are one product — and every one of those is cheap to pin
 * here and expensive to find after the import. The API checks the same rules again; this is where the owner can fix
 * the row, with the file still open.
 */

export type Field = 'name' | 'brand' | 'size' | 'colour' | 'price' | 'stock' | 'barcode' | 'sku' | 'category' | 'supplier' | 'gst' | 'hsn' | 'cost' | 'lowStock' | 'expiry' | 'batch';

/** `field → column index` in the owner's file; -1 is "not in the file". */
export type ColumnMap = Record<Field, number>;

/**
 * The version of the column matcher: the number of the newest list in `ADDED_HINTS`. It is sent with every match a
 * business keeps ("Remember these columns") and comes back with it — see `matchHeaders` for what it decides.
 */
export const MATCHER_VERSION = 1;

/**
 * The header words added at each version of the matcher, by field. Everything in `FIELDS` that is not in here is
 * version 0: what the importer read before 2026-12-29.
 *
 * Version 1 (retail QA 2026-12-29) — the app's OWN words for a field, in both languages. "Bought for" is what every
 * product screen calls the cost, and a file headed with it came in with no cost at all ("Not used: Bought for"). A
 * test reads the labels out of `messages` and holds them to the hints, so a label that is renamed is a hint that is added.
 *
 * ADDING A HINT LATER: do not put it in a list that is already here, and not straight into `FIELDS`. Add a list under
 * the NEXT number and raise `MATCHER_VERSION` to it (a test holds the two together). `FIELDS` takes it from here. A
 * match a business kept at an older version is then judged against the hints of ITS version — every list above it
 * counts as "not known then" (`knownAt`) — so its unread columns are offered the new words once, and a match kept at
 * the new version is used as it is.
 *
 * Not here, each for a reason: "bought" alone and "bought at" ("Bought from" is who, "Bought at" is where or when);
 * "रेट" and "भाव" alone (a tax rate, a wholesale rate); "टैक्स" for GST ("टैक्स सहित दाम" is a price).
 */
export const ADDED_HINTS: Readonly<Record<number, Partial<Record<Field, readonly string[]>>>> = {
  1: {
    price: ['क़ीमत'],
    stock: ['on the shelf', 'on shelf', 'गिनती', 'शेल्फ़ पर', 'शेल्फ पर'],
    // "Landing price" is the cost, not the price.
    cost: ['bought for', 'costs to make', 'buy price', 'buy rate', 'landing', 'landed', 'ख़रीद', 'खरीदी', 'बनाने का खर्च'],
    lowStock: ['warn me at', 'warn', 'कम स्टॉक', 'चेतावनी'],
  },
};

/** The hints of a field that were added AFTER `version` (0: every one in `ADDED_HINTS`). */
const addedAfter = (field: Field, version: number): string[] =>
  Object.entries(ADDED_HINTS).flatMap(([at, byField]) => (Number(at) > version ? (byField[field] ?? []) : []));

/**
 * In the order the owner is asked about them. `hints` are header words to recognise, whole words, lower case: English
 * as the files usually are, the words Tally, Marg, Busy and Vyapar exports use, and Hindi (Jira GRW-770).
 */
export const FIELDS: { key: Field; required: boolean; hints: string[] }[] = [
  { key: 'name', required: true, hints: ['product name', 'product', 'dish name', 'dish', 'menu item', 'name', 'item name', 'item', 'description', 'title', 'particulars', 'नाम', 'वस्तु', 'उत्पाद', 'सामान'] },
  // Jira GRW-770 — who makes it, as a column of its own rather than inside the name.
  { key: 'brand', required: false, hints: ['brand', 'company', 'make', 'manufacturer', 'mfr', 'ब्रांड', 'कंपनी'] },
  // Retail hardening 2026-11-28 — a delivery of a product with sizes says which size each row is ("32", "32 / White").
  { key: 'size', required: false, hints: ['size', 'variant', 'साइज़', 'साइज', 'आकार'] },
  // Jira GRW-770 — a product's second option.
  { key: 'colour', required: false, hints: ['colour', 'color', 'shade', 'रंग'] },
  { key: 'price', required: true, hints: ['mrp', 'selling price', 'selling', 'sale price', 'price', 'rate', 'amount', 'sp', 'कीमत', 'मूल्य', 'दाम', 'एमआरपी', ...addedAfter('price', 0)] },
  { key: 'stock', required: false, hints: ['stock', 'qty', 'quantity', 'opening', 'on hand', 'units', 'count', 'closing stock', 'मात्रा', 'स्टॉक', ...addedAfter('stock', 0)] },
  { key: 'barcode', required: false, hints: ['barcode', 'bar code', 'ean', 'upc', 'gtin', 'बारकोड'] },
  { key: 'sku', required: false, hints: ['sku', 'item code', 'product code', 'article code', 'article no'] },
  { key: 'category', required: false, hints: ['category', 'group', 'type', 'department', 'section', 'श्रेणी', 'कैटेगरी'] },
  // Jira GRW-775 FR-04 — who the product usually comes from, by name. The headers billing software writes ("Party Name", "Vendor").
  { key: 'supplier', required: false, hints: ['supplier', 'vendor', 'party', 'distributor', 'wholesaler', 'सप्लायर', 'विक्रेता'] },
  { key: 'gst', required: false, hints: ['gst', 'igst', 'tax rate', 'tax', 'vat', 'जीएसटी'] },
  { key: 'hsn', required: false, hints: ['hsn', 'sac'] },
  { key: 'cost', required: false, hints: ['cost price', 'cost', 'purchase', 'purch', 'purchase rate', 'buying', 'cp', 'लागत', 'खरीद', ...addedAfter('cost', 0)] },
  { key: 'lowStock', required: false, hints: ['low stock', 'reorder', 'min stock', 'minimum', 'threshold', 'alert', ...addedAfter('lowStock', 0)] },
  // Jira GRW-783 FR-04 — the date on the pack and the batch number of the stock a row adds, for a product kept by date.
  { key: 'expiry', required: false, hints: ['expiry', 'expiry date', 'exp', 'exp date', 'expires', 'expires on', 'best before', 'use by', 'एक्सपायरी', 'समाप्ति'] },
  { key: 'batch', required: false, hints: ['batch', 'batch no', 'batch number', 'lot', 'lot no', 'बैच'] },
];

/**
 * Which field claims a column first. A column is claimed once, so the narrow ones go before the wide ones: "Cost
 * Price" is the cost before it is the price, "Item Code" the SKU before "item" makes it the name, and "Low stock"
 * the alert line before "stock" makes it the count.
 */
// Jira GRW-775 — Supplier before Name: "Supplier name" and "Party name" are the supplier, not the product.
// Jira GRW-783 — Expiry and Batch early: "Batch no" is the batch before "no" could be anything else, "Exp date" never a price.
const CLAIM_ORDER: Field[] = ['barcode', 'hsn', 'sku', 'gst', 'expiry', 'batch', 'lowStock', 'stock', 'cost', 'price', 'size', 'colour', 'brand', 'supplier', 'name', 'category'];

// Letters of any script, their vowel signs and digits: a Hindi header ("कीमत") is words too, not punctuation. So "Bought
// for (₹)", "BOUGHT  FOR" and "bought-for" are all the words "bought for". NFC, because a spreadsheet may write ख़ as one
// letter and this file writes it as ख and a dot: the same word, two spellings in bytes.
const plainWords = (header: string) => header.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
const words = (header: string) => plainWords(header.normalize('NFC'));
const hasHint = (header: string, hint: string) => new RegExp(`(^| )${hint.normalize('NFC')}( |$)`).test(words(header));
/** As a header was matched BEFORE 2026-12-29 (version 0) — no NFC: a one-letter ज़ was not the hint's ज and a dot. Only `knownAt` asks it. */
const hadHint = (header: string, hint: string) => new RegExp(`(^| )${hint}( |$)`).test(plainWords(header));

/**
 * Jira GRW-770 — a match the business remembered (`header → field`, from the API) as a map for these headers. A header
 * the file no longer has, or a field that is gone, is left out; one field is read from one column only.
 */
export function fromRemembered(headers: readonly string[], remembered: Readonly<Record<string, string>>): ColumnMap {
  const out = {} as ColumnMap;
  for (const f of FIELDS) out[f.key] = -1;
  headers.forEach((h, i) => {
    const field = remembered[h] as Field | undefined;
    if (field && FIELDS.some((f) => f.key === field) && out[field] < 0) out[field] = i;
  });
  return out;
}

/**
 * Jira GRW-770 — the map as `header → field`, for the API to remember. Columns not used are left out.
 *
 * `hidden` (`hiddenColumns`) are the columns this person was not shown: the match is kept for the whole business, so
 * they are kept with it, unless this person gave the column to another field.
 */
export function toRemembered(headers: readonly string[], map: ColumnMap, hidden: Partial<ColumnMap> = {}): Record<string, Field> {
  const out: Record<string, Field> = {};
  for (const f of FIELDS) {
    const kept = hidden[f.key] ?? -1;
    const column = map[f.key] >= 0 ? map[f.key] : kept >= 0 && fieldAt(map, kept) === null ? kept : -1;
    const header = column >= 0 ? headers[column]?.trim() : '';
    if (header) out[header] = f.key;
  }
  return out;
}

/** Best-guess mapping so a conventionally named sheet needs no work at all. */
export function suggest(headers: string[]): ColumnMap {
  return claim(headers, reads);
}

type FieldDef = (typeof FIELDS)[number];

/** Whether the importer reads this header as this field today. */
const reads = (field: FieldDef, header: string): boolean => field.hints.some((hint) => hasHint(header, hint));

/** Each field, narrow ones first, takes the first column no field has yet that it `takes`. */
function claim(headers: readonly string[], takes: (field: FieldDef, header: string) => boolean): ColumnMap {
  const used = new Set<number>();
  const out = {} as ColumnMap;
  for (const key of FIELDS.map((f) => f.key)) out[key] = -1;
  for (const key of CLAIM_ORDER) {
    const field = FIELDS.find((f) => f.key === key)!;
    const i = headers.findIndex((h, idx) => !used.has(idx) && takes(field, h));
    out[key] = i;
    if (i >= 0) used.add(i);
  }
  return out;
}

/**
 * Whether the matcher of `version` could read this header as this field: one of the hints the field had THEN is in it.
 * Version 0 matched without NFC (`hadHint`); every version after it matches as today.
 */
function knownAt(version: number, field: FieldDef, header: string): boolean {
  const later = addedAfter(field.key, version);
  return field.hints.some((hint) => !later.includes(hint) && (version < 1 ? hadHint(header, hint) : hasHint(header, hint)));
}

/**
 * Retail QA 2026-12-29 — the match for a file, from what the business kept for these very headers (or null) and the
 * guess. A kept match holds only the columns that were read, so a header the importer did not know the first time
 * ("Bought for") stayed out of every later file, however well it is known now. Two rules, by who kept the match:
 *
 * 1. Kept by THIS matcher or a newer one (`matcher >= MATCHER_VERSION`): used exactly as it is. The owner saw every
 *    column this matcher can read and chose; a column they set to "Skip this column" stays skipped, "Bought for" too
 *    (code review 2026-12-29, third pass).
 * 2. Kept by an OLDER matcher, or with no version (a match from before 2026-12-29, an API that does not say): used as
 *    it is, and then a field with no column may take an unread column — but only when the matcher that kept it could
 *    NOT have read that header as THAT field (`knownAt`). What it could read and the kept match leaves out, the owner
 *    took out: a Size column where sizes are off, a "Purchase value" that is a total and not a cost. Reading those
 *    again on every later file wrote what they had refused. What it could not read as that field was never refused:
 *    "Bought for", "कम स्टॉक की चेतावनी" beside "स्टॉक", "Buy price" beside "MRP". The screen keeps the match again
 *    with this version (`MATCHER_VERSION`), so this fill happens once.
 *
 * A kept column never gets a second field and a kept field never a second column. `without` are the fields this person
 * may not fill (a Supplier column, for one who cannot open the supplier list): taken out of the kept match and of the
 * guess alike, BEFORE the two are compared. `remembered` is true only when the kept match is used unchanged: the
 * screen then says "Matched the way you did it last time", and that must be true.
 */
export function matchHeaders(
  headers: string[],
  kept: Readonly<Record<string, string>> | null,
  { without = [], matcher = null }: { without?: readonly Field[]; matcher?: number | null } = {},
): { map: ColumnMap; remembered: boolean } {
  const allowed = (m: ColumnMap): ColumnMap => ({ ...m, ...Object.fromEntries(without.map((f) => [f, -1])) });
  const fromKept = kept ? fromRemembered(headers, kept) : null;
  if (!fromKept || !matchedAll(fromKept)) return { map: allowed(suggest(headers)), remembered: false };
  const asKept = allowed(fromKept);
  const keptAt = typeof matcher === 'number' && Number.isInteger(matcher) && matcher > 0 ? matcher : 0;
  if (keptAt >= MATCHER_VERSION) return { map: asKept, remembered: true };
  // Asked only about the columns the kept match does not read, and only for the fields it has no column for.
  const unread = headers.map((h, i) => (fieldAt(fromKept, i) === null ? h : ''));
  const fill = claim(unread, (f, h) => fromKept[f.key] < 0 && !without.includes(f.key) && reads(f, h) && !knownAt(keptAt, f, h));
  const map = { ...asKept };
  for (const f of FIELDS) if (fill[f.key] >= 0) map[f.key] = fill[f.key];
  return { map, remembered: FIELDS.every((f) => map[f.key] === asKept[f.key]) };
}

/**
 * Code review 2026-12-29 — the columns `matchHeaders` took out for this person (`without`), as it reads them for one
 * who may fill them. A cashier who cannot open the supplier list imported a file and kept its match without the
 * Supplier column, and the owner's next file came in with no supplier.
 */
export function hiddenColumns(
  headers: string[],
  kept: Readonly<Record<string, string>> | null,
  { without = [], matcher = null }: { without?: readonly Field[]; matcher?: number | null } = {},
): Partial<ColumnMap> {
  const { map } = matchHeaders(headers, kept, { matcher });
  return Object.fromEntries(without.filter((f) => map[f] >= 0).map((f) => [f, map[f]]));
}

/** What a business that keeps no count has no use for (`notOffered`). */
const NO_COUNT_FIELDS = ['stock', 'lowStock', 'barcode', 'sku', 'brand'] as const satisfies readonly Field[];

/**
 * Retail QA 2026-12-29 — the fields a column cannot become here, in ONE list: the match is made without them (`matchHeaders`,
 * `without`) and the columns step does not offer them. Two lists disagreed: a shop with no sizes read "Colour → Colour" on the
 * short list while Change showed "Skip this column" and had no Colour choice.
 *
 * `sizesOn`: products can have sizes here (a colour is a product's second option). `suppliersOn`: this person can open the
 * supplier list a Supplier column fills. `expiryOn`: the business counts its stock and this person may switch "Has an expiry
 * date" on — where not, an Expiry or Batch column is "Not used", and is not said to be read.
 *
 * Code review 2026-12-29, sixth pass —
 * `seesCost` (#1): this person is sent what things cost (`useSeesCost()`, the API's `viewerSeesCost`). Where not, the API drops
 * every `costMinor` they post, so a "Bought for" column is "Not used" for them — not read, not typed in the review, not posted.
 * `counted` (#2): the business keeps a stock count. A kitchen does not, and the columns step had a second list for it. Out for it,
 * here: Stock (the API writes 0 whatever is sent) and Low-stock, Barcode, SKU and Brand (the API keeps them, and no screen of such
 * a business shows or uses them; its product form draws none of the four). HSN stays: the API keeps it and the bill prints it.
 */
export function notOffered({ sizesOn, suppliersOn, expiryOn, counted, seesCost }: { sizesOn: boolean; suppliersOn: boolean; expiryOn: boolean; counted: boolean; seesCost: boolean }): Field[] {
  return [
    ...(counted ? [] : NO_COUNT_FIELDS),
    ...(seesCost ? [] : (['cost'] as const)),
    ...(sizesOn && counted ? [] : (['colour'] as const)),
    ...(suppliersOn && counted ? [] : (['supplier'] as const)),
    ...(expiryOn && counted ? [] : (['expiry', 'batch'] as const)),
  ];
}


/** What column `i` becomes, or null when it is not used. */
export function fieldAt(map: ColumnMap, i: number): Field | null {
  return FIELDS.find((f) => map[f.key] === i)?.key ?? null;
}

/** Column `i` becomes `field` (or nothing, with null); a field that another column held moves, so one field never reads two columns. */
export function withColumnAs(map: ColumnMap, i: number, field: Field | null): ColumnMap {
  const next = { ...map };
  for (const f of FIELDS) if (next[f.key] === i) next[f.key] = -1;
  if (field) next[field] = i;
  return next;
}

export const missingRequired = (map: ColumnMap): Field[] => FIELDS.filter((f) => f.required && map[f.key] < 0).map((f) => f.key);
export const matchedAll = (map: ColumnMap): boolean => missingRequired(map).length === 0;

/* ------------------------------------------------------------------ drafts */

/** Why a row is not going onto the shelf — a key of `products.import.skipped`, said in the owner's language after the import too. */
export type SkipReason = 'negativePrice' | 'negativeStock' | 'negativeCost' | 'negativeLowStock' | 'negativeGst' | 'repeat' | 'owner' | 'problem' | 'withProduct';

/** One row of the file on its way onto the shelf. Every cell is the text the owner can see and fix. */
export interface ProductDraft {
  /** Its number among the file's rows (the header is not one) — what the owner finds in their spreadsheet and what an error names. */
  row: number;
  name: string;
  /** Jira GRW-770 — who makes it; '' for not said. */
  brand: string;
  /** Retail hardening 2026-11-28 — the size this row's units arrived in, for a product with sizes; '' for none. */
  size: string;
  /** Jira GRW-770 — the colour, a product's second option; '' for none. */
  colour: string;
  price: string;
  stock: string;
  barcode: string;
  sku: string;
  category: string;
  /** Jira GRW-775 — the supplier's name as the file writes it; '' for not said. */
  supplier: string;
  /** A percent as typed: "18", "18%". */
  gst: string;
  hsn: string;
  cost: string;
  lowStock: string;
  /** Jira GRW-783 — the date on the pack, as the file writes it ("31/01/2027", "01/27", a spreadsheet's day number); '' for none. */
  expiry: string;
  /** Jira GRW-783 — the batch number on the pack; '' for none. */
  batch: string;
  /** The product already on this branch's shelf that this row is, or null for a new one. */
  existing: Product | null;
  skip: boolean;
  /** Set whenever `skip` is, so the owner is told why the row is not going in. */
  skipReason: SkipReason | null;
  /** Jira GRW-770 — for `skipReason: 'problem'` ("Skip rows with problems"): which problem, said again after the import. */
  skipProblem?: ProductProblem;
  /**
   * Black-box QA 2026-12-29 — the id of the product the person said this row IS ("Update Omtex Wrist Band"), for a row that was
   * matched by its barcode or SKU to a product the file names otherwise. It holds for that product only.
   */
  sameAs?: string;
}

/**
 * A number as typed in a cell: "₹1,250", "Rs. 99" and "Rs.99/-" are 1250 and 99, "12 pcs" is 12, "-3" and "(3)" are
 * negative, and text with no number in it is kept as typed so the row says "must be a number" rather than "needs a
 * price". The minus sign is kept ON PURPOSE: stripping it turned a stock of -3 into 3 and imported it. "99/-" is
 * Indian for "99 only", not negative. A whole number a spreadsheet wrote with a decimal ("12.0") is that number.
 */
export function plainNumber(raw: string): string {
  const t = raw.trim();
  if (!t || /^[-−–—]$/.test(t) || /^n\/?a$/i.test(t)) return '';
  // "Rs." and "INR" are currency, not part of the number: left in, the dot of "Rs.99" made it ".99".
  const bare = t.replace(/\b(?:rs|inr|rupees?)\b\.?/gi, '').replace(/[₹$€£]/g, '');
  const digits = bare.replace(/[^\d.]/g, '');
  if (!/\d/.test(digits)) return t;
  const negative = /^[^\d.]*[-−–]\s*[\d.]/.test(bare) || /^\(.*\d.*\)$/.test(bare.trim());
  return `${negative ? '-' : ''}${digits.replace(/^(\d+)\.0+$/, '$1')}`;
}

/** A percent as typed: "18", "18%", "GST 18 %" are 18; a minus sign and anything with no number in it are left for the problem check to name. */
export const plainPercent = (raw: string): string => plainNumber(raw.replace(/%/g, ''));

/** A code a spreadsheet may have turned into a number with a decimal: "8901234567890.0" is the barcode 8901234567890. */
export const plainCode = (raw: string): string => raw.trim().replace(/^(\d+)\.0+$/, '$1');

/** A rupee amount for a line of text: -₹100, not ₹-100. */
export function rupeeText(amount: string): string {
  const negative = amount.startsWith('-');
  const bare = negative ? amount.slice(1) : amount;
  // QA 2026-12-01 D6 — "₹1,999", as every other screen writes it; text that is not a number is shown as typed.
  const m = /^(\d+)(\.\d+)?$/.exec(bare);
  const shown = m ? `${Number(m[1]).toLocaleString('en-IN')}${m[2] ?? ''}` : bare;
  return `${negative ? '-' : ''}₹${shown}`;
}

const isNegative = (s: string) => /^-\s*\d/.test(s.trim());

export function blankDraft(): ProductDraft {
  return { row: 0, name: '', brand: '', size: '', colour: '', price: '', stock: '', barcode: '', sku: '', category: '', supplier: '', gst: '', hsn: '', cost: '', lowStock: '', expiry: '', batch: '', existing: null, skip: false, skipReason: null };
}

/**
 * The shelf's own lookup: a barcode first (the surest), then a SKU, then the name. Retired products are found by name only — their
 * codes are free. A code is a product's own, or (black-box QA 2026-12-29) that of one of its sizes: see `productOfSize`.
 */
export function matchExisting(
  d: Pick<ProductDraft, 'name' | 'barcode' | 'sku'> & Partial<Pick<ProductDraft, 'size' | 'colour'>>,
  shelf: readonly Product[],
  sizes: readonly ShelfSize[] = [],
): Product | null {
  for (const field of ['barcode', 'sku'] as const) {
    const code = d[field].trim().toLowerCase();
    if (!code) continue;
    const hit = shelf.find((p) => p.active && p[field]?.toLowerCase() === code) ?? productOfSize(d, field, code, shelf, sizes);
    if (hit) return hit;
  }
  const name = d.name.trim().toLowerCase();
  return name ? (shelf.find((p) => p.name.trim().toLowerCase() === name) ?? null) : null;
}

/**
 * Black-box QA 2026-12-29 — the product one of whose SIZES holds a row's code. "Puma Cleats 9", size 9, with the barcode of that very
 * size was a new product, refused for its barcode. The row is that product's when it names the size that holds the code (another
 * name is then asked about, as for a product without sizes), or when its name is the product's by the same rule (`sameName`): the
 * code is then on another of its sizes, and the review says which.
 */
function productOfSize(
  d: Pick<ProductDraft, 'name'> & Partial<Pick<ProductDraft, 'size' | 'colour'>>,
  field: 'barcode' | 'sku',
  code: string,
  shelf: readonly Product[],
  sizes: readonly ShelfSize[],
): Product | null {
  const [size, colour] = [d.size ?? '', d.colour ?? ''];
  if (!isSizeRow({ size, colour })) return null;
  for (const v of sizeIndex(sizes).byCode[field].get(code) ?? []) {
    const existing = shelf.find((p) => p.active && p.id === v.productId);
    if (!existing) continue;
    const row: ProductDraft = { ...blankDraft(), size, colour, existing };
    splitSizeAndColour(row);
    const o = existingSizeOptions(row);
    if (optionsKey(existing.id, o.option1, o.option2) === optionsKey(existing.id, v.option1, v.option2)) return existing;
    if (d.name.trim() !== '' && sameName(d.name, existing.name, row)) return existing;
  }
  return null;
}

/**
 * A name's words, in any script, each letter written one way (Unicode NFC). Black-box QA 2026-12-29 — only spaces, dashes and dots
 * part them (and marks nobody can see are left out): "+" and brackets are part of the name, so "Vitamin C" is not "Vitamin C+", and
 * "Pen Blue" is not "Pen (Blue)".
 */
const nameWords = (s: string): string[] => s.normalize('NFC').replace(/\p{Cf}/gu, '').toLowerCase().split(/[\s\p{Pd}\u2212.]+/u).filter(Boolean);

/** One more word on the string. Two numbers that meet keep a mark between them: "1.5" is not "15". */
const joined = (said: string, w: string): string => said + (/\p{N}$/u.test(said) && /^\p{N}/u.test(w) ? '.' : '') + w;
const oneWord = (words: readonly string[]): string => words.reduce(joined, '');

/** The longest name the API takes (`ProductBody`). */
const NAME_MAX = 120;

/** `long` begins with all of `short` at the end of a word (spaces and marks aside); what follows it, or null. */
const tailAfter = (long: readonly string[], short: string): string[] | null => {
  let said = '';
  const at = long.findIndex((w) => (said = joined(said, w)) === short);
  return at < 0 ? null : long.slice(at + 1);
};

/**
 * Code review 2026-12-29, twelfth pass — one name or another? "Amul Butter 500 g" and "Amul Butter 500g", "T-Shirt" and "T
 * Shirt" are ONE product with one barcode; each was asked about, one row at a time. Names are compared without their spaces, dashes,
 * dots and capitals, and only what the row's own Size and Colour cells say may follow one of them. "Pepsi 2 L" with Pepsi's barcode is
 * asked about: a wrong barcode is most likely between two neighbours of one sheet.
 */
function sameName(a: string, b: string, d: Pick<ProductDraft, 'size' | 'colour'>): boolean {
  // Security review 2026-12-29 — a cell of 4,000 words froze the tab. No product has a name that long: it is another name.
  if (a.trim().length > NAME_MAX || b.trim().length > NAME_MAX) return false;
  const [wa, wb] = [nameWords(a), nameWords(b)];
  const [ja, jb] = [oneWord(wa), oneWord(wb)];
  // A name of dashes and dots only ("—") is compared as it is written.
  if (ja === '' || jb === '') return a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase();
  if (ja === jb) return true;
  const tail = ja.length > jb.length ? tailAfter(wa, jb) : tailAfter(wb, ja);
  const own = new Set([...nameWords(d.size), ...nameWords(d.colour)]);
  return tail !== null && tail.every((w) => own.has(w));
}

/** A row that was matched to a product by its barcode or SKU, and that the file names otherwise. */
const namedOtherwise = (d: Pick<ProductDraft, 'name' | 'existing' | 'size' | 'colour'>): boolean =>
  !!d.existing && d.name.trim() !== '' && !sameName(d.name, d.existing.name, d);

/**
 * A row that waits for the person's answer: another name than the product whose code it carries, and not (yet) said to be that
 * product. Until then it is no row of that product: nothing is counted of it, and nothing it says is held against the others.
 */
const asksName = (d: ProductDraft): boolean => !d.skip && namedOtherwise(d) && d.sameAs !== d.existing!.id;

/** Black-box QA 2026-12-29 — the rows the review may speak for: not the ones that wait for an answer about their name. */
export const answeredRows = (drafts: readonly ProductDraft[]): ProductDraft[] => drafts.filter((d) => !asksName(d));

/** "Update all N": every row that is asked about only for its name becomes a correction of the product whose code it carries. */
export function updateNamedRows(drafts: readonly ProductDraft[], problems: readonly (ProductProblem | null)[]): ProductDraft[] {
  return drafts.map((d, i) => (problems[i] === 'codeOnOther' && d.existing && !d.skip ? { ...d, sameAs: d.existing.id } : d));
}

/**
 * Black-box QA 2026-12-29 — whose barcode (or SKU) a row carries, so the review can NAME it. "Vector X Ankle Support" came with
 * the barcode of Omtex Wrist Band: the row was read as Omtex (a barcode is the surest match), the review said "On your shelf at
 * ₹150 — will be updated", and Omtex became ₹420 with Vector X nowhere.
 *
 * `same`: the row was matched to that product by this code, and the file names it otherwise — the person says whether it is
 * that product (`sameAs`). Not `same`: the code is on another product, or on a size, than the one this row is.
 */
export function codeHolder(d: ProductDraft, shelf: readonly Product[], sizes: readonly ShelfSize[] = []): { field: 'barcode' | 'sku'; name: string; same: boolean } | null {
  if (namedOtherwise(d)) return { field: problemField('codeOnOther', d, sizes) as 'barcode' | 'sku', name: d.existing!.name, same: true };
  const own = d.existing && isSizeRow(d) ? shelfSizeOf(d, sizes) : null;
  const self = own ? `v:${own.id}` : isSizeRow(d) ? null : (d.existing?.id ?? null);
  for (const field of ['barcode', 'sku'] as const) {
    const value = d[field].trim().toLowerCase();
    if (!value) continue;
    const product = shelf.find((p) => p.active && p[field]?.toLowerCase() === value && p.id !== self);
    if (product) return { field, name: product.name, same: false };
    const size = sizeIndex(sizes).byCode[field].get(value)?.find((v) => `v:${v.id}` !== self);
    if (size) return { field, name: [shelf.find((p) => p.id === size.productId)?.name, [size.option1, size.option2].filter(Boolean).join(' / ')].filter(Boolean).join(', '), same: false };
  }
  return null;
}

/** The negative cell that keeps a row off the shelf, in the order the owner would read the row. */
function negativeReason(d: ProductDraft): SkipReason | null {
  if (isNegative(d.price)) return 'negativePrice';
  if (isNegative(d.stock)) return 'negativeStock';
  if (isNegative(d.cost)) return 'negativeCost';
  if (isNegative(d.lowStock)) return 'negativeLowStock';
  if (isNegative(d.gst)) return 'negativeGst';
  return null;
}

/** A product whose count lives on its sizes: a delivery row for it must say which size. */
export const isSized = (p: Product | null): boolean => (p?.variantCount ?? 0) > 0 || (p?.optionAxes?.length ?? 0) > 0;

/** "32/White", "32 / white" and " 32 /White " are one size, as the API reads them. */
export const sizeKey = (size: string): string => size.trim().replace(/\s*\/\s*/g, ' / ').toLowerCase();

/** Jira GRW-770 — the row is one size of a product: it names a size or a colour. */
export const isSizeRow = (d: Pick<ProductDraft, 'size' | 'colour'>): boolean => d.size.trim() !== '' || d.colour.trim() !== '';

/** The size a row names, size and colour together, as one key. */
const optionKey = (d: Pick<ProductDraft, 'size' | 'colour'>) => `${sizeKey(d.size)}|${d.colour.trim().toLowerCase()}`;

/** The product a row belongs to: one on the shelf, or a new one by its name. */
export const productKey = (d: Pick<ProductDraft, 'existing' | 'name'>): string => (d.existing ? d.existing.id : `new:${d.name.trim().toLowerCase()}`);

/** What makes a row a repeat: the product, and for a product with sizes the size too (one row per size). */
function draftKey(d: Pick<ProductDraft, 'existing' | 'name' | 'size' | 'colour'>): string {
  return isSizeRow(d) ? `${productKey(d)}|${optionKey(d)}` : productKey(d);
}

/**
 * A Size cell like "8 / White" with no colour is the size and the colour, the way a delivery file writes it — but
 * only for a product already sold in two options. Code review 2026-12-01 #3: "S/M" is one size of a shirt and
 * "32/34" one size of jeans, and splitting them made a second option nobody asked for.
 */
function splitSizeAndColour(draft: ProductDraft): void {
  if (!draft.colour && draft.size.includes('/') && (draft.existing?.optionAxes?.length ?? 0) === 2) {
    const [first, ...rest] = draft.size.split('/');
    draft.size = first!.trim();
    draft.colour = rest.join('/').trim();
  }
}

/**
 * Retail QA 2026-12-29 (blind QA, point 1) — the rows matched again against the shelf as it is NOW. Two people check the same
 * new file; the first imports. The second's rows were still "new products" (matched against the shelf the page was opened with),
 * so the API refused them, and nothing the screen offered read the shelf again. What the owner typed in the review is kept.
 */
export function rematch(drafts: readonly ProductDraft[], shelf: readonly Product[], sizes: readonly ShelfSize[] = []): ProductDraft[] {
  return drafts.map((d) => {
    const next: ProductDraft = { ...d, existing: matchExisting(d, shelf, sizes) };
    splitSizeAndColour(next);
    return next;
  });
}

/** A row that a re-match found on the shelf: its row number, its name (with its size), and the count the shelf holds (a plain product only). */
export interface TurnedRow {
  row: number;
  name: string;
  stock: number | null;
}

/**
 * Code review 2026-12-29, eighth pass (HIGH) — the rows that a re-match turned from NEW to on the shelf: a new product that is
 * there now, or a size (taken for new by the sizes as they were read before) that the product has now. Somebody else saved it,
 * or this very file was saved and its answer lost. With "Add to stock" on, such a row's count would be added to the count that
 * just opened it (6 became 12), so the dialog puts the choice back to "Leave counts as they are" and names these rows.
 */
export function turnedToShelf(before: readonly ProductDraft[], after: readonly ProductDraft[], sizesBefore: readonly ShelfSize[], sizesAfter: readonly ShelfSize[]): TurnedRow[] {
  return after.flatMap((a, i) => {
    const b = before[i];
    if (!b || a.skip || !a.existing) return [];
    const product = !b.existing;
    const size = !!b.existing && isNewSizeRow(b, sizesBefore) && !isNewSizeRow(a, sizesAfter);
    if (!product && !size) return [];
    const sized = isSizeRow(a);
    const name = [a.existing.name, sized ? [a.size.trim(), a.colour.trim()].filter(Boolean).join(' / ') : ''].filter(Boolean).join(' ');
    return [{ row: a.row, name, stock: sized || isSized(a.existing) ? null : a.existing.stock }];
  });
}

/**
 * The rows of the file the API refused because their product is already on the shelf, each with its name — every one of them
 * (`rows`), not only the first; or null for any other refusal. `name_taken` is the same thing found by the database (a race).
 */
export function refusedAsThere(body: unknown, drafts: readonly ProductDraft[]): { row: number; name: string }[] | null {
  const b = (body ?? {}) as { reason?: unknown; rows?: unknown; row?: unknown };
  const rows = b.reason === 'name_on_shelf' && Array.isArray(b.rows) ? b.rows : b.reason === 'name_taken' ? [b.row] : [];
  const named = rows.flatMap((row) => {
    const d = typeof row === 'number' ? drafts.find((x) => x.row === row) : undefined;
    return d ? [{ row: d.row, name: d.name.trim() || d.existing?.name || '' }] : [];
  });
  return named.length > 0 ? named : null;
}

/**
 * The file's rows as drafts. A row with a negative number is NOT imported — it starts skipped, with the reason, and
 * is listed after the import; the owner can include it and fix the number. A product named twice starts skipped for
 * its repeat.
 */
export function buildDrafts(rows: string[][], map: ColumnMap, shelf: readonly Product[], sizes: readonly ShelfSize[] = []): ProductDraft[] {
  const at = (r: string[], key: Field) => (map[key] >= 0 ? (r[map[key]] ?? '').trim() : '');
  const seen = new Set<string>();
  return rows.map((r, index) => {
    const size = at(r, 'size');
    const colour = at(r, 'colour');
    const draft: ProductDraft = {
      row: index + 1,
      name: at(r, 'name'),
      brand: at(r, 'brand'),
      size,
      colour,
      price: plainNumber(at(r, 'price')),
      stock: plainNumber(at(r, 'stock')),
      barcode: plainCode(at(r, 'barcode')),
      sku: plainCode(at(r, 'sku')),
      category: at(r, 'category'),
      supplier: at(r, 'supplier'),
      gst: plainPercent(at(r, 'gst')),
      hsn: plainCode(at(r, 'hsn')),
      cost: plainNumber(at(r, 'cost')),
      lowStock: plainNumber(at(r, 'lowStock')),
      expiry: at(r, 'expiry'),
      batch: at(r, 'batch'),
      existing: null,
      skip: false,
      skipReason: null,
    };
    draft.existing = matchExisting(draft, shelf, sizes);
    splitSizeAndColour(draft);
    const negative = negativeReason(draft);
    if (negative) {
      draft.skip = true;
      draft.skipReason = negative;
      return draft;
    }
    // Code review 2026-12-29, twelfth pass — a row that carries a product's barcode under ANOTHER name is not that product's row
    // until the person says so: it neither sets the right row aside as a repeat, nor is set aside as one. The review asks.
    if (namedOtherwise(draft)) return draft;
    const key = draftKey(draft);
    if (draft.name || draft.existing) {
      if (seen.has(key)) {
        draft.skip = true;
        draft.skipReason = 'repeat';
      }
      seen.add(key);
    }
    return draft;
  });
}

/* ---------------------------------------------------------------- problems */

/** A key of `products.import.problems`, so the screen says it in the owner's language. */
export type ProductProblem =
  | 'needsName'
  | 'needsPrice'
  | 'priceNotNumber'
  | 'stockNotWhole'
  | 'costNotNumber'
  | 'lowNotWhole'
  | 'gstNotNumber'
  | 'gstRange'
  | 'hsnDigits'
  | 'barcodeSpaces'
  | 'barcodeScientific'
  | 'nameTooLong'
  | 'tooLong'
  | 'tooLarge'
  | 'stockTooLarge'
  | 'needsSize'
  | 'notSized'
  | 'sizeNewProduct'
  | 'mixedSizes'
  | 'needsBoth'
  | 'differs'
  | 'negative'
  | 'twice'
  | 'barcodeTaken'
  | 'skuTaken'
  | 'codeOnOther'
  | 'sizeRetired'
  | 'expiryNeeded'
  | 'expiryNotDate'
  | 'expiryPast'
  | 'expiryTooFar'
  | 'batchNoDate';

const isNumber = (s: string) => /^\d+(\.\d+)?$/.test(s);
const isWhole = (s: string) => /^\d+$/.test(s);
/** Excel turns a 13-digit barcode into 8.9012E+12 when it saves a CSV — the digits are gone, and no reader can get them back. */
const SCIENTIFIC = /^\d(\.\d+)?e\+?\d+$/i;

/** The most the API takes: a price or cost of ₹10,00,000 and a count of 1,000,000 (the same limits as the product sheet). */
const MAX_RUPEES = 1_000_000;
const MAX_COUNT = 1_000_000;

/**
 * Jira GRW-770 — what the review needs to know beyond the rows: whether this business has sizes switched on (a size
 * column is refused where it does not), and whether the owner chose to add the file's counts to the shelf's.
 */
export interface ReviewOptions {
  addStock?: boolean;
  sizesOn?: boolean;
  /** QA 2026-12-01 bug 1 — the branch's sizes with their codes, retired ones too; absent while they load or on an older API. */
  sizes?: readonly ShelfSize[];
  /**
   * Jira GRW-783 — the business's own day (YYYY-MM-DD): a pack dated before it has already expired. '' = not checked here.
   * Code review 2026-12-29, seventh pass #1 — the API reads the BRANCH's day (`stock_batch_today`: the branch's zone, else the
   * business's), and nothing sets a branch's zone: the business's day IS the branch's day.
   */
  today?: string;
}

const opts = (o: boolean | ReviewOptions | undefined): Required<ReviewOptions> =>
  typeof o === 'boolean'
    ? { addStock: o, sizesOn: false, sizes: [], today: '' }
    : { addStock: o?.addStock ?? false, sizesOn: o?.sizesOn ?? false, sizes: o?.sizes ?? [], today: o?.today ?? '' };

/**
 * Jira GRW-783 FR-04 — what a row's Expiry cell says about the stock it adds. Asked only where the date is used: the owner chose to
 * add the file's counts, the row adds some, and the product on the shelf keeps its stock by date. Anywhere else the cell is ignored.
 */
function expiryProblem(d: ProductDraft, addStock: boolean, today: string): ProductProblem | null {
  if (!d.existing) return newProductExpiryProblem(d, today);
  if (!addStock || !d.existing?.hasExpiry || !(Number(d.stock) > 0)) return null;
  if (d.expiry.trim() === '') return 'expiryNeeded';
  const date = parsePackDate(d.expiry);
  if (date === null) return 'expiryNotDate';
  if (today && date < today) return 'expiryPast';
  // QA fix pass 2 — "2100" for "2010": more than 10 years ahead is refused, as the API refuses it.
  if (today && isTooFarDate(date, today)) return 'expiryTooFar';
  return null;
}

/**
 * Retail QA 2026-12-29 — a NEW product's Expiry and Batch cells. They were read and then lost without a word. A row with a date
 * makes the product with "Has an expiry date" on and its opening pieces in that batch, so the date is checked here as the API
 * checks it: a real date, not more than 10 years on, and not already past where there are pieces to put on the shelf. A batch
 * number with no date names no batch. A row with neither is as it always was. A size row is not checked: its date is not sent
 * (`rowNote` says so on the row).
 */
function newProductExpiryProblem(d: ProductDraft, today: string): ProductProblem | null {
  if (isSizeRow(d)) return null;
  if (d.expiry.trim() === '') return d.batch.trim() ? 'batchNoDate' : null;
  const date = parsePackDate(d.expiry);
  if (date === null) return 'expiryNotDate';
  if (today && date < today && Number(d.stock) > 0) return 'expiryPast';
  if (today && isTooFarDate(date, today)) return 'expiryTooFar';
  return null;
}

/** A key of `products.import.notes`: a row that goes in, with an Expiry or Batch cell that is NOT saved — said, never silent. */
export type ProductNote = 'expirySizes' | 'expiryNoSwitch' | 'expiryNotAdded' | 'expiryNewSize' | 'expiryNoPieces';

/**
 * Code review 2026-12-29, twelfth pass — the size list, read ONCE into what a row asks of it. Each row of the review searched the
 * whole list about 11 times: 2,500 size rows took 0.7 s of searching at every key press. The list is replaced, never changed in
 * place, when it is read again (`ImportProducts`), so one index per list holds; a list of another length is indexed again.
 */
interface SizeIndex {
  length: number;
  /** A size by its product and its options (`optionsKey`): the first one, as a search from the top found it. */
  byOptions: Map<string, ShelfSize>;
  /** The products that have a size in the list. */
  products: Set<string>;
  /** The sizes on sale that hold a code, by the code in small letters. */
  byCode: { barcode: Map<string, ShelfSize[]>; sku: Map<string, ShelfSize[]> };
}

const sizeIndexes = new WeakMap<readonly ShelfSize[], SizeIndex>();
/** No sizes read (yet): one empty index for every such call, which is most calls of a shop that sells none. */
const NO_SIZES: SizeIndex = { length: 0, byOptions: new Map(), products: new Set(), byCode: { barcode: new Map(), sku: new Map() } };

function sizeIndex(sizes: readonly ShelfSize[]): SizeIndex {
  if (sizes.length === 0) return NO_SIZES;
  const had = sizeIndexes.get(sizes);
  if (had && had.length === sizes.length) return had;
  const index: SizeIndex = { length: sizes.length, byOptions: new Map(), products: new Set(), byCode: { barcode: new Map(), sku: new Map() } };
  for (const v of sizes) {
    index.products.add(v.productId);
    const key = optionsKey(v.productId, v.option1, v.option2);
    if (!index.byOptions.has(key)) index.byOptions.set(key, v);
    if (!v.active) continue;
    for (const field of ['barcode', 'sku'] as const) {
      const code = v[field]?.toLowerCase();
      if (!code) continue;
      const held = index.byCode[field].get(code);
      if (held) held.push(v);
      else index.byCode[field].set(code, [v]);
    }
  }
  sizeIndexes.set(sizes, index);
  return index;
}

/** The branch's own size a size row names, or null: a size the product does not have, or the sizes are not read yet. */
function shelfSizeOf(d: ProductDraft, sizes: readonly ShelfSize[]): ShelfSize | null {
  if (!d.existing) return null;
  const o = existingSizeOptions(d);
  const key = optionsKey(d.existing.id, o.option1, o.option2);
  return sizeIndex(sizes).byOptions.get(key) ?? null;
}

/** Whether a size row names a size its product (on the shelf) does not have yet: by the branch's sizes, or, while they load, by the product's option values. */
function isNewSize(d: ProductDraft, sizes: readonly ShelfSize[]): boolean {
  if (!sizeIndex(sizes).products.has(d.existing!.id)) return !sizeOnShelf(d);
  return shelfSizeOf(d, sizes) === null;
}

/**
 * Retail QA 2026-12-29 (blind QA, point 2) — a row that is a NEW size of a product already on the shelf. It is new, so it opens
 * with the count in the file, as a new product does, whichever choice is made for "the counts as they are" (those are the counts
 * already on the shelf). The review now says so: the row shows its pieces, and "not used" does not count it.
 */
export const isNewSizeRow = (d: ProductDraft, sizes: readonly ShelfSize[] = []): boolean =>
  !!d.existing && isSizeRow(d) && isSized(d.existing) && isNewSize(d, sizes);

/** What a row's product, or its size, sells for and costs on the shelf now (paise); null for a new product. */
export interface OnShelf {
  kind: 'product' | 'size' | 'newSize';
  priceMinor: number | null;
  costMinor: number | null;
  /** QA 2026-12-29 — how many the shelf holds now: the product's, or the size's own (null when the API sends none for a size). */
  stock: number | null;
}

const paise = (v: string | number | null | undefined): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/**
 * Retail QA 2026-12-29 (blind QA, point 3) — the review said a size was "on your shelf at" the PRODUCT's price (9 / White is
 * ₹2,299; the row said ₹2,199), and said it of a size that is not on the shelf at all. A size row is read against its own size:
 * the size's price and cost as the API sends them (an API a deploy behind sends none: the product's price, and no cost).
 */
export function onShelfNow(d: ProductDraft, sizes: readonly ShelfSize[] = []): OnShelf | null {
  if (!d.existing) return null;
  const product: OnShelf = { kind: 'product', priceMinor: paise(d.existing.priceMinor), costMinor: paise(d.existing.costMinor), stock: d.existing.stock };
  if (!isSizeRow(d) || !isSized(d.existing)) return product;
  if (isNewSize(d, sizes)) return { kind: 'newSize', priceMinor: null, costMinor: null, stock: null };
  const own = shelfSizeOf(d, sizes);
  // A size row whose size is not read: the product's count is not the size's, so none is said.
  return own ? { kind: 'size', priceMinor: paise(own.priceMinor) ?? product.priceMinor, costMinor: paise(own.costMinor), stock: own.stock ?? null } : { ...product, stock: null };
}

/**
 * Black-box QA 2026-12-29 — a row of a product on the shelf whose every cell is what the shelf already has: the review said
 * "will be updated" of it. True only when each cell the row carries can be compared and is the same; a cell this screen cannot
 * compare (a brand or a supplier the list does not send), a size that is not read, and units to add are all "not nothing".
 */
export function changesNothing(d: ProductDraft, sizes: readonly ShelfSize[] = [], addStock = false): boolean {
  if (!d.existing || d.skip || !d.existing.active) return false;
  const p = d.existing;
  const on = onShelfNow(d, sizes);
  if (!on || on.kind === 'newSize') return false;
  const sized = isSizeRow(d) && isSized(p);
  const own = sized ? shelfSizeOf(d, sizes) : null;
  if (sized && !own) return false;
  if (addStock && Number(d.stock) > 0) return false;
  const same = (cell: string, shelf: string | null | undefined) => !cell.trim() || cell.trim().toLowerCase() === (shelf ?? '').trim().toLowerCase();
  const sameMoney = (cell: string, shelf: number | null) => !cell.trim() || (amount(cell) !== null && amount(cell) === shelf);
  return (
    sameMoney(d.price, on.priceMinor) &&
    sameMoney(d.cost, on.costMinor) &&
    same(d.barcode, own ? own.barcode : p.barcode) &&
    same(d.sku, own ? own.sku : p.sku) &&
    same(d.category, p.categoryName) &&
    (!d.brand.trim() || (p.brand !== undefined && same(d.brand, p.brand))) &&
    (!d.supplier.trim() || (p.usualSupplier !== undefined && same(d.supplier, p.usualSupplier?.name))) &&
    (!d.gst.trim() || (isNumber(d.gst.trim()) && Math.round(Number(d.gst) * 100) === p.gstRateBp)) &&
    same(d.hsn, p.hsn) &&
    (!d.lowStock.trim() || (isWhole(d.lowStock.trim()) && Number(d.lowStock) === p.lowStockAt))
  );
}

const amount = (cell: string): number | null => (isNumber(cell.trim()) ? minor(cell.trim()) : null);

/** The cost a row changes, with what it was (null: none was kept): "Bought for ₹90 → ₹95". Null where the file changes none. */
export function costChange(d: ProductDraft, sizes: readonly ShelfSize[] = []): { from: number | null; to: number } | null {
  const now = d.skip ? null : onShelfNow(d, sizes);
  const to = amount(d.cost);
  // A size the API sent no cost for (a deploy behind): what it was is not known, so nothing is said.
  if (!now || now.kind === 'newSize' || to === null || now.costMinor === to) return null;
  if (now.kind === 'size' && now.costMinor === null && shelfSizeOf(d, sizes)?.costMinor === undefined) return null;
  return { from: now.costMinor, to };
}

/**
 * Retail QA 2026-12-29 (blind QA, point 10) — a sell price of ₹0 went in without a mark. "Add a product" takes ₹0 too; what it
 * asks about is a price below what was paid ("Sell below cost?", `belowCost`), for a price or a cost that is new in this save.
 * The same rule here, as a mark on the row: the price and the cost the row leaves the product (or the size) with.
 */
export function rowLoss(d: ProductDraft, sizes: readonly ShelfSize[] = []): { priceMinor: number; costMinor: number; lossMinor: number } | null {
  if (d.skip) return null;
  const now = onShelfNow(d, sizes);
  // A new size with no price or cost of its own takes the product's.
  const base = now?.kind === 'newSize' ? { priceMinor: paise(d.existing!.priceMinor), costMinor: paise(d.existing!.costMinor) } : now;
  const priceMinor = amount(d.price) ?? base?.priceMinor ?? null;
  const costMinor = amount(d.cost) ?? base?.costMinor ?? null;
  if (priceMinor === null || costMinor === null) return null;
  const saved = now && now.kind !== 'newSize' && now.priceMinor !== null ? { priceMinor: now.priceMinor, costMinor: now.costMinor } : null;
  const loss = belowCost({ priceMinor, costMinor, saved });
  return loss ? { priceMinor, costMinor, lossMinor: loss.lossMinor } : null;
}

/**
 * Retail QA 2026-12-29 — the date a row carries that the import does not save, and why. Every case is said on the row:
 * - `expirySizes`: a new product with sizes. Its sizes open with no date (Jira GRW-783 decision 8: a size a file opens goes to
 *   "Date not known"); the dates are written on the product after the import.
 * - `expiryNoPieces`: a new product with a date and no stock. "Has an expiry date" goes on; there are no pieces to date.
 * - `expiryNewSize`: a NEW size of a product kept by date. It opens with the file's count and no date (decision 8).
 * - `expiryNoSwitch`: stock for a product on the shelf that does not keep dates (GRW-783 BR-02: the API drops the date).
 * - `expiryNotAdded`: a product on the shelf, and this row adds no stock — the counts are left alone, or the row has none.
 * Null where the date is saved, where there is none, and on a row that is set aside (code review 2026-12-29 #2).
 */
export function rowNote(d: ProductDraft, addStock = false, sizes: readonly ShelfSize[] = []): ProductNote | null {
  if (d.skip || (d.expiry.trim() === '' && d.batch.trim() === '')) return null;
  const pieces = Number(d.stock) > 0;
  if (!d.existing) return isSizeRow(d) ? 'expirySizes' : pieces ? null : 'expiryNoPieces';
  // A new size opens with the file's count whichever stock choice the owner makes.
  if (isSizeRow(d) && isSized(d.existing) && isNewSize(d, sizes)) return !pieces ? 'expiryNotAdded' : d.existing.hasExpiry ? 'expiryNewSize' : 'expiryNoSwitch';
  if (!addStock || !pieces) return 'expiryNotAdded';
  return d.existing.hasExpiry ? null : 'expiryNoSwitch';
}

/** How many rows that go in carry a date that is not saved: said on the review's rows, and counted after the import. */
export const datesNotSaved = (drafts: readonly ProductDraft[], addStock = false, sizes: readonly ShelfSize[] = []): number =>
  drafts.filter((d) => rowNote(d, addStock, sizes) !== null).length;

/**
 * Retail QA 2026-12-29 (blind QA, point 7) — those of them that are a new product with a date and no pieces. The Done screen told
 * the owner to "open the product and write the date there"; such a product has no place for a date until stock comes in. Counted
 * apart, so the Done screen says what the review said: "Write the date when the stock comes in."
 */
export const datesWaiting = (drafts: readonly ProductDraft[], addStock = false, sizes: readonly ShelfSize[] = []): number =>
  drafts.filter((d) => rowNote(d, addStock, sizes) === 'expiryNoPieces').length;

/**
 * Code review 2026-12-29 #3 — the rows whose date the API is ASKED to save: `created`, a new product's opening pieces; `added`,
 * stock added to a product (or a size) kept by date. The API answers how many it saved (`datesSaved`). One from before a new
 * product kept its date gives no answer, and saved only the `added` ones: the Done screen then says the rest were not saved.
 */
export function datesSent(drafts: readonly ProductDraft[], addStock = false, sizes: readonly ShelfSize[] = []): { created: number; added: number } {
  const rows = drafts.filter((d) => !d.skip && parsePackDate(d.expiry) !== null && rowNote(d, addStock, sizes) === null);
  const created = rows.filter((d) => !d.existing).length;
  return { created, added: rows.length - created };
}

/** Whether the product a row was matched to holds the row's code, itself or on one of its sizes. */
function holdsCode(d: Pick<ProductDraft, 'barcode' | 'sku' | 'existing'>, field: 'barcode' | 'sku', sizes: readonly ShelfSize[]): boolean {
  const code = d[field].trim().toLowerCase();
  if (!code || !d.existing) return false;
  return d.existing[field]?.toLowerCase() === code || !!sizeIndex(sizes).byCode[field].get(code)?.some((v) => v.productId === d.existing!.id);
}

/** QA 2026-12-01 D3 — the cell a problem is about, so it is said under that field; null for one that is about the whole row. */
export function problemField(p: ProductProblem, d?: Pick<ProductDraft, 'barcode' | 'sku' | 'existing'>, sizes: readonly ShelfSize[] = []): Field | null {
  switch (p) {
    case 'codeOnOther':
      // The code that made the match: the barcode when it is that product's (or one of its sizes'), else the SKU.
      return !d || holdsCode(d, 'barcode', sizes) ? 'barcode' : 'sku';
    case 'needsName':
    case 'twice':
      return 'name';
    case 'needsPrice':
    case 'priceNotNumber':
      return 'price';
    case 'stockNotWhole':
    case 'stockTooLarge':
    case 'sizeRetired':
      return 'stock';
    case 'costNotNumber':
      return 'cost';
    case 'lowNotWhole':
      return 'lowStock';
    case 'gstNotNumber':
    case 'gstRange':
      return 'gst';
    case 'hsnDigits':
      return 'hsn';
    case 'barcodeSpaces':
    case 'barcodeScientific':
    case 'barcodeTaken':
      return 'barcode';
    case 'skuTaken':
      return 'sku';
    case 'expiryNeeded':
    case 'expiryNotDate':
    case 'expiryPast':
    case 'expiryTooFar':
    case 'batchNoDate':
      return 'expiry';
    case 'needsSize':
    case 'notSized':
    case 'sizeNewProduct':
    case 'mixedSizes':
    case 'needsBoth':
      return 'size';
    default:
      return null;
  }
}

/**
 * The size of a product already on the shelf that a row names, as the API reads it: two options in the product's own
 * order, or one value ("8 / White" when a one-option product is given a colour too).
 */
export function existingSizeOptions(d: ProductDraft): { option1: string; option2: string | null } {
  const axes = d.existing?.optionAxes ?? [];
  const s = d.size.trim();
  const c = d.colour.trim();
  if (axes.length === 2) {
    const colourFirst = looksLikeColour(axes[0]!.name);
    return { option1: colourFirst ? c : s, option2: colourFirst ? s : c };
  }
  return { option1: s && c ? `${s} / ${c}` : s || c, option2: null };
}

const optionsKey = (productId: string, o1: string, o2: string | null) => `${productId}|${sizeKey(o1)}|${(o2 ?? '').trim().toLowerCase()}`;

/** What is wrong with one row on its own, or null. `addStock`: the owner chose to add the file's counts to the shelf's. */
export function rowProblem(d: ProductDraft, options: boolean | ReviewOptions = false, priceOptional = false): ProductProblem | null {
  const { addStock, sizesOn, today } = opts(options);
  if (!d.existing && !d.name.trim()) return 'needsName';
  // Jira GRW-770 — a row that is one size of a product: a new product with sizes, or one already on the shelf.
  if (isSizeRow(d)) {
    // Code review 2026-12-01 #6 — with sizes off the API refuses every size row, a product already sized included.
    if (!sizesOn) return d.existing && !isSized(d.existing) ? 'notSized' : 'sizeNewProduct';
    if (d.existing && !isSized(d.existing)) return 'notSized';
    if (d.size.trim().length > 40 || d.colour.trim().length > 40) return 'tooLong';
    // Checked against the product's own options, as the API checks them: two options need both, and a one-option
    // product given a colour takes "8 / White" as one value, which must still fit.
    const options = d.existing?.optionAxes?.length ?? 0;
    if (options === 2 && (!d.size.trim() || !d.colour.trim())) return 'needsBoth';
    if (options === 1 && d.size.trim() && d.colour.trim() && `${d.size.trim()} / ${d.colour.trim()}`.length > 40) return 'tooLong';
  } else if (addStock && isSized(d.existing) && Number(d.stock) > 0) return 'needsSize';
  if (d.name.trim().length > NAME_MAX) return 'nameTooLong';
  if (d.category.trim().length > 60 || d.sku.trim().length > 40 || d.barcode.trim().length > 64 || d.brand.trim().length > 60 || d.supplier.trim().length > 60) return 'tooLong';
  if ([d.price, d.stock, d.cost, d.lowStock, d.gst].some(isNegative)) return 'negative';
  if (d.price.trim() === '') {
    if (!d.existing && !priceOptional) return 'needsPrice';
  } else if (!isNumber(d.price.trim())) return 'priceNotNumber';
  if (d.stock.trim() && !isWhole(d.stock.trim())) return 'stockNotWhole';
  if (d.cost.trim() && !isNumber(d.cost.trim())) return 'costNotNumber';
  if (d.lowStock.trim() && !isWhole(d.lowStock.trim())) return 'lowNotWhole';
  if (d.gst.trim()) {
    if (!isNumber(d.gst.trim())) return 'gstNotNumber';
    if (Number(d.gst) > 28) return 'gstRange';
  }
  if (Number(d.price) > MAX_RUPEES || Number(d.cost) > MAX_RUPEES || Number(d.stock) > MAX_COUNT || Number(d.lowStock) > MAX_COUNT) return 'tooLarge';
  if (addStock && d.existing && !isSizeRow(d) && d.stock.trim() && Number(d.stock) + d.existing.stock > MAX_COUNT) return 'stockTooLarge';
  if (d.hsn.trim() && !/^\d{4,8}$/.test(d.hsn.trim())) return 'hsnDigits';
  if (SCIENTIFIC.test(d.barcode.trim())) return 'barcodeScientific';
  if (d.barcode.trim() && !/^[!-~]+$/.test(d.barcode.trim())) return 'barcodeSpaces';
  if (d.batch.trim().length > MAX_BATCH_NO) return 'tooLong';
  return expiryProblem(d, addStock, today);
}

/** Jira GRW-783 — the dates a row's added stock carries to the API: the pack's date read to YYYY-MM-DD, and its batch number. */
function datesOf(d: ProductDraft): { expiresOn?: string; batchNo?: string } {
  // Retail QA 2026-12-29 — a NEW product (without sizes) with a date: the API makes it with "Has an expiry date" on.
  if (d.existing ? !d.existing.hasExpiry : isSizeRow(d) || parsePackDate(d.expiry) === null) return {};
  const expiresOn = parsePackDate(d.expiry);
  return { ...(expiresOn ? { expiresOn } : {}), ...(d.batch.trim() ? { batchNo: d.batch.trim() } : {}) };
}

/** The product-level cells a product's later rows must not contradict (FR-03): said once, on the first row that says it. */
const PRODUCT_CELLS = ['brand', 'category', 'supplier', 'gst', 'hsn', 'lowStock'] as const;

/**
 * QA 2026-12-01 D3 — for a "different from this product's first row" problem: which cell differs, so it is said under
 * that field. The same reading as `reviewProblems`: the first row of the product that says a cell says it for all.
 */
export function differingCell(drafts: readonly ProductDraft[], index: number): Field | null {
  const target = drafts[index];
  if (!target) return null;
  const key = productKey(target);
  const said: Partial<Record<(typeof PRODUCT_CELLS)[number], string>> = {};
  for (let j = 0; j <= index; j++) {
    const d = drafts[j]!;
    if (d.skip || asksName(d) || (!d.existing && !d.name.trim()) || productKey(d) !== key) continue;
    for (const cell of PRODUCT_CELLS) {
      const v = d[cell].trim().toLowerCase();
      if (!v) continue;
      if (said[cell] === undefined) said[cell] = v;
      else if (j === index && said[cell] !== v) return cell;
    }
  }
  return null;
}

/**
 * Jira GRW-770 — the rows going in, grouped by the product they belong to, in the order the file first names each.
 * A product's rows are its sizes when they name one; a plain product is one row.
 */
export function groupRows(drafts: readonly ProductDraft[]): { key: string; indexes: number[] }[] {
  const groups = new Map<string, number[]>();
  drafts.forEach((d, i) => {
    if (d.skip) return;
    const key = productKey(d);
    if (!d.existing && !d.name.trim()) return;
    const list = groups.get(key);
    if (list) list.push(i);
    else groups.set(key, [i]);
  });
  return [...groups.entries()].map(([key, indexes]) => ({ key, indexes }));
}

/**
 * Every row's problem, with the ones that only show across rows: the same product twice, or a code another product
 * already holds. A skipped row is not going to be saved, so it neither has a problem nor causes one. The same
 * bookkeeping as the API's: a retired product holds no code, and a row that moves a product off a code frees it
 * for the rows after.
 *
 * Jira GRW-770 — and the ones that show across a product's rows: a new product whose rows mix sizes and none (BR-01),
 * a size row missing the colour its product's other rows give, and a later row that contradicts the product's brand,
 * category, GST, HSN or low-stock line (FR-03). A size of a new product may leave its price out: it sells at the
 * product's, which is the first row's.
 */
export function reviewProblems(drafts: readonly ProductDraft[], shelf: readonly Product[], options: boolean | ReviewOptions = false): (ProductProblem | null)[] {
  const { addStock, sizes: shelfSizes } = opts(options);
  const ownerOf = { barcode: new Map<string, string>(), sku: new Map<string, string>() };
  const held = new Map<string, { barcode: string | null; sku: string | null }>();
  for (const p of shelf) {
    if (!p.active) continue;
    held.set(p.id, { barcode: p.barcode?.toLowerCase() ?? null, sku: p.sku?.toLowerCase() ?? null });
    if (p.barcode) ownerOf.barcode.set(p.barcode.toLowerCase(), p.id);
    if (p.sku) ownerOf.sku.set(p.sku.toLowerCase(), p.id);
  }
  // QA 2026-12-01 bug 1 — a size holds its codes like a product does, as the API counts them; a retired size holds none.
  const sizeByOptions = new Map<string, ShelfSize>();
  for (const v of shelfSizes) {
    sizeByOptions.set(optionsKey(v.productId, v.option1, v.option2), v);
    if (!v.active) continue;
    held.set(`v:${v.id}`, { barcode: v.barcode?.toLowerCase() ?? null, sku: v.sku?.toLowerCase() ?? null });
    if (v.barcode) ownerOf.barcode.set(v.barcode.toLowerCase(), `v:${v.id}`);
    if (v.sku) ownerOf.sku.set(v.sku.toLowerCase(), `v:${v.id}`);
  }
  /** The size on the shelf a row names, for a product already there; undefined for a new size or a plain row. */
  const shelfSize = (d: ProductDraft): ShelfSize | undefined => {
    if (!d.existing || !isSizeRow(d)) return undefined;
    const o = existingSizeOptions(d);
    return sizeByOptions.get(optionsKey(d.existing.id, o.option1, o.option2));
  };
  const out: (ProductProblem | null)[] = drafts.map(() => null);
  const first = new Map<number, boolean>();
  // QA 2026-12-29 — a row that is asked about its name is no row of that product yet: its cells are not held against the others.
  const asked = drafts.map(asksName);
  for (const g of groupRows(drafts.map((d, i) => (asked[i] ? { ...d, skip: true } : d)))) {
    const rows = g.indexes.map((i) => drafts[i]!);
    const sized = rows.filter(isSizeRow);
    g.indexes.forEach((i, n) => first.set(i, n === 0));
    if (sized.length === 0) continue;
    // BR-01 — a new product either has sizes or it does not: every row of a group that mixes them is refused.
    if (!rows[0]!.existing && sized.length < rows.length) {
      for (const i of g.indexes) out[i] = 'mixedSizes';
      continue;
    }
    // A product sold in size AND colour needs both on every row.
    const sizes = sized.some((d) => d.size.trim());
    const colours = sized.some((d) => d.colour.trim());
    if (sizes && colours) g.indexes.forEach((i) => {
      const d = drafts[i]!;
      if (isSizeRow(d) && (!d.size.trim() || !d.colour.trim())) out[i] = 'needsBoth';
    });
    // FR-03 — the first row that says a product-level cell says it for the product; a later one that differs is flagged.
    const said: Partial<Record<(typeof PRODUCT_CELLS)[number], string>> = {};
    g.indexes.forEach((i) => {
      const d = drafts[i]!;
      for (const cell of PRODUCT_CELLS) {
        const v = d[cell].trim().toLowerCase();
        if (!v) continue;
        if (said[cell] === undefined) said[cell] = v;
        else if (said[cell] !== v && !out[i]) out[i] = 'differs';
      }
    });
  }
  const seenProduct = new Set<string>();
  return drafts.map((d, index) => {
    if (d.skip) return null;
    // QA 2026-12-29 — matched by its barcode or SKU to a product the file names otherwise: not as it stands. The person says it
    // is that product ("Update …"), or leaves the row out. Asked FIRST: what else the row needs (an expiry date) depends on it.
    if (asked[index]) return 'codeOnOther';
    if (out[index]) return out[index]!;
    const priceOptional = isSizeRow(d) && !d.existing && first.get(index) === false;
    const alone = rowProblem(d, options, priceOptional);
    if (alone) return alone;
    const key = draftKey(d);
    if (seenProduct.has(key)) return 'twice';
    seenProduct.add(key);
    const onShelf = shelfSize(d);
    // QA 2026-12-01 L1 — units for a size the owner switched off would go to a count nobody can sell or see.
    if (onShelf && !onShelf.active && addStock && Number(d.stock) > 0) return 'sizeRetired';
    // A retired product, or a retired size, holds no code, so correcting one neither clashes nor claims.
    if (!isSizeRow(d) && d.existing && !held.has(d.existing.id)) return null;
    if (onShelf && !onShelf.active) return null;
    // A size holds its own codes: its row is the holder, never the product — the size on the shelf when it is one.
    const self = onShelf ? `v:${onShelf.id}` : isSizeRow(d) ? `row-${index}` : (d.existing?.id ?? `row-${index}`);
    for (const code of ['barcode', 'sku'] as const) {
      const value = d[code].trim().toLowerCase();
      if (!value) continue;
      const holder = ownerOf[code].get(value);
      if (holder && holder !== self) return code === 'barcode' ? 'barcodeTaken' : 'skuTaken';
      const old = held.get(self)?.[code];
      if (old && old !== value) ownerOf[code].delete(old);
      ownerOf[code].set(value, self);
      if (held.has(self)) held.get(self)![code] = value;
    }
    return null;
  });
}

/* ------------------------------------------------------------------- items */

const minor = (rupees: string) => Math.round(Number(rupees) * 100);

/** Jira GRW-770 — what the options of a new product are called, in the owner's language. */
export interface AxisNames {
  size: string;
  colour: string;
}

const looksLikeColour = (name: string) => /colou?r|shade|रंग/i.test(name);

/** The first non-blank value of a product-level cell among a product's rows (FR-03: the first row that says it). */
const firstSaid = (rows: readonly ProductDraft[], cell: (typeof PRODUCT_CELLS)[number]) => rows.find((d) => d[cell].trim())?.[cell].trim() ?? '';

/**
 * What goes to the API. A correction carries only the cells the file filled, and its count only when the owner chose
 * to add the file's numbers to the shelf's — then as units that arrived, which the API writes to the ledger.
 *
 * Jira GRW-770 — a product's size rows go as ONE item with its sizes: a new product with its options and sizes, or
 * the sizes to add or correct on a product already on the shelf.
 */
export function toItems(drafts: readonly ProductDraft[], addStock = false, names: AxisNames = { size: 'Size', colour: 'Colour' }, sizes: readonly ShelfSize[] = []): ProductImportItem[] {
  const items: ProductImportItem[] = [];
  for (const g of groupRows(drafts)) {
    const rows = g.indexes.map((i) => drafts[i]!);
    const head = rows[0]!;
    if (!rows.some(isSizeRow)) {
      for (const d of rows) items.push(plainItem(d, addStock));
      continue;
    }
    const sizeRows = rows.filter(isSizeRow);
    const hasSize = sizeRows.some((d) => d.size.trim());
    const hasColour = sizeRows.some((d) => d.colour.trim());
    const brand = firstSaid(rows, 'brand');
    const category = firstSaid(rows, 'category');
    const supplier = firstSaid(rows, 'supplier');
    const gst = firstSaid(rows, 'gst');
    const hsn = firstSaid(rows, 'hsn');
    const low = firstSaid(rows, 'lowStock');
    const common: Partial<ProductImportItem> = {};
    if (brand) common.brand = brand;
    if (category) common.categoryName = category;
    if (supplier) common.supplierName = supplier;
    if (gst) common.gstRateBp = Math.round(Number(gst) * 100);
    if (hsn) common.hsn = hsn;
    if (low) common.lowStockAt = Number(low);

    if (!head.existing) {
      // A new product: its price and cost are the first row's; a size at another price carries its own.
      const price = head.price.trim();
      const cost = head.cost.trim();
      const item: ProductImportItem = { mode: 'create', row: head.row, name: head.name.trim(), priceMinor: minor(price), ...common };
      if (cost) item.costMinor = minor(cost);
      item.axes = hasSize && hasColour ? [names.size, names.colour] : hasSize ? [names.size] : [names.colour];
      item.sizes = sizeRows.map((d) => {
        const size: ProductImportSize = hasSize && hasColour ? { row: d.row, option1: d.size.trim(), option2: d.colour.trim() } : { row: d.row, option1: (d.size || d.colour).trim() };
        if (d.price.trim()) size.priceMinor = minor(d.price.trim());
        if (d.cost.trim()) size.costMinor = minor(d.cost.trim());
        if (d.sku.trim()) size.sku = d.sku.trim();
        if (d.barcode.trim()) size.barcode = d.barcode.trim();
        if (d.stock.trim()) size.stock = Number(d.stock);
        return size;
      });
      items.push(item);
      continue;
    }

    // A product already on the shelf: its sizes are matched by their values, in the order of the product's options.
    const item: ProductImportItem = { mode: 'update', row: head.row, existingId: head.existing.id, ...common };
    item.sizes = sizeRows.map((d) => {
      const o = existingSizeOptions(d);
      const size: ProductImportSize = o.option2 === null ? { row: d.row, option1: o.option1 } : { row: d.row, option1: o.option1, option2: o.option2 };
      if (d.price.trim()) size.priceMinor = minor(d.price.trim());
      if (d.cost.trim()) size.costMinor = minor(d.cost.trim());
      if (d.sku.trim()) size.sku = d.sku.trim();
      if (d.barcode.trim()) size.barcode = d.barcode.trim();
      if (d.stock.trim()) size.stock = Number(d.stock);
      // Code review 2026-12-29, eighth pass — a size this screen takes for NEW opens with `stock` and is sent no "add". If somebody
      // opened that size meanwhile, the API does not open it again, and nothing is added to it: 8 stays 8, it does not become 16.
      if (addStock && Number(d.stock) > 0 && !isNewSize(d, sizes)) Object.assign(size, { addStock: Number(d.stock) }, datesOf(d));
      return size;
    });
    items.push(item);
  }
  return items;
}

/** One row that is a whole product (no sizes): made, or corrected. */
function plainItem(d: ProductDraft, addStock: boolean): ProductImportItem {
  const item: ProductImportItem = d.existing ? { mode: 'update', row: d.row, existingId: d.existing.id } : { mode: 'create', row: d.row, name: d.name.trim() };
  if (d.price.trim()) item.priceMinor = minor(d.price.trim());
  if (d.cost.trim()) item.costMinor = minor(d.cost.trim());
  if (d.lowStock.trim()) item.lowStockAt = Number(d.lowStock);
  if (d.category.trim()) item.categoryName = d.category.trim();
  if (d.brand.trim()) item.brand = d.brand.trim();
  if (d.supplier.trim()) item.supplierName = d.supplier.trim();
  if (d.sku.trim()) item.sku = d.sku.trim();
  if (d.barcode.trim()) item.barcode = d.barcode.trim();
  if (d.gst.trim()) item.gstRateBp = Math.round(Number(d.gst) * 100);
  if (d.hsn.trim()) item.hsn = d.hsn.trim();
  if (!d.existing && d.stock.trim()) item.stock = Number(d.stock);
  if (!d.existing) Object.assign(item, datesOf(d));
  if (addStock && d.existing && Number(d.stock) > 0) Object.assign(item, { addStock: Number(d.stock) }, datesOf(d));
  return item;
}

export interface ImportCounts {
  /** Products the file makes, and products it corrects — a product with sizes counts once. */
  create: number;
  update: number;
  /** Jira GRW-770 — rows that are a size of a product. */
  sizes: number;
  skipped: number;
  fix: number;
  /** Of `update`: the products whose every row is what the shelf already has. The summary does not say "will be updated" of them. */
  same: number;
}

export function countDrafts(drafts: readonly ProductDraft[], problems: readonly (ProductProblem | null)[], sizes: readonly ShelfSize[] = [], addStock = false): ImportCounts {
  // Black-box QA 2026-12-29 — a row that waits for an answer about its name is counted as one to fix, and nothing else.
  const groups = groupRows(drafts.map((d, i) => (problems[i] === 'codeOnOther' ? { ...d, skip: true } : d)));
  return {
    create: groups.filter((g) => !drafts[g.indexes[0]!]!.existing).length,
    update: groups.filter((g) => !!drafts[g.indexes[0]!]!.existing).length,
    same: groups.filter((g) => !!drafts[g.indexes[0]!]!.existing && g.indexes.every((i) => !problems[i] && changesNothing(drafts[i]!, sizes, addStock))).length,
    sizes: drafts.filter((d, i) => !d.skip && isSizeRow(d) && problems[i] !== 'codeOnOther').length,
    skipped: drafts.filter((d) => d.skip).length,
    fix: problems.filter((p) => p !== null).length,
  };
}

/**
 * Jira GRW-770 — the rows that will need a barcode once the file is in: a plain product, or a size, with none of its
 * own. What "Make N barcodes" on the Done screen counts.
 */
export function needingBarcode(drafts: readonly ProductDraft[]): number {
  return drafts.filter((d) => !d.skip && (isSizeRow(d) || !isSized(d.existing)) && !d.barcode.trim() && !(d.existing && !isSizeRow(d) && d.existing.barcode)).length;
}

/** Most new categories one file may make — the API refuses more, so the review says so first. */
export const MAX_NEW_CATEGORIES = 50;

/** The categories this file would make, in the order it first names them; one that is already on the shelf is not new. */
export function newCategoryNames(drafts: readonly ProductDraft[], existing: readonly string[]): string[] {
  const known = new Set(existing.map((n) => n.trim().toLowerCase()));
  const out = new Map<string, string>();
  for (const d of drafts) {
    const name = d.category.trim();
    const key = name.toLowerCase();
    if (d.skip || !name || known.has(key) || out.has(key)) continue;
    out.set(key, name);
  }
  return [...out.values()];
}

/** Rows that match a product already on the shelf and carry a stock number. */
/**
 * Whether a size row names a size the product already has, by its values. Code review 2026-12-01 #9 — a NEW size of a
 * product on the shelf opens with the file's count whichever choice the owner makes, so it is not "not used".
 */
function sizeOnShelf(d: ProductDraft): boolean {
  const values = new Set((d.existing?.optionAxes ?? []).flatMap((a) => a.values.map((v) => v.trim().toLowerCase())));
  return [d.size, d.colour].map((v) => v.trim().toLowerCase()).filter(Boolean).every((v) => values.has(v));
}

const stockOnShelfRows = (drafts: readonly ProductDraft[], sizes: readonly ShelfSize[] = []) =>
  drafts.filter((d) => !d.skip && d.existing && d.stock.trim() !== '' && (!isSizeRow(d) || !isNewSize(d, sizes)));

/** Retail QA 2026-12-29 (blind QA, point 11) — PRODUCTS, as the sentences say: one product with two sizes was "2 products". */
const productsOf = (rows: readonly ProductDraft[]): number => new Set(rows.map(productKey)).size;

/** The products of those rows when the owner left the counts alone: the number is not used, and the owner is told. */
export const stockNotApplied = (drafts: readonly ProductDraft[], addStock = false, sizes: readonly ShelfSize[] = []): number =>
  addStock ? 0 : productsOf(stockOnShelfRows(drafts, sizes));

/** How many products would get stock added, and how many units in all — what the owner is shown before choosing and told after. */
export function stockToAdd(drafts: readonly ProductDraft[], sizes: readonly ShelfSize[] = []): { count: number; units: number } {
  const rows = stockOnShelfRows(drafts, sizes).filter((d) => Number(d.stock) > 0);
  return { count: productsOf(rows), units: rows.reduce((sum, d) => sum + Number(d.stock), 0) };
}

/** Whether the file has any count the owner could choose to add: the choice is only offered then. */
export const hasStockToChoose = (drafts: readonly ProductDraft[], sizes: readonly ShelfSize[] = []): boolean => stockOnShelfRows(drafts, sizes).length > 0;

/**
 * Code review 2026-12-29, ninth pass — the sizes this screen took for NEW (and so sent the count they would open with, and nothing
 * to add) that the API says were already there: their count was not used, and Done names each one. A size the screen knew was
 * there is not one of them: "Leave counts as they are" was the person's choice, and its own line says it.
 */
export function countsNotOpened(result: Pick<ProductImportResult, 'sizesAlreadyThere'>, drafts: readonly ProductDraft[], sizes: readonly ShelfSize[] = []): { name: string; onShelf: number; inFile: number }[] {
  return (result.sizesAlreadyThere ?? []).flatMap((z) => {
    const d = drafts.find((x) => x.row === z.row && !x.skip);
    if (!d?.existing || !isNewSizeRow(d, sizes)) return [];
    return [{ name: `${d.existing.name}, ${[z.option1, z.option2].filter(Boolean).join(' / ')}`, onShelf: z.onShelf, inFile: z.inFile }];
  });
}

/** A file with a size of a product that is on the shelf: whether that size is new can only be told from the shelf's own sizes. */
export const needsSizes = (drafts: readonly ProductDraft[]): boolean => drafts.some((d) => !d.skip && !!d.existing && isSized(d.existing) && isSizeRow(d));

/** The new sizes (of products on the shelf) that open with a count from the file, and the pieces in all: said beside the stock choice. */
export function newSizeStock(drafts: readonly ProductDraft[], sizes: readonly ShelfSize[] = []): { count: number; units: number } {
  const rows = drafts.filter((d) => !d.skip && isNewSizeRow(d, sizes) && Number(d.stock) > 0);
  return { count: rows.length, units: rows.reduce((sum, d) => sum + Number(d.stock), 0) };
}

/** The rows that did not go in, with why — shown while reviewing and again after the import. */
export function notImported(drafts: readonly ProductDraft[]): { row: number; name: string; reason: SkipReason; problem?: ProductProblem }[] {
  return drafts
    .filter((d) => d.skip && d.skipReason)
    .map((d) => ({ row: d.row, name: d.name.trim() || d.existing?.name || '', reason: d.skipReason!, ...(d.skipProblem ? { problem: d.skipProblem } : {}) }));
}

/** Jira GRW-770 (FR-08) — every row with a problem set aside in one go, each keeping its problem to be said after. */
export function skipProblemRows(drafts: readonly ProductDraft[], problems: readonly (ProductProblem | null)[]): ProductDraft[] {
  // QA 2026-12-01 L2 — a NEW product with sizes goes in whole or not at all: skipping one size of it made a product
  // that looked complete on Stock with a size missing. Its other rows are set aside with it, and say why. A row that
  // only repeats a size is the exception: dropping it loses nothing.
  const broken = new Set<string>();
  drafts.forEach((d, i) => {
    if (problems[i] && problems[i] !== 'twice' && !d.skip && !d.existing && isSizeRow(d) && d.name.trim()) broken.add(productKey(d));
  });
  return drafts.map((d, i) => {
    if (d.skip) return d;
    if (problems[i]) return { ...d, skip: true, skipReason: 'problem' as const, skipProblem: problems[i]! };
    if (!d.existing && d.name.trim() && broken.has(productKey(d))) return { ...d, skip: true, skipReason: 'withProduct' as const };
    return d;
  });
}

/**
 * Jira GRW-770 (FR-08) — the rows that did not go in, as a CSV the owner can fix and upload again: the same columns
 * the sample uses, the row's number in their file, and why. `labels` are the column names and reasons in the owner's
 * language.
 */
/**
 * Code review 2026-12-29 #1 — the headings of that file: the row's number, every field under its own name, and why. One list,
 * typed: a field with no heading here does not compile. (The screen's own list left Expiry and Batch out behind a cast, so both
 * columns had an EMPTY heading, and the fixed file came back as "Not used: Column 16, Column 17".)
 */
export function csvHeadings(field: (f: Field) => string, row: string, problem: string): Record<'row' | Field | 'problem', string> {
  return {
    row,
    name: field('name'),
    brand: field('brand'),
    size: field('size'),
    colour: field('colour'),
    price: field('price'),
    stock: field('stock'),
    barcode: field('barcode'),
    sku: field('sku'),
    category: field('category'),
    supplier: field('supplier'),
    gst: field('gst'),
    hsn: field('hsn'),
    cost: field('cost'),
    lowStock: field('lowStock'),
    expiry: field('expiry'),
    batch: field('batch'),
    problem,
  };
}

/**
 * The file as it was read, for `notImportedCsv`: its headings and rows, the match, the fields that are not offered here
 * (`notOffered`) and the columns that were taken out for them (`hiddenColumns`).
 */
export interface ImportedFile {
  headers: readonly string[];
  rows: readonly (readonly string[])[];
  map: ColumnMap;
  without: readonly Field[];
  hidden: Partial<ColumnMap>;
}

/**
 * Code review 2026-12-29, seventh pass #2 — `file`: a field that is not offered here is never read into a row, so its column was
 * written EMPTY, and the owner who uploaded the corrected file lost what the first file had (the cost, for one who is not sent
 * cost; the count fields of a business that keeps no count). Such a column is the file's OWN column now: its original cells under
 * its original heading, where that field's column always was. Not offered and not in the file (or given to another field by this
 * person): no column. Every field that IS offered keeps its column, in the file or not — the review lets it be typed.
 *
 * Retail QA 2026-12-29 (blind QA, point 9) — a column the shop never matched ("Rack no") was dropped, so the corrected file came
 * back without it. Such a column is written at the END, after "Problem", under its own heading with its own cells — unless it has
 * no heading and nothing in it, or it is this file's own "Row" or "Problem" column come back.
 *
 * Security check 2026-12-29 — the file's own headings and cells are written here now, so every cell goes through the dashboard's
 * ONE guard (`lib/csv`): a leading tab or return is a formula to a spreadsheet too, and this file's own copy let both through.
 */
export function notImportedCsv(
  drafts: readonly ProductDraft[],
  labels: { columns: Record<'row' | Field | 'problem', string>; reason: (d: ProductDraft) => string },
  file?: ImportedFile,
): string {
  const order: Array<'row' | Field> = ['row', 'name', 'brand', 'category', 'supplier', 'size', 'colour', 'barcode', 'sku', 'price', 'cost', 'stock', 'gst', 'hsn', 'lowStock', 'expiry', 'batch'];
  /** The file's own column for a field that is not offered here, or -1: it has none, or this person gave it to another field. */
  const own = (c: 'row' | Field): number => {
    const at = c === 'row' || !file ? -1 : (file.hidden[c] ?? -1);
    return at >= 0 && fieldAt(file!.map, at) === null ? at : -1;
  };
  const kept = (c: 'row' | Field) => c === 'row' || !file?.without.includes(c);
  const cols = order.filter((c) => kept(c) || own(c) >= 0);
  const heading = (c: 'row' | Field) => (kept(c) ? labels.columns[c] : file!.headers[own(c)]?.trim() || labels.columns[c]);
  const cell = (d: ProductDraft, c: 'row' | Field) =>
    c === 'row' ? String(d.row) : !kept(c) ? (file!.rows[d.row - 1]?.[own(c)] ?? '') : c === 'name' ? d.name.trim() || d.existing?.name || '' : d[c];
  const written = new Set(cols.map(own).filter((at) => at >= 0));
  // This file's own "Row" and "Problem" columns, come back: known by BOTH headings being there (a shop's own "Row" column is kept).
  const said = [labels.columns.row, labels.columns.problem].map((h) => h.trim().toLowerCase());
  const theirs = (file?.headers ?? []).map((h) => h.trim().toLowerCase());
  const ours = new Set(said.every((h) => theirs.includes(h)) ? said : []);
  const extra = (file?.headers ?? []).flatMap((h, at) => {
    if (fieldAt(file!.map, at) !== null || written.has(at) || ours.has(h.trim().toLowerCase())) return [];
    return h.trim() !== '' || file!.rows.some((r) => (r[at] ?? '').trim() !== '') ? [at] : [];
  });
  const head = [...cols.map(heading), labels.columns.problem, ...extra.map((at) => file!.headers[at] ?? '')].map(csvCell).join(',');
  const lines = drafts
    .filter((d) => d.skip && d.skipReason)
    .map((d) => [...cols.map((c) => cell(d, c)), labels.reason(d), ...extra.map((at) => file!.rows[d.row - 1]?.[at] ?? '')].map(csvCell).join(','));
  // A byte-order mark so Excel opens Hindi and ₹ as written.
  return `\uFEFF${[head, ...lines].join('\r\n')}\r\n`;
}

/** How the owner's columns were read, for the check after the import: each column with what it became, and the ones not used. */
export function mappingSummary(headers: readonly string[], map: ColumnMap): { used: { column: string; field: Field }[]; unused: string[] } {
  const label = (i: number) => headers[i] || '';
  const used: { column: string; field: Field }[] = [];
  const unused: string[] = [];
  headers.forEach((_, i) => {
    const field = fieldAt(map, i);
    if (field) used.push({ column: label(i), field });
    else unused.push(label(i));
  });
  return { used, unused };
}

/**
 * Retail QA 2026-12-29 (blind QA, points 4 and 12) — the fields a file is read for HERE besides the name and the price, in the
 * order the first screen names them. Built from the one list (`notOffered`): the sentence was fixed text, so a shop was not told
 * about Expiry date and Batch, a kitchen not about HSN, and one who is not sent cost was told "bought-for price … is read".
 * Size and Colour have their own sentence.
 */
export function fieldsRead(without: readonly Field[]): Field[] {
  const order: Field[] = ['brand', 'category', 'supplier', 'barcode', 'sku', 'cost', 'stock', 'lowStock', 'gst', 'hsn', 'expiry', 'batch'];
  return order.filter((f) => !without.includes(f));
}

/**
 * A starter file: the headers the importer recognises, and a few rows to show how a line looks.
 *
 * Retail QA 2026-12-29 — headed with the app's own words ("Sell price", "Bought for", "Warn me at"; it said "Price",
 * "Cost", "Low stock"), and with goods any counter keeps: it was one bottle of hair oil, in a sports shop. The screen
 * is not told what KIND of business this is (only which screens it runs), so the rows are plain ones — the product
 * form's own example is a water bottle. The last row shows that a cell may be left empty.
 */
export const SAMPLE_CSV = [
  'Product name,Brand,Category,Barcode,SKU,Sell price,Bought for,Stock,Warn me at,GST %,HSN',
  'Water Bottle 1 litre,Sagar,Bottles,8901234567890,BOT-1L,450,300,12,3,18,73239390',
  'Notebook 200 pages,Navdeep,Stationery,8901234567906,NB-200,60,42,40,10,5,48202000',
  'Carry Bag Large,,Bags,,BAG-L,120,75,25,5,,',
  '',
].join('\n');

/**
 * Jira GRW-770 — for a business with sizes: one plain product, and one sold in size and colour — a row per size, the
 * product's name on every row, its brand, category and tax on the first. A size with no barcode gets one from
 * "Make barcodes" after the import.
 */
export const SAMPLE_SIZED_CSV = [
  'Product name,Brand,Category,Size,Colour,Barcode,SKU,Sell price,Bought for,Stock,GST %,HSN,Warn me at',
  'Badminton Shoes,Yonex,Shoes,7,White,8909876543201,SHO-7W,1999,1240,5,12,64041190,2',
  'Badminton Shoes,,,8,White,8909876543202,SHO-8W,1999,1240,3,,,',
  'Badminton Shoes,,,8,Black,8909876543203,SHO-8B,2099,1300,2,,,',
  'Badminton Shoes,,,9,Black,,SHO-9B,2099,1300,0,,,',
  'Yonex Racket,Yonex,Racket sports,,,8901234567890,RKT-101,1299,885,16,12,95067090,3',
  '',
].join('\n');

/**
 * Retail hardening 2026-11-28 — a delivery of products that come in sizes: one row per size, and only the count. The
 * products must be on the shelf with their sizes already; the file adds what arrived.
 */
export const SAMPLE_SIZES_CSV = 'Product name,Size,Stock\nSchool Shirt,30,10\nSchool Shirt,32,12\nSchool Shirt,34,8\n';

/** A simple menu starter file for uncounted catalogs (restaurants / kitchens): dish name, category, price, GST % and cost. */
export const SAMPLE_MENU_CSV = 'Dish name,Category,Price,GST %,Cost\nButter Chicken,Main Course,320,5,140\nPaneer Tikka,Starters,240,5,90\nGarlic Naan,Breads,60,5,15\n';

/** The sample without one column, heading and cells (the samples have no comma inside a cell). */
function withoutColumn(csv: string, heading: RegExp): string {
  const lines = csv.split('\n');
  const at = lines[0]!.split(',').findIndex((h) => heading.test(h));
  if (at < 0) return csv;
  return lines.map((line) => (line === '' ? line : line.split(',').filter((_, i) => i !== at).join(','))).join('\n');
}

/** The sample file for this business and this person: one who is not sent what things cost gets no "Bought for" column in it. */
export function sampleFor({ counted, sizesOn, seesCost }: { counted: boolean; sizesOn: boolean; seesCost: boolean }): string {
  const csv = !counted ? SAMPLE_MENU_CSV : sizesOn ? SAMPLE_SIZED_CSV : SAMPLE_CSV;
  return seesCost ? csv : withoutColumn(csv, /^(bought for|cost)$/i);
}
