import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { offlineDevice } from '../../(tenant)/lib/test-support/offline-device';
import type { TillPack } from '../../(tenant)/lib/api';
import type { TillLogin } from '../../(tenant)/lib/till-copy';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';

/** Jira GRW-800 — what the page kept for a till with no internet shows, and that nobody's data is in it. */
const DAY_MS = 86_400_000;
const pack: TillPack = { version: 'v', of: { user: 'asha', tenant: 'biz', branch: 'mg' }, full: true, rows: 1, check: 1, products: [{ id: 'bat', v: '00000001' }] as unknown as TillPack['products'], removed: [], categories: [], addons: { groups: [], products: {} } };
vi.mock('../../(tenant)/lib/api', async (real) => ({ ...(await real<object>()), api: { tillPack: async () => pack } }));

const login = (more: Partial<TillLogin['session']> = {}): TillLogin => ({
  session: { initial: 'N', role: 'receptionist', phone: '+919800000001', name: 'Asha', businessName: 'Nadar Sports', tenantId: 'biz', userId: 'asha', branches: [{ id: 'mg', name: 'MG Road' }], writable: true, ...more } as TillLogin['session'],
  labels: {}, workBranchName: null, branchCount: 1, whatsappDemo: false, products: true, returnWindowDays: 7, returnBranch: null,
});
const till = () => import('../../(tenant)/lib/till-copy');
const show = async (at: string) => (await import('./shell-state')).whatToShow(at);

beforeEach(() => {
  vi.useRealTimers();
  vi.resetModules();
  offlineDevice();
});

const used = async () => {
  const copy = await till();
  await copy.renewCopy('mg', login());
};

describe('what it shows', () => {
  it.each(['/', '/login', '/pos'])('AC-1 — signed in and used here: the till, from %s', async (at) => {
    await used();
    expect(await show(at)).toMatchObject({ is: 'till', login: { session: { name: 'Asha' } } });
  });
  it('another page is said to need the internet, with the way back to the till', async () => {
    await used();
    expect(await show('/orders')).toMatchObject({ is: 'elsewhere' });
  });
  it('AC-3 — signed out: only that signing in needs the internet', async () => {
    await used();
    await (await till()).endCopy();
    expect(await show('/')).toEqual({ is: 'signIn' });
  });
  it('signed in, and no whole copy got here yet', async () => {
    pack.rows = 2;
    await (await till()).renewCopy('mg', login());
    pack.rows = 1;
    expect(await show('/')).toMatchObject({ is: 'noCopy' });
  });
  it('AC-5, AC-6 — 30 hours old it opens; eight days old it does not, and says how old', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-30T09:10:00Z') });
    await used();
    vi.setSystemTime(Date.now() + 30 * 3_600_000);
    expect(await show('/')).toMatchObject({ is: 'till' });
    vi.setSystemTime(Date.parse('2026-12-30T09:10:00Z') + 8 * DAY_MS);
    expect(await show('/')).toMatchObject({ is: 'over', days: 8 });
    // The clock put back opens nothing.
    vi.setSystemTime(Date.parse('2026-12-30T10:00:00Z'));
    expect(await show('/')).toMatchObject({ is: 'over' });
  });
  it('storage that is blocked is nobody signed in, not a page that broke', async () => {
    await used();
    vi.stubGlobal('indexedDB', { open: () => { throw new Error('SecurityError'); } });
    expect(await show('/')).toEqual({ is: 'signIn' });
  });
});

describe('the page itself', () => {
  const layout = readFileSync(path.resolve(__dirname, '../layout.tsx'), 'utf8');
  it('reads no cookie and asks no API on the server: it is the same for everybody', () => {
    expect(layout).not.toMatch(/cookies\(|serverLang|api\.|getMessages/);
    expect(readFileSync(path.resolve(__dirname, 'page.tsx'), 'utf8').replace(/\s+/g, ' ')).toBe("import { TillShell } from './TillShell'; export default function TillOfflinePage() { return <TillShell />; } ");
  });
  it('says which version it is of, as the service worker looks for it', () => {
    expect(layout).toContain("other: { 'till-shell': process.env.APP_VERSION ?? 'dev' }");
  });
});

describe('the words', () => {
  it('are those of the story, in both languages', () => {
    const [e, h] = [en.payFlow.offline, hi.payFlow.offline];
    expect([e.noCopy, e.leaveTitle, e.signInFirst]).toEqual(['Open the till once with the internet on. After that it also works without it.', 'This page needs the internet. Stay on the till?', 'Connect to the internet to sign in']);
    expect([h.noCopy, h.leaveTitle]).toEqual(['एक बार इंटरनेट के साथ काउंटर खोलें। उसके बाद यह बिना इंटरनेट भी चलेगा।', 'इस पेज के लिए इंटरनेट चाहिए। काउंटर पर ही रहें?']);
  });
  it('in Hindi the till is the counter, as everywhere else', () => {
    // Jira GRW-809 (Q10) — but the card words `appKept` with "till".
    for (const [key, words] of Object.entries(hi.payFlow.offline)) if (key !== 'appKept') expect(words, key).not.toMatch(/\btill\b/i);
  });
  it('of when the prices are: today, yesterday, or the day', async () => {
    const { pricesFrom } = await import('../../(tenant)/components/OfflineTillBar');
    const t = (key: 'todayAt' | 'yesterdayAt' | 'dayAt', v: { time: string; day: string }) => en.payFlow.offline[key].replace('{time}', v.time).replace('{day}', v.day);
    const at = Date.parse('2026-12-30T03:40:00Z');
    const said = (hours: number) => pricesFrom(at, at + hours * 3_600_000, 'en', 'Asia/Kolkata', t);
    expect([said(1), said(24), said(72)]).toEqual(['today 9:10 am', 'yesterday 9:10 am', '30 Dec 9:10 am']);
    // QA, 30 Dec 2026 — "आज 9:29 pm" was half English.
    const tHi: typeof t = (key, v) => hi.payFlow.offline[key].replace('{time}', v.time).replace('{day}', v.day);
    const saidHi = (iso: string) => pricesFrom(Date.parse(iso), Date.parse(iso) + 60_000, 'hi', 'Asia/Kolkata', tHi);
    expect(['2026-12-30T03:40:00Z', '2026-12-30T07:35:00Z', '2026-12-30T15:59:00Z', '2026-12-30T18:35:00Z'].map(saidHi)).toEqual(['आज सुबह 9:10 बजे', 'आज दोपहर 1:05 बजे', 'आज रात 9:29 बजे', 'आज रात 12:05 बजे']);
  });
});
