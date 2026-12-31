import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BillRow, KeptBill } from './offline-bill-check';
import { aBill, offlineDevice } from './test-support/offline-device';

/**
 * Jira GRW-803 (FR-5, FR-6, FR-7) — on one device, with its IndexedDB: a sign-out leaves the waiting bills with no customer's name or number
 * readable, a login of the same business opens them again, and a PIN typed wrong five times locks that person here until the internet is back.
 */
const SEAL = Buffer.alloc(32, 7).toString('base64');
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
  tillKey.mockResolvedValue({ name: 'Asha', pin: null, sealKey: SEAL });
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
    tillKey.mockResolvedValue({ name: 'Vikram', pin: null, sealKey: SEAL });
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
    tillKey.mockResolvedValue({ name: 'Other', pin: null, sealKey: Buffer.alloc(32, 9).toString('base64') });
    await people.enrolHere({ tenantId: 'other', userId: 'x', name: 'Other' }, 'dev');
    expect(rows()[0]!.json).not.toMatch(/Meena/);
  });

  it("today's customers and the person at the till go too; the people stay", async () => {
    const people = await import('./till-people');
    await people.enrolHere({ tenantId: 'biz', userId: 'asha', name: 'Asha' }, 'dev');
    await people.rememberCustomer('biz', 'mg', '2026-12-31', { name: 'Rahul Mehta', phone: '+919811122233' });
    await people.setActive('biz', 'asha');
    await people.forgetOnSignOut();
    expect(await people.todayCustomers('biz', 'mg', '2026-12-31')).toEqual([]);
    expect(await people.activePerson('biz')).toBeNull();
    expect((await people.peopleHere('biz')).map((p) => p.name)).toEqual(['Asha']);
  });
});

describe("today's customers of a till", () => {
  it('at most 20, newest first, one per number, and only of today', async () => {
    const people = await import('./till-people');
    for (let i = 0; i < 25; i++) await people.rememberCustomer('biz', 'mg', '2026-12-31', { name: `Guest ${i}`, phone: `+9198000000${String(i).padStart(2, '0')}` });
    await people.rememberCustomer('biz', 'mg', '2026-12-31', { name: 'Guest 24 again', phone: '+919800000024' });
    const list = await people.todayCustomers('biz', 'mg', '2026-12-31');
    expect(list).toHaveLength(20);
    expect(list[0]).toEqual({ name: 'Guest 24 again', phone: '+919800000024' });
    expect(list.filter((c) => c.phone === '+919800000024')).toHaveLength(1);
    expect(await people.todayCustomers('biz', 'mg', '2027-01-01')).toEqual([]);
    expect(await people.todayCustomers('biz', 'airport', '2026-12-31')).toEqual([]);
  });
});

describe('a change of person with no internet', () => {
  const CHECK = { salt: 'ABEiM0RVZneImaq7zN3u/w==', iterations: 1000, check: 'VOWNtLxQiguFENL9zDzDk5mQxrsVilV8J0U/AE6PkEE=' };
  const AT = { tenantId: '11111111-1111-4111-8111-111111111111', userId: '22222222-2222-4222-8222-222222222222', deviceKey: '33333333-3333-4333-8333-333333333333' };

  it('the right PIN takes the till; five wrong lock that person here until the internet is back', async () => {
    tillKey.mockResolvedValue({ name: 'Asha', pin: CHECK, sealKey: SEAL });
    const people = await import('./till-people');
    await people.enrolHere({ tenantId: AT.tenantId, userId: AT.userId, name: 'Asha' }, AT.deviceKey);
    expect(await people.checkPin(AT.tenantId, AT.userId, '4827', AT.deviceKey)).toBe('ok');
    for (let i = 1; i < people.PIN_TRIES; i++) expect(await people.checkPin(AT.tenantId, AT.userId, '1111', AT.deviceKey)).toBe('wrong');
    expect(await people.checkPin(AT.tenantId, AT.userId, '1111', AT.deviceKey)).toBe('locked');
    // Locked: even the right one does nothing now.
    expect(await people.checkPin(AT.tenantId, AT.userId, '4827', AT.deviceKey)).toBe('locked');
    expect((await people.peopleHere(AT.tenantId))[0]).toMatchObject({ locked: true });
    await people.unlockAll(AT.tenantId);
    expect(await people.checkPin(AT.tenantId, AT.userId, '4827', AT.deviceKey)).toBe('ok');
  });

  it('a PIN check copied to another device checks nothing', async () => {
    tillKey.mockResolvedValue({ name: 'Asha', pin: CHECK, sealKey: SEAL });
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
    const at = { tenantId: 'biz', branch: 'mg', deviceKey: 'dev', key: 'k1', takenAt: '2026-12-31T05:00:00.000Z', totalMinor: 80_000 };
    const signed = await people.signFor({ ...at, soldBy: 'asha' });
    expect(signed.signature).toMatch(/^[A-Za-z0-9+/=]{80,}$/);
    expect(await people.signFor({ ...at, soldBy: 'ravi' })).toEqual({ soldBy: 'ravi' });
    const [publicKey] = tillKey.mock.calls[0]!.slice(1) as [{ x: string; y: string }];
    const { createPublicKey, verify } = await import('node:crypto');
    const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: publicKey.x, y: publicKey.y }, format: 'jwk' });
    expect(verify('sha256', Buffer.from(people.signedText({ ...at, soldBy: 'asha' })), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(signed.signature!, 'base64'))).toBe(true);
  });
});
