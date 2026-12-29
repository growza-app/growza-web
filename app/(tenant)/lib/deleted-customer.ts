import { ApiError } from './api';

/** A number the server refused because it belongs to a deleted customer whom this login may bring back. */
export interface RefusedNumber {
  customerId: string;
  /** The refusal as shown: Restore is drawn beside these words only, never beside a later error. */
  message: string;
  /** What was being done, done again once they are back. */
  again: () => void;
}

/**
 * QA, 2026-12-29 — "That number belongs to a customer who was deleted. Restore them first" had nothing to tap: Undo was on the
 * card already closed, and no list shows them. The answer names the record only to a login that may restore; null for any other
 * error, and for a login that may not (it reads only that the number cannot be used).
 */
export function deletedCustomer(error: unknown, again: () => void): RefusedNumber | null {
  if (!(error instanceof ApiError) || error.code !== 'customer_deleted') return null;
  const id = (error.body as { customerId?: unknown } | null | undefined)?.customerId;
  return typeof id === 'string' ? { customerId: id, message: error.message, again } : null;
}
