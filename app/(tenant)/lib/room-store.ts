'use client';

import { SLIP_HOLD_MS, slipsPending, type SlipSent } from './print/offline-slips';
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { newAttemptKey } from '../../admin/lib/attempt-key';
import { api, ApiError } from './api';
import { deviceKey } from './offline-bills';
import { noAnswer } from './offline-till';
import { holdRoom, isRoomHeld, onRoomsReleased, releaseHeldRooms } from './room-held';
import { signTextFor } from './till-people';
import { beforeSignOut } from './sign-out';
import {
  afterSync, COPY_EVERY_MS, foldRows, isPersonRowOf, keepable, makeAction, mapOf, mayGiveBack, mergeRoom, offerTakeover, roomKey, roomNow, staysAfterSignOut, stoppedTableBill, syncRoom,
  tableChangeText, tablesToSend,
  type ActionBody, type Queued, type RoomAction, type RoomCopy, type RoundLine, type SendAnswer,
} from './room-keeper';

/**
 * Jira GRW-807 — the room kept on this device: the server's copy, this till's actions, and whether it runs the room. In a database of its
 * own (`growza-room`), so a reload with no internet still shows every open table (AC-7) and nothing waiting is lost.
 *
 * Re-review 2027-01-01 (R1, R3) — one row per business and branch on this device: the room is the till's, not a login's. The next person
 * signed in on the keeper till carries on with its copy, and its sync sends every change kept here, whoever is signed in; each change says
 * who took it, signed with their key (S6, N1), and the server counts it for them. What waits is shown, with whose it is. At sign-out a row
 * with a change waiting (or a room still run) stays; nothing kept is lost. Review #8 — a row is written per action, merged with what
 * another tab wrote (`mergeRoom`). Each read and write is one IndexedDB transaction driven by its own callbacks, never across an await.
 */
const DB = 'growza-room';
const VERSION = 2;
/** The rows of version 1, one per branch with no person: folded once into the room's row, every change in them kept and sent (R4). */
const OLD = 'room';
const ROOMS = 'rooms';

export interface RoomRow {
  /** `business|branch`. */
  key: string;
  branch: string;
  copy: RoomCopy | null;
  queue: Queued[];
  /** This till runs the room (FR-4). */
  keeping: boolean;
  /** Said no to "Run the tables from this till?" during this outage. */
  declined: boolean;
  /** When the internet went (this device's clock), or null while online. */
  offlineSince: number | null;
  syncing: boolean;
}

/** Who is signed in here, of which business: the room of that business is shown and sent. None: nothing is kept or sent. */
let who: { tenantId: string; userId: string; name: string | null } | null = null;
export function roomPerson(person: { tenantId: string | null | undefined; userId: string | null | undefined; name?: string | null } | null): void {
  const was = who;
  who = person?.tenantId && person.userId ? { tenantId: person.tenantId, userId: person.userId, name: person.name?.trim() || null } : null;
  // D1 — another person signed in: whatever was held, they try.
  if (was?.userId !== who?.userId || was?.tenantId !== who?.tenantId) releaseHeldRooms();
}
const keyOf = (branch: string): string => roomKey(who?.tenantId, branch) ?? `|${branch}`;
const EMPTY = (branch: string): RoomRow => ({ key: keyOf(branch), branch, copy: null, queue: [], keeping: false, declined: false, offlineSince: null, syncing: false });

let opening: Promise<IDBDatabase | null> | null = null;
function open(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  opening ??= new Promise((resolve) => {
    const ask = indexedDB.open(DB, VERSION);
    ask.onupgradeneeded = () => {
      const db = ask.result;
      if (!db.objectStoreNames.contains(ROOMS)) db.createObjectStore(ROOMS, { keyPath: 'key' });
      // Version 1's rows stay where they are until the business signs in here: then folded into its room (R4).
      if (!db.objectStoreNames.contains(OLD)) db.createObjectStore(OLD, { keyPath: 'branch' });
    };
    ask.onerror = () => resolve(null);
    ask.onsuccess = () => {
      const db = ask.result;
      db.onversionchange = () => {
        db.close();
        opening = null;
      };
      resolve(db);
    };
  });
  return opening;
}
/**
 * The room's row, read once: with the S10 rows of each person of this business and branch and a version 1 row folded in, and written
 * back, in one transaction whose every step is in the callback of the one before (it is never left to go inactive across an await).
 */
async function readRow(branch: string): Promise<RoomRow | null> {
  const db = await open();
  if (!db || !who) return null;
  const tenantId = who.tenantId;
  const key = keyOf(branch);
  return new Promise((resolve) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction([OLD, ROOMS], 'readwrite');
    } catch {
      resolve(null);
      return;
    }
    const rooms = tx.objectStore(ROOMS);
    const old = tx.objectStore(OLD);
    let row: RoomRow | null = null;
    const all = rooms.getAll();
    all.onsuccess = () => {
      const list = (all.result as RoomRow[] | undefined) ?? [];
      const had = list.find((r) => r.key === key) ?? null;
      const persons = list.filter((r) => isPersonRowOf(r.key, tenantId, branch));
      const first = old.get(branch);
      first.onsuccess = () => {
        const v1 = (first.result as Omit<RoomRow, 'key'> | undefined) ?? null;
        const parts = [...(had ? [had] : []), ...persons, ...(v1 ? [{ ...v1, key }] : [])];
        if (parts.length === 0) return;
        row = { ...(had ?? parts[0]!), key, branch, syncing: false, ...foldRows(parts) };
        if (persons.length === 0 && !v1) return;
        rooms.put(row);
        for (const p of persons) rooms.delete(p.key);
        if (v1) old.delete(branch);
      };
    };
    tx.oncomplete = () => resolve(row);
    tx.onerror = () => resolve(null);
    tx.onabort = () => resolve(null);
  });
}
/** Review #8 — read, merged per action, and written in one transaction: a second tab's kept change is never written over. */
async function writeRow(row: RoomRow): Promise<RoomRow | null> {
  const db = await open();
  if (!db || !who) return null;
  return new Promise((resolve) => {
    const tx = db.transaction(ROOMS, 'readwrite');
    const store = tx.objectStore(ROOMS);
    let merged: RoomRow = row;
    const get = store.get(row.key);
    get.onsuccess = () => {
      merged = mergeRoom(row, (get.result as RoomRow | undefined) ?? null, knownOf(row.key));
      store.put({ ...merged, syncing: false });
    };
    tx.oncomplete = () => resolve(merged);
    tx.onerror = () => resolve(null);
    tx.onabort = () => resolve(null);
  });
}

const rows = new Map<string, RoomRow>();
const listeners = new Set<() => void>();
const loaded = new Map<string, Promise<void>>();
/** #8 — every action id this tab has had in a row: one it let go (sent) is not brought back from storage. */
const known = new Map<string, Set<string>>();
const knownOf = (key: string): Set<string> => {
  let k = known.get(key);
  if (!k) known.set(key, (k = new Set()));
  return k;
};
const learn = (row: RoomRow) => {
  const k = knownOf(row.key);
  for (const q of row.queue) k.add(q.body.actionId);
};
const tell = () => listeners.forEach((l) => l());
// D1 — let go: the bar's "must sign in" goes, and the next tick sends.
onRoomsReleased(tell);
/** The rows made up before the device's own was read: the stored row replaces them. */
const blank = new WeakSet<RoomRow>();
/** The same object until the row changes: `useSyncExternalStore` loops for ever on a new object per read. */
const rowOf = (branch: string): RoomRow => {
  const key = keyOf(branch);
  const had = rows.get(key);
  if (had) return had;
  const empty = EMPTY(branch);
  rows.set(key, empty);
  blank.add(empty);
  return empty;
};
async function put(row: RoomRow): Promise<boolean> {
  await load(row.branch);
  if (row.key !== keyOf(row.branch)) return false;
  learn(row);
  rows.set(row.key, row);
  tell();
  const merged = await writeRow(row);
  if (!merged) return false;
  // Another tab's changes came in with the write: this tab shows them too.
  if (merged !== row && rows.get(row.key) === row) {
    learn(merged);
    rows.set(row.key, { ...merged, syncing: row.syncing });
    tell();
  }
  return true;
}
/** The device's own row, read once per person and branch; every write waits for it, so a row kept before a reload is never written over. */
function load(branch: string): Promise<void> {
  const key = keyOf(branch);
  const had = loaded.get(key);
  if (had) return had;
  const reading = (async () => {
    const stored = await readRow(branch);
    const now = rows.get(key);
    if (stored && (!now || blank.has(now))) {
      learn(stored);
      rows.set(key, { ...stored, syncing: false });
      tell();
    }
  })();
  loaded.set(key, reading);
  return reading;
}

/**
 * Signing out: this business's rows with nothing waiting and no room run from here go. A row with a change waiting stays (a kept payment is
 * never lost), and so does the room this till runs (R3): the next person signed in here sends it, each change as whoever took it.
 */
export async function forgetRoomOnSignOut(): Promise<void> {
  const db = await open();
  const mine = who;
  who = null;
  for (const key of [...rows.keys()]) rows.delete(key);
  loaded.clear();
  known.clear();
  tell();
  if (!db || !mine) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(ROOMS, 'readwrite');
    const store = tx.objectStore(ROOMS);
    const all = store.getAll();
    all.onsuccess = () => {
      for (const r of (all.result as RoomRow[]) ?? []) if (!staysAfterSignOut(r, mine.tenantId)) store.delete(r.key);
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
    tx.onabort = () => resolve();
  });
}
beforeSignOut.add(forgetRoomOnSignOut);

/** Does this till run the room at `branch` now? Read by the order screen before it sends a round. */
export const roomIsKept = (branch: string): boolean => rowOf(branch).keeping;
/**
 * Review 2027-01-01 (#3) — the one offline signal of the room: the browser says it is offline, OR the copy could not be fetched (`offlineSince`,
 * what the takeover question and the sheet go by). A router with no internet leaves `navigator.onLine` true.
 */
export const roomIsOffline = (branch: string): boolean => (typeof navigator !== 'undefined' && navigator.onLine === false) || rowOf(branch).offlineSince !== null;

/** FR-6 — one change of a table, kept on this till (the room keeper's) until it is sent. */
export async function keepTableAction(branch: string, tableId: string, action: RoomAction, takenBy: string | null, tenantId: string | null = null, hold: { slipsMs?: number } = {}): Promise<ActionBody | null> {
  await load(branch);
  const row = rowOf(branch);
  const device = deviceKey();
  if (!row.keeping || !row.copy || !device) return null;
  const made = makeAction(row.queue, roomNow(row.copy, row.queue), { tableId, action, takenAt: new Date(), deviceKey: device, takenBy, newId: newAttemptKey });
  // Review S6, N1 — signed by who took it, over the change itself: the server believes the name when another login sends the sync.
  const signature = takenBy && tenantId ? await signTextFor(tenantId, takenBy, await tableChangeText({ tenantId, branch, body: made, takenBy })) : null;
  const body: ActionBody = signature ? { ...made, takenBySignature: signature } : made;
  const takenByName = takenBy && takenBy === who?.userId ? who.name : null;
  const saved = await put({ ...rowOf(branch), queue: [...rowOf(branch).queue, { body, state: 'waiting', takenByName, ...(hold.slipsMs ? { slipsHeldUntil: Date.now() + hold.slipsMs } : {}) }] });
  // A change that could not be stored is not taken: the till says so, and the guest is not told it was.
  if (!saved) {
    await put(row);
    return null;
  }
  return body;
}

/**
 * The order screen's round, as the room keeper's action: the dishes at the prices the till showed (BR-1). Jira GRW-808 (review #4) —
 * `slipsOf`: its kitchen slips, "not told yet", kept with it from the start; it waits to be sent until they are told (`noteRoundSlips`).
 */
export const keepTableRound = (
  branch: string, tableId: string, lines: Array<Omit<RoundLine, 'lineId'>>, guests: number | null, takenBy: string | null, tenantId: string | null = null,
  slipsOf?: (lineIds: string[]) => SlipSent[],
) => {
  const withIds = lines.map((l) => ({ ...l, lineId: newAttemptKey() }));
  const slips = slipsOf?.(withIds.map((l) => l.lineId)) ?? [];
  return keepTableAction(branch, tableId, { kind: 'round', ...(guests ? { guests } : {}), lines: withIds, ...(slips.length > 0 ? { slips } : {}) }, takenBy, tenantId, slips.length > 0 ? { slipsMs: SLIP_HOLD_MS } : {});
};

/**
 * Jira GRW-808 (FR-4, FR-5) — what became of a kept round's kitchen slips, put in the round before it is sent. A round already sent keeps what
 * the server was told (its dishes came up on the kitchen's screen as not printed). Never throws.
 */
export async function noteRoundSlips(branch: string, actionId: string, slips: readonly SlipSent[]): Promise<boolean> {
  try {
    await load(branch);
    const row = rowOf(branch);
    let found = false;
    const queue = row.queue.map((q) => {
      if (q.body.actionId !== actionId || q.state !== 'waiting' || q.body.action.kind !== 'round') return q;
      found = true;
      // Review #4 — every slip told: the round may go.
      const { slipsHeldUntil: _held, ...free } = q;
      return { ...(slipsPending(slips) ? q : free), body: { ...q.body, action: { ...q.body.action, slips: [...slips] } } };
    });
    return found ? await put({ ...row, queue }) : false;
  } catch {
    return false;
  }
}

/** FR-4 — this till takes the room; FR-10 — it gives it back. Told to the server when it can be; this device's word stands meanwhile. */
export async function takeRoom(branch: string): Promise<void> {
  await load(branch);
  await put({ ...rowOf(branch), keeping: true, declined: false });
  const device = deviceKey();
  if (device) void api.roomKeeper(branch, device, 'took').catch(() => undefined);
}
export async function declineRoom(branch: string): Promise<void> {
  await load(branch);
  await put({ ...rowOf(branch), declined: true });
}

/**
 * Re-review 2 (C3) — a login that may not send this till's changes (403 not_this_till, or a waiter's forbidden): they are not refused, they
 * wait for one who may. Re-review 3 (D1) — held for 2 minutes at most, and let go when this person's key reaches the server (`room-held`).
 */
const heldKey = (branch: string) => `${who?.tenantId ?? ''}|${who?.userId ?? ''}|${branch}`;
export const roomHeld = (branch: string): boolean => isRoomHeld(heldKey(branch));
/** D2 — only these say "not this person's". Any other 403 (tables_off: the branch switched Table orders off) is a refusal. */
const NOT_THIS_PERSON = new Set(['not_this_till', 'forbidden']);

async function send(body: ActionBody, onForbidden: () => void = () => undefined): Promise<SendAnswer> {
  try {
    // The round's dish names go too: the server keeps one only for a dish since removed from the menu (D1).
    await api.offlineTableAction(body);
    return { ok: true };
  } catch (e) {
    // Review 2027-01-01 (#1) — an error of the server's own is an answer: three on one action and its table goes to Needs checking.
    if (e instanceof ApiError && e.status >= 500) return { ok: false, refused: false, answered: true };
    // C3 — not this login's to send: it waits, never to Needs checking.
    if (e instanceof ApiError && e.status === 403 && NOT_THIS_PERSON.has(e.code ?? '')) {
      onForbidden();
      return { ok: false, refused: false };
    }
    if (noAnswer(e)) return { ok: false, refused: false };
    const err = e as ApiError;
    return { ok: false, refused: true, error: err.code ?? String(err.status), detail: err.message };
  }
}

/**
 * AC-6 — a table the server stopped: the rest of its changes go to Needs checking, whole, under their own key. N3 — with their dishes and
 * the money taken for them, so the card says a payment was taken and nobody charges the guest again.
 */
async function giveOver(branch: string, tableId: string, why: string, rest: ActionBody[]): Promise<boolean> {
  const device = deviceKey();
  const { totalMinor, bill } = stoppedTableBill(tableId, rest);
  try {
    await api.offlineNotSaved({
      key: rest[0]!.actionId,
      location: branch,
      deviceKey: device,
      reason: why.slice(0, 300),
      takenAt: rest[0]!.takenAt,
      ...(rest[0]!.takenBy ? { takenBy: rest[0]!.takenBy } : {}),
      totalMinor,
      bill,
    });
    return true;
  } catch {
    return false;
  }
}

/** FR-7 — sends what this till kept, per table in order; gives the room back when nothing waits (FR-10). */
export async function syncBranch(branch: string): Promise<void> {
  await load(branch);
  const row = rowOf(branch);
  if (row.syncing || roomHeld(branch) || row.queue.every((q) => q.state !== 'waiting')) return;
  rows.set(row.key, { ...row, syncing: true });
  tell();
  let forbidden = false;
  try {
    /*
     * Jira GRW-808 (review #4) — a round is sent as it stands now (its slips may have been told since the sync began), and never while its
     * slips are still printing: it waits, and the table's later changes with it, until they are told or the minute is out.
     */
    const current = (b: ActionBody) => rowOf(branch).queue.find((q) => q.body.actionId === b.actionId);
    const r = await syncRoom(row.queue, {
      send: (b) => {
        const q = current(b);
        const body = q?.body ?? b;
        if (q?.slipsHeldUntil && q.slipsHeldUntil > Date.now() && body.action.kind === 'round' && slipsPending(body.action.slips)) return Promise.resolve({ ok: false, refused: false });
        return send(body, () => (forbidden = true));
      },
      giveOver: (tableId, why, rest) => giveOver(branch, tableId, why, rest),
    });
    if (forbidden) holdRoom(heldKey(branch));
    const now = rowOf(branch);
    // Actions kept while this sync ran stay, after the ones it answered; one still waiting keeps what was noted on it meanwhile (its slips).
    const added = now.queue.filter((q) => !row.queue.some((o) => o.body.actionId === q.body.actionId));
    const latest = new Map(now.queue.map((q) => [q.body.actionId, q]));
    const queue = [
      ...afterSync(row.queue, r).map((q) => {
        const l = latest.get(q.body.actionId);
        if (q.state !== 'waiting' || !l) return q;
        const { slipsHeldUntil: _held, ...rest } = q;
        return { ...rest, body: l.body, ...(l.slipsHeldUntil ? { slipsHeldUntil: l.slipsHeldUntil } : {}) };
      }),
      ...added,
    ];
    const done = mayGiveBack(queue) && r.waiting.length === 0;
    await put({ ...now, queue, syncing: false, ...(done ? { keeping: false } : {}) });
    const device = deviceKey();
    if (done && row.keeping && device) void api.roomKeeper(branch, device, 'gave_back').catch(() => undefined);
  } catch {
    rows.set(keyOf(branch), { ...rowOf(branch), syncing: false });
    tell();
  }
}

/** FR-3 — the copy, renewed every 5 s while online: the map and every open bill with its dishes. */
async function renewCopy(branch: string): Promise<'online' | 'offline'> {
  await load(branch);
  try {
    // One request: the map comes with the bills (the map screen's own request stays the only /tables one).
    // Security re-probe N2 — with the till's key only while nothing of it waits: the server keeps that copy's time as the till's.
    const now = rowOf(branch);
    const bills = await api.tableOpenBills(branch, now.queue.some((q) => q.state === 'waiting') ? null : deviceKey());
    const copy = keepable({ at: bills.at, branch, areas: bills.areas, bills: bills.bills, roomKeepers: bills.roomKeepers, ...(bills.gst ? { gst: bills.gst } : {}) });
    const row = rowOf(branch);
    await put({ ...row, copy, offlineSince: null, declined: false });
    return 'online';
  } catch (e) {
    if (e instanceof ApiError && !noAnswer(e)) return 'online';
    const row = rowOf(branch);
    if (row.offlineSince === null) await put({ ...row, offlineSince: Date.now() });
    else {
      // The screen looks again: "Run the tables from this till?" comes at 20 s with no internet. A new object, so React draws again
      // (the same row is no change to it); held in memory only, nothing in it changed.
      rows.set(row.key, { ...row });
      tell();
    }
    return 'offline';
  }
}

export interface RoomView {
  row: RoomRow;
  /** The map as this till knows it, for when the server cannot be asked. */
  map: ReturnType<typeof mapOf> | null;
  toSend: Set<string>;
  /** FR-4 — ask "Run the tables from this till?". */
  askTakeover: boolean;
  /** FR-5 — another till runs the room: this device only looks. */
  lookOnly: boolean;
  /** C3 — the one signed in may not send what waits here: a manager, or the till's own staff, must sign in. */
  mustSignIn: boolean;
}

/** The room of `branch` on this device; keeps its copy fresh, and sends what waits when the internet is back. */
export function useRoom(branch: string | null, me: { mayRun: boolean; tenantId?: string | null; userId?: string | null; name?: string | null }): RoomView | null {
  // R1 — the room of the business signed in here; the name marks this person's changes for "what waits on this till".
  roomPerson({ tenantId: me.tenantId, userId: me.userId, name: me.name });
  const row = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => (branch ? rowOf(branch) : null),
    () => null,
  );
  useEffect(() => {
    if (!branch) return;
    void load(branch);
    let live = true;
    const tick = async () => {
      await load(branch);
      if (!live) return;
      const was = rowOf(branch);
      const state = await renewCopy(branch);
      if (state === 'online' && was.queue.some((q) => q.state === 'waiting')) await syncBranch(branch);
      if (state === 'online' && was.keeping && was.queue.every((q) => q.state !== 'waiting')) {
        await put({ ...rowOf(branch), keeping: false });
        const device = deviceKey();
        if (device) void api.roomKeeper(branch, device, 'gave_back').catch(() => undefined);
      }
      if (state === 'offline' && was.keeping) {
        const device = deviceKey();
        if (device) void api.roomKeeper(branch, device, 'seen').catch(() => undefined);
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), COPY_EVERY_MS);
    const back = () => void tick();
    window.addEventListener('online', back);
    window.addEventListener('offline', back);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener('online', back);
      window.removeEventListener('offline', back);
    };
  }, [branch]);
  const drawn = useMemo(() => {
    if (!row) return null;
    const room = row.copy ? roomNow(row.copy, row.queue) : null;
    return { map: room ? mapOf(room) : null, toSend: tablesToSend(row.queue) };
  }, [row]);
  if (!branch || !row || !drawn) return null;
  return {
    row,
    map: drawn.map,
    toSend: drawn.toSend,
    askTakeover: offerTakeover({ offlineSince: row.offlineSince, now: Date.now(), mayRun: me.mayRun, keeping: row.keeping, declined: row.declined }),
    lookOnly: row.offlineSince !== null && !row.keeping,
    mustSignIn: roomHeld(branch) && row.queue.some((q) => q.state === 'waiting'),
  };
}

/** The open bill of a table as this till knows it, for the bill sheet with no internet. */
export function roomBillOf(branch: string, tableId: string) {
  const row = rowOf(branch);
  if (!row.copy) return null;
  return roomNow(row.copy, row.queue).bills.find((b) => b.tableId === tableId && !b.paid) ?? null;
}
