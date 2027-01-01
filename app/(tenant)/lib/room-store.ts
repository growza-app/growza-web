'use client';

import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { newAttemptKey } from '../../admin/lib/attempt-key';
import { api, ApiError } from './api';
import { deviceKey } from './offline-bills';
import { noAnswer } from './offline-till';
import { signFor } from './till-people';
import { beforeSignOut } from './sign-out';
import {
  afterSync, COPY_EVERY_MS, keepable, makeAction, mapOf, mayGiveBack, mergeRoom, offerTakeover, oldRowIsTheirs, roomKey, roomNow, staysAfterSignOut, syncRoom, tablesToSend,
  type ActionBody, type Queued, type RoomAction, type RoomCopy, type RoundLine, type SendAnswer,
} from './room-keeper';

/**
 * Jira GRW-807 — the room kept on this device: the server's copy, this till's actions, and whether it runs the room. In a database of its
 * own (`growza-room`), so a reload with no internet still shows every open table (AC-7) and nothing waiting is lost.
 *
 * Review 2027-01-01 (S10) — one row per business, person and branch: what one login kept is never shown to, or sent under, another. At
 * sign-out a row with nothing waiting goes; one with changes still waiting stays, under its person, until they sign in again and it is sent
 * (or given to Needs checking when refused). Review #8 — a row is written per action, merged with what another tab wrote (`mergeRoom`).
 */
const DB = 'growza-room';
const VERSION = 2;
/** The rows of version 1, one per branch with no person: read once, into the row of the person who took every change in it. */
const OLD = 'room';
const ROOMS = 'rooms';

export interface RoomRow {
  /** `business|person|branch`. */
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

/** Review S10 — whose room this tab shows: the signed-in person of the business. None: nothing is kept or sent. */
let who: { tenantId: string; userId: string } | null = null;
export function roomPerson(person: { tenantId: string | null | undefined; userId: string | null | undefined } | null): void {
  who = person?.tenantId && person.userId ? { tenantId: person.tenantId, userId: person.userId } : null;
}
const keyOf = (branch: string): string => roomKey(who, branch) ?? `|${branch}`;
const EMPTY = (branch: string): RoomRow => ({ key: keyOf(branch), branch, copy: null, queue: [], keeping: false, declined: false, offlineSince: null, syncing: false });

let opening: Promise<IDBDatabase | null> | null = null;
function open(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  opening ??= new Promise((resolve) => {
    const ask = indexedDB.open(DB, VERSION);
    ask.onupgradeneeded = () => {
      const db = ask.result;
      if (!db.objectStoreNames.contains(ROOMS)) db.createObjectStore(ROOMS, { keyPath: 'key' });
      // Version 1's rows stay where they are until their person signs in: never dropped, never sent under somebody else.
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
const asked = <T>(req: IDBRequest<T>): Promise<T | undefined> =>
  new Promise((resolve) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(undefined);
  });
async function readRow(branch: string): Promise<RoomRow | null> {
  const db = await open();
  if (!db || !who) return null;
  const key = keyOf(branch);
  const had = (await asked(db.transaction(ROOMS, 'readonly').objectStore(ROOMS).get(key))) as RoomRow | undefined;
  if (had) return had;
  // S10 — a version 1 row of this branch is this person's only when every change in it was taken by them.
  const tx = db.transaction([OLD, ROOMS], 'readwrite');
  const old = (await asked(tx.objectStore(OLD).get(branch))) as Omit<RoomRow, 'key'> | undefined;
  if (!old || !oldRowIsTheirs(old, who.userId)) return null;
  const row: RoomRow = { ...old, key };
  tx.objectStore(ROOMS).put(row);
  tx.objectStore(OLD).delete(branch);
  return row;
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
 * Review S10 — signing out: this person's rows with nothing waiting go (the copy has the room's bills); a row with changes still waiting
 * stays, under its person, to be sent when they sign in again. Nothing is sent or shown under whoever signs in next.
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
      for (const r of (all.result as RoomRow[]) ?? []) if (!staysAfterSignOut(r, mine)) store.delete(r.key);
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
export async function keepTableAction(branch: string, tableId: string, action: RoomAction, takenBy: string | null, tenantId: string | null = null): Promise<ActionBody | null> {
  await load(branch);
  const row = rowOf(branch);
  const device = deviceKey();
  if (!row.keeping || !row.copy || !device) return null;
  const made = makeAction(row.queue, roomNow(row.copy, row.queue), { tableId, action, takenAt: new Date(), deviceKey: device, takenBy, newId: newAttemptKey });
  // Review S6 — signed by who took it, so the server believes the name when another login sends the sync (a take-off stays theirs).
  const signed = takenBy && tenantId ? await signFor({ tenantId, branch, deviceKey: device, key: made.actionId, takenAt: made.takenAt, soldBy: takenBy, totalMinor: 0, content: {} }) : null;
  const body: ActionBody = signed?.signature ? { ...made, takenBySignature: signed.signature } : made;
  const saved = await put({ ...row, queue: [...row.queue, { body, state: 'waiting' }] });
  // A change that could not be stored is not taken: the till says so, and the guest is not told it was.
  if (!saved) {
    await put(row);
    return null;
  }
  return body;
}

/** The order screen's round, as the room keeper's action: the dishes at the prices the till showed (BR-1). */
export const keepTableRound = (branch: string, tableId: string, lines: Array<Omit<RoundLine, 'lineId'>>, guests: number | null, takenBy: string | null, tenantId: string | null = null) =>
  keepTableAction(branch, tableId, { kind: 'round', ...(guests ? { guests } : {}), lines: lines.map((l) => ({ ...l, lineId: newAttemptKey() })) }, takenBy, tenantId);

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

async function send(body: ActionBody): Promise<SendAnswer> {
  try {
    // The round's dish names go too: the server keeps one only for a dish since removed from the menu (D1).
    await api.offlineTableAction(body);
    return { ok: true };
  } catch (e) {
    // Review 2027-01-01 (#1) — an error of the server's own is an answer: three on one action and its table goes to Needs checking.
    if (e instanceof ApiError && e.status >= 500) return { ok: false, refused: false, answered: true };
    if (noAnswer(e)) return { ok: false, refused: false };
    const err = e as ApiError;
    return { ok: false, refused: true, error: err.code ?? String(err.status), detail: err.message };
  }
}
/** The names on a round are the till's, for the map and the print; the server takes the dish by its id. */
function stripNames(a: RoomAction): RoomAction {
  return a.kind === 'round' ? { ...a, lines: a.lines.map(({ name: _n, ...l }) => l) } : a;
}

/** AC-6 — a table the server stopped: the rest of its changes go to Needs checking, whole, under their own key. */
async function giveOver(branch: string, tableId: string, why: string, rest: ActionBody[]): Promise<boolean> {
  const device = deviceKey();
  const lines = rest.flatMap((b) => (b.action.kind === 'round' ? b.action.lines.map((l) => ({ productId: l.productId, name: l.name ?? null, qty: l.qty, paidMinor: l.paidMinor })) : []));
  try {
    await api.offlineNotSaved({
      key: rest[0]!.actionId,
      location: branch,
      deviceKey: device,
      reason: why.slice(0, 300),
      takenAt: rest[0]!.takenAt,
      totalMinor: lines.reduce((n, l) => n + l.paidMinor, 0),
      bill: { table: tableId, tableBillId: rest[0]!.tableBillId, lines, actions: rest.map((b) => ({ actionId: b.actionId, kind: b.action.kind, takenAt: b.takenAt, action: stripNames(b.action) })) },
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
  if (row.syncing || row.queue.every((q) => q.state !== 'waiting')) return;
  rows.set(row.key, { ...row, syncing: true });
  tell();
  try {
    const r = await syncRoom(row.queue, { send, giveOver: (tableId, why, rest) => giveOver(branch, tableId, why, rest) });
    const now = rowOf(branch);
    // Actions kept while this sync ran stay, after the ones it answered.
    const added = now.queue.filter((q) => !row.queue.some((o) => o.body.actionId === q.body.actionId));
    const queue = [...afterSync(row.queue, r), ...added];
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
    const bills = await api.tableOpenBills(branch);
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
}

/** The room of `branch` on this device; keeps its copy fresh, and sends what waits when the internet is back. */
export function useRoom(branch: string | null, me: { mayRun: boolean; tenantId?: string | null; userId?: string | null }): RoomView | null {
  // Review S10 — the room of the person signed in here, and only theirs.
  roomPerson({ tenantId: me.tenantId, userId: me.userId });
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
  };
}

/** The open bill of a table as this till knows it, for the bill sheet with no internet. */
export function roomBillOf(branch: string, tableId: string) {
  const row = rowOf(branch);
  if (!row.copy) return null;
  return roomNow(row.copy, row.queue).bills.find((b) => b.tableId === tableId && !b.paid) ?? null;
}
