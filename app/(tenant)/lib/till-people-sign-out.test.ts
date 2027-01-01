import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BillRow, KeptBill } from './offline-bill-check';
import { aBill, offlineDevice } from './test-support/offline-device';

/**
 * Jira GRW-803 (FR-5, FR-6, FR-7) — on one device, with its IndexedDB: a sign-out leaves the waiting bills with no customer's name or number
 * readable, a login of the same business opens them again, and a PIN typed wrong five times locks that person here until the internet is back.
 */
const SEAL = Buffer.alloc(32, 7).toString('base64');
const answer = (name: string, more: Record<string, unknown> = {}, seal = SEAL, id = 's1') => ({ name, pin: null, wrapKey: null, seal: { id, key: seal }, openWith: [{ id, key: seal }], ...more });
const tillKey = vi.fn();
vi.mock('./api', async () => {
  class ApiError extends Error {
    constructor(public status: number, message: string, public code?: string) {
      super(message);
    }
  }
  return { ApiError, api: { tillKey: (...a: unknown[]) => tillKey(...a) } };
});

let device: ReturnType<typeof offlineDevice>;
beforeEach(() => {
  vi.resetModules();
  device = offlineDevice();
  tillKey.mockReset();
  tillKey.mockResolvedValue(answer('Asha'));
});
const rows = () => device.idb.rows<BillRow>('bills');
const kept = () => rows().map((r) => JSON.parse(r.json) as KeptBill);

describe('a sign-out with bills waiting', () => {
  it('closes each customer, and the same business opens them again', async () => {
    const bills = await import('./offline-bills');
    const people = await import('./till-people');
    expect((await bills.keep(aBill('b1', { tenantId: 'biz' }))).ok).toBe(true);
    expect(await people.enrolHere({ tenantId: 'biz', userId: 'asha', name: 'Asha' }, 'dev')).toBe(true);
    await people.forgetOnSignOut();
    expect(rows()).toHaveLength(1);
    expect(rows()[0]!.json).not.toMatch(/Meena|9845311101/);
    expect(kept()[0]!.sealed).toBeDefined();
    // Read as a bill: never to be sent while closed.
    expect((await bills.list()).bills[0]).toMatchObject({ sealed: true });
    // Vikram of the same business signs in, with the internet on.
    tillKey.mockResolvedValue(answer('Vikram'));
    expect(await people.enrolHere({ tenantId: 'biz', userId: 'vikram', name: 'Vikram' }, 'dev')).toBe(true);
    expect(rows()[0]!.json).toMatch(/Meena Rao/);
    expect(kept()[0]!.sealed).toBeUndefined();
  });

  it('a login of another business opens nothing', async () => {
    const bills = await import('./offline-bills');
    const people = await import('./till-people');
    await bills.keep(aBill('b1', { tenantId: 'biz' }));
    await people.enrolHere({ tenantId: 'biz', userId: 'asha', name: 'Asha' }, 'dev');
    await people.forgetOnSignOut();
    tillKey.mockResolvedValue(answer('Other', {}, Buffer.alloc(32, 9).toString('base64'), 's9'));
    await people.enrolHere({ tenantId: 'other', userId: 'x', name: 'Other' }, 'dev');
    expect(rows()[0]!.json).not.toMatch(/Meena/);
  });

  it('S7 — a key a removal retired lately still opens what it closed; S8 — a login held to another branch opens nothing', async () => {
    const bills = await import('./offline-bills');
    const people = await import('./till-people');
    await bills.keep(aBill('b1', { tenantId: 'biz' }));
    await people.enrolHere({ tenantId: 'biz', userId: 'asha', name: 'Asha' }, 'dev');
    await people.forgetOnSignOut();
    const branch = kept()[0]!.branch;
    const NEW = Buffer.alloc(32, 3).toString('base64');
    tillKey.mockResolvedValue({ ...answer('Ravi', {}, NEW, 's2'), openWith: [{ id: 's2', key: NEW }, { id: 's1', key: SEAL }] });
    await people.enrolHere({ tenantId: 'biz', userId: 'ravi', name: 'Ravi', heldTo: `not-${branch}` }, 'dev');
    expect(kept()[0]!.sealed).toBeDefined();
    await people.enrolHere({ tenantId: 'biz', userId: 'ravi', name: 'Ravi', heldTo: branch }, 'dev');
    expect(rows()[0]!.json).toMatch(/Meena Rao/);
  });

  it('S6 — no seal key here: the name and number go, the bill stays; a seal key that could not close them is kept', async () => {
    const bills = await import('./offline-bills');
    const people = await import('./till-people');
    await bills.keep(aBill('b1', { tenantId: 'biz' }));
    await people.forgetOnSignOut();
    expect(rows()).toHaveLength(1);
    expect(rows()[0]!.json).not.toMatch(/Meena|9845311101/);
    expect(kept()[0]!.sealed).toBeUndefined();
    expect(kept()[0]!.totalMinor).toBeGreaterThan(0);
  });

  it('round 2 (C1) — a sealed bill no key of the server opens any more is sent without its customer: its money is never lost', async () => {
    const bills = await import('./offline-bills');
    const people = await import('./till-people');
    await bills.keep(aBill('b1', { tenantId: 'biz' }));
    await people.enrolHere({ tenantId: 'biz', userId: 'asha', name: 'Asha' }, 'dev');
    await people.forgetOnSignOut();
    expect(kept()[0]!.sealed).toBeDefined();
    // More than 30 days on: the key that closed it is no longer given.
    const NEW = Buffer.alloc(32, 3).toString('base64');
    tillKey.mockResolvedValue(answer('Vikram', {}, NEW, 's2'));
    await people.enrolHere({ tenantId: 'biz', userId: 'vikram', name: 'Vikram' }, 'dev');
    expect(kept()[0]!.sealed).toBeUndefined();
    expect(rows()[0]!.json).not.toMatch(/Meena|9845311101/);
    // Round 3 (M2) — and nothing made from them.
    expect(rows()[0]!.json).not.toMatch(/customerHash|[0-9a-f]{64}/);
    expect((await bills.list()).bills[0]).not.toHaveProperty('sealed');
    expect(kept()[0]!.totalMinor).toBeGreaterThan(0);
  });

  it('round 2 (R4 b, C7) — no seal key for this person here: set up all the same, and at sign-out the name goes and the bill stays', async () => {
    const bills = await import('./offline-bills');
    const people = await import('./till-people');
    await bills.keep(aBill('b1', { tenantId: 'biz' }));
    tillKey.mockResolvedValue({ ...answer('Ravi'), seal: null, openWith: [] });
    expect(await people.enrolHere({ tenantId: 'biz', userId: 'ravi', name: 'Ravi', heldTo: 'airport' }, 'dev')).toBe(true);
    expect(device.idb.rows('seal', 'growza-till-people')).toEqual([]);
    // Of another branch than his: not let go while he is signed in.
    expect(rows()[0]!.json).toMatch(/Meena Rao/);
    await people.forgetOnSignOut();
    expect(rows()[0]!.json).not.toMatch(/Meena|9845311101/);
    expect(kept()[0]!.sealed).toBeUndefined();
  });

  it('round 2 (R4 a) — the internet back: the server is asked again, once', async () => {
    const people = await import('./till-people');
    const who = { tenantId: 'biz', userId: 'asha', name: 'Asha' };
    await people.enrolOnce(who, 'dev');
    await people.enrolOnce(who, 'dev');
    expect(tillKey).toHaveBeenCalledTimes(1);
    people.enrolOnBack();
    await people.enrolOnce(who, 'dev');
    await people.enrolOnce(who, 'dev');
    expect(tillKey).toHaveBeenCalledTimes(2);
  });

  it("today's customers and the person at the till go too; the people stay", async () => {
    const people = await import('./till-people');
    await people.enrolHere({ tenantId: 'biz', userId: 'asha', name: 'Asha' }, 'dev');
    await people.rememberCustomer('biz', 'mg', '2026-12-31', { name: 'Rahul Mehta', phone: '+919811122233' });
    await people.checkPin('biz', 'asha', '4827', 'dev'); // no PIN here: nobody is picked
    await people.forgetOnSignOut();
    expect(await people.todayCustomers('biz', 'mg', '2026-12-31')).toEqual([]);
    expect(await people.activePerson('biz')).toBeNull();
    expect((await people.peopleHere('biz')).map((p) => p.name)).toEqual(['Asha']);
  });
});

describe("today's customers of a till", () => {
  it('at most 20, newest first, one per person, and only of today', async () => {
    const people = await import('./till-people');
    for (let i = 0; i < 25; i++) await people.rememberCustomer('biz', 'mg', '2026-12-31', { id: `c${i}`, name: `Guest ${i}` });
    await people.rememberCustomer('biz', 'mg', '2026-12-31', { id: 'c24', name: 'Guest 24 again' });
    await people.rememberCustomer('biz', 'mg', '2026-12-31', { name: 'Walk-in Ravi' });
    await people.rememberCustomer('biz', 'mg', '2026-12-31', { name: ' walk-in ravi ' });
    const list = await people.todayCustomers('biz', 'mg', '2026-12-31');
    expect(list).toHaveLength(20);
    expect(list.slice(0, 2)).toEqual([{ name: 'walk-in ravi' }, { id: 'c24', name: 'Guest 24 again' }]);
    expect(list.filter((c) => c.id === 'c24')).toHaveLength(1);
    expect(await people.todayCustomers('biz', 'mg', '2027-01-01')).toEqual([]);
    expect(await people.todayCustomers('biz', 'airport', '2026-12-31')).toEqual([]);
  });

  it('owner decision D3 — by name only: a phone number handed in is never kept, and a number with no name is not kept at all', async () => {
    const people = await import('./till-people');
    await people.rememberCustomer('biz', 'mg', '2026-12-31', { id: 'c1', name: 'Rahul Mehta', phone: '+919811122233' });
    await people.rememberCustomer('biz', 'mg', '2026-12-31', { name: null, phone: '+919811144455' });
    expect(await people.todayCustomers('biz', 'mg', '2026-12-31')).toEqual([{ id: 'c1', name: 'Rahul Mehta' }]);
    expect(JSON.stringify(device.idb.rows('today', 'growza-till-people'))).not.toMatch(/98111|22233|44455/);
  });

  it('owner decision D3 — a list kept before it, with phone numbers, loses them as the till starts, before anything reads it', async () => {
    // What version 1 of this store held, written past the app.
    const v1 = device.idb.open('growza-till-people', 1) as { onupgradeneeded?: () => void; onsuccess?: () => void; result?: { createObjectStore: (n: string, o: object) => void } };
    await new Promise<void>((resolve) => {
      v1.onupgradeneeded = () => {
        for (const s of ['people', 'today']) v1.result!.createObjectStore(s, { keyPath: 'id' });
        for (const s of ['seal', 'active']) v1.result!.createObjectStore(s, { keyPath: 'tenantId' });
      };
      v1.onsuccess = () => resolve();
    });
    device.idb.poke('today', { id: 'biz:mg', day: '2026-12-31', customers: [{ id: 'c1', name: 'Rahul Mehta', phone: '+919811122233' }, { name: null, phone: '+919811144455' }, { name: 'Sita', phone: '+919811166677' }] }, 'growza-till-people');
    const people = await import('./till-people');
    expect(await people.todayCustomers('biz', 'mg', '2026-12-31')).toEqual([{ id: 'c1', name: 'Rahul Mehta' }, { name: 'Sita' }]);
    expect(JSON.stringify(device.idb.rows('today', 'growza-till-people'))).not.toMatch(/phone|98111/);
  });
});

describe('a change of person with no internet', () => {
  const CHECK = { salt: 'ABEiM0RVZneImaq7zN3u/w==', iterations: 1000, check: 'VOWNtLxQiguFENL9zDzDk5mQxrsVilV8J0U/AE6PkEE=' };
  const AT = { tenantId: '11111111-1111-4111-8111-111111111111', userId: '22222222-2222-4222-8222-222222222222', deviceKey: '33333333-3333-4333-8333-333333333333' };
  // The API's `tillWrapKey` of the fixed PIN 4827 on this device (`till-people.test.ts`).
  const WRAP = 'Zpbhs5JcZg2ZIbWBAbA6nUB86TYUp8yNvEkwYKsNvaA=';

  it('the right PIN takes the till; five wrong lock that person here until the internet is back', async () => {
    tillKey.mockResolvedValue(answer('Asha', { pin: CHECK, wrapKey: WRAP }));
    const people = await import('./till-people');
    await people.enrolHere({ tenantId: AT.tenantId, userId: AT.userId, name: 'Asha' }, AT.deviceKey);
    expect(await people.checkPin(AT.tenantId, AT.userId, '4827', AT.deviceKey)).toBe('ok');
    // Round 3 (#5) — with when: only a server answer after it gives the till back.
    const picked = await people.activePerson(AT.tenantId);
    expect(picked).toMatchObject({ userId: AT.userId });
    expect(picked!.at).toBeGreaterThan(Date.now() - 60_000);
    for (let i = 1; i < people.PIN_TRIES; i++) expect(await people.checkPin(AT.tenantId, AT.userId, '1111', AT.deviceKey)).toBe('wrong');
    expect(await people.checkPin(AT.tenantId, AT.userId, '1111', AT.deviceKey)).toBe('locked');
    // Locked: even the right one does nothing now.
    expect(await people.checkPin(AT.tenantId, AT.userId, '4827', AT.deviceKey)).toBe('locked');
    expect((await people.peopleHere(AT.tenantId))[0]).toMatchObject({ locked: true });
    // S3 — another person signing in online here unlocks nobody else; the person themselves, online, is unlocked.
    tillKey.mockResolvedValue(answer('Vikram'));
    await people.enrolHere({ tenantId: AT.tenantId, userId: 'vikram', name: 'Vikram' }, AT.deviceKey);
    expect(await people.checkPin(AT.tenantId, AT.userId, '4827', AT.deviceKey)).toBe('locked');
    tillKey.mockResolvedValue(answer('Asha', { pin: CHECK, wrapKey: WRAP }));
    await people.enrolHere({ tenantId: AT.tenantId, userId: AT.userId, name: 'Asha' }, AT.deviceKey);
    expect(await people.checkPin(AT.tenantId, AT.userId, '4827', AT.deviceKey)).toBe('ok');
  });

  it('S1 (c) — a person’s key is kept closed: signed out, it signs only after their PIN; nobody else’s session opens it', async () => {
    tillKey.mockResolvedValue(answer('Asha', { pin: CHECK, wrapKey: WRAP }));
    const people = await import('./till-people');
    await people.enrolHere({ tenantId: AT.tenantId, userId: AT.userId, name: 'Asha' }, AT.deviceKey);
    const stored = device.idb.rows<{ id: string; wrapped: { data: string } | null; session?: CryptoKey }>('people', 'growza-till-people')[0]!;
    expect(stored.wrapped?.data).toBeTruthy();
    // Kept open for her session only, and never exportable.
    await expect(crypto.subtle.exportKey('pkcs8', stored.session!)).rejects.toThrow();
    // Vikram signs in on this phone: hers is no longer open.
    tillKey.mockResolvedValue(answer('Vikram'));
    await people.enrolHere({ tenantId: AT.tenantId, userId: 'vikram', name: 'Vikram' }, AT.deviceKey);
    const bill = { tenantId: AT.tenantId, branch: 'mg', deviceKey: AT.deviceKey, key: 'k2', takenAt: '2026-12-31T05:00:00.000Z', totalMinor: 80_000, soldBy: AT.userId, content: {} };
    expect(await people.signFor(bill)).toEqual({ soldBy: AT.userId });
    // Her PIN, offline: she takes the till, and her bills are signed again.
    expect(await people.checkPin(AT.tenantId, AT.userId, '4827', AT.deviceKey)).toBe('ok');
    expect((await people.signFor(bill)).signature).toMatch(/^[A-Za-z0-9+/=]{80,}$/);
    // Signed in again online with the same PIN: the same key, not a new one.
    tillKey.mockResolvedValue(answer('Asha', { pin: CHECK, wrapKey: WRAP }));
    await people.enrolHere({ tenantId: AT.tenantId, userId: AT.userId, name: 'Asha' }, AT.deviceKey);
    const keys = tillKey.mock.calls.filter((c) => c[0] === AT.deviceKey).map((c) => (c[1] as { x: string }).x);
    expect(keys[0]).toBe(keys[keys.length - 1]);
    // Signed out: no session key left open on this phone.
    await people.forgetOnSignOut();
    expect(device.idb.rows<{ session?: CryptoKey }>('people', 'growza-till-people').every((p) => !p.session)).toBe(true);
  });

  it('a PIN check copied to another device checks nothing', async () => {
    tillKey.mockResolvedValue(answer('Asha', { pin: CHECK, wrapKey: WRAP }));
    const people = await import('./till-people');
    await people.enrolHere({ tenantId: AT.tenantId, userId: AT.userId, name: 'Asha' }, 'another-device');
    expect(await people.checkPin(AT.tenantId, AT.userId, '4827', 'another-device')).toBe('wrong');
  });

  it('nobody signed in here online in the last 7 days is offered', async () => {
    const people = await import('./till-people');
    await people.enrolHere({ tenantId: 'biz', userId: 'asha', name: 'Asha' }, 'dev');
    expect(await people.peopleHere('biz', Date.now() + 6 * 86_400_000)).toHaveLength(1);
    expect(await people.peopleHere('biz', Date.now() + 8 * 86_400_000)).toEqual([]);
  });

  it("the bill's signature is made with the person's key here, and none for somebody with no key here", async () => {
    const people = await import('./till-people');
    await people.enrolHere({ tenantId: 'biz', userId: 'asha', name: 'Asha' }, 'dev');
    const at = { tenantId: 'biz', branch: 'mg', deviceKey: 'dev', key: 'k1', takenAt: '2026-12-31T05:00:00.000Z', totalMinor: 80_000, content: { paymentMode: 'cash' } };
    const signed = await people.signFor({ ...at, soldBy: 'asha' });
    expect(signed.signature).toMatch(/^[A-Za-z0-9+/=]{80,}$/);
    expect(await people.signFor({ ...at, soldBy: 'ravi' })).toEqual({ soldBy: 'ravi' });
    const [publicKey] = tillKey.mock.calls[0]!.slice(1) as [{ x: string; y: string }];
    const { createPublicKey, verify } = await import('node:crypto');
    const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: publicKey.x, y: publicKey.y }, format: 'jwk' });
    expect(verify('sha256', Buffer.from(await people.signedText({ ...at, soldBy: 'asha' })), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(signed.signature!, 'base64'))).toBe(true);
    expect(signed.bareSignature).toBeUndefined();
    // Round 3 (M2) — a walk-in's bill is signed twice: with the customer, and with the customer removed.
    const walkIn = { ...at, soldBy: 'asha', content: { paymentMode: 'cash', customer: (await people.customerHash('k1', 'Meena Rao', null))! } };
    const two = await people.signFor(walkIn);
    const checks = async (bill: typeof walkIn, sig: string) => verify('sha256', Buffer.from(await people.signedText(bill)), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64'));
    expect(await checks(walkIn, two.signature!)).toBe(true);
    expect(await checks({ ...walkIn, content: { ...walkIn.content, customer: people.CUSTOMER_REMOVED } }, two.bareSignature!)).toBe(true);
  });
});

describe('round 3 — the key a person keeps on this device', () => {
  const revoked = async () => {
    const { ApiError } = await import('./api');
    return new (ApiError as unknown as new (s: number, m: string, c: string) => Error)(409, 'This key was ended.', 'key_revoked');
  };

  it('#1 — a key the server ended is refused: a new one is made and given, never the old one again', async () => {
    const people = await import('./till-people');
    const who = { tenantId: 'biz', userId: 'asha', name: 'Asha' };
    await people.enrolHere(who, 'dev');
    const first = (tillKey.mock.calls[0]![1] as { x: string }).x;
    // No PIN here: the open key is given again.
    await people.enrolHere(who, 'dev');
    expect((tillKey.mock.calls[1]![1] as { x: string }).x).toBe(first);
    tillKey.mockRejectedValueOnce(await revoked());
    expect(await people.enrolHere(who, 'dev')).toBe(true);
    expect(tillKey).toHaveBeenCalledTimes(4);
    expect((tillKey.mock.calls[2]![1] as { x: string }).x).toBe(first);
    expect((tillKey.mock.calls[3]![1] as { x: string }).x).not.toBe(first);
  });

  it('#6 — with no PIN, the key open for this session is kept; the server is told of the oldest bill still waiting', async () => {
    const bills = await import('./offline-bills');
    const people = await import('./till-people');
    const who = { tenantId: 'biz', userId: 'asha', name: 'Asha' };
    await people.enrolHere(who, 'dev');
    expect(tillKey.mock.calls[0]![2]).toBeNull();
    await bills.keep(aBill('b1', { tenantId: 'biz' }));
    const takenAt = kept()[0]!.takenAt;
    for (let i = 0; i < 3; i += 1) await people.enrolHere(who, 'dev');
    const xs = new Set(tillKey.mock.calls.map((c) => (c[1] as { x: string }).x));
    expect(xs.size).toBe(1);
    expect(tillKey.mock.calls.at(-1)![2]).toBe(takenAt);
  });
});

describe('round 4 — a pick ends by itself; a till at its day limit of keys keeps its key', () => {
  const CHECK = { salt: 'ABEiM0RVZneImaq7zN3u/w==', iterations: 1000, check: 'VOWNtLxQiguFENL9zDzDk5mQxrsVilV8J0U/AE6PkEE=' };
  const AT = { tenantId: '11111111-1111-4111-8111-111111111111', userId: '22222222-2222-4222-8222-222222222222', deviceKey: '33333333-3333-4333-8333-333333333333' };
  const WRAP = 'Zpbhs5JcZg2ZIbWBAbA6nUB86TYUp8yNvEkwYKsNvaA=';
  const bill = { tenantId: AT.tenantId, branch: 'mg', deviceKey: AT.deviceKey, key: 'k9', takenAt: '2027-01-04T05:00:00.000Z', totalMinor: 45_000, soldBy: AT.userId, content: {} };

  it('Medium — a pick past 8 hours signs nothing: the PIN is typed again', async () => {
    tillKey.mockResolvedValue(answer('Asha', { pin: CHECK, wrapKey: WRAP }));
    const people = await import('./till-people');
    await people.enrolHere({ tenantId: AT.tenantId, userId: AT.userId, name: 'Asha' }, AT.deviceKey);
    tillKey.mockResolvedValue(answer('Vikram'));
    await people.enrolHere({ tenantId: AT.tenantId, userId: 'vikram', name: 'Vikram' }, AT.deviceKey);
    expect(await people.checkPin(AT.tenantId, AT.userId, '4827', AT.deviceKey)).toBe('ok');
    expect((await people.signFor(bill)).signature).toBeTruthy();
    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 9 * 3_600_000);
    try {
      expect(await people.signFor(bill)).toEqual({ soldBy: AT.userId });
      // L1 — the row and the key it opened are gone at once, not at the next server answer.
      expect(device.idb.rows('active', 'growza-till-people')).toEqual([]);
      expect(await people.activePerson(AT.tenantId)).toBeNull();
    } finally {
      later.mockRestore();
    }
    // Typed again: signed again.
    expect(await people.checkPin(AT.tenantId, AT.userId, '4827', AT.deviceKey)).toBe('ok');
    expect((await people.signFor(bill)).signature).toBeTruthy();
  });

  it('Q1 — 429 too_many_keys for a new key: the person and the key this till has stay as they were, and still sign', async () => {
    const people = await import('./till-people');
    const who = { tenantId: 'biz', userId: 'asha', name: 'Asha' };
    expect(await people.enrolHere(who, 'dev')).toBe(true);
    const before = device.idb.rows<{ id: string; publicKey: { x: string }; session?: CryptoKey }>('people', 'growza-till-people')[0]!;
    const { ApiError } = await import('./api');
    tillKey.mockRejectedValueOnce(new (ApiError as unknown as new (s: number, m: string, c: string) => Error)(429, 'Too many new keys today.', 'too_many_keys'));
    expect(await people.enrolHere(who, 'dev', true)).toBe(false);
    const after = device.idb.rows<{ id: string; publicKey: { x: string }; session?: CryptoKey }>('people', 'growza-till-people')[0]!;
    expect(after.publicKey.x).toBe(before.publicKey.x);
    expect(after.session).toBeTruthy();
    expect((await people.signFor({ ...bill, tenantId: 'biz', deviceKey: 'dev', soldBy: 'asha' })).signature).toBeTruthy();
  });
});

describe('round 4 — L1 and the first enrolment of a new till', () => {
  const CHECK = { salt: 'ABEiM0RVZneImaq7zN3u/w==', iterations: 1000, check: 'VOWNtLxQiguFENL9zDzDk5mQxrsVilV8J0U/AE6PkEE=' };
  const AT = { tenantId: '11111111-1111-4111-8111-111111111111', userId: '22222222-2222-4222-8222-222222222222', deviceKey: '33333333-3333-4333-8333-333333333333' };
  const WRAP = 'Zpbhs5JcZg2ZIbWBAbA6nUB86TYUp8yNvEkwYKsNvaA=';

  it('L1 — a pick read past its end is deleted from the store on that read (activePerson)', async () => {
    tillKey.mockResolvedValue(answer('Asha', { pin: CHECK, wrapKey: WRAP }));
    const people = await import('./till-people');
    await people.enrolHere({ tenantId: AT.tenantId, userId: AT.userId, name: 'Asha' }, AT.deviceKey);
    expect(await people.checkPin(AT.tenantId, AT.userId, '4827', AT.deviceKey)).toBe('ok');
    expect(device.idb.rows('active', 'growza-till-people')).toHaveLength(1);
    expect(await people.activePerson(AT.tenantId)).toMatchObject({ userId: AT.userId });
    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 8 * 3_600_000 + 1);
    try {
      expect(await people.activePerson(AT.tenantId)).toBeNull();
    } finally {
      later.mockRestore();
    }
    expect(device.idb.rows('active', 'growza-till-people')).toEqual([]);
  });

  it('GRW-807 re-review 2 (C1) — a key given before the till had its secret goes again with it, once the secret is in', async () => {
    const people = await import('./till-people');
    const bills = await import('./offline-bills');
    const who = { tenantId: 'biz', userId: 'asha', name: 'Asha' };
    await people.enrolOnce(who, 'dev');
    expect(tillKey).toHaveBeenCalledTimes(1);
    expect(tillKey.mock.calls[0]![3]).toBeFalsy();
    // Re-review 3 (D1) — meanwhile the room's sync got 403 for her and held the room.
    const held = await import('./room-held');
    held.holdRoom('biz|asha|mg');
    // The letter's answer comes back with the till's secret.
    bills.keepDeviceProof('the-tills-secret');
    await people.enrolAgain({ proofNew: true });
    expect(tillKey).toHaveBeenCalledTimes(2);
    expect(tillKey.mock.calls[1]![3]).toBe('the-tills-secret');
    // D1 — her key is on the server with the secret: the held room goes at once.
    expect(held.isRoomHeld('biz|asha|mg')).toBe(false);
    // Nothing new: nothing goes again.
    await people.enrolAgain();
    expect(tillKey).toHaveBeenCalledTimes(2);
  });

  it('spec 76 flake — the key reached the server before the till had its letter (409 not_a_till): it goes again once the letter is in', async () => {
    const { ApiError } = await import('./api');
    let fail!: (e: unknown) => void;
    tillKey.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
    const people = await import('./till-people');
    const who = { tenantId: 'biz', userId: 'asha', name: 'Asha' };
    const first = people.enrolOnce(who, 'dev');
    await vi.waitFor(() => expect(tillKey).toHaveBeenCalledTimes(1));
    // The letter's answer comes back while the key is still on its way.
    const again = people.enrolAgain();
    fail(new (ApiError as unknown as new (s: number, m: string, c: string) => Error)(409, 'Not a till yet.', 'not_a_till'));
    await first;
    await again;
    expect(tillKey).toHaveBeenCalledTimes(2);
    expect(device.idb.rows<{ name: string }>('people', 'growza-till-people').map((p) => p.name)).toEqual(['Asha']);
  });
});
