import type { ProductSizes, Size, SizeAxis, SizeGridCell, SizeSeen } from '../../../lib/api-types';
import { sizeLabel } from '../../../lib/till-sizes';
import { countProblem, plainDigits, readNewCount } from '../../typed-count';

/**
 * Jira GRW-598 — the sizes grid, as plain data and pure functions.
 *
 * Nothing here draws anything. The screen holds a `GridState`, calls these to change it, check it and turn it into
 * the one request the server takes, so every rule the owner meets (what a blank means, what is sent, what is
 * retired) is written once and tested without a browser.
 *
 * The rules that matter, in the owner's words:
 * - **A blank cell is a size you do not stock.** A zero is a size you stock and have none of. They are different.
 * - **A size you blank is retired**, not deleted: it keeps its count and its history. Its box stays blank, so its pieces are in
 *   no total here, as in Stock and on the till; any number typed in it, its old one too, puts it back on sale.
 * - **Only what you changed is sent.** A count you did not touch is not sent, so a sale made while the screen was
 *   open is not undone by a stale number. A count you did change goes with the one the screen showed (`seen`).
 * - **The order you type is the order everywhere.**
 */

/** The most values one option can have — the server's own limit. */
export const MAX_VALUES = 40;
/** The most options a product can have. */
export const MAX_AXES = 2;

/** Said to the owner as "Size" and "Colour" until they rename them. */
export const DEFAULT_AXIS_NAMES: readonly [string, string] = ['Size', 'Colour'];

/** Common size sets an owner can add in one tap. */
export const SIZE_PRESET_GROUPS: ReadonlyArray<{ id: 'alpha' | 'waist' | 'free' | 'shoe' | 'shoeUs' | 'shoeEu' | 'ball'; values: readonly string[] }> = [
  { id: 'alpha', values: ['S', 'M', 'L', 'XL', 'XXL'] },
  { id: 'waist', values: ['28', '30', '32', '34', '36', '38'] },
  { id: 'free', values: ['Free size'] },
  // Owner's review, 26 Dec 2026 — a sports shop typed every shoe and ball size by hand: the sets were for clothes only.
  // India sells shoes in UK sizes, so "6" is plain; a US or EU size says which it is ("US 7", "EU 40"), so a list that
  // holds two kinds can never mix them up (owner: "US and UK sizes too — it is not standardised").
  { id: 'shoe', values: ['4', '5', '6', '7', '8', '9', '10', '11', '12'] },
  { id: 'shoeUs', values: ['US 5', 'US 6', 'US 7', 'US 8', 'US 9', 'US 10', 'US 11', 'US 12', 'US 13'] },
  { id: 'shoeEu', values: ['EU 36', 'EU 37', 'EU 38', 'EU 39', 'EU 40', 'EU 41', 'EU 42', 'EU 43', 'EU 44', 'EU 45', 'EU 46'] },
  { id: 'ball', values: ['3', '4', '5'] },
];

/**
 * The quick-add sets for a business that does not count what it sells — a kitchen's Half / Full, a café's cup sizes.
 * A dish has portions, not S–XXL or waist sizes, and never a colour (see `counted` in SizesGrid).
 */
export const PORTION_PRESET_GROUPS: ReadonlyArray<{ id: 'halfFull' | 'cups'; values: readonly string[] }> = [
  { id: 'halfFull', values: ['Half', 'Full'] },
  { id: 'cups', values: ['Small', 'Medium', 'Large'] },
];

/** Common colours an owner can tap to add as columns. */
export const COLOUR_PRESETS: readonly string[] = ['Black', 'White', 'Brown', 'Navy', 'Grey', 'Blue', 'Red', 'Green', 'Beige', 'Pink'];

/** One option as the grid holds it — the same shape the server speaks. */
export type GridAxis = SizeAxis;

/** What the server had when the screen loaded: the baseline every "did it change?" is asked against. */
export interface Baseline {
  version: string | null;
  axes: SizeAxis[];
  sizes: Size[];
}

export interface GridState {
  axes: GridAxis[];
  /** The count typed in each cell, by cell key. '' = not stocked. */
  counts: Record<string, string>;
  /** The price typed on each row (a size's price applies to its whole row), by row key. */
  prices: Record<string, string>;
  /** Rows whose price the owner typed into — only these send a price. */
  priceEdited: Record<string, true>;
  /** 0222 — what one of a row's sizes was bought for, by row key, the same way a price is: '' = the product's own cost. */
  costs: Record<string, string>;
  /** Rows whose cost the owner typed into — only these send a cost. */
  costEdited: Record<string, true>;
}

export const norm = (s: string): string => s.trim().toLowerCase();
const GAP = '\u0000';

/** Which combination a cell is — the same key for 'White' and 'white'. */
export const cellKey = (option1: string, option2: string | null): string => `${norm(option1)}${GAP}${norm(option2 ?? '')}`;
export const rowKey = (option1: string): string => norm(option1);

/** "30 / White" — what a message calls a size. */
export const cellLabel = (option1: string, option2: string | null): string => sizeLabel({ option1, option2 });

/** A list the owner typed or pasted — "24, 26, 28" or one per line — as values, in the order typed, each once. */
export function parseValues(text: string): { values: string[]; repeats: number } {
  const seen = new Set<string>();
  const values: string[] = [];
  let repeats = 0;
  for (const raw of text.split(/[\n,;\t]+/)) {
    const v = raw.replace(/\s+/g, ' ').trim();
    if (v === '') continue;
    if (seen.has(norm(v))) {
      repeats += 1;
      continue;
    }
    seen.add(norm(v));
    values.push(v.slice(0, 40));
  }
  return { values, repeats };
}

/** Adds what was pasted after the values already there, once each, up to the limit. */
export function addValues(current: readonly string[], pasted: string): { values: string[]; repeats: number; tooMany: boolean } {
  const parsed = parseValues(pasted);
  const have = new Set(current.map(norm));
  const values = [...current];
  let repeats = parsed.repeats;
  let tooMany = false;
  for (const v of parsed.values) {
    if (have.has(norm(v))) {
      repeats += 1;
      continue;
    }
    if (values.length >= MAX_VALUES) {
      tooMany = true;
      continue;
    }
    have.add(norm(v));
    values.push(v);
  }
  return { values, repeats, tooMany };
}

/** Moves a value one place up (-1) or down (+1) without touching anything else. */
export function moveValue(values: readonly string[], index: number, by: -1 | 1): string[] {
  const to = index + by;
  if (index < 0 || index >= values.length || to < 0 || to >= values.length) return [...values];
  const next = [...values];
  [next[index], next[to]] = [next[to]!, next[index]!];
  return next;
}

const rupees = (minor: string | null): string => (minor === null ? '' : String(Number(minor) / 100));
/** What a price or cost box holds, in paise; null when blank (the product's own). */
const paise = (text: string | undefined): number | null => ((text ?? '').trim() === '' ? null : Math.round(Number(text) * 100));

/** A price or a cost: both are typed per row, and both mean "the product's own" when blank. */
export type RowMoney = 'priceMinor' | 'costMinor';

/** The figure each row's sizes share, in rupees; '' when they have none of their own or do not agree (mixed). */
function rowFigures(sizes: readonly Size[], field: RowMoney): Record<string, string> {
  const byRow = new Map<string, Set<string>>();
  for (const v of sizes) {
    const row = rowKey(v.option1);
    if (!byRow.has(row)) byRow.set(row, new Set());
    byRow.get(row)!.add(v[field] ?? '');
  }
  const out: Record<string, string> = {};
  for (const [row, set] of byRow) out[row] = set.size === 1 ? rupees([...set][0]! === '' ? null : [...set][0]!) : '';
  return out;
}

/** What a size's box shows: its count, or blank while it is off sale. */
const shownCount = (s: Size): string => (s.active ? String(s.stock) : '');

/** The grid for a product as the server has it. A product with no sizes starts with one empty option. */
export function initialState(sizes: ProductSizes | null): { state: GridState; baseline: Baseline } {
  const axes: GridAxis[] = sizes && sizes.axes.length > 0 ? sizes.axes.map((a) => ({ name: a.name, values: [...a.values] })) : [{ name: DEFAULT_AXIS_NAMES[0], values: [] }];
  const counts: Record<string, string> = {};
  for (const v of sizes?.variants ?? []) counts[cellKey(v.option1, v.option2)] = shownCount(v);
  // A row's price (and cost) is shown when all its sizes share one; when they differ it is left blank (and not sent unless typed over).
  const prices = rowFigures(sizes?.variants ?? [], 'priceMinor');
  const costs = rowFigures(sizes?.variants ?? [], 'costMinor');
  return {
    state: { axes, counts, prices, priceEdited: {}, costs, costEdited: {} },
    baseline: { version: sizes?.version ?? null, axes: sizes?.axes ?? [], sizes: sizes?.variants ?? [] },
  };
}

/** The rows of the grid (first option's values) and its columns (second option's, or one plain column). */
export function layout(state: GridState): { rows: string[]; columns: Array<string | null> } {
  const rows = state.axes[0]?.values ?? [];
  const second = state.axes[1];
  return { rows, columns: second && second.values.length > 0 ? second.values : [null] };
}

/**
 * The sizes that already exist, by cell key — to know what is new, what changed and what a blank retires.
 * When a 1-option product gains a second option (Colour), its existing sizes map to the first colour column.
 */
function existingByKey(baseline: Baseline, state?: GridState): Map<string, Size> {
  const firstCol = state && (state.axes[1]?.values.length ?? 0) > 0 ? state.axes[1]!.values[0]! : null;
  return new Map(baseline.sizes.map((s) => [cellKey(s.option1, s.option2 ?? firstCol), s]));
}

/** The sizes that are off sale and whose box is still blank, by cell key: the screen says so and offers to sell each again. */
export function offSale(state: GridState, baseline: Baseline): Map<string, Size> {
  return new Map([...existingByKey(baseline, state)].filter(([key, s]) => !s.active && (state.counts[key] ?? '').trim() === ''));
}

export type CellIssue = 'count' | 'price' | 'cost';

export interface GridProblem {
  /** A cell or a row, so the screen can mark it. */
  key: string;
  issue: CellIssue;
  label: string;
}

/** A count is blank (not stocked) or what "Add a product" takes: a whole number from 0 to 1,000,000 (QA, 29 Dec 2026). */
export const countOk = (text: string): boolean => countProblem(text) === null;
/** A price is blank (the product's own) or a number from 0 up, to the paisa. */
export const priceOk = (text: string): boolean => text.trim() === '' || (/^\d+(\.\d{1,2})?$/.test(text.trim()) && Number(text) <= 1_000_000);

/** What is wrong with the grid, one entry per bad cell, named by its size — nothing is sent while there is any. */
export function problems(state: GridState): GridProblem[] {
  const out: GridProblem[] = [];
  const { rows, columns } = layout(state);
  for (const row of rows) {
    if (!priceOk(state.prices[rowKey(row)] ?? '')) out.push({ key: rowKey(row), issue: 'price', label: row });
    if (!priceOk(state.costs[rowKey(row)] ?? '')) out.push({ key: `cost:${rowKey(row)}`, issue: 'cost', label: row });
    for (const col of columns) {
      const key = cellKey(row, col);
      if (!countOk(state.counts[key] ?? '')) out.push({ key, issue: 'count', label: cellLabel(row, col) });
    }
  }
  return out;
}

/**
 * True when the save would carry at least one size: a style with no sizes stocked is not a style.
 */
export function anyStocked(state: GridState, baseline: Baseline): boolean {
  return toRequest(state, baseline).cells.some((c) => c.active !== false);
}

/** What a price box keeps: "₹1,200" and "१२००" are 1200. A minus or a letter stays, to be refused (QA, 29 Dec 2026 — "-5" was saved as ₹5). */
export const cleanPrice = (text: string): string => plainDigits(text).replace(/[₹,\s]/g, '').slice(0, 10);

/** Whether a row's sizes loaded with different figures (a price, or a cost). */
export function rowMixed(baseline: Baseline, row: string, field: RowMoney): boolean {
  return new Set(baseline.sizes.filter((s) => rowKey(s.option1) === rowKey(row)).map((s) => s[field] ?? '')).size > 1;
}

/** A figure typed on a row. Only one that differs from what the row had counts as an edit: typing it back is no change. */
function setRowText(state: GridState, baseline: Baseline, row: string, text: string, field: RowMoney): GridState {
  const key = rowKey(row);
  const [values, editedKey] = field === 'priceMinor' ? (['prices', 'priceEdited'] as const) : (['costs', 'costEdited'] as const);
  const edited = { ...state[editedKey] };
  const loaded = rowFigures(baseline.sizes.filter((s) => rowKey(s.option1) === key), field)[key] ?? '';
  // "210.50" is the 210.5 it had. One that cannot be saved ("12.") is an edit until it is a price.
  if (!rowMixed(baseline, row, field) && priceOk(text) && paise(text) === paise(loaded)) delete edited[key];
  else edited[key] = true;
  return { ...state, [values]: { ...state[values], [key]: text }, [editedKey]: edited };
}

/** A price typed on a row. */
export const setPriceText = (state: GridState, baseline: Baseline, row: string, text: string): GridState => setRowText(state, baseline, row, text, 'priceMinor');
/** 0222 — a cost typed on a row: what one of its sizes was bought for. */
export const setCostText = (state: GridState, baseline: Baseline, row: string, text: string): GridState => setRowText(state, baseline, row, text, 'costMinor');

/** Takes a value out of an option, with its counts (and, for a size, its price). The screen offers this only for a value no size has. */
export function removeValue(state: GridState, axisIndex: 0 | 1, value: string): GridState {
  const gone = norm(value);
  const axes = state.axes.map((a, at) => (at === axisIndex ? { ...a, values: a.values.filter((v) => norm(v) !== gone) } : a));
  const counts = Object.fromEntries(Object.entries(state.counts).filter(([key]) => key.split(GAP)[axisIndex] !== gone));
  const prices = { ...state.prices };
  const priceEdited = { ...state.priceEdited };
  const costs = { ...state.costs };
  const costEdited = { ...state.costEdited };
  if (axisIndex === 0) {
    delete prices[gone];
    delete priceEdited[gone];
    delete costs[gone];
    delete costEdited[gone];
  }
  return { ...state, axes, counts, prices, priceEdited, costs, costEdited };
}

/** A second option, empty, named Colour until the owner renames it. */
export function addSecondAxis(state: GridState): GridState {
  if (state.axes.length > 1) return state;
  return { ...state, axes: [...state.axes.slice(0, 1), { name: DEFAULT_AXIS_NAMES[1], values: [] }] };
}

/**
 * Adds values to an option (creating the second option if needed). When the first colour is added to a 1-option grid,
 * any counts already in the plain size rows move into that first colour column so nothing vanishes.
 */
export function addAxisValues(state: GridState, axisIndex: 0 | 1, pasted: string): { state: GridState; repeats: number; tooMany: boolean } {
  const withAxis = axisIndex === 1 && state.axes.length === 1 ? addSecondAxis(state) : state;
  const axis = withAxis.axes[axisIndex] ?? { name: DEFAULT_AXIS_NAMES[axisIndex], values: [] };
  const hadSecondValues = axisIndex === 1 && axis.values.length > 0;
  const r = addValues(axis.values, pasted);
  const axes = withAxis.axes.map((a, at) => (at === axisIndex ? { ...a, values: r.values } : a));
  const counts = { ...withAxis.counts };
  if (axisIndex === 1 && !hadSecondValues && r.values.length > 0) {
    const firstCol = r.values[0]!;
    for (const row of axes[0]?.values ?? []) {
      const plainKey = cellKey(row, null);
      const colKey = cellKey(row, firstCol);
      if ((counts[plainKey] ?? '') !== '' && (counts[colKey] ?? '') === '') {
        counts[colKey] = counts[plainKey]!;
        delete counts[plainKey];
      }
    }
  }
  return { state: { ...withAxis, axes, counts }, repeats: r.repeats, tooMany: r.tooMany };
}

/** Takes the second option away, with every count that was in a colour column (restoring 1-option baseline counts when present). */
export function removeSecondAxis(state: GridState, baseline?: Baseline): GridState {
  const counts = Object.fromEntries(Object.entries(state.counts).filter(([key]) => (key.split(GAP)[1] ?? '') === ''));
  if (baseline && baseline.axes.length === 1) {
    for (const s of baseline.sizes) {
      if (s.option2 === null) counts[cellKey(s.option1, null)] = shownCount(s);
    }
  }
  return { ...state, axes: state.axes.slice(0, 1), counts };
}

/**
 * Whether a second option is blocked. Since saving a second option now upgrades existing 1-option sizes into the first
 * colour column, a second option can always be added when the product has only one option.
 */
export const secondOptionBlocked = (_state: GridState, _baseline: Baseline): boolean => false;

/** Sizes that exist and are on the shelf now but whose cell is blank: saving retires them. */
export function willRetire(state: GridState, baseline: Baseline): Size[] {
  const stocked = new Set<string>();
  const { rows, columns } = layout(state);
  const firstCol = (state.axes[1]?.values.length ?? 0) > 0 ? state.axes[1]!.values[0]! : null;
  for (const row of rows) for (const col of columns) if ((state.counts[cellKey(row, col)] ?? '').trim() !== '') stocked.add(cellKey(row, col));
  return baseline.sizes.filter((s) => s.active && !stocked.has(cellKey(s.option1, s.option2 ?? firstCol)));
}

/** The axes as the server takes them: named, each value once, in order. */
function requestAxes(state: GridState): SizeAxis[] {
  return state.axes.filter((a) => a.values.length > 0).map((a) => ({ name: a.name.trim() || DEFAULT_AXIS_NAMES[state.axes.indexOf(a)] || DEFAULT_AXIS_NAMES[0], values: a.values }));
}

/** What a save sends of a row's price and cost: only what was typed there, in paise; blank clears it to the product's own. */
function rowMoney(state: GridState, row: string): Pick<SizeGridCell, RowMoney> {
  const key = rowKey(row);
  return { ...(state.priceEdited[key] ? { priceMinor: paise(state.prices[key]) } : {}), ...(state.costEdited[key] ? { costMinor: paise(state.costs[key]) } : {}) };
}

/**
 * The one request. A cell is sent for every size that is stocked (so it stays on the shelf); its COUNT only if it is
 * new or the owner changed it, and its PRICE (or COST) only if the owner typed into that box on its row. A retired size's box is blank
 * until a number is typed: left out, it stays retired; sent, it is on sale again. A size on the shelf with a blank cell is left out,
 * which retires it. A price typed on the row of a size that is off goes with `active: false`, so it is saved and the size stays off. `seen` is the count the screen showed for every size whose count or sale this save changes.
 */
export function toRequest(state: GridState, baseline: Baseline): { axes: SizeAxis[]; cells: SizeGridCell[]; version?: string; seen?: SizeSeen[] } {
  const byKey = existingByKey(baseline, state);
  const { rows, columns } = layout(state);
  const cells: SizeGridCell[] = [];
  const seen: SizeSeen[] = willRetire(state, baseline).map((s) => ({ variantId: s.id, stock: s.stock }));
  for (const row of rows) {
    for (const col of columns) {
      const key = cellKey(row, col);
      const typed = (state.counts[key] ?? '').trim();
      const was = byKey.get(key);
      const money = rowMoney(state, row);
      if (typed === '') {
        // Off sale, or put off by this save: a price typed on its row is saved with it, and it stays off.
        if (was && Object.keys(money).length > 0) cells.push({ option1: row, ...(col !== null ? { option2: col } : {}), active: false, ...money });
        continue;
      }
      // Save is off while a count is refused (`problems`); were one sent, it is not a number, so the server refuses the save.
      const count = readNewCount(typed) ?? Number.NaN;
      if (was && (!was.active || count !== was.stock)) seen.push({ variantId: was.id, stock: was.stock });
      const cell: SizeGridCell = { option1: row, ...(col !== null ? { option2: col } : {}) };
      if (!was || count !== was.stock) cell.stock = count;
      cells.push({ ...cell, ...money });
    }
  }
  return { axes: requestAxes(state), cells, ...(baseline.version ? { version: baseline.version } : {}), ...(seen.length > 0 ? { seen } : {}) };
}

/** A name is saved without the spaces around it. */
const sameName = (a: string, b: string): boolean => a.trim() === b.trim();

/** Whether anything differs from what the server has — the Save bar lights only for a real change. */
export function isDirty(state: GridState, baseline: Baseline): boolean {
  const same = (a: GridAxis[], b: SizeAxis[]) => a.length === b.length && a.every((x, i) => sameName(x.name, b[i]!.name) && x.values.length === b[i]!.values.length && x.values.every((v, j) => v === b[i]!.values[j]));
  const current = state.axes.filter((a) => a.values.length > 0);
  if (!same(current, baseline.axes)) return true;
  if (Object.keys(state.priceEdited).length > 0 || Object.keys(state.costEdited).length > 0) return true;
  const { rows, columns } = layout(state);
  const byKey = existingByKey(baseline, state);
  const firstCol = (state.axes[1]?.values.length ?? 0) > 0 ? state.axes[1]!.values[0]! : null;
  const stocked = new Set<string>();
  for (const row of rows) {
    for (const col of columns) {
      const key = cellKey(row, col);
      const typed = (state.counts[key] ?? '').trim();
      const was = byKey.get(key);
      if (typed !== '') stocked.add(key);
      if (typed !== '' && (!was || !was.active || readNewCount(typed) !== was.stock)) return true;
    }
  }
  return baseline.sizes.some((s) => s.active && !stocked.has(cellKey(s.option1, s.option2 ?? firstCol)));
}

/** Values that already have a size on them: the owner may not take these out of the option (retire the size instead). */
export function lockedValues(baseline: Baseline, axisIndex: 0 | 1): Set<string> {
  return new Set(baseline.sizes.map((s) => norm(axisIndex === 0 ? s.option1 : (s.option2 ?? ''))).filter((v) => v !== ''));
}

/**
 * A business that does not count what it sells has no count to type, so every size on the screen is one it sells. The
 * model still reads a blank box as "not sold" (that is retail's rule), so a portion with no box of its own gets "0" —
 * the same count every dish's sizes already carry — and is saved like any other. A count already loaded is left alone, and so is a
 * size off sale (`baseline` says which): filled in, it would go back on the menu by itself.
 */
export function fillUncounted(state: GridState, baseline?: Baseline): GridState {
  const { rows, columns } = layout(state);
  const off = baseline ? offSale(state, baseline) : null;
  let counts: Record<string, string> | null = null;
  for (const row of rows) {
    for (const col of columns) {
      const key = cellKey(row, col);
      if ((state.counts[key] ?? '').trim() !== '' || off?.has(key)) continue;
      counts ??= { ...state.counts };
      counts[key] = '0';
    }
  }
  return counts ? { ...state, counts } : state;
}

/** The same without the counts `fillUncounted` put in for a value with no size yet: what is left is what was typed. */
export function withoutFilled(state: GridState, baseline: Baseline): GridState {
  const sizes = existingByKey(baseline, state);
  return { ...state, counts: Object.fromEntries(Object.entries(state.counts).filter(([key, count]) => count !== '0' || sizes.has(key))) };
}

/** Something the owner changed that somebody else changed meanwhile, and what it is now. `stays`: a value taken out here that is in use now; `gone`: one the other person took out;
 * `other`: their order of a list, their name for an option or their cost, which the next save goes over. */
export type Clash = { key: string; label: string } & ({ kind: 'count'; count: number } | { kind: 'off' } | { kind: 'stays' } | { kind: 'gone' } | { kind: 'other' } | { kind: 'price'; priceMinor: string | null });

const sameValues = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((v, i) => v === b[i]);
/** The values every one of the lists has, in the first one's order. */
const sharedOrder = (list: readonly string[], ...others: ReadonlyArray<readonly string[]>): string[] => list.map(norm).filter((v) => others.every((l) => l.some((x) => norm(x) === v)));

/**
 * One option's values with both people's changes, in the owner's own order if they changed the list. A value the other person took out
 * goes, unless something is typed in it here (`touched`); one the owner took out stays out, unless a size holds it now (`used`).
 */
function mergeValues(mine: readonly string[], was: readonly string[], now: readonly string[], touched: ReadonlySet<string>, used: ReadonlySet<string>): string[] {
  const [inMine, inWas, inNow] = [mine, was, now].map((list) => new Set(list.map(norm)));
  if (!sameValues(mine, was)) {
    const kept = mine.filter((v) => !inWas!.has(norm(v)) || inNow!.has(norm(v)) || touched.has(norm(v)));
    return [...kept, ...now.filter((v) => !inMine!.has(norm(v)) && (!inWas!.has(norm(v)) || used.has(norm(v))))];
  }
  const values = [...now];
  mine.forEach((v, at) => {
    if (inNow!.has(norm(v)) || !touched.has(norm(v))) return;
    // Back in its own place: after the value it stood behind.
    values.splice(at === 0 ? 0 : values.findIndex((x) => norm(x) === norm(mine[at - 1]!)) + 1 || values.length, 0, v);
  });
  return values;
}

/**
 * QA, 29 Dec 2026 — a save refused because the sizes changed meanwhile. The grid is put on top of what is there now: a box the owner
 * did not touch shows the new number, and everything they typed stays typed. `clashes` are the boxes both people changed, for the
 * screen to name; the next save is made from the new numbers, so it goes through on purpose. Nothing the owner did is left out without
 * being in `clashes`: with none, and nothing left to save, what they asked for is what is there.
 */
export function putOnTop(state: GridState, baseline: Baseline, current: ProductSizes): { state: GridState; baseline: Baseline; clashes: Clash[] } {
  const fresh = initialState(current);
  const same = (a: string, b: string): boolean => (a.trim() === '' || b.trim() === '' ? a.trim() === b.trim() : readNewCount(a) === readNewCount(b));
  const wasByKey = existingByKey(baseline, state);
  const { rows, columns } = layout(state);
  /** Every box whose number the owner changed. */
  const typedIn = rows.flatMap((row) =>
    columns.flatMap((col) => {
      const typed = state.counts[cellKey(row, col)] ?? '';
      const was = wasByKey.get(cellKey(row, col));
      return same(typed, was ? shownCount(was) : '') ? [] : [{ row, col, typed, was }];
    }),
  );
  const clashes: Clash[] = [];
  const axes: GridAxis[] = [];
  for (let i = 0; i < Math.max(state.axes.length, current.axes.length); i++) {
    const [mine, was, now] = [state.axes[i], baseline.axes[i], current.axes[i]];
    const touched = new Set(typedIn.map((c) => norm((i === 0 ? c.row : c.col) ?? '')));
    if (i === 0) for (const row of [...Object.keys(state.priceEdited), ...Object.keys(state.costEdited)]) touched.add(row);
    const used = new Set(current.variants.map((s) => norm((i === 0 ? s.option1 : s.option2) ?? '')));
    const values = mergeValues(mine?.values ?? [], was?.values ?? [], now?.values ?? [], touched, used);
    // The name typed here, or theirs. A new option's own "Size" or "Colour" was typed by nobody, and theirs typed here too is no change.
    const typedName = mine !== undefined && !sameName(mine.name, was?.name ?? DEFAULT_AXIS_NAMES[i]!) && !(now && sameName(mine.name, now.name));
    // An option with no value yet stays only where the owner opened it to type in.
    if (values.length > 0 || i === 0 || (mine && mine.values.length === 0)) axes.push({ name: (typedName ? mine : (now ?? mine))?.name ?? '', values });
    const shown = axes[i];
    if (shown && now) {
      const lists = [now.values, shown.values, ...(was ? [was.values] : [])];
      const [theirs, ours, before] = [now.values, shown.values, was?.values].map((list) => list && sharedOrder(list, ...lists));
      if (!sameValues(theirs!, ours!) && !(before && sameValues(theirs!, before))) clashes.push({ key: `order:${i}`, label: shown.name, kind: 'other' });
      if (typedName && !(was && sameName(now.name, was.name))) clashes.push({ key: `name:${i}`, label: shown.name, kind: 'other' });
    }
    for (const v of was?.values ?? []) {
      const has = (list?: SizeAxis) => list?.values.some((x) => norm(x) === norm(v)) ?? false;
      if (has(mine) && !has(now)) clashes.push({ key: i === 0 ? cellKey(v, null) : cellKey('', v), label: v, kind: 'gone' });
    }
    for (const v of values) {
      const tookOut = was?.values.some((x) => norm(x) === norm(v)) && !mine?.values.some((x) => norm(x) === norm(v));
      if (tookOut) clashes.push({ key: i === 0 ? cellKey(v, null) : cellKey('', v), label: v, kind: 'stays' });
    }
  }
  const base: GridState = { ...fresh.state, axes };
  const nowByKey = existingByKey(fresh.baseline, base);
  const nowKeys = new Map([...nowByKey].map(([key, s]) => [s.id, key]));
  const counts: Record<string, string> = Object.fromEntries([...nowByKey].map(([key, s]) => [key, shownCount(s)]));
  const firstCol = layout(base).columns[0] ?? null;

  for (const { row, col, typed, was } of typedIn) {
    const key = (was && nowKeys.get(was.id)) ?? cellKey(row, col ?? firstCol);
    counts[key] = typed;
    const now = nowByKey.get(key);
    if (!now || same(typed, shownCount(now)) || (was && was.stock === now.stock && was.active === now.active)) continue;
    const label = cellLabel(now.option1, now.option2);
    clashes.push(now.active || was?.active === false ? { key, label, kind: 'count', count: now.stock } : { key, label, kind: 'off' });
  }

  let next: GridState = { ...base, counts };
  const wasById = new Map(baseline.sizes.map((s) => [s.id, s]));
  for (const row of Object.keys(state.priceEdited)) {
    next = setPriceText(next, fresh.baseline, row, state.prices[row] ?? '');
    const moved = current.variants.find((s) => rowKey(s.option1) === row && (wasById.get(s.id)?.priceMinor ?? null) !== s.priceMinor);
    if (moved && next.priceEdited[row]) clashes.push({ key: row, label: moved.option1, kind: 'price', priceMinor: moved.priceMinor });
  }
  for (const row of Object.keys(state.costEdited)) {
    next = setCostText(next, fresh.baseline, row, state.costs[row] ?? '');
    const moved = current.variants.find((s) => rowKey(s.option1) === row && (wasById.get(s.id)?.costMinor ?? null) !== (s.costMinor ?? null));
    if (moved && next.costEdited[row]) clashes.push({ key: `cost:${row}`, label: moved.option1, kind: 'other' });
  }
  return { state: next, baseline: fresh.baseline, clashes };
}

/** The clashes said before, after the page was read once more: one still so stays, with its note beside it. */
export function withEarlier(earlier: readonly Clash[], next: { state: GridState; baseline: Baseline; clashes: Clash[] }): Clash[] {
  const { state, baseline } = next;
  const sizes = existingByKey(baseline, state);
  const lists = (list: readonly string[] | undefined, v: string) => list?.some((x) => norm(x) === norm(v)) ?? false;
  const still = (c: Clash): boolean => {
    const typed = state.counts[c.key] ?? '';
    const axis = c.key.startsWith(GAP) ? 1 : 0;
    switch (c.kind) {
      case 'count':
        return sizes.get(c.key)?.stock === c.count && readNewCount(typed) !== c.count;
      case 'off':
        return sizes.get(c.key)?.active === false && typed.trim() !== '';
      case 'price':
        return state.priceEdited[c.key] === true;
      case 'gone':
        return !lists(baseline.axes[axis]?.values, c.label);
      case 'stays':
        return lists(baseline.axes[axis]?.values, c.label) && lists(state.axes[axis]?.values, c.label);
      case 'other': {
        if (c.key.startsWith('cost:')) return state.costEdited[c.key.slice(5)] === true;
        const [here, theirs] = [state.axes, baseline.axes].map((axes) => axes[Number(c.key.slice(-1))]);
        if (!here || !theirs) return false;
        return c.key.startsWith('name:') ? !sameName(here.name, theirs.name) : !sameValues(sharedOrder(here.values, theirs.values), sharedOrder(theirs.values, here.values));
      }
    }
  };
  return [...earlier.filter((c) => still(c) && !next.clashes.some((n) => n.key === c.key)), ...next.clashes];
}
