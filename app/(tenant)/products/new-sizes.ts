import type { SizeAxis, SizeGridCell } from '../lib/api-types';
import { sizeLabel } from '../lib/till-sizes';
import { DEFAULT_AXIS_NAMES, MAX_VALUES, norm, SIZE_PRESET_GROUPS } from './[id]/sizes/grid-model';
import { countProblem, readNewCount } from './typed-count';

export { countProblem, MAX_COUNT, readNewCount } from './typed-count';

/**
 * Retail QA, 25 Dec 2026 — owner: "there is no way to add colours or sizes when we add a new product". Sizes lived on a
 * second screen reached only by "Save & add sizes". Now the add form itself takes them: tap the sizes and colours it
 * comes in, Save, and the sizes screen opens with every size already there, waiting for its count.
 *
 * Plain data and pure functions; the form draws them.
 */

/** The sizes the add form offers in one tap: letters, waists, one size. The sizes screen offers the same sets. */
export const NEW_SIZE_CHOICES: readonly string[] = ['S', 'M', 'L', 'XL', 'XXL', '28', '30', '32', '34', '36', '38', 'Free size'];

/** Owner's review, 26 Dec 2026 — whole sets the add form adds in one tap, beside the single chips: shoe and ball sizes. */
export const NEW_SIZE_SETS = SIZE_PRESET_GROUPS.filter((g) => g.id === 'shoe' || g.id === 'ball');

const group = (id: (typeof SIZE_PRESET_GROUPS)[number]['id']) => SIZE_PRESET_GROUPS.find((g) => g.id === id)!;

/**
 * Owner, 26 Dec 2026 — "I picked the category Shoes: why does it show S, M, L, XL, 30, 32?" The sizes offered follow the
 * category's name: shoes get shoe sizes, balls get ball sizes, anything else the clothes sizes. A business names its own
 * categories, so the name is read for the word, in English or Hindi; a name that says neither keeps the clothes sizes.
 */
export type SizeKind = 'shoe' | 'ball' | 'clothes';
const SHOE_WORDS = /shoe|footwear|sneaker|boot|sandal|slipper|chappal|floater|spike|जूत|चप्पल|सैंडल|फुटवियर/i;
const BALL_WORDS = /\bballs?\b|गेंद|बॉल/i;
export function sizeKindFor(categoryName: string | null | undefined): SizeKind {
  const name = (categoryName ?? '').trim();
  if (SHOE_WORDS.test(name)) return 'shoe';
  if (BALL_WORDS.test(name)) return 'ball';
  return 'clothes';
}

/** The single chips the add form shows first for a kind, and the whole sets beside them. */
export function sizeChoicesFor(kind: SizeKind): { chips: readonly string[]; sets: typeof SIZE_PRESET_GROUPS } {
  if (kind === 'shoe') return { chips: group('shoe').values, sets: [group('shoe'), group('shoeUs'), group('shoeEu')] };
  if (kind === 'ball') return { chips: group('ball').values, sets: [] };
  return { chips: NEW_SIZE_CHOICES, sets: NEW_SIZE_SETS };
}

/** Adds a value, or takes it away if it is already there (case and spaces ignored). Never more than the server takes. */
export function toggleValue(list: readonly string[], value: string): string[] {
  const v = value.trim();
  if (v === '') return [...list];
  const at = list.findIndex((x) => norm(x) === norm(v));
  if (at >= 0) return list.filter((_, i) => i !== at);
  return list.length >= MAX_VALUES ? [...list] : [...list, v];
}

/** Adds what was typed in "Other size" / "Other colour": each comma-separated value once, in the order typed. */
export function addTyped(list: readonly string[], typed: string): string[] {
  let next = [...list];
  for (const part of typed.split(',')) {
    const v = part.trim();
    if (v !== '' && !next.some((x) => norm(x) === norm(v)) && next.length < MAX_VALUES) next = [...next, v];
  }
  return next;
}

export const has = (list: readonly string[], value: string): boolean => list.some((x) => norm(x) === norm(value));

/**
 * The one request the sizes screen's own save sends (PUT /products/:id/variants), for a product just made: every size ×
 * colour as a stocked size with none counted yet. Sizes alone, or colours alone, give one option; both give two.
 * Null when nothing was picked: the product is saved as it always was.
 */
export function newSizeGrid(
  sizes: readonly string[],
  colours: readonly string[],
  counts: Readonly<Record<string, string>> = {},
): { axes: SizeAxis[]; cells: SizeGridCell[] } | null {
  const axes: SizeAxis[] = [];
  if (sizes.length > 0) axes.push({ name: DEFAULT_AXIS_NAMES[0], values: inSizeOrder(sizes) });
  if (colours.length > 0) axes.push({ name: DEFAULT_AXIS_NAMES[1], values: [...colours] });
  if (axes.length === 0) return null;
  const [first, second] = axes;
  const cells: SizeGridCell[] = [];
  for (const a of first!.values) {
    if (second) for (const b of second.values) cells.push({ option1: a, option2: b, stock: countOf(counts, a, b) });
    else cells.push({ option1: a, option2: null, stock: countOf(counts, a, null) });
  }
  return { axes, cells };
}

/**
 * Owner, 26 Dec 2026 — "6 number ke 10 shoes, 8 number ke alag: can I do it on this screen?" The add form now takes each
 * size's count beside its chips, so Save makes the product with its stock and nothing opens after it. The key is the
 * size and colour as the form shows them (case and spaces ignored), so a typed "6 " and a chip "6" are one size.
 */
export const countKey = (option1: string, option2: string | null): string => `${norm(option1)}\u0000${option2 === null ? '' : norm(option2)}`;

/**
 * Code review, 29 Dec 2026 — does Save make sizes? The one condition for the add form: with sizes each size has its own count
 * box and the Opening count box is gone; without, the Opening count box is shown, checked and sent. It is the very test
 * Save sends its size grid on, so text with no size in it (a lone "," in "Other size") makes none and hides nothing.
 */
export function makesSizes(sizes: readonly string[], colours: readonly string[], sizeTyped: string, colourTyped: string): boolean {
  return newSizeGrid(addTypedSizes(sizes, sizeTyped), addTyped(colours, colourTyped)) !== null;
}

/**
 * The count a new product is made with: 0 when it has sizes (each size carries its own), else what the Opening count box
 * reads. Null for a count the box refuses ("2.5"): nothing is sent — never 0 in its place.
 */
export function openingCount(stock: string, hasSizes: boolean): number | null {
  return hasSizes ? 0 : readNewCount(stock);
}

/** "Warn me at" as its box shows a saved number: 0 is off, an empty box. One text for the box and for what is kept for the next product. */
export const lowAtText = (lowStockAt: number): string => (lowStockAt > 0 ? String(lowStockAt) : '');

/** The count typed for a size, 0 when blank or not a count (Save is held back while any box is not a count). */
export function countOf(counts: Readonly<Record<string, string>>, option1: string, option2: string | null): number {
  return readNewCount(counts[countKey(option1, option2)] ?? '') ?? 0;
}

/** The first size still picked whose box holds something that is not a count, and why it is refused; null when there is none. */
export function badNewCount(
  counts: Readonly<Record<string, string>>,
  sizes: readonly string[],
  colours: readonly string[],
): { label: string; why: 'notWhole' | 'tooLarge' } | null {
  for (const r of countRows(sizes, colours)) {
    const why = countProblem(counts[countKey(r.option1, r.option2)] ?? '');
    if (why !== null) return { label: sizeLabel(r), why };
  }
  return null;
}

/**
 * Owner, 26 Dec 2026 — shoe sizes picked as "6", then the 4–12 set, came out 6, 4, 5, 7… Sizes that are all numbers go
 * smallest first; any other set (S, M, L, or a mix) keeps the order the owner picked it in.
 */
export function inSizeOrder(sizes: readonly string[]): string[] {
  // "US 7" and "EU 40" sort by their number too, when every size in the list carries the same word.
  const parts = sizes.map((s) => /^([A-Za-z]+ )?(\d+(?:\.\d+)?)$/.exec(s.trim()));
  const word = parts[0]?.[1] ?? '';
  const numeric = sizes.length > 0 && parts.every((p) => p !== null && (p[1] ?? '') === word);
  return numeric ? [...sizes].sort((a, b) => Number(a.trim().slice(word.length)) - Number(b.trim().slice(word.length))) : [...sizes];
}

/** The rows the count list shows: every size × colour picked, in the order the chips were picked. */
export function countRows(sizes: readonly string[], colours: readonly string[]): Array<{ option1: string; option2: string | null }> {
  return newSizeGrid(sizes, colours)?.cells.map((c) => ({ option1: c.option1, option2: c.option2 ?? null })) ?? [];
}

/** UX review, 25 Dec 2026 — "Free size" is one size for everyone: picking it clears the others, and picking another clears it. */
export const FREE_SIZE = 'Free size';
export function toggleSize(list: readonly string[], value: string): string[] {
  if (has([FREE_SIZE], value)) return has(list, FREE_SIZE) ? [] : [FREE_SIZE];
  return toggleValue(list.filter((v) => !has([FREE_SIZE], v)), value);
}

/** Past this many sizes the form says so: thirty boxes to count is more than most products want (UX review). */
export const MANY_SIZES = 30;

/** What the "Other size" box adds, with Free size as exclusive there as on the chips (code review). */
export function addTypedSizes(list: readonly string[], typed: string): string[] {
  let next = [...list];
  for (const part of typed.split(',')) {
    const v = part.trim();
    if (v !== '' && !has(next, v)) next = toggleSize(next, v);
  }
  return next;
}

/**
 * Enter in the add form (UX review, 25 Dec 2026): the next box, or Save from the last one. Never Save from the barcode
 * box — a USB scanner ends every code with Enter. `at` is -1 for a box the form does not walk (left alone).
 */
export function enterAction(at: number, count: number, isBarcode: boolean): 'next' | 'save' | 'stay' | 'ignore' {
  if (at < 0) return 'ignore';
  if (at < count - 1) return 'next';
  return isBarcode ? 'stay' : 'save';
}
