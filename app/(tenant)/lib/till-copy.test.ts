import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TillPack } from './api';
import type { StoredBill } from './offline-bill-check';
import { aBill, offlineDevice } from './test-support/offline-device';
import type { BranchCopy, TillLogin } from './till-copy';
import type { TillBookings } from './tills';

/** Jira GRW-800 — what a till keeps to open with no internet: whole or not at all, for one sign-in, and gone with it. */
const DB = 'growza-till-copy';
const tillPack = vi.fn<(branch: string, since?: string) => Promise<TillPack>>();
const tillBookings = vi.fn<(branch: string, deviceKey?: string) => Promise<TillBookings>>();
const tillBookingsArgs = () => tillBookings.mock.calls;
vi.mock('./api', async (real) => ({ ...(await real<object>()), api: { tillPack: (b: string, s?: string) => tillPack(b, s), tillBookings: (b: string, d?: string) => tillBookings(b, d) } }));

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
  version: 'v1', of: { user: 'asha', tenant: 'biz', branch: 'mg' }, full: true, rows: products.length, check: products.reduce((n, p) => (n ^ parseInt(p.v, 16)) >>> 0, 0), products, removed: [], categories: [], addons: { groups: [], products: {} }, ...more,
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
    tillPack.mockResolvedValueOnce(pack([BAT, BALL]));
    await till.renewCopy('mg', login());
    expect(names(await till.readCopy('mg'))).toEqual(['ball', 'bat']);

    const dearer = row('bat', '00000001', { priceMinor: '12000' });
    tillPack.mockResolvedValueOnce({ ...pack([dearer]), version: 'v2', full: false, removed: ['ball'], categories: undefined, addons: undefined });
    await till.renewCopy('mg', login());
    expect(tillPack.mock.calls).toEqual([['mg', undefined], ['mg', 'v1']]);
    const now = await till.readCopy('mg');
    expect(now?.products).toEqual([dearer]);
    expect(now?.version).toBe('v2');
  });

  it('asks for everything when the changes do not come to what the server has', async () => {
    const till = await page();
    tillPack.mockResolvedValueOnce(pack([BAT]));
    await till.renewCopy('mg', login());
    tillPack.mockResolvedValueOnce({ ...pack([]), full: false, rows: 2, check: 9 }).mockResolvedValueOnce(pack([BAT, BALL], { version: 'v3' }));
    await till.renewCopy('mg', login());
    expect(tillPack.mock.calls.at(-1)).toEqual(['mg', undefined]);
    expect(names(await till.readCopy('mg'))).toEqual(['ball', 'bat']);
  });

  it('cut in the middle is not used, and the one before stays', async () => {
    const till = await page();
    tillPack.mockResolvedValueOnce(pack([BAT]));
    await till.renewCopy('mg', login());
    tillPack.mockResolvedValue({ ...pack([BAT]), rows: 5_000 });
    await till.renewCopy('mg', login());
    expect(names(await till.readCopy('mg'))).toEqual(['bat']);
    device.idb.faults.commit = true;
    tillPack.mockResolvedValue(pack([BAT, BALL]));
    await till.renewCopy('mg', login());
    device.idb.faults.commit = false;
    expect(names(await till.readCopy('mg'))).toEqual(['bat']);
    device.idb.poke('packs', { ...device.idb.rows<BranchCopy>('packs', DB)[0]!, products: [] }, DB);
    expect(await till.readCopy('mg')).toBeNull();
  });

  it('takes 5,000 products of ten sizes', async () => {
    const till = await page();
    const sizes = Array.from({ length: 10 }, (_, i) => ({ id: `z${i}`, option1: `${i}`, option2: null, priceMinor: '100', sku: null, barcode: `89${i}`, stock: 3 }));
    const many = Array.from({ length: 5_000 }, (_, i) => row(`p${i}`, (i + 1).toString(16).padStart(8, '0'), { sizes }));
    tillPack.mockResolvedValueOnce(pack(many));
    await till.renewCopy('mg', login());
    expect((await till.readCopy('mg'))?.products).toHaveLength(5_000);
  });

  it('storage that is blocked or does not answer is no copy, never an error on the till', async () => {
    const till = await page();
    device.idb.faults.open = 'blocked';
    tillPack.mockResolvedValue(pack([BAT]));
    await expect(till.renewCopy('mg', login())).resolves.toBe('later');
    await expect(till.forgetCopy()).resolves.toBeUndefined();
  });
});

describe('whose it is (BR-1, AC-3, AC-4)', () => {
  const kept = async () => {
    const till = await page();
    tillPack.mockResolvedValue(pack([BAT]));
    await till.renewCopy('mg', login());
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
    const late = till.renewCopy('mg', login());
    await new Promise((r) => setTimeout(r, 20));
    await till.endCopy();
    answer(pack([BAT, BALL]));
    await late;
    tillPack.mockClear();
    expect(await till.renewCopy('mg', login()), 'nor is another one asked for').toBe('notOurs');
    expect(tillPack).not.toHaveBeenCalled();
    nothing();
    expect(await (await page()).readLogin()).toBeNull();
  });

  // QA, 30 Dec 2026 — "Main Road" stayed on the phone after signing out.
  it('takes the names of the branches with it, but for one whose bill still waits here', async () => {
    const till = await kept();
        const bills = await import('./offline-bills');
    bills.keepBranchName('mg', 'Main Road');
    bills.keepBranchName('air', 'Airport');
    expect(await bills.keep(aBill('c1', { branch: 'air' }))).toMatchObject({ ok: true });
    await till.endCopy();
    expect([bills.branchName('mg'), bills.branchName('air')]).toEqual([null, 'Airport']);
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
    const now = login(more);
    tillPack.mockResolvedValue(pack([BALL], { of: { user: now.session.userId!, tenant: 'biz', branch: 'mg' } }));
    expect(await next.copyIsDue('mg', now)).toBe(true);
    await next.renewCopy('mg', now);
    expect(tillPack.mock.calls.at(-1), 'all of it, not what changed since the other one').toEqual(['mg', undefined]);
    expect(names(await next.readCopy('mg'))).toEqual(['ball']);
    expect(device.idb.rows<TillLogin>('login', DB).map((l) => l.session)).toEqual([now.session]);
    expect(old.copyTime('mg'), 'the tab from before has none').toBeNull();
  });

  it.each([401, 403])('a login the server refuses (%i) loses it', async (status) => {
    const till = await kept();
    const { ApiError } = await import('./api');
    tillPack.mockRejectedValueOnce(new ApiError(status, 'no'));
    await till.renewCopy('mg', login());
    nothing();
  });

  /* Review, 2026-12-30 — two people, two tabs, one browser: the cookie is of whoever signed in last. */
  describe('a tab from before, with the cookie of the next person', () => {
    const VIKRAM = { user: 'vikram', tenant: 'biz', branch: 'air' };
    const vikram = login({ userId: 'vikram', name: 'Vikram', heldTo: 'air' });
    const both = async () => {
      const asha = await kept();
      const next = await page();
      tillPack.mockResolvedValue(pack([BALL], { of: VIKRAM }));
      await next.renewCopy('air', vikram);
      return { asha, next };
    };

    it('keeps nothing of what the server gives the other one, and his copy stays his', async () => {
      const { asha, next } = await both();
      tillPack.mockResolvedValue(pack([BAT, BALL], { of: { ...VIKRAM, branch: 'mg' } }));
      expect(await asha.renewCopy('mg', login())).toBe('notOurs');
      expect((await next.readLogin())?.session.name).toBe('Vikram');
      expect(names(await next.readCopy('air'))).toEqual(['ball']);
      expect(await next.readCopy('mg')).toBeNull();
    });

    it.each([401, 403])('refused (%i), it takes nothing of his away', async (status) => {
      const { asha, next } = await both();
      const { ApiError } = await import('./api');
      tillPack.mockRejectedValueOnce(new ApiError(status, 'no'));
      expect(await asha.renewCopy('mg', login())).toBe('notOurs');
      expect(names(await next.readCopy('air'))).toEqual(['ball']);
    });

    it('an answer from before he signed in does not come over his copy', async () => {
      const asha = await kept();
      let answer!: (p: TillPack) => void;
      tillPack.mockReturnValueOnce(new Promise((r) => (answer = r)));
      const late = asha.renewCopy('mg', login());
      await new Promise((r) => setTimeout(r, 20));
      const next = await page();
      tillPack.mockResolvedValue(pack([BALL], { of: VIKRAM }));
      await next.renewCopy('air', vikram);
      answer(pack([BAT]));
      await late;
      expect((await next.readLogin())?.session.name).toBe('Vikram');
    });

    it('a server that does not say whose it is, is not believed', async () => {
      const till = await page();
      tillPack.mockResolvedValue({ ...pack([BAT]), of: undefined });
      expect(await till.renewCopy('mg', login())).toBe('notOurs');
      nothing();
    });
  });

  it('a tab whose copy another one took away makes it again; one just renewed is left alone', async () => {
    const till = await kept();
    expect(await till.copyIsDue('mg', login())).toBe(false);
    await (await page()).forgetCopy();
    expect(await till.copyIsDue('mg', login())).toBe(true);
    await till.renewCopy('mg', login());
    expect(names(await till.readCopy('mg'))).toEqual(['bat']);
  });

  it('the same login with rights that changed: the page from before stops, and the two do not take each other’s copy away', async () => {
    const [was, now] = [login({ rights: 'aaaaaaaaaaaa' }), login({ rights: 'bbbbbbbbbbbb' })];
    const mark = (rights: string, role = 'receptionist') => pack([BAT], { of: { user: 'asha', tenant: 'biz', branch: 'mg', role, rights } });
    const old = await page();
    tillPack.mockResolvedValue(mark('aaaaaaaaaaaa'));
    expect(await old.renewCopy('mg', was)).toBe('kept');
    tillPack.mockResolvedValue(mark('bbbbbbbbbbbb'));
    const next = await page();
    expect(await next.renewCopy('mg', now)).toBe('kept');
    expect(await old.copyIsDue('mg', was)).toBe(true);
    expect(await old.renewCopy('mg', was)).toBe('notOurs');
    expect(await next.copyIsDue('mg', now)).toBe(false);
    expect((await next.readLogin())?.session.rights).toBe('bbbbbbbbbbbb');
    // The mark is what is compared, not each thing it stands for: `/me` may count what the pack does not.
    expect(await next.copyIsDue('mg', login({ rights: 'bbbbbbbbbbbb', reportTabs: ['sales'] }))).toBe(false);
    tillPack.mockResolvedValue(mark('bbbbbbbbbbbb', 'owner'));
    expect(await next.renewCopy('mg', now), 'another role').toBe('notOurs');
  });

  it('two draws of one page, before and after the rights changed: the new one does not get the answer of the old', async () => {
    const till = await page();
    const mark = (rights: string) => pack([BAT], { of: { user: 'asha', tenant: 'biz', branch: 'mg', role: 'receptionist', rights } });
    tillPack.mockResolvedValue(mark('bbbbbbbbbbbb'));
    const [was, now] = await Promise.all(['aaaaaaaaaaaa', 'bbbbbbbbbbbb'].map((rights) => till.renewCopy('mg', login({ rights }))));
    expect([was, now]).toEqual(['notOurs', 'kept']);
  });

  it('while a sign-out is owed nothing is renewed', async () => {
    const till = await kept();
    Object.assign(device.document, { cookie: 'a=b; growza_sign_out_owed=1' });
    tillPack.mockClear();
    expect(await till.renewCopy('mg', login())).toBe('notOurs');
    expect(tillPack).not.toHaveBeenCalled();
  });

  it('no answer, or a server from before, takes nothing away', async () => {
    const till = await kept();
    const { ApiError } = await import('./api');
    for (const e of [new TypeError('offline'), new ApiError(404, 'no'), new ApiError(502, 'no')]) {
      tillPack.mockRejectedValueOnce(e);
      await till.renewCopy('mg', login());
    }
    expect(names(await till.readCopy('mg'))).toEqual(['bat']);
  });
});

describe('how old it is (D5)', () => {
  it('goes by the newest time ever seen: a clock put back makes no copy fresh', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-30T09:10:00Z') });
    const till = await page();
    tillPack.mockResolvedValue(pack([BAT]));
    await till.renewCopy('mg', login());
    const copy = (await till.readCopy('mg'))!;
    vi.setSystemTime(new Date('2027-01-07T09:10:00Z'));
    expect(till.ageOf(copy)).toBeGreaterThan(till.OVER_MS);
    vi.setSystemTime(new Date('2026-12-30T10:00:00Z'));
    expect(till.ageOf(copy)).toBeGreaterThan(till.OVER_MS);
    expect((await page()).ageOf(copy), 'after a reload').toBeGreaterThan(till.OVER_MS);
    // The server answers: the clock is right again.
    await till.renewCopy('mg', login());
    expect(till.ageOf((await till.readCopy('mg'))!)).toBeLessThan(1_000);
  });

  it('goes by the server when this clock stood ahead: put right, the copy is as old as it is', async () => {
    const right = Date.parse('2026-12-30T09:10:00Z');
    vi.useFakeTimers({ toFake: ['Date'], now: right + 10 * 86_400_000 });
    const till = await page();
    tillPack.mockResolvedValue(pack([BAT], { version: `${right}.aaaaaaaaaaaa.bbbbbbbbbbbb` }));
    await till.renewCopy('mg', login());
    vi.setSystemTime(right + 3_600_000);
    const next = await page();
    const age = next.ageOf((await next.readCopy('mg'))!);
    expect(age).toBeGreaterThanOrEqual(3_600_000);
    expect(age).toBeLessThan(3_700_000);
  });

  it('a till left open past the seventh day says how old its prices are, before a bill is kept (D5)', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-30T09:10:00Z') });
    const till = await page();
    expect(await till.daysOver('mg'), 'no copy: as before').toBeNull();
    tillPack.mockResolvedValue(pack([BAT]));
    await till.renewCopy('mg', login());
    vi.setSystemTime(new Date('2027-01-05T09:10:00Z'));
    expect(await till.daysOver('mg')).toBeNull();
    vi.setSystemTime(new Date('2027-01-07T09:10:00Z'));
    expect(await till.daysOver('mg')).toBe(8);
    till.pricesRead('mg');
    expect(await till.daysOver('mg'), 'the server has just given the prices on the screen').toBeNull();
    // Storage kept no copy, and the till was left open all the same.
    await till.forgetCopy();
    vi.setSystemTime(new Date('2027-01-16T09:10:00Z'));
    expect(await till.daysOver('mg')).toBe(9);
  });
});

it('the pieces of every bill that is not on the server yet are off the shelf, also of one from before the copy', async () => {
  const till = await page();
  const rows = [row('bat', '1'), row('shoe', '2', { stock: 9, sizes: [{ id: 'uk8', stock: 4 }, { id: 'uk9', stock: 5 }] })];
  const bill = (products: object[], branch = 'mg') => ({ branch, takenAt: '2026-12-30T08:59:00Z', body: { products } }) as unknown as StoredBill;
  const left = till.lessKept('mg', rows, [bill([{ productId: 'bat', qty: 1 }]), bill([{ productId: 'bat', qty: 2 }, { productId: 'shoe', variantId: 'uk8', qty: 6 }]), bill([{ productId: 'bat', qty: 1 }], 'air')]);
  expect(left[0]!.stock).toBe(2);
  expect(left[1]!.sizes!.map((z) => z.stock)).toEqual([0, 5]);
});

it('photos: another picture of a product is got again, and the oldest go first when they are too many', async () => {
  const till = await page();
  tillPack.mockResolvedValue(pack([BAT, BALL]));
  await till.renewCopy('mg', login());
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

describe('Jira GRW-801 (FR-2) — the money rules in the copy', () => {
  const money = { version: 1, timeZone: 'Asia/Kolkata', gst: { taxOnTop: true, rates: { dine_in: null, takeaway: null, delivery: null } }, bogo: [], coupons: [], couponSalt: 'mg' };
  it('are kept with the products, kept when a renewal does not send them again, and read for the till', async () => {
    const till = await page();
    tillPack.mockResolvedValueOnce(pack([BAT], { money }));
    await till.renewCopy('mg', login());
    expect(await till.moneyRulesFor('mg')).toEqual(money);
    const had = await till.readCopy('mg');
    expect(till.withChanges(had, pack([], { full: false, rows: 1, check: had!.check, products: [] }), 'mg', Date.now())?.money).toEqual(money);
    const changed = { ...money, gst: { ...money.gst, taxOnTop: false } };
    expect(till.withChanges(had, pack([], { full: false, rows: 1, check: had!.check, products: [], money: changed }), 'mg', Date.now())?.money).toEqual(changed);
  });

  it('a copy from a server before them has none: the till cannot work GST out (FR-9)', async () => {
    const till = await page();
    tillPack.mockResolvedValueOnce(pack([BAT]));
    await till.renewCopy('mg', login());
    expect(await till.moneyRulesFor('mg')).toBeNull();
    expect(await till.moneyRulesFor('airport')).toBeNull();
  });
});

describe('Jira GRW-804 (review C3, S5) — the bills on hold, beside the copy', () => {
  const KEY = 'growza.heldBills.mg.+919800000001';
  const held = (id: string, heldAt = Date.now(), more: object = {}) => ({ id, heldAt, lines: [{ name: 'SG cricket bat' }], client: { kind: 'none' }, ...more });
  /** Two tabs of one till: one sign-in, one disk. */
  const twoTabs = async () => {
    const a = await page();
    tillPack.mockResolvedValueOnce(pack([BAT]));
    await a.renewCopy('mg', login());
    const b = await page();
    return { a, b };
  };

  it('two tabs each hold a bill: both are kept, neither writes over the other', async () => {
    const { a, b } = await twoTabs();
    await a.keepHeldBill(KEY, held('a1', Date.now() - 2_000));
    await b.keepHeldBill(KEY, held('b1', Date.now() - 1_000));
    const kept = await a.heldKept<{ id: string }>(KEY);
    expect(kept?.bills.map((x) => x.id)).toEqual(['b1', 'a1']);
  });

  it('one bill resumed in two tabs: the first takes it, the second is told it is gone, and nobody lists it again', async () => {
    const { a, b } = await twoTabs();
    await a.keepHeldBill(KEY, held('x'));
    expect(await a.claimHeldBill('x')).toBe('claimed');
    expect(await b.claimHeldBill('x')).toBe('gone');
    const kept = await b.heldKept<{ id: string }>(KEY);
    expect(kept?.bills).toEqual([]);
    expect([...kept!.gone]).toEqual(['x']);
    // A tab that still had it cannot put it back.
    await b.keepHeldBill(KEY, held('x'));
    expect((await a.heldKept<{ id: string }>(KEY))?.bills).toEqual([]);
  });

  it('a bill discarded in one tab is gone in the other too', async () => {
    const { a, b } = await twoTabs();
    await a.keepHeldBill(KEY, held('d'));
    await b.dropHeldBill(KEY, 'd');
    expect(await a.claimHeldBill('d')).toBe('gone');
  });

  it('a bill the copy never got is the tab\'s to decide: "unknown"', async () => {
    const { a } = await twoTabs();
    expect(await a.claimHeldBill('never-written')).toBe('unknown');
  });

  it('S5 — over 24 hours old: dropped when the till opens, and on the next write', async () => {
    const { a } = await twoTabs();
    await a.keepHeldBill(KEY, held('old', Date.now() - 25 * 3_600_000));
    await a.keepHeldBill(KEY, held('new'));
    expect((await a.heldKept<{ id: string }>(KEY))?.bills.map((x) => x.id)).toEqual(['new']);
    expect(device.idb.rows<{ id: string }>('heldBills', DB).map((r) => r.id)).toEqual(['new']);
  });

  it('a list kept by the first version (one row per key) is moved into rows of their own, once', async () => {
    const { a } = await twoTabs();
    const signIn = device.storage.getItem('growza.till.copy')!;
    device.idb.poke('held', { key: KEY, signIn, bills: [held('v2a', Date.now() - 1_000), held('v2b', Date.now() - 26 * 3_600_000)] }, DB);
    expect((await a.heldKept<{ id: string }>(KEY))?.bills.map((x) => x.id)).toEqual(['v2a']);
    expect(device.idb.rows('held', DB)).toEqual([]);
    expect(await a.claimHeldBill('v2a')).toBe('claimed');
  });

  it('another sign-in\'s rows are never read', async () => {
    const { a } = await twoTabs();
    device.idb.poke('heldBills', { id: 'theirs', key: KEY, signIn: 'someone-else', heldAt: Date.now(), bill: held('theirs') }, DB);
    expect((await a.heldKept<{ id: string }>(KEY))?.bills).toEqual([]);
    expect(await a.claimHeldBill('theirs')).toBe('unknown');
  });

  describe('blind QA F1 — a session with no copy here (no sign-in key: off production, a session with no member)', () => {
    const OPEN_KEY = 'growza.heldBills.mg.anyone';
    it('keeps its held bills for a new tab of the till, newest first, and resumed once', async () => {
      const a = await page();
      expect(a.hasCopy()).toBe(false);
      await a.keepHeldBill(OPEN_KEY, held('h1', Date.now() - 2_000));
      await a.keepHeldBill(OPEN_KEY, held('h2', Date.now() - 1_000));
      const b = await page();
      expect((await b.heldKept<{ id: string }>(OPEN_KEY))?.bills.map((x) => x.id)).toEqual(['h2', 'h1']);
      expect(await b.claimHeldBill('h1')).toBe('claimed');
      expect(await a.claimHeldBill('h1')).toBe('gone');
      expect((await a.heldKept<{ id: string }>(OPEN_KEY))?.bills.map((x) => x.id)).toEqual(['h2']);
    });

    it('signing out takes them, and the page writes none after it', async () => {
      const a = await page();
      await a.keepHeldBill(OPEN_KEY, held('h1'));
      await a.endCopy();
      await a.keepHeldBill(OPEN_KEY, held('h2'));
      expect(device.idb.rows('heldBills', DB)).toEqual([]);
      expect(await a.heldKept(OPEN_KEY)).toBeNull();
    });

    it('another branch or person has another key: never read under this one', async () => {
      const a = await page();
      await a.keepHeldBill('growza.heldBills.koramangala.anyone', held('other'));
      expect((await a.heldKept<{ id: string }>(OPEN_KEY))?.bills).toEqual([]);
    });

    it('code review 1 — a first copy takes over the bills held before it, and the marks of bills taken off hold', async () => {
      const a = await page();
      await a.keepHeldBill(KEY, held('before', Date.now() - 2_000));
      await a.keepHeldBill(KEY, held('taken', Date.now() - 1_000));
      expect(await a.claimHeldBill('taken')).toBe('claimed');
      const { b } = await twoTabs();
      const kept = await b.heldKept<{ id: string }>(KEY);
      // A bill only a closed tab had is still there for the new tab.
      expect(kept?.bills.map((x) => x.id)).toEqual(['before']);
      // One resumed before the copy stays taken: a tab still showing it cannot resume it, or put it back.
      expect([...kept!.gone]).toEqual(['taken']);
      expect(await b.claimHeldBill('taken')).toBe('gone');
      await b.keepHeldBill(KEY, held('taken'));
      expect((await b.heldKept<{ id: string }>(KEY))?.bills.map((x) => x.id)).toEqual(['before']);
      const signIn = device.storage.getItem('growza.till.copy');
      expect(device.idb.rows<{ signIn: string }>('heldBills', DB).every((r) => r.signIn === signIn)).toBe(true);
    });

    it('code review 1 — the copy of another person: their held bills go, the marks stay', async () => {
      const { a } = await twoTabs();
      await a.keepHeldBill(KEY, held('asha-bill'));
      await a.keepHeldBill(KEY, held('asha-taken'));
      await a.dropHeldBill(KEY, 'asha-taken');
      const c = await page();
      tillPack.mockResolvedValueOnce(pack([BAT], { of: { user: 'ravi', tenant: 'biz', branch: 'mg' } }));
      expect(await c.renewCopy('mg', login({ userId: 'ravi', phone: '+919800000002' }))).toBe('kept');
      const rows = device.idb.rows<{ id: string; bill?: unknown; gone?: number }>('heldBills', DB);
      expect(rows.map((r) => r.id)).toEqual(['asha-taken']);
      expect(rows[0]!.bill).toBeUndefined();
    });

    it('review of 3e9fc926 (1) — the same person with other rights: their own held bills go over to the new sign-in', async () => {
      const { a } = await twoTabs();
      await a.keepHeldBill(KEY, held('mine', Date.now() - 1_000));
      const before = device.storage.getItem('growza.till.copy');
      const c = await page();
      tillPack.mockResolvedValueOnce(pack([BAT], { of: { user: 'asha', tenant: 'biz', branch: 'mg', role: 'manager' } }));
      expect(await c.renewCopy('mg', login({ role: 'manager' }))).toBe('kept');
      const after = device.storage.getItem('growza.till.copy');
      expect(after).not.toBe(before);
      expect((await c.heldKept<{ id: string }>(KEY))?.bills.map((x) => x.id)).toEqual(['mine']);
      expect(device.idb.rows<{ signIn: string }>('heldBills', DB).map((r) => r.signIn)).toEqual([after]);
    });

    it('review of 3e9fc926 (2) — only this person\'s bills held with no copy go over; another number\'s are emptied, as at sign-out', async () => {
      const a = await page();
      await a.keepHeldBill(KEY, held('asha-open'));
      await a.keepHeldBill('growza.heldBills.mg.+919800000001.services', held('asha-salon'));
      await a.keepHeldBill('growza.heldBills.mg.+919811111111', held('ravi-open'));
      await a.keepHeldBill(OPEN_KEY, held('anyone-open'));
      await twoTabs();
      expect(device.idb.rows<{ id: string }>('heldBills', DB).map((r) => r.id).sort()).toEqual(['asha-open', 'asha-salon']);
    });

    it('code review 2 — a bill kept with no copy is known to the sign-in page, and signing out forgets it', async () => {
      const a = await page();
      expect(a.keptOpenHeld()).toBe(false);
      await a.keepHeldBill(OPEN_KEY, held('h1'));
      expect(a.keptOpenHeld()).toBe(true);
      await a.endCopy();
      expect(a.keptOpenHeld()).toBe(false);
      expect(device.idb.rows('heldBills', DB)).toEqual([]);
    });

    it('code review 2 — a bill held under a copy sets no such mark: the copy is what the sign-in page looks for', async () => {
      const { a } = await twoTabs();
      await a.keepHeldBill(KEY, held('c1'));
      expect(a.keptOpenHeld()).toBe(false);
    });
  });
});

describe('Jira GRW-806 — today’s bookings of the branch (FR-2, BR-5, AC-5)', () => {
  const leg = { id: 'n1', bookingGroupId: null, startAt: '2027-01-01T10:30:00.000Z', endAt: '2027-01-01T11:00:00.000Z', status: 'confirmed', customerId: 'c1', customerName: 'Neha', serviceId: 's1', serviceName: 'Haircut', priceMinor: '120000', offerId: null, offerTitle: null, comboPriceMinor: null, providerId: 'p1', providerName: 'Riya', locationId: 'mg' } as const;
  const list = (more: Partial<TillBookings> = {}): TillBookings => ({
    day: '2027-01-01', endsAt: new Date(Date.now() + 3_600_000).toISOString(), at: new Date().toISOString(), of: { user: 'asha', tenant: 'biz', branch: 'mg' }, shown: true, bookings: [leg], ...more,
  });
  const signedIn = async () => {
    const till = await page();
    tillPack.mockResolvedValue(pack([BAT]));
    await till.renewCopy('mg', login());
    return till;
  };
  beforeEach(() => tillBookings.mockReset());

  it('is kept for the sign-in it was asked for, with no phone number anywhere in it', async () => {
    const till = await signedIn();
    tillBookings.mockResolvedValue(list());
    expect(await till.renewBookings('mg')).toBe('kept');
    expect((await (await page()).readBookings('mg'))?.bookings.map((b) => b.customerName)).toEqual(['Neha']);
    expect(JSON.stringify(device.idb.rows('bookings', DB))).not.toMatch(/\+91|phone/i);
  });

  it('is renewed every 5 minutes, not more often', async () => {
    const till = await signedIn();
    tillBookings.mockResolvedValue(list());
    expect(till.bookingsDue('mg')).toBe(true);
    await till.renewBookings('mg');
    expect(till.bookingsDue('mg')).toBe(false);
  });

  it('is gone at sign-out (BR-5)', async () => {
    const till = await signedIn();
    tillBookings.mockResolvedValue(list());
    await till.renewBookings('mg');
    await till.endCopy();
    expect(device.idb.rows('bookings', DB)).toEqual([]);
    expect(await (await page()).readBookings('mg')).toBeNull();
  });

  it('is gone at midnight (BR-5): a list whose day is over is read as none, and taken away', async () => {
    const till = await signedIn();
    tillBookings.mockResolvedValue(list({ endsAt: new Date(Date.now() - 1).toISOString() }));
    await till.renewBookings('mg');
    expect(await till.readBookings('mg')).toBeNull();
    await new Promise((r) => setTimeout(r, 20));
    expect(device.idb.rows('bookings', DB)).toEqual([]);
  });

  it('another login’s list, or one the server does not show the diary to, is not kept', async () => {
    const till = await signedIn();
    tillBookings.mockResolvedValue(list({ of: { user: 'ravi', tenant: 'biz', branch: 'mg' } }));
    expect(await till.renewBookings('mg')).toBe('none');
    tillBookings.mockResolvedValue(list({ shown: false, bookings: [] }));
    expect(await till.renewBookings('mg')).toBe('none');
    expect(device.idb.rows('bookings', DB)).toEqual([]);
  });

  it('S2 — the read names this till, by its key; S6 — a day that is over and another branch’s list go at every renewal, not only when read', async () => {
    const till = await signedIn();
    device.storage.setItem('growza.till.device', '00000000-0000-4000-8000-000000000806');
    tillBookings.mockResolvedValue(list());
    await till.renewBookings('mg');
    expect(tillBookingsArgs().at(-1)).toEqual(['mg', '00000000-0000-4000-8000-000000000806']);
    // Left from before: another branch's list, and yesterday's.
    const put = (row: Record<string, unknown>) => device.idb.poke('bookings', row, DB);
    const signIn = device.storage.getItem('growza.till.copy');
    put({ branch: 'wf', day: '2027-01-01', endsAt: Date.now() + 3_600_000, at: Date.now(), bookings: [], signIn });
    put({ branch: 'old', day: '2026-12-31', endsAt: Date.now() - 1, at: Date.now() - 86_400_000, bookings: [], signIn });
    await till.sweepBookings();
    expect(device.idb.rows<{ branch: string }>('bookings', DB).map((r) => r.branch)).toEqual(['mg']);
  });

  it('S6 — with the login’s branches unknown, a list of the same sign-in stays; a day that is over and another sign-in’s still go', async () => {
    const till = await page();
    tillPack.mockResolvedValue(pack([BAT]));
    await till.renewCopy('mg', login({ branches: undefined, heldTo: undefined }));
    const put = (row: Record<string, unknown>) => device.idb.poke('bookings', row, DB);
    const signIn = device.storage.getItem('growza.till.copy');
    put({ branch: 'wf', day: '2027-01-01', endsAt: Date.now() + 3_600_000, at: Date.now(), bookings: [], signIn });
    put({ branch: 'old', day: '2026-12-31', endsAt: Date.now() - 1, at: Date.now() - 86_400_000, bookings: [], signIn });
    put({ branch: 'gone', day: '2027-01-01', endsAt: Date.now() + 3_600_000, at: Date.now(), bookings: [], signIn: 'someone-else' });
    await till.sweepBookings();
    expect(device.idb.rows<{ branch: string }>('bookings', DB).map((r) => r.branch)).toEqual(['wf']);
  });

  it('R2 — keeps the branch’s zone with the list, for "today" to be judged there', async () => {
    const till = await signedIn();
    tillBookings.mockResolvedValue(list({ zone: 'Asia/Dubai' }));
    expect(await till.renewBookings('mg')).toBe('kept');
    expect((await (await page()).readBookings('mg'))?.zone).toBe('Asia/Dubai');
  });

  it('with no answer the list before stays', async () => {
    const till = await signedIn();
    tillBookings.mockResolvedValue(list());
    await till.renewBookings('mg');
    tillBookings.mockImplementationOnce(async () => { throw new TypeError('Failed to fetch'); });
    expect(await till.renewBookings('mg')).toBe('later');
    expect(tillBookings).toHaveBeenCalledTimes(2);
    expect((await till.readBookings('mg'))?.bookings).toHaveLength(1);
  });
});
