import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Queued, RoomCopy } from './room-keeper';
import { api, ApiError } from './api';

/**
 * Jira GRW-807 re-review — the room store on a strict in-memory IndexedDB, with two tabs of the same till at once.
 *
 * The fake keeps IndexedDB's rule that matters here: a transaction is active only while the task that made it runs, and while one of its
 * request callbacks runs. A request made after an `await` (a microtask after the callback returned) throws TransactionInactiveError, as
 * a strict browser does. Transactions run one at a time, in the order they were made.
 */

type Row = Record<string, unknown>;
class InactiveError extends Error {
  override name = 'TransactionInactiveError';
}
const later = (fn: () => void) => setTimeout(fn, 0);

class FakeDb {
  stores = new Map<string, { keyPath: string; rows: Map<string, Row> }>();
  version = 0;
  onversionchange: (() => void) | null = null;
  private queue: FakeTx[] = [];
  private running: FakeTx | null = null;
  objectStoreNames = { contains: (n: string) => this.stores.has(n) };
  createObjectStore(name: string, opts: { keyPath: string }) {
    this.stores.set(name, { keyPath: opts.keyPath, rows: new Map() });
  }
  transaction(names: string | string[], _mode?: string) {
    const tx = new FakeTx(this, Array.isArray(names) ? names : [names]);
    this.queue.push(tx);
    this.next();
    return tx;
  }
  close() {}
  next() {
    if (this.running || this.queue.length === 0) return;
    this.running = this.queue.shift()!;
    this.running.start();
  }
  done(tx: FakeTx) {
    if (this.running === tx) this.running = null;
    later(() => this.next());
  }
}

class FakeRequest {
  result: unknown;
  onsuccess: (() => void) | null = null;
  onerror: (() => void) | null = null;
}

class FakeTx {
  active = true;
  private started = false;
  private pending: Array<() => void> = [];
  private inFlight = 0;
  private finished = false;
  oncomplete: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  constructor(
    private db: FakeDb,
    private names: string[],
  ) {
    // Active for the rest of the task that made it, then only inside its callbacks.
    later(() => {
      this.active = false;
      this.settle();
    });
  }
  start() {
    this.started = true;
    const work = this.pending;
    this.pending = [];
    for (const w of work) w();
    this.settle();
  }
  objectStore(name: string) {
    if (!this.names.includes(name)) throw new Error(`NotFoundError: ${name}`);
    const store = this.db.stores.get(name)!;
    const ask = (run: () => unknown) => {
      if (!this.active || this.finished) throw new InactiveError('The transaction is not active.');
      const req = new FakeRequest();
      this.inFlight += 1;
      const go = () =>
        later(() => {
          req.result = run();
          this.active = true;
          try {
            req.onsuccess?.();
          } finally {
            this.active = false;
            this.inFlight -= 1;
            this.settle();
          }
        });
      if (this.started) go();
      else this.pending.push(go);
      return req;
    };
    const keyOf = (v: Row) => String(v[store.keyPath]);
    return {
      get: (key: string) => ask(() => structuredClone(store.rows.get(key))),
      getAll: () => ask(() => [...store.rows.values()].map((r) => structuredClone(r))),
      put: (value: Row) => ask(() => void store.rows.set(keyOf(value), structuredClone(value))),
      delete: (key: string) => ask(() => void store.rows.delete(key)),
    };
  }
  private settle() {
    if (this.finished || !this.started || this.active || this.inFlight > 0 || this.pending.length > 0) return;
    this.finished = true;
    later(() => {
      this.oncomplete?.();
      this.db.done(this);
    });
  }
}

function fakeIndexedDb() {
  const dbs = new Map<string, FakeDb>();
  return {
    dbs,
    open(name: string, version: number) {
      const req = new FakeRequest() as FakeRequest & { onupgradeneeded: (() => void) | null };
      req.onupgradeneeded = null;
      later(() => {
        let db = dbs.get(name);
        if (!db) dbs.set(name, (db = new FakeDb()));
        req.result = db;
        if (db.version < version) {
          db.version = version;
          req.onupgradeneeded?.();
        }
        req.onsuccess?.();
      });
      return req;
    },
  };
}

const sent: Array<{ actionId: string; takenBy: string | null }> = [];
vi.mock('./api', () => ({
  ApiError: class ApiError extends Error {
    constructor(
      public status: number,
      message: string,
      public code?: string,
    ) {
      super(message);
    }
  },
  api: {
    offlineTableAction: vi.fn(async (b: { actionId: string; takenBy: string | null }) => {
      sent.push({ actionId: b.actionId, takenBy: b.takenBy });
      return {};
    }),
    offlineNotSaved: vi.fn(async () => ({ kept: true })),
    roomKeeper: vi.fn(async () => ({})),
    tableOpenBills: vi.fn(async () => Promise.reject(new TypeError('offline'))),
  },
}));
vi.mock('./offline-bills', () => ({ deviceKey: () => 'till-a' }));
// As the real one: no answer is a network error, a 5xx or a 408; a 4xx is an answer.
vi.mock('./offline-till', async () => {
  const { ApiError: Err } = await import('./api');
  return { noAnswer: (e: unknown) => !(e instanceof Err) || (e as unknown as { status: number }).status >= 500 || (e as unknown as { status: number }).status === 408 };
});
vi.mock('./till-people', () => ({ signTextFor: async () => null }));
vi.mock('./sign-out', () => ({ beforeSignOut: new Set() }));

const COPY: RoomCopy = {
  at: '2027-01-01T14:00:00.000Z',
  branch: 'mg',
  roomKeepers: [],
  areas: [{ id: 'hall', name: 'AC Hall', tables: [{ id: 't2', name: 'T2', seats: 4, openBill: null }, { id: 't3', name: 'T3', seats: 4, openBill: null }, { id: 't4', name: 'T4', seats: 4, openBill: null }] }],
  bills: [],
};
const change = (id: string, takenBy: string | null, min: number, tableId = 't4'): Queued => ({
  body: { actionId: id, tableId, tableBillId: `bill-${id}`, takenAt: new Date(Date.parse(COPY.at) + min * 60_000).toISOString(), after: null, copyAt: COPY.at, deviceKey: 'till-a', takenBy, action: { kind: 'seat', guests: 2 } },
  state: 'waiting',
});

/** The till before this change: a version 1 row (one change of nobody's), and Meena's S10 row with her ₹1,840 table's change. */
async function seed(idb: ReturnType<typeof fakeIndexedDb>) {
  const db = new FakeDb();
  db.version = 2;
  db.createObjectStore('rooms', { keyPath: 'key' });
  db.createObjectStore('room', { keyPath: 'branch' });
  db.stores.get('room')!.rows.set('mg', { branch: 'mg', copy: { ...COPY, at: '2027-01-01T13:00:00.000Z' }, queue: [change('x0', null, 1)], keeping: false, declined: false, offlineSince: 900, syncing: false });
  db.stores.get('rooms')!.rows.set('spice|meena|mg', { key: 'spice|meena|mg', branch: 'mg', copy: COPY, queue: [change('m1', 'meena', 2)], keeping: true, declined: false, offlineSince: 1_000, syncing: false });
  idb.dbs.set('growza-room', db);
}
async function tab() {
  vi.resetModules();
  const store = await import('./room-store');
  store.roomPerson({ tenantId: 'spice', userId: 'anita', name: 'Anita' });
  return store;
}

describe('Jira GRW-807 re-review — the room store on IndexedDB', () => {
  let idb: ReturnType<typeof fakeIndexedDb>;
  beforeEach(async () => {
    sent.length = 0;
    idb = fakeIndexedDb();
    vi.stubGlobal('indexedDB', idb);
    await seed(idb);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('the fake is strict: a request after an await in a transaction throws TransactionInactiveError, as the old readRow did', async () => {
    const db = idb.dbs.get('growza-room')!;
    const tx = db.transaction(['room', 'rooms'], 'readwrite');
    const got = await new Promise((resolve) => {
      const r = tx.objectStore('room').get('mg');
      r.onsuccess = () => resolve(r.result);
    });
    expect(got).toBeTruthy();
    expect(() => tx.objectStore('rooms').put({ key: 'x' })).toThrow('The transaction is not active.');
  });

  it('two tabs of the keeper till keep a change at once: both are stored, with every old row folded in, and no transaction goes inactive', async () => {
    const [a, b] = [await tab(), await tab()];
    const kept = await Promise.all([
      a.keepTableAction('mg', 't2', { kind: 'seat', guests: 2 }, 'anita', 'spice'),
      b.keepTableAction('mg', 't3', { kind: 'seat', guests: 4 }, 'anita', 'spice'),
    ]);
    expect(kept.every((k) => k !== null)).toBe(true);
    const db = idb.dbs.get('growza-room')!;
    const room = db.stores.get('rooms')!.rows.get('spice|mg') as { queue: Queued[]; keeping: boolean } | undefined;
    expect(room?.keeping).toBe(true);
    expect(room!.queue.map((q) => q.body.actionId).sort()).toEqual(['m1', 'x0', kept[0]!.actionId, kept[1]!.actionId].sort());
    expect(room!.queue.find((q) => q.body.actionId === kept[0]!.actionId)!.takenByName).toBe('Anita');
    // R4 — the S10 row and the version 1 row are folded in, not left behind.
    expect([...db.stores.get('rooms')!.rows.keys()]).toEqual(['spice|mg']);
    expect(db.stores.get('room')!.rows.size).toBe(0);
  });

  it('R1 — Anita, signed in after Meena, sends every change waiting on the till, Meena’s and nobody’s too; sign-out keeps what still waits', async () => {
    const a = await tab();
    await a.keepTableAction('mg', 't2', { kind: 'seat', guests: 2 }, 'anita', 'spice');
    await a.forgetRoomOnSignOut();
    // The row stays (it waits, and the room is run from here); Anita signs in again and the internet is back.
    expect(idb.dbs.get('growza-room')!.stores.get('rooms')!.rows.has('spice|mg')).toBe(true);
    a.roomPerson({ tenantId: 'spice', userId: 'anita', name: 'Anita' });
    await a.syncBranch('mg');
    // Tables go side by side; T4's two changes go in the order taken.
    expect(sent.map((s) => s.takenBy ?? 'nobody').sort()).toEqual(['anita', 'meena', 'nobody']);
    expect(sent.map((s) => s.actionId).filter((id) => id === 'x0' || id === 'm1')).toEqual(['x0', 'm1']);
  });

  it('C3 — a login the server says may not send for this till (403): every change keeps waiting, none goes to Needs checking, the bar says so', async () => {
    const a = await tab();
    vi.mocked(api.offlineTableAction).mockRejectedValue(new (ApiError as unknown as new (s: number, m: string, c: string) => Error)(403, 'You are not signed in on that till.', 'not_this_till'));
    await a.syncBranch('mg');
    expect(api.offlineNotSaved).not.toHaveBeenCalled();
    const room = idb.dbs.get('growza-room')!.stores.get('rooms')!.rows.get('spice|mg') as { queue: Queued[] };
    expect(room.queue.map((q) => q.state)).toEqual(['waiting', 'waiting']);
    expect(a.roomHeld('mg')).toBe(true);
    // Held: this login does not try again and again.
    const calls = vi.mocked(api.offlineTableAction).mock.calls.length;
    await a.syncBranch('mg');
    expect(vi.mocked(api.offlineTableAction).mock.calls.length).toBe(calls);
    vi.mocked(api.offlineTableAction).mockReset();
  });

  /*
   * Re-review 3 (D1) — the first start after the deploy: the sync tick goes before C1 gives Meena's key again with the till's secret, so
   * 403. Once her key is on the server the changes go at once; and, whatever happens, a held room is tried again after 2 minutes.
   */
  it('D1 — a held room is let go when this person’s key reaches the server, and tried again after 2 minutes anyway', async () => {
    const a = await tab();
    const held = await import('./room-held');
    const Err = ApiError as unknown as new (s: number, m: string, c: string) => Error;
    vi.mocked(api.offlineTableAction).mockRejectedValue(new Err(403, 'You are not signed in on that till.', 'not_this_till'));
    await a.syncBranch('mg');
    expect(a.roomHeld('mg')).toBe(true);
    // Her key is given (enrolOnce → releaseHeldRooms): the next sync sends, and the changes go.
    vi.mocked(api.offlineTableAction).mockReset();
    vi.mocked(api.offlineTableAction).mockResolvedValue({} as never);
    held.releaseHeldRooms();
    expect(a.roomHeld('mg')).toBe(false);
    await a.syncBranch('mg');
    const room = idb.dbs.get('growza-room')!.stores.get('rooms')!.rows.get('spice|mg') as { queue: Queued[] };
    expect(room.queue.every((q) => q.state !== 'waiting')).toBe(true);
    // Held with nothing to let it go: 2 minutes, then tried again.
    held.holdRoom('spice|anita|mg', 1_000);
    expect(held.isRoomHeld('spice|anita|mg', 1_000 + held.RETRY_HELD_MS - 1)).toBe(true);
    expect(held.isRoomHeld('spice|anita|mg', 1_000 + held.RETRY_HELD_MS)).toBe(false);
    vi.mocked(api.offlineTableAction).mockReset();
  });

  /* Re-review 3 (D2) — the branch switched Table orders off (403 tables_off): not "somebody else's", a refusal — Needs checking, as before. */
  it('D2 — a 403 tables_off is a refusal: the table goes to Needs checking, nothing is held', async () => {
    const a = await tab();
    vi.mocked(api.offlineNotSaved).mockClear();
    vi.mocked(api.offlineTableAction).mockRejectedValue(new (ApiError as unknown as new (s: number, m: string, c: string) => Error)(403, 'Table orders is off at this branch.', 'tables_off'));
    await a.syncBranch('mg');
    expect(api.offlineNotSaved).toHaveBeenCalled();
    expect(a.roomHeld('mg')).toBe(false);
    vi.mocked(api.offlineTableAction).mockReset();
  });
});
