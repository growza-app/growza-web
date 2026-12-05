import { isTooFarDate, MAX_BATCH_NO, parsePackDate } from '@growza-app/shared';
import type { Product, ProductImportItem, ProductImportSize, ShelfSize } from '../lib/api-types';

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
  { key: 'price', required: true, hints: ['mrp', 'selling price', 'selling', 'sale price', 'price', 'rate', 'amount', 'sp', 'कीमत', 'मूल्य', 'दाम', 'एमआरपी'] },
  { key: 'stock', required: false, hints: ['stock', 'qty', 'quantity', 'opening', 'on hand', 'units', 'count', 'closing stock', 'मात्रा', 'स्टॉक'] },
  { key: 'barcode', required: false, hints: ['barcode', 'bar code', 'ean', 'upc', 'gtin', 'बारकोड'] },
  { key: 'sku', required: false, hints: ['sku', 'item code', 'product code', 'article code', 'article no'] },
  { key: 'category', required: false, hints: ['category', 'group', 'type', 'department', 'section', 'श्रेणी', 'कैटेगरी'] },
  // Jira GRW-775 FR-04 — who the product usually comes from, by name. The headers billing software writes ("Party Name", "Vendor").
  { key: 'supplier', required: false, hints: ['supplier', 'vendor', 'party', 'distributor', 'wholesaler', 'सप्लायर', 'विक्रेता'] },
  { key: 'gst', required: false, hints: ['gst', 'igst', 'tax rate', 'tax', 'vat', 'जीएसटी'] },
  { key: 'hsn', required: false, hints: ['hsn', 'sac'] },
  { key: 'cost', required: false, hints: ['cost price', 'cost', 'purchase', 'purch', 'purchase rate', 'buying', 'cp', 'लागत', 'खरीद'] },
  { key: 'lowStock', required: false, hints: ['low stock', 'reorder', 'min stock', 'minimum', 'threshold', 'alert'] },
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

// Letters of any script, their vowel signs and digits: a Hindi header ("कीमत") is words too, not punctuation.
const words = (header: string) => header.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
const hasHint = (header: string, hint: string) => new RegExp(`(^| )${hint}( |$)`).test(words(header));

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

/** Jira GRW-770 — the map as `header → field`, for the API to remember. Columns not used are left out. */
export function toRemembered(headers: readonly string[], map: ColumnMap): Record<string, Field> {
  const out: Record<string, Field> = {};
  for (const f of FIELDS) {
    const header = map[f.key] >= 0 ? headers[map[f.key]]?.trim() : '';
    if (header) out[header] = f.key;
  }
  return out;
}

/** Best-guess mapping so a conventionally named sheet needs no work at all. */
export function suggest(headers: string[]): ColumnMap {
  const used = new Set<number>();
  const out = {} as ColumnMap;
  for (const key of FIELDS.map((f) => f.key)) out[key] = -1;
  for (const key of CLAIM_ORDER) {
    const field = FIELDS.find((f) => f.key === key)!;
    const i = headers.findIndex((h, idx) => !used.has(idx) && field.hints.some((hint) => hasHint(h, hint)));
    out[key] = i;
    if (i >= 0) used.add(i);
  }
  return out;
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

/** The shelf's own lookup: a barcode first (the surest), then a SKU, then the name. Retired products are found by name only — their codes are free. */
export function matchExisting(d: Pick<ProductDraft, 'name' | 'barcode' | 'sku'>, shelf: readonly Product[]): Product | null {
  const barcode = d.barcode.trim().toLowerCase();
  if (barcode) {
    const hit = shelf.find((p) => p.active && p.barcode?.toLowerCase() === barcode);
    if (hit) return hit;
  }
  const sku = d.sku.trim().toLowerCase();
  if (sku) {
    const hit = shelf.find((p) => p.active && p.sku?.toLowerCase() === sku);
    if (hit) return hit;
  }
  const name = d.name.trim().toLowerCase();
  return name ? (shelf.find((p) => p.name.trim().toLowerCase() === name) ?? null) : null;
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
 * The file's rows as drafts. A row with a negative number is NOT imported — it starts skipped, with the reason, and
 * is listed after the import; the owner can include it and fix the number. A product named twice starts skipped for
 * its repeat.
 */
export function buildDrafts(rows: string[][], map: ColumnMap, shelf: readonly Product[]): ProductDraft[] {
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
    draft.existing = matchExisting(draft, shelf);
    // A Size cell like "8 / White" with no colour is the size and the colour, the way a delivery file writes it — but
    // only for a product already sold in two options. Code review 2026-12-01 #3: "S/M" is one size of a shirt and
    // "32/34" one size of jeans, and splitting them made a second option nobody asked for.
    if (!draft.colour && draft.size.includes('/') && (draft.existing?.optionAxes?.length ?? 0) === 2) {
      const [first, ...rest] = draft.size.split('/');
      draft.size = first!.trim();
      draft.colour = rest.join('/').trim();
    }
    const negative = negativeReason(draft);
    if (negative) {
      draft.skip = true;
      draft.skipReason = negative;
      return draft;
    }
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
  | 'sizeRetired'
  | 'expiryNeeded'
  | 'expiryNotDate'
  | 'expiryPast'
  | 'expiryTooFar';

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
  /** Jira GRW-783 — the business's own day (YYYY-MM-DD): a pack dated before it has already expired. '' = not checked here. */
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
  if (!addStock || !d.existing?.hasExpiry || !(Number(d.stock) > 0)) return null;
  if (d.expiry.trim() === '') return 'expiryNeeded';
  const date = parsePackDate(d.expiry);
  if (date === null) return 'expiryNotDate';
  if (today && date < today) return 'expiryPast';
  // QA fix pass 2 — "2100" for "2010": more than 10 years ahead is refused, as the API refuses it.
  if (today && isTooFarDate(date, today)) return 'expiryTooFar';
  return null;
}

/** QA 2026-12-01 D3 — the cell a problem is about, so it is said under that field; null for one that is about the whole row. */
export function problemField(p: ProductProblem): Field | null {
  switch (p) {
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
  if (d.name.trim().length > 120 || d.category.trim().length > 60 || d.sku.trim().length > 40 || d.barcode.trim().length > 64 || d.brand.trim().length > 60 || d.supplier.trim().length > 60) return 'tooLong';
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
  if (!d.existing?.hasExpiry) return {};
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
    if (d.skip || (!d.existing && !d.name.trim()) || productKey(d) !== key) continue;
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
  for (const g of groupRows(drafts)) {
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
export function toItems(drafts: readonly ProductDraft[], addStock = false, names: AxisNames = { size: 'Size', colour: 'Colour' }): ProductImportItem[] {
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
      if (addStock && Number(d.stock) > 0) Object.assign(size, { addStock: Number(d.stock) }, datesOf(d));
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
}

export function countDrafts(drafts: readonly ProductDraft[], problems: readonly (ProductProblem | null)[]): ImportCounts {
  const groups = groupRows(drafts);
  return {
    create: groups.filter((g) => !drafts[g.indexes[0]!]!.existing).length,
    update: groups.filter((g) => !!drafts[g.indexes[0]!]!.existing).length,
    sizes: drafts.filter((d) => !d.skip && isSizeRow(d)).length,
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

const stockOnShelfRows = (drafts: readonly ProductDraft[]) =>
  drafts.filter((d) => !d.skip && d.existing && d.stock.trim() !== '' && (!isSizeRow(d) || sizeOnShelf(d)));

/** Those rows when the owner left the counts alone: the number is not used, and the owner is told. */
export const stockNotApplied = (drafts: readonly ProductDraft[], addStock = false): number => (addStock ? 0 : stockOnShelfRows(drafts).length);

/** How many products would get stock added, and how many units in all — what the owner is shown before choosing and told after. */
export function stockToAdd(drafts: readonly ProductDraft[]): { count: number; units: number } {
  const rows = stockOnShelfRows(drafts).filter((d) => Number(d.stock) > 0);
  return { count: rows.length, units: rows.reduce((sum, d) => sum + Number(d.stock), 0) };
}

/** Whether the file has any count the owner could choose to add: the choice is only offered then. */
export const hasStockToChoose = (drafts: readonly ProductDraft[]): boolean => stockOnShelfRows(drafts).length > 0;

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

/** A cell of a CSV line: quoted when it holds a comma, a quote or a line break. A leading = + - @ that a spreadsheet would run as a formula is neutralised; a negative number stays a number. */
function csvCell(value: string): string {
  const safe = /^[=+@]/.test(value) || (/^-/.test(value) && !/^-\d+(\.\d+)?$/.test(value)) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/**
 * Jira GRW-770 (FR-08) — the rows that did not go in, as a CSV the owner can fix and upload again: the same columns
 * the sample uses, the row's number in their file, and why. `labels` are the column names and reasons in the owner's
 * language.
 */
export function notImportedCsv(drafts: readonly ProductDraft[], labels: { columns: Record<'row' | Field | 'problem', string>; reason: (d: ProductDraft) => string }): string {
  const cols: Array<'row' | Field> = ['row', 'name', 'brand', 'category', 'supplier', 'size', 'colour', 'barcode', 'sku', 'price', 'cost', 'stock', 'gst', 'hsn', 'lowStock', 'expiry', 'batch'];
  const head = [...cols.map((c) => labels.columns[c]), labels.columns.problem].map(csvCell).join(',');
  const lines = drafts
    .filter((d) => d.skip && d.skipReason)
    .map((d) => [...cols.map((c) => (c === 'row' ? String(d.row) : c === 'name' ? d.name.trim() || d.existing?.name || '' : d[c])), labels.reason(d)].map(csvCell).join(','));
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

/** A starter file: the headers the importer recognises, and one row to show how a line looks. */
export const SAMPLE_CSV = 'Product name,Brand,Barcode,Price,Stock,GST %,HSN,Cost,SKU,Category,Low stock\nArgan Hair Oil 100ml,Moroccan Gold,8901234567890,450,12,18,33059090,300,ARG-100,Hair care,3\n';

/**
 * Jira GRW-770 — for a business with sizes: one plain product, and one sold in size and colour — a row per size, the
 * product's name on every row, its brand, category and tax on the first. A size with no barcode gets one from
 * "Make barcodes" after the import.
 */
export const SAMPLE_SIZED_CSV = [
  'Product name,Brand,Category,Size,Colour,Barcode,SKU,Price,Cost,Stock,GST %,HSN,Low stock',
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
