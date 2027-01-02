import { newAttemptKey } from '../../admin/lib/attempt-key';
import { api, ApiError, type TableKeys } from './api';
import { hasLastWord, lostAfter, noAnswer, type LostSend } from './offline-till';

type Sent = 'bill' | 'visit' | 'table_order';
type Words = (key: 'offline.notKept' | 'billChanged' | LostSend['words'] | `changed.${Sent | 'saved'}`, values?: { menu?: string; no?: string }) => string;

/*
 * QA 2026-12-29 — the payment of an order that is already open (a table's, a Pickup token's) has one key until it is taken, on
 * whichever screen it is tapped again: the server answers the same payment as taken, and refuses a changed one.
 */
const settling = new Map<string, { key: string; takenAt: string; lost: LostSend | null; offline: boolean }>();
/** Jira GRW-809 — this tap's action id and time: sent now or kept for later, the payment is one action. */
export function settleKeys(saleId: string): { actionId: string; takenAt: string } {
  const sent = settling.get(saleId) ?? { key: newAttemptKey(), takenAt: new Date().toISOString(), lost: null, offline: false };
  settling.set(saleId, sent);
  return { actionId: sent.key, takenAt: sent.takenAt };
}
/** The payment is kept on this device under its keys: the next one is a new tap. */
export const settleKept = (saleId: string): void => void settling.delete(saleId);

export async function settleOnce(saleId: string, input: Omit<Parameters<typeof api.settleCounterSale>[1], 'idempotencyKey'>, pickup = false): ReturnType<typeof api.settleCounterSale> {
  const keys = settleKeys(saleId);
  const sent = settling.get(saleId)!;
  sent.offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  try {
    const settled = await api.settleCounterSale(saleId, { ...input, idempotencyKey: sent.key, ...(pickup ? keys : {}) });
    settling.delete(saleId);
    // Review #5 — paid: the bill's earlier unanswered changes are of a bill that has moved on.
    tableMovedOn(saleId);
    return settled;
  } catch (e) {
    // A bill refused as changed is still to be paid: no earlier try of this payment was saved.
    sent.lost = billChanged(e) ? null : lostAfter(sent.lost, { key: sent.key, words: 'noAnswerPayment' }, e, sent.offline);
    throw e;
  }
}

/*
 * Jira GRW-807 (FR-1, AC-5) — every change of a table's bill carries its own keys, kept until the server answers. Tapped again after an
 * answer was lost ("Add items" with no reply), the same change goes with the same keys, and the server adds the dishes once. `what`
 * names the change by its words: another change is another action.
 */
const changing = new Map<string, { keys: TableKeys; scope: string | null; at: number }>();
/**
 * Review 2027-01-01 (#5) — kept keys belong to ONE action: a name like `free:<table>` or `sc:<bill>:on` comes back for a later, different
 * free or switch-on, which must never be answered with the first one's reply. Kept only while the answer is missing, for this long at most,
 * and dropped as soon as the table or bill has moved on: any other change of the same table or bill answered (`tableMovedOn`).
 */
export const TABLE_KEYS_KEPT_FOR_MS = 5 * 60_000;
/** Review #5 — a change of this table or bill was answered: the keys kept for its earlier, unanswered changes go. */
export function tableMovedOn(...scopes: Array<string | null | undefined>): void {
  for (const [what, kept] of changing) if (kept.scope && scopes.includes(kept.scope)) changing.delete(what);
}
export async function tableOnce<T>(what: string, tableBillId: string | null, run: (keys: TableKeys) => Promise<T>, opts: { scope?: string } = {}): Promise<T> {
  const scope = opts.scope ?? tableBillId;
  const had = changing.get(what);
  const kept = had && Date.now() - had.at < TABLE_KEYS_KEPT_FOR_MS ? had : null;
  const keys = kept?.keys ?? { actionId: newAttemptKey(), ...(tableBillId ? { tableBillId } : {}), takenAt: new Date().toISOString() };
  changing.set(what, { keys, scope, at: kept?.at ?? Date.now() });
  try {
    const out = await run(keys);
    changing.delete(what);
    tableMovedOn(scope);
    return out;
  } catch (e) {
    // The server answered (a refusal): nothing was kept under these keys. No answer: keep them for the next tap.
    if (!noAnswer(e)) changing.delete(what);
    throw e;
  }
}

/** QA 2026-12-29 — the order comes to another total than the screen showed (₹120, and ₹360 by then): nothing was saved. */
export const billChanged = (e: unknown): boolean => e instanceof ApiError && e.code === 'bill_changed';

/** Refused, and the order is still to be paid: the screen reads its bill again, for it may have changed since. */
export const refusedForNow = (e: unknown): boolean => !noAnswer(e) && !hasLastWord(e);

/** Why `settleOnce` failed, in the till's words (`t` is `payFlow`): "may already be saved" stays until the server has answered. */
export function whyNotSettled(saleId: string, e: unknown, t: Words): string {
  if (billChanged(e)) return t('billChanged');
  const sent = settling.get(saleId);
  const reason = sent?.offline && e instanceof TypeError ? t('offline.notKept') : e instanceof ApiError && !noAnswer(e) ? e.message : null;
  return [sent?.lost && t(sent.lost.words), reason].filter(Boolean).join(' ') || t('noAnswerPayment');
}

/**
 * A bill that was changed after it was sent, or null for any other error. The till says it in its own words: it knows the name
 * of the menu, and has a button for a new bill. An older server does not say what was sent; its sentence is shown.
 */
export function changedWords(e: unknown, t: Words, menu: string): string | null {
  if (!(e instanceof ApiError) || e.code !== 'idempotency_key_in_use') return null;
  const { sent, savedAs } = (e.body ?? {}) as { sent?: unknown; savedAs?: unknown };
  // Jira GRW-797 (FR-7) — the server says which bill it is: its number, and nothing about billing this one again.
  if (sent === 'bill' && typeof savedAs === 'string') return t('changed.saved', { no: savedAs });
  return sent === 'bill' || sent === 'visit' || sent === 'table_order' ? t(`changed.${sent}`, { menu }) : e.message;
}
