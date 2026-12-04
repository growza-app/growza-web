import type { SupplierOrderLine } from '../../lib/api-types';

/**
 * Jira GRW-778 — an order as plain text: the WhatsApp message (a manual `wa.me` link, the kitchen's own `waLink`), the copied
 * text, and the printed page all say the same thing. Pure, so the words are tested without a browser.
 *
 * BR-05 — the text carries no price and no customer: only the shop, the branch, the order's number and day, each line's name,
 * size and how many, and the owner's note.
 */

export interface OrderTextWords {
  /** "Order {n}" */
  heading: (n: number) => string;
  /** "size {size}" */
  size: (size: string) => string;
  /** "Note: {note}" */
  note: (note: string) => string;
}

/** "Nike Dri-FIT shirt · size 30 — 10" (AC-01). */
export function lineText(line: Pick<SupplierOrderLine, 'name' | 'sizeLabel' | 'qty'>, words: Pick<OrderTextWords, 'size'>): string {
  return `${line.name}${line.sizeLabel ? ` · ${words.size(line.sizeLabel)}` : ''} — ${line.qty}`;
}

/** The message: shop and branch, "Order 1 — 5 Dec 2026", then one line per item, then the note. */
export function orderText(
  head: { business: string; branch: string | null; date: string },
  order: { number: number; note: string | null; lines: ReadonlyArray<Pick<SupplierOrderLine, 'name' | 'sizeLabel' | 'qty'>> },
  words: OrderTextWords,
): string {
  const out = [[head.business, head.branch].filter(Boolean).join(' · '), `${words.heading(order.number)} — ${head.date}`, ''];
  for (const l of order.lines) out.push(lineText(l, words));
  if (order.note?.trim()) out.push('', words.note(order.note.trim()));
  return out.join('\n');
}

/** FR-04 — the printed order, 40 lines a page. Always at least one page (an order has at least one line). */
export const PRINT_LINES_PER_PAGE = 40;
export function printPages<T>(lines: readonly T[], per = PRINT_LINES_PER_PAGE): T[][] {
  const pages: T[][] = [];
  for (let i = 0; i < lines.length; i += per) pages.push(lines.slice(i, i + per));
  return pages.length > 0 ? pages : [[]];
}

/** FR-02 — a count typed on an order: a whole number from 1 (Validations: "Order at least 1"). Null when it is not one. */
export function orderQty(text: string): number | null {
  const t = text.trim();
  if (!/^\d{1,7}$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= 1_000_000 ? n : null;
}
