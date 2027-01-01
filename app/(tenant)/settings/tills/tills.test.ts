import { readFileSync } from 'node:fs';
import { NextIntlClientProvider } from 'next-intl';
import { createElement, type FunctionComponent, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Areas } from '../../lib/areas';
import { wholeBusiness } from '../../lib/branch-routes';
import { homeCopy } from '../../lib/home-copy';
import { canSee } from '../../lib/nav-policy';
import type { TillInLine, TillRow, WaitingOnTills } from '../../lib/tills';

vi.mock('next/navigation', () => ({ usePathname: () => '/', useRouter: () => ({ push: () => undefined, prefetch: () => undefined }), useSearchParams: () => new URLSearchParams() }));
import { SessionProvider, type SessionInfo } from '../../components/SessionProvider';
import { TillsLine } from '../../components/TillsLine';
import { CashDrawerCard } from '../../components/home/CashDrawer';
import { LateCash } from '../../components/home/LateCash';
import { SalesTab } from '../../reports/RestaurantReports';
import { SalonSalesTab as SalonSales } from '../../reports/SalonReports';
import { nameOk, TillsList } from './TillsList';

/** Jira GRW-799 — what the owner is told of the tills: the line beside a day's figures, and Settings › Tills. */
const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const messages = { en: JSON.parse(read('../../../../messages/en.json')), hi: JSON.parse(read('../../../../messages/hi.json')) };
const NOW = Date.parse('2026-12-29T13:30:00.000Z'); // 7 pm in India
const AT_410 = '2026-12-29T10:40:00.000Z';
beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: NOW }));
afterEach(() => void vi.useRealTimers());

type Lang = 'en' | 'hi';
const page = (node: ReactNode, lang: Lang, role = 'owner', areas?: Areas) =>
  renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale: lang, messages: messages[lang], timeZone: 'Asia/Kolkata',
      children: createElement(SessionProvider, { session: { initial: 'K', role, phone: null, businessName: 'Kapil', areas } as unknown as SessionInfo, children: node }),
    }),
  );
const words = (h: string) => h.replace(/<svg.*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const till = (more: Partial<TillInLine> = {}): TillInLine => ({ letter: 'B', name: null, branch: null, count: 7, amountMinor: 840_000, lastSeenAt: AT_410, since: AT_410, timezone: 'Asia/Kolkata', away: null, ...more });
const of = (...tills: TillInLine[]): WaitingOnTills => ({ count: tills.reduce((n, t) => n + t.count, 0), amountMinor: tills.reduce((n, t) => n + t.amountMinor, 0), lastSeenAt: AT_410, tills });
const line = (w: WaitingOnTills | undefined, lang: Lang = 'en', role?: string, areas?: Areas) => page(createElement(TillsLine, { waiting: w }), lang, role, areas);
const said = (w: WaitingOnTills | undefined, lang: Lang = 'en') => words(line(w, lang)).replace(/ (See tills|Till देखें)$/, '');

describe('FR-4 — one quiet line beside the day’s figures', () => {
  it('AC-1: the words of the story, in both languages, with the way to Tills', () => {
    expect(said(of(till()))).toBe('Till B has 7 bills (₹8,400) not in these figures.');
    expect(said(of(till()), 'hi')).toBe('Till B के 7 बिल (₹8,400) इस हिसाब में नहीं हैं।');
    expect(line(of(till()))).toMatch(/<a class="nc-home[^"]*" href="\/settings\/tills">/);
    expect(line(of(till())), 'a line, not an alarm').not.toMatch(/role="alert"|danger/);
  });
  it('AC-2: a till that went silent, when it was last online; the day too, when that was not today', () => {
    const away = (more = {}) => of(till({ count: 0, amountMinor: 0, away: 'last_online', ...more }));
    expect(said(away())).toBe('Till B was last online at 4:10 pm. It may hold more bills.');
    expect(said(away(), 'hi')).toBe('Till B आख़िरी बार 4:10 बजे ऑनलाइन था। उसमें और बिल हो सकते हैं।');
    expect(said(away({ since: '2026-12-28T18:20:00.000Z' }))).toBe('Till B was last online at 11:50 pm on 28 Dec. It may hold more bills.');
    expect(said(away({ since: '2026-12-28T18:20:00.000Z' }), 'hi')).toMatch(/^Till B आख़िरी बार 28 .+ को 11:50 बजे ऑनलाइन था।/);
    expect(said(away())).not.toMatch(/\b0 bill|₹0/);
  });
  it('one that was not online today, and one that does not say what it holds: alone, and several at once', () => {
    const one = (away: TillInLine['away'], more = {}) => of(till({ count: 0, amountMinor: 0, away, ...more }));
    const two = (away: TillInLine['away']) => of(...['B', 'C'].map((letter) => till({ letter, count: 0, amountMinor: 0, away })));
    expect(said(one('not_today'))).toBe('Till B has not been online today. It may hold bills.');
    expect(said(one('not_today'), 'hi')).toBe('Till B आज ऑनलाइन नहीं आया। उसमें बिल हो सकते हैं।');
    expect(said(two('not_today'))).toBe('2 tills have not been online today. They may hold bills.');
    expect(said(two('not_today'), 'hi')).toBe('2 Till आज ऑनलाइन नहीं आए। उनमें बिल हो सकते हैं।');
    expect(said(one('not_said'))).toBe('Till B has not said what it holds since 4:10 pm.');
    expect(said(one('not_said'), 'hi')).toBe('Till B ने 4:10 बजे से नहीं बताया कि उसमें क्या रुका है।');
    expect(said(one('not_said', { since: '2026-12-28T10:40:00.000Z' }))).toBe('Till B has not said what it holds since 4:10 pm on 28 Dec.');
    expect(said(one('not_said', { since: '2026-12-28T10:40:00.000Z' }), 'hi')).toMatch(/^Till B ने 28 .+ को 4:10 बजे से नहीं बताया/);
    expect(said(two('not_said'))).toBe('2 tills have not said what they hold.');
    expect(said(two('not_said'), 'hi')).toBe('2 Till ने नहीं बताया कि उनमें क्या रुका है।');
  });
  it('the branch’s own day and clock, not the reader’s', () => {
    expect(said(of(till({ count: 0, amountMinor: 0, away: 'last_online', timezone: 'Asia/Dubai' })))).toContain('at 2:40 pm.');
  });
  it('AC-6: nothing at all when no till waits', () => {
    expect(line(undefined)).toBe('');
  });
  it('one bill; a till with a name, and its branch; three tills at once', () => {
    expect(said(of(till({ count: 1, amountMinor: 45_050 })))).toBe('Till B has 1 bill (₹450.50) not in these figures.');
    expect(said(of(till({ count: 1, amountMinor: 45_000 })), 'hi')).toBe('Till B का 1 बिल (₹450) इस हिसाब में नहीं है।');
    expect(said(of(till({ name: 'Front counter', branch: 'Sector 35' })))).toBe('Front counter (B) · Sector 35 has 7 bills (₹8,400) not in these figures.');
    const three = of(till(), till({ letter: 'C', count: 2, amountMinor: 20_000, away: 'last_online' }), till({ letter: 'D', count: 1, amountMinor: 10_000, away: 'last_online' }));
    expect(said(three)).toBe('3 tills have 10 bills (₹8,700) not in these figures. 2 tills are offline. They may hold more bills.');
    expect(said(three, 'hi')).toContain('3 Till के 10 बिल (₹8,700) इस हिसाब में नहीं हैं।');
  });
  it('without a way to Tills for a role that has no Settings', () => {
    const areas = { bookings: false, services: false, shop: true, stock: true, pages: { reports: 'manage', settings: 'none' } } as unknown as Areas;
    expect(line(of(till()), 'en', 'manager', areas)).not.toContain('<a');
    expect(words(line(of(till()), 'en', 'manager', areas))).toBe('Till B has 7 bills (₹8,400) not in these figures.');
  });
  it('on every Home and both day sheets, and under the cash in the drawer', () => {
    for (const p of ['OwnerHome.tsx', 'ShopHome.tsx']) expect(read(`../../components/home/${p}`), p).toContain('<TillsLine waiting={data?.waitingOnTills} />');
    expect(read('../../components/home/DaySummarySheet.tsx')).toContain('<TillsLine waiting={data.waitingOnTills} />');
    expect(read('../../components/home/ShopDayBody.tsx')).toContain('<TillsLine waiting={data.waitingOnTills} />');
    const card = page(createElement(CashDrawerCard, { t: homeCopy('en', {}), cashDrawer: { takenMinor: 100_000, refundedMinor: 0, inDrawerMinor: 100_000 }, waiting: of(till()) }), 'en');
    expect(words(card)).toContain('Till B has 7 bills (₹8,400) not in these figures.');
  });
});

const row = (more: Partial<TillRow> = {}): TillRow => ({
  id: 't1', letter: 'B', name: null, branch: 'MG Road', locationId: 'mg', timezone: 'Asia/Kolkata', lastUsedBy: 'Asha', lastSeenAt: AT_410, saidAt: AT_410,
  waiting: { count: 0, amountMinor: 0, oldestAt: null }, refused: 0, damaged: 0, appVersion: '1.9.0', freeBytes: 9e9, online: false, lost: null, gaps: [], ...more,
});
const list = (rows: TillRow[], lang: Lang = 'en', { owner = true, several = false } = {}) =>
  page(createElement(TillsList, { tills: rows, several, owner, onRename: () => undefined, onLost: () => undefined, onFound: () => undefined, onReset: () => undefined }), lang);

describe('FR-3 — Settings › Tills', () => {
  it('AC-2: "Last seen 4:10 pm", and never "no bills" of a till that is away', () => {
    expect(words(list([row()]))).toContain('Last seen 4:10 pm');
    expect(words(list([row()]))).toContain('It may hold bills we do not know of.');
    expect(words(list([row()]))).not.toMatch(/No bills waiting|\b0 bill|₹0/);
    expect(words(list([row()], 'hi'))).toContain('आख़िरी बार 4:10 बजे दिखा');
    expect(words(list([row({ lastSeenAt: '2026-12-27T10:40:00.000Z' })]))).toContain('Last seen 4:10 pm, 27 Dec');
  });
  it('online: what it holds; "No bills waiting" only then', () => {
    expect(words(list([row({ online: true })]))).toContain('Online now');
    expect(words(list([row({ online: true })]))).toContain('No bills waiting');
    const holds = words(list([row({ online: true, waiting: { count: 7, amountMinor: 840_000, oldestAt: AT_410 }, refused: 2, damaged: 1 })]));
    expect(holds).toContain('7 bills waiting (₹8,400)');
    expect(holds).toContain('The oldest is from 4:10 pm');
    expect(holds).toContain('2 bills need help on the till');
    expect(holds).toContain('1 bill could not be read');
  });
  it('seen since its last word: when that word was, and never "none"', () => {
    const mute = row({ lastSeenAt: '2026-12-29T13:20:00.000Z' });
    expect(words(list([mute]))).toContain('Has not said what it holds since 4:10 pm');
    expect(words(list([mute]))).not.toMatch(/No bills waiting|Last seen|Online now/);
    expect(words(list([mute], 'hi'))).toContain('4:10 बजे से नहीं बताया कि क्या रुका है');
    expect(words(list([row({ lastSeenAt: '2026-12-29T13:20:00.000Z', saidAt: '2026-12-27T10:40:00.000Z' })]))).toContain('Has not said what it holds since 4:10 pm, 27 Dec');
    expect(words(list([row({ lastSeenAt: '2026-12-29T10:45:00.000Z' })])), 'a bill sent just after its word').toContain('Last seen 4:15 pm');
  });
  it('a till that never said what it holds says so: that is not "none"', () => {
    const h = words(list([row({ online: true, waiting: null, lastUsedBy: null, appVersion: null, freeBytes: null })]));
    expect(h).toContain('This till has not told us what it holds yet.');
    expect(h).not.toContain('No bills waiting');
  });
  it('who used it last, its branch when there are several, its app version, and a phone that is almost full', () => {
    const h = words(list([row({ freeBytes: 2_000_000 })], 'en', { several: true }));
    expect(h).toContain('MG Road');
    expect(h).toContain('Last used by Asha');
    expect(h).toContain('App 1.9.0');
    expect(h).toContain('This phone is almost full.');
    expect(words(list([row()]))).not.toContain('almost full');
  });
  it('bill numbers that did not arrive: how many, which ones, or how many are still on it', () => {
    const gap = { day: '2026-12-29', given: 14, arrived: 11, held: 0, missing: 3, tokens: ['B04', 'B09', 'B10'] };
    expect(words(list([row({ gaps: [gap] })]))).toContain('29 Dec: Till B gave 14 tokens, 11 arrived. Not arrived: B04, B09, B10');
    expect(words(list([row({ gaps: [{ ...gap, held: 2, missing: 1, tokens: [] }] })]))).toContain('29 Dec: Till B gave 14 tokens, 11 arrived. 2 are still on the till, 1 is missing.');
    expect(words(list([row({ gaps: [{ ...gap, missing: 12 }] })]))).toContain('B04, B09, B10 and 9 more');
    expect(words(list([row({ gaps: [gap] })], 'hi'))).toContain('Till B ने 14 टोकन दिए, 11 पहुँचे।');
  });
  const buttons = (h: string) => [...h.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((m) => words(m[1]!));
  it('FR-8: lost is the owner’s to say, with a note; a manager renames only', () => {
    expect(buttons(list([row()]))).toEqual(['Change name', 'Mark as lost', 'Start its check again']);
    expect(buttons(list([row()], 'en', { owner: false }))).toEqual(['Change name', 'Start its check again']);
    const lost = row({ lost: { at: AT_410, note: 'Left in an auto', by: 'Kapil' } });
    expect(buttons(list([lost]))).toEqual(['Change name', 'It is found']);
    expect(words(list([lost]))).toContain('Marked as lost by Kapil, 29 Dec Left in an auto');
  });
  /* Re-review 2 (C2, GRW-807) — the owner or a manager starts a till's check again, after a plain question, in both languages. */
  it('C2: "Start its check again" asks first, in plain words, and sends resetCheck', () => {
    const client = read('./TillsClient.tsx');
    expect(client).toContain("onConfirm={() => void change(asking.till, { resetCheck: true })}");
    expect(client).toContain("body={t('resetBody')}");
    for (const lang of ['en', 'hi'] as const) {
      for (const k of ['resetCheck', 'resetTitle', 'resetBody', 'resetConfirm']) expect(messages[lang].tills[k], `${lang} ${k}`).toBeTruthy();
    }
    expect(messages.en.tills.resetBody).toContain('within one day, open Growza on this till and sign in');
    expect(buttons(list([row()], 'hi'))).toContain('इसकी जाँच फिर से शुरू करें');
  });
  /* Blind QA re-test (Q2, GRW-807) — after the reset the card says it took, and until when; the question opens on Cancel. */
  it('Q2: a till whose check was started again says so on its card, with the time, in both languages; the question opens on Cancel', () => {
    const open = row({ checkOpenUntil: '2026-12-30T13:30:00.000Z' });
    expect(words(list([open]))).toContain('Check started again. Open Growza on this till and sign in by 7:00 pm, 30 Dec.');
    expect(words(list([open], 'hi'))).toContain('जाँच फिर से शुरू हुई।');
    expect(words(list([open], 'hi'))).toContain('तक इस till पर Growza खोलें और साइन इन करें।');
    expect(list([open])).toContain('role="status"');
    for (const x of [row(), row({ checkOpenUntil: null })]) expect(words(list([x]))).not.toContain('Check started again');
    // ConfirmDialog's danger tone focuses Cancel first (GRW-342's rule): Enter does not start it again.
    const client = read('./TillsClient.tsx');
    expect(client).toMatch(/confirmLabel=\{t\('resetConfirm'\)\}[\s\S]{0,200}tone="danger"/);
    expect(read('../../components/ConfirmDialog.tsx')).toContain("(tone === 'danger' ? cancelRef : confirmRef).current?.focus();");
  });
  it('no till yet', () => expect(words(list([]))).toContain('No tills yet.'));
  it('a name of 1 to 30 letters; none takes the name off', () => {
    expect([nameOk(''), nameOk('  '), nameOk('F'), nameOk('x'.repeat(30)), nameOk('x'.repeat(31))]).toEqual([true, true, true, true, false]);
  });
  it('the owner and the manager; not a desk, not a role that only looks at Reports, nor one with no Settings', () => {
    const at = '/settings/tills';
    for (const role of ['owner', 'manager'] as const) expect(canSee(at, role)).toBe(true);
    for (const role of ['receptionist', 'staff'] as const) expect(canSee(at, role, ['sales'])).toBe(false);
    const role = (pages: object) => ({ bookings: false, services: false, shop: true, stock: true, pages }) as unknown as Areas;
    expect(canSee(at, 'manager', undefined, true, role({ reports: 'manage', settings: 'manage' }))).toBe(true);
    expect(canSee(at, 'manager', undefined, true, role({ reports: 'view', settings: 'manage' }))).toBe(false);
    expect(canSee(at, 'manager', undefined, true, role({ reports: 'manage', settings: 'none' }))).toBe(false);
    expect(wholeBusiness(at), 'every till is listed, whatever branch the header is on').toBe(true);
  });
});

describe('BR-2 — yesterday’s cash, changed after closing', () => {
  it('is said on its day of the Payments report', () => {
    expect(messages.en.moneyReports.payments.lateCash).toBe('changed by late bills: +{value}');
    expect(messages.hi.moneyReports.payments.lateCash).toContain('{value}');
    expect(read('../../reports/money/PaymentsReport.tsx')).toMatch(/\(x\.lateCashMinor \?\? 0\) > 0 \? \[p\('lateCash'/);
  });
  it('and beside the cash of a shop’s and a restaurant’s Sales, of a salon’s, and on Home for a day before today', () => {
    const { salon, sales } = {
      sales: { moneyIn: { value: 75_000, previous: null, changePct: null }, discountsMinor: 0, refundsMinor: 0, deliveryCutMinor: 0, serviceChargeMinor: 0, taxMinor: 0, busyHours: [], byPayment: [{ mode: 'upi', minor: 90_000 }, { mode: 'cash', minor: 75_000 }], byOrderType: [], byChannel: [], perHead: null, freshness: { builtAt: null, liveDays: 0 } },
      salon: { averageVisit: null, discountsMinor: 0, refundsMinor: 0, busyHours: [], byPayment: [{ mode: 'cash', minor: 75_000 }] },
    };
    for (const [tab, data] of [[SalesTab, sales], [SalonSales, salon]] as const) {
      const html = (more: object, lang: Lang = 'en') => words(page(createElement(tab as FunctionComponent<{ data: unknown }>, { data: { ...data, ...more } }), lang));
      expect(html({ lateCashMinor: 75_000 })).toContain('Cash changed by late bills: +₹750 ₹750');
      expect(html({ lateCashMinor: 75_000 }, 'hi')).toContain('देर से आए बिल से बदला: +₹750');
      expect(html({})).not.toContain('late bills');
    }
    expect(words(page(createElement(LateCash, { minor: 75_000 }), 'en'))).toBe('Cash changed by late bills: +₹750');
    expect(page(createElement(LateCash, { minor: undefined }), 'en')).toBe('');
    expect(read('../../components/home/ShopHome.tsx').match(/<LateCash minor=/g), 'phone and laptop').toHaveLength(2);
  });
});
