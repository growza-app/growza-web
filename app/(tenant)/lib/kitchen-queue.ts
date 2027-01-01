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
  /** Re-review N1 — an Undo: the id of the Ready it takes back. The server takes back what that Ready marked, and nothing else. */
  undoes?: string;
  /** An Undo: what the screen called the order, for when the server says it is too late. Never sent. */
  label?: string;
}

/** A press before it has its id and times. */
export type Press = Omit<KitchenAction, 'actionId' | 'at' | 'seen'>;
/** A press as it is kept: its own id, when it was pressed, and what the screen had loaded then (review #1). */
export const keptPress = (press: Press, actionId: string, at: Date, seen: string | null): KitchenAction => ({ ...press, actionId, at: at.toISOString(), ...(seen ? { seen } : {}) });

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

const sending = new Map<string, Promise<number>>();

/**
 * Sends what is kept, oldest first, one at a time; stops at the first with no answer, so the order is kept. One run at a time per queue.
 * Returns how many are still waiting.
 */
export async function flushQueue(key: string, send: (a: KitchenAction) => Promise<SendOutcome>, store: Store | null = storeOf()): Promise<number> {
  if (sending.has(key)) return readQueue(key, store).length;
  const run = sendAll(key, send, store);
  sending.set(key, run);
  try {
    return await run;
  } finally {
    sending.delete(key);
  }
}

async function sendAll(key: string, send: (a: KitchenAction) => Promise<SendOutcome>, store: Store | null): Promise<number> {
  for (;;) {
    const [first] = readQueue(key, store);
    if (!first) return 0;
    const outcome = await send(first);
    if (outcome === 'wait') return readQueue(key, store).length;
    writeQueue(key, readQueue(key, store).filter((a) => a.actionId !== first.actionId), store);
  }
}

/**
 * Review #2, re-review N5 — where a new press goes. `send`: nothing waits, send it now. `kept`: older ones wait, it is kept behind them and
 * they are being sent. `blocked`: older ones wait and this tablet cannot keep it (storage full): the older ones were tried first, some still
 * wait, and it is not sent at all — never around them.
 */
export async function goBehind(
  key: string, press: KitchenAction, send: (a: KitchenAction) => Promise<SendOutcome>, store: Store | null = storeOf(),
): Promise<{ state: 'send' } | { state: 'kept'; waiting: Promise<number> } | { state: 'blocked' }> {
  if (readQueue(key, store).length === 0) return { state: 'send' };
  if (queueAction(key, press, store)) return { state: 'kept', waiting: flushQueue(key, send, store) };
  await sending.get(key);
  return (await flushQueue(key, send, store)) === 0 ? { state: 'send' } : { state: 'blocked' };
}

/** A card put back on the screen by an Undo: first of its own kind — the live cards, then those the kitchen has on paper (re-review N2). */
export function putBack<C extends { saleId: string; onPaper?: boolean }>(cards: readonly C[], card: C): C[] {
  const rest = cards.filter((c) => c.saleId !== card.saleId);
  const firstPaper = rest.findIndex((c) => c.onPaper);
  const at = card.onPaper ? (firstPaper < 0 ? rest.length : firstPaper) : 0;
  return [...rest.slice(0, at), card, ...rest.slice(at)];
}

/**
 * One load, as the screen takes it: the cards as the cook left them, what to send as `seen` with a press kept from now on, and whether an
 * order arrived that makes the sound. `known`: the orders of the load before (null: the first). Jira GRW-808 (FR-4, FR-5) — an order the
 * kitchen has on paper makes no sound (review #3), nor one that came too late ("check with the counter").
 */
export function readScreen<C extends { saleId: string; onPaper?: boolean; checkWithCounter?: boolean; dishes: Array<{ id: string; done: boolean }> }>(
  answer: { cards: readonly C[]; at?: string }, queue: readonly KitchenAction[], station: string | null, known: ReadonlySet<string> | null,
): { shown: C[]; seen: string; ids: Set<string>; rings: boolean } {
  const shown = withQueued(answer.cards, queue, station);
  return {
    shown,
    seen: answer.at ?? new Date().toISOString(),
    ids: new Set(shown.map((c) => c.saleId)),
    rings: known !== null && shown.some((c) => !known.has(c.saleId) && !c.checkWithCounter && !c.onPaper),
  };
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
