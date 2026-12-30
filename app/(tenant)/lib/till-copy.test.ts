import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TillPack } from './api';
import type { StoredBill } from './offline-bill-check';
import { offlineDevice } from './test-support/offline-device';
import type { BranchCopy, TillLogin } from './till-copy';

/** Jira GRW-800 — what a till keeps to open with no internet: whole or not at all, for one sign-in, and gone with it. */
const DB = 'growza-till-copy';
const tillPack = vi.fn<(branch: string, since?: string) => Promise<TillPack>>();
vi.mock('./api', async (real) => ({ ...(await real<object>()), api: { tillPack: (b: string, s?: string) => tillPack(b, s) } }));

let device: ReturnType<typeof offlineDevice>;
/** A page opened on this device. */
const page = async () => {
  vi.resetModules();
  return import('./till-copy');
};
const login = (more: Partial<TillLogin['session']> = {}): TillLogin => ({
  session: { initial: 'N', role: 'receptionist', phone: '+919800000001', name: 'Asha', businessName: 'Nadar Sports', tenantId: 'biz', userId: 'asha', branches: [], heldTo: 'mg', writable: true, ...more },
  labels: {}, workBranchName: null, branchCount: 1, whatsappDemo: false, products: true, returnWindowDays: 7, returnBranch: null,
});
const row = (id: string, v: string, more: object = {}) => ({ id, v, name: id, priceMinor: '10000', stock: 5, ...more }) as unknown as TillPack['products'][number];
const pack = (products: TillPack['products'], more: Partial<TillPack> = {}): TillPack => ({
  version: 'v1', full: true, rows: products.length, check: products.reduce((n, p) => (n ^ parseInt(p.v, 16)) >>> 0, 0), products, removed: [], categories: [], addons: { groups: [], products: {} }, ...more,
});
const names = (c: BranchCopy | null) => c?.products.map((p) => p.id).sort() ?? null;
const BAT = row('bat', 'ffffffff');
const BALL = row('ball', '0000000f');

beforeEach(() => {
  vi.useRealTimers();
  tillPack.mockReset();
  device = offlineDevice();
});

describe('the copy of a branch', () => {
  it('is kept whole, and then only what changed is asked for', async () => {
    const till = await page();
    await till.saveLogin(login());
    tillPack.mockResolvedValueOnce(pack([BAT, BALL]));
    await till.renewCopy('mg');
    expect(names(await till.readCopy('mg'))).toEqual(['ball', 'bat']);

    const dearer = row('bat', '00000001', { priceMinor: '12000' });
    tillPack.mockResolvedValueOnce({ ...pack([dearer]), version: 'v2', full: false, removed: ['ball'], categories: undefined, addons: undefined });
    await till.renewCopy('mg');
    expect(tillPack.mock.calls).toEqual([['mg', undefined], ['mg', 'v1']]);
    const now = await till.readCopy('mg');
    expect(now?.products).toEqual([dearer]);
    expect(now?.version).toBe('v2');
  });

  it('asks for everything when the changes do not come to what the server has', async () => {
    const till = await page();
    await till.saveLogin(login());
    tillPack.mockResolvedValueOnce(pack([BAT]));
    await till.renewCopy('mg');
    tillPack.mockResolvedValueOnce({ ...pack([]), full: false, rows: 2, check: 9 }).mockResolvedValueOnce(pack([BAT, BALL], { version: 'v3' }));
    await till.renewCopy('mg');
    expect(tillPack.mock.calls.at(-1)).toEqual(['mg', undefined]);
    expect(names(await till.readCopy('mg'))).toEqual(['ball', 'bat']);
  });

  it('cut in the middle is not used, and the one before stays', async () => {
    const till = await page();
    await till.saveLogin(login());
    tillPack.mockResolvedValueOnce(pack([BAT]));
    await till.renewCopy('mg');
    tillPack.mockResolvedValue({ ...pack([BAT]), rows: 5_000 });
    await till.renewCopy('mg');
    expect(names(await till.readCopy('mg'))).toEqual(['bat']);
    device.idb.faults.commit = true;
    tillPack.mockResolvedValue(pack([BAT, BALL]));
    await till.renewCopy('mg');
    device.idb.faults.commit = false;
    expect(names(await till.readCopy('mg'))).toEqual(['bat']);
    device.idb.poke('packs', { ...device.idb.rows<BranchCopy>('packs', DB)[0]!, products: [] }, DB);
    expect(await till.readCopy('mg')).toBeNull();
  });

  it('takes 5,000 products of ten sizes', async () => {
    const till = await page();
    await till.saveLogin(login());
    const sizes = Array.from({ length: 10 }, (_, i) => ({ id: `z${i}`, option1: `${i}`, option2: null, priceMinor: '100', sku: null, barcode: `89${i}`, stock: 3 }));
    const many = Array.from({ length: 5_000 }, (_, i) => row(`p${i}`, (i + 1).toString(16).padStart(8, '0'), { sizes }));
    tillPack.mockResolvedValueOnce(pack(many));
    await till.renewCopy('mg');
    expect((await till.readCopy('mg'))?.products).toHaveLength(5_000);
  });

  it('storage that is blocked or does not answer is no copy, never an error on the till', async () => {
    const till = await page();
    device.idb.faults.open = 'blocked';
    tillPack.mockResolvedValue(pack([BAT]));
    await expect(till.renewCopy('mg')).resolves.toBeUndefined();
    await expect(till.forgetCopy()).resolves.toBeUndefined();
  });
});

describe('whose it is (BR-1, AC-3, AC-4)', () => {
  const kept = async () => {
    const till = await page();
    await till.saveLogin(login());
    tillPack.mockResolvedValue(pack([BAT]));
    await till.renewCopy('mg');
    return till;
  };
  const nothing = () => {
    for (const store of ['login', 'packs', 'photos']) expect(device.idb.rows(store, DB), store).toEqual([]);
  };

  it('is there for the next page of the same sign-in', async () => {
    await kept();
    const later = await page();
    expect((await later.readLogin())?.session.name).toBe('Asha');
    expect(names(await later.readCopy('mg'))).toEqual(['bat']);
  });

  it('signing out leaves nothing, and a renewal still on its way does not put it back', async () => {
    const till = await kept();
    let answer!: (p: TillPack) => void;
    tillPack.mockReturnValueOnce(new Promise((r) => (answer = r)));
    const late = till.renewCopy('mg');
    await new Promise((r) => setTimeout(r, 20));
    await till.endCopy();
    answer(pack([BAT, BALL]));
    await late;
    await till.saveLogin(login());
    nothing();
    expect(await (await page()).readLogin()).toBeNull();
  });

  it('is no copy from the moment of signing out, also when the store could not be emptied', async () => {
    const till = await kept();
    device.idb.faults.commit = true;
    await till.endCopy();
    device.idb.faults.commit = false;
    expect(device.idb.rows('login', DB)).toHaveLength(1);
    const next = await page();
    expect(await next.readLogin()).toBeNull();
    expect(await next.readCopy('mg')).toBeNull();
  });

  it.each([
    ['another person', { userId: 'vikram', name: 'Vikram' }],
    ['another role', { role: 'stylist' }],
    ['another branch', { heldTo: 'air' }],
    ['a business that may only read', { writable: false }],
  ])('%s finds nothing of the one before', async (_what, more) => {
    const old = await kept();
    const next = await page();
    await next.saveLogin(login(more));
    expect(await next.readCopy('mg')).toBeNull();
    expect(device.idb.rows('login', DB)).toHaveLength(1);
    // The tab that was open before writes nothing into it.
    await old.renewCopy('mg');
    expect(await next.readCopy('mg')).toBeNull();
  });

  it.each([401, 403])('a login the server refuses (%i) loses it', async (status) => {
    const till = await kept();
    const { ApiError } = await import('./api');
    tillPack.mockRejectedValueOnce(new ApiError(status, 'no'));
    await till.renewCopy('mg');
    nothing();
  });

  it('no answer, or a server from before, takes nothing away', async () => {
    const till = await kept();
    const { ApiError } = await import('./api');
    for (const e of [new TypeError('offline'), new ApiError(404, 'no'), new ApiError(502, 'no')]) {
      tillPack.mockRejectedValueOnce(e);
      await till.renewCopy('mg');
    }
    expect(names(await till.readCopy('mg'))).toEqual(['bat']);
  });
});

describe('how old it is (D5)', () => {
  it('goes by the newest time ever seen: a clock put back makes no copy fresh', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-30T09:10:00Z') });
    const till = await page();
    await till.saveLogin(login());
    tillPack.mockResolvedValue(pack([BAT]));
    await till.renewCopy('mg');
    const copy = (await till.readCopy('mg'))!;
    vi.setSystemTime(new Date('2027-01-07T09:10:00Z'));
    expect(till.ageOf(copy)).toBeGreaterThan(till.OVER_MS);
    vi.setSystemTime(new Date('2026-12-30T10:00:00Z'));
    expect(till.ageOf(copy)).toBeGreaterThan(till.OVER_MS);
    expect((await page()).ageOf(copy), 'after a reload').toBeGreaterThan(till.OVER_MS);
    // The server answers: the clock is right again.
    await till.renewCopy('mg');
    expect(till.ageOf((await till.readCopy('mg'))!)).toBeLessThan(1_000);
  });
});

it('the pieces of a bill kept since are off the shelf; a bill from before the copy is in it already', async () => {
  const till = await page();
  const copy = { branch: 'mg', at: Date.parse('2026-12-30T09:00:00Z'), products: [row('bat', '1'), row('shoe', '2', { stock: 9, sizes: [{ id: 'uk8', stock: 4 }, { id: 'uk9', stock: 5 }] })] } as unknown as BranchCopy;
  const bill = (takenAt: string, products: object[], branch = 'mg') => ({ branch, takenAt, body: { products } }) as unknown as StoredBill;
  const left = till.lessKept(copy, [
    bill('2026-12-30T08:59:00Z', [{ productId: 'bat', qty: 1 }]),
    bill('2026-12-30T09:30:00Z', [{ productId: 'bat', qty: 2 }, { productId: 'shoe', variantId: 'uk8', qty: 6 }]),
    bill('2026-12-30T09:30:00Z', [{ productId: 'bat', qty: 1 }], 'air'),
  ]);
  expect(left[0]!.stock).toBe(3);
  expect(left[1]!.sizes!.map((z) => z.stock)).toEqual([0, 5]);
});

it('photos: another picture of a product is got again, and the oldest go first when they are too many', async () => {
  const till = await page();
  await till.saveLogin(login());
  const wanted = new Map([['bat', 'https://s3/bat.webp?sig=1'], ['ball', 'https://s3/ball.webp?sig=1']]);
  expect(await till.photosToGet(wanted)).toEqual(['bat', 'ball']);
  await till.savePhotos({ bat: 'x'.repeat(60) }, wanted, 100);
  expect(await till.readPhoto('bat', 'https://s3/bat.webp?sig=2')).toHaveLength(60);
  expect(await till.readPhoto('bat', 'https://s3/bat-new.webp')).toBeNull();
  expect(await till.photosToGet(wanted)).toEqual(['ball']);
  await new Promise((r) => setTimeout(r, 5));
  await till.savePhotos({ ball: 'y'.repeat(60) }, wanted, 100);
  expect(await till.readPhoto('bat', wanted.get('bat')!)).toBeNull();
  expect(await till.readPhoto('ball', wanted.get('ball')!)).toHaveLength(60);
});
