import type { SizeAxis, SizeGridCell } from '../lib/api-types';
import { DEFAULT_AXIS_NAMES, MAX_VALUES, norm } from './[id]/sizes/grid-model';

/**
 * Retail QA, 25 Dec 2026 — owner: "there is no way to add colours or sizes when we add a new product". Sizes lived on a
 * second screen reached only by "Save & add sizes". Now the add form itself takes them: tap the sizes and colours it
 * comes in, Save, and the sizes screen opens with every size already there, waiting for its count.
 *
 * Plain data and pure functions; the form draws them.
 */

/** The sizes the add form offers in one tap: letters, waists, one size. The sizes screen offers the same sets. */
export const NEW_SIZE_CHOICES: readonly string[] = ['S', 'M', 'L', 'XL', 'XXL', '28', '30', '32', '34', '36', '38', 'Free size'];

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
export function newSizeGrid(sizes: readonly string[], colours: readonly string[]): { axes: SizeAxis[]; cells: SizeGridCell[] } | null {
  const axes: SizeAxis[] = [];
  if (sizes.length > 0) axes.push({ name: DEFAULT_AXIS_NAMES[0], values: [...sizes] });
  if (colours.length > 0) axes.push({ name: DEFAULT_AXIS_NAMES[1], values: [...colours] });
  if (axes.length === 0) return null;
  const [first, second] = axes;
  const cells: SizeGridCell[] = [];
  for (const a of first!.values) {
    if (second) for (const b of second.values) cells.push({ option1: a, option2: b, stock: 0 });
    else cells.push({ option1: a, option2: null, stock: 0 });
  }
  return { axes, cells };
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
