/**
 * Jira GRW-808 (FR-6) — what a cook pressed on the kitchen screen while the internet was gone: Ready, its Undo, a dish ticked or unticked.
 *
 * Kept on this tablet in the order pressed, each with its own id and the time it was pressed, and sent once, in that order, when the server
 * answers again. The server saves each id once (a resend changes nothing) and files it at the time it was pressed, so three cards marked
 * Ready offline stay Ready (AC-4). A change the server refuses (a card another cook already closed, a ticket this screen never had) is let
 * go: the screen reads the server again, and the server's word stands.
 *
 * localStorage, per business, branch and person: a few short rows, read on every render, and kept through a reload.
 */

export type KitchenActionKind = 'ready' | 'undo' | 'done' | 'undone';

export interface KitchenAction {
  actionId: string;
  kind: KitchenActionKind;
  /** Ready and Undo: the order. */
  saleId?: string;
  /** A tick: the dish line. */
  lineId?: string;
  /** Ready for one station's part (null: the whole order). */
  station?: string | null;
  /** When it was pressed (ISO). */
  at: string;
  /**
   * Review #1 — when the screen last loaded its cards, on the server's clock (the `at` of its answer): only slips that had reached the server
   * by then were on the screen, so a Ready marks only those. Absent: the server takes the press time.
   */
  seen?: string;
}

const KEY = 'growza.kitchenQueue';
const MAX = 200;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const storeOf = (): Store | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

/**
 * Security review S8 — per business, branch AND person: what one cook pressed offline is sent only under their own sign-in, never under the
 * next person's who signs in on the same tablet.
 */
export const queueKey = (tenantId: string | null | undefined, location: string, userId?: string | null): string => `${KEY}.${tenantId ?? ''}.${location}.${userId ?? ''}`;

export function readQueue(key: string, store: Store | null = storeOf()): KitchenAction[] {
  try {
    const raw = store?.getItem(key);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list) ? list.filter((a): a is KitchenAction => Boolean(a) && typeof (a as KitchenAction).actionId === 'string' && typeof (a as KitchenAction).at === 'string') : [];
  } catch {
    return [];
  }
}

function writeQueue(key: string, list: readonly KitchenAction[], store: Store | null): boolean {
  try {
    if (list.length === 0) store?.removeItem(key);
    else store?.setItem(key, JSON.stringify(list.slice(-MAX)));
    return true;
  } catch {
    return false;
  }
}

/** One press, kept. False: this tablet cannot keep it (a private window that is full): the screen says it could not be sent. */
export function queueAction(key: string, action: KitchenAction, store: Store | null = storeOf()): boolean {
  const list = readQueue(key, store);
  if (list.some((a) => a.actionId === action.actionId)) return true;
  return writeQueue(key, [...list, action], store);
}

/** What became of one send: saved (or saved before), refused for good, or no answer — then it and all after it wait. */
export type SendOutcome = 'sent' | 'refused' | 'wait';

const sending = new Set<string>();

/**
 * Sends what is kept, oldest first, one at a time; stops at the first with no answer, so the order is kept. One run at a time per queue.
 * Returns how many are still waiting.
 */
export async function flushQueue(key: string, send: (a: KitchenAction) => Promise<SendOutcome>, store: Store | null = storeOf()): Promise<number> {
  if (sending.has(key)) return readQueue(key, store).length;
  sending.add(key);
  try {
    for (;;) {
      const [first] = readQueue(key, store);
      if (!first) return 0;
      const outcome = await send(first);
      if (outcome === 'wait') return readQueue(key, store).length;
      writeQueue(key, readQueue(key, store).filter((a) => a.actionId !== first.actionId), store);
    }
  } finally {
    sending.delete(key);
  }
}

/** The screen as the cook left it: cards marked Ready (and not undone after) are off it; dishes ticked show ticked. */
export function withQueued<C extends { saleId: string; dishes: Array<{ id: string; done: boolean }> }>(cards: readonly C[], queue: readonly KitchenAction[], station: string | null): C[] {
  const readyNow = new Map<string, boolean>();
  const tick = new Map<string, boolean>();
  for (const a of queue) {
    if ((a.kind === 'ready' || a.kind === 'undo') && a.saleId && (a.station ?? null) === station) readyNow.set(a.saleId, a.kind === 'ready');
    if ((a.kind === 'done' || a.kind === 'undone') && a.lineId) tick.set(a.lineId, a.kind === 'done');
  }
  return cards
    .filter((c) => readyNow.get(c.saleId) !== true)
    .map((c) => (c.dishes.some((d) => tick.has(d.id)) ? { ...c, dishes: c.dishes.map((d) => (tick.has(d.id) ? { ...d, done: tick.get(d.id)! } : d)) } : c));
}
