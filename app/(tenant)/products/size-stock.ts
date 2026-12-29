import type { ManualMovementKind, Product, ReceivedDate, Size } from '../lib/api-types';

/**
 * Owner, 26 Dec 2026 — "updating sizes is too complex for a shop owner, make it easy".
 *
 * A product with sizes keeps one count per size. Until now the only way to change one was the whole Sizes grid: open
 * it, scroll past the size and colour setup, work out the new total and type it, save. These rules drive the rows on
 * the product's Stock tab instead: + for stock that came in, − with a reason, a tap on the number for a recount. Each
 * one is the same per-size movement the API has had since Jira GRW-597 (`POST /products/:id/movements` with
 * `variantId`), so the history keeps WHY a count moved — the grid wrote every change as "Counted" with no note.
 */

/** The reasons stock of a size can go down here. A sale is the till's; a move is "Move to another branch". */
export const SIZE_REMOVE_KINDS = ['damaged', 'used', 'adjusted'] as const satisfies readonly ManualMovementKind[];
export type SizeRemoveKind = (typeof SIZE_REMOVE_KINDS)[number];

/** The sizes the rows show: the ones on sale, in the order the API gives (the owner's own order). */
export const sizesOnSale = (variants: readonly Size[]): Size[] => variants.filter((v) => v.active);

/** The count a row shows: what the server last said, plus the taps not sent yet. */
export const shownCount = (s: Size, pending: number | undefined): number => s.stock + (pending ?? 0);

/** How many a "take off" may name: at least 1, never more than the size holds. */
export const clampRemove = (n: number, stock: number): number => Math.max(1, Math.min(Math.trunc(n), Math.max(stock, 0)));

/** A typed recount: a whole number from 0, or null. "2.5", "-1" and "" are refused. */
export function readCount(text: string): number | null {
  const t = text.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n <= 1_000_000 ? n : null;
}

export type SizeMoveBody = {
  kind: ManualMovementKind;
  qty?: number;
  count?: number;
  note?: string;
  variantId: string;
  idempotencyKey: string;
  batches?: ReceivedDate[];
};

/** Stock that came in: one line however many taps made it. */
export const addBody = (variantId: string, n: number, idempotencyKey: string, batches?: ReceivedDate[]): SizeMoveBody => ({
  kind: 'received',
  qty: n,
  variantId,
  idempotencyKey,
  ...(batches ? { batches } : {}),
});

/**
 * Stock that went down, with its reason. "Count was wrong" is a recount by difference (`adjusted`, negative): the
 * kind decides the sign on the server, and only `adjusted` may carry a minus.
 */
export const removeBody = (variantId: string, kind: SizeRemoveKind, n: number, idempotencyKey: string): SizeMoveBody =>
  kind === 'adjusted' ? { kind, qty: -n, variantId, idempotencyKey } : { kind, qty: n, variantId, idempotencyKey };

/** A recount sends the COUNT: the server sets it under a lock, so a sale since the sheet opened is not undone. */
export const countBody = (variantId: string, count: number, idempotencyKey: string): SizeMoveBody => ({
  kind: 'adjusted',
  count,
  variantId,
  idempotencyKey,
});

/** Undo puts back exactly what the last action moved, as one "Counted" line with a note saying so. */
export const undoBody = (variantId: string, moved: number, note: string, idempotencyKey: string): SizeMoveBody => ({
  kind: 'adjusted',
  qty: -moved,
  note,
  variantId,
  idempotencyKey,
});

/** The movement answer: the product (its new total) with the size beside it. */
export type SizeMoveAnswer = Product & { variant?: Size };

/** Split the answer into what the list needs (the product) and what the row needs (the size). */
export function splitAnswer(answer: SizeMoveAnswer): { product: Product; variant: Size | null } {
  const { variant, ...product } = answer;
  return { product: product as Product, variant: variant ?? null };
}

/** The rows after one size changed: that size replaced, every other kept. */
export const withSize = (sizes: readonly Size[], next: Size): Size[] => sizes.map((s) => (s.id === next.id ? { ...s, expiredUnits: undefined, heldUnits: undefined, ...next } : s)); // the answer leaves out a count of 0
