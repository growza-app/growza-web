import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { NextIntlClientProvider } from 'next-intl';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HeldTill } from '../lib/offline-till';
import { changedWords } from '../lib/sent-again';
import { ApiError } from '../lib/api';

/** Jira GRW-797 — what the bar says while bills wait, on every signed-in page, in both languages. */
let till: HeldTill;
let online = true;
let names: Record<string, string> = {};
vi.mock('../lib/offline-till', async (real) => ({ ...(await real<object>()), useHeldTill: () => till, useOnline: () => online, tillBranchName: (id: string) => names[id] ?? null }));
vi.mock('next/navigation', () => ({ usePathname: () => '/orders' }));
import { OfflineTillBar, RefusedBillDialog, tryTime } from './OfflineTillBar';
import { SessionProvider, useMayBill, type SessionInfo } from './SessionProvider';

const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');
const messages = { en: JSON.parse(read('../../../messages/en.json')), hi: JSON.parse(read('../../../messages/hi.json')) };
const NOW = Date.parse('2026-12-29T10:40:00.000Z'); // 4:10 pm in India
const AT = NOW + 10 * 60_000;
const session = { initial: 'K', role: 'owner', phone: null, businessName: 'Kapil Sports', tenantId: 'biz', timezone: 'Asia/Kolkata', writable: true, branches: [] } as unknown as SessionInfo;
const bill = (n: number, more: object = {}) => ({ id: `b${n}`, tenantId: 'biz', branch: 'mg', day: null, tokenNo: n, token: `A0${n}`, takenAt: '', totalMinor: 10_000, state: 'waiting', body: {}, newer: false, ...more }) as HeldTill['bills'][number];
const page = (node: ReactNode, lang: 'en' | 'hi', who = session) =>
  renderToStaticMarkup(
    createElement(NextIntlClientProvider, { locale: lang, messages: messages[lang], timeZone: 'Asia/Kolkata', children: createElement(SessionProvider, { session: who, children: node }) }),
  );
const html = (lang: 'en' | 'hi' = 'en', shell = true) => page(createElement(OfflineTillBar, { shell, branch: null, branches: ['mg'] }), lang);
const words = (h: string) => h.replace(/<svg.*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
/** The live region alone. */
const spoken = (h: string) => words(/<div class="otb-live"[^>]*>(.*?)<\/div>/.exec(h)![1]!);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  online = true;
  names = {};
  till = { bills: [], damaged: [], notices: [], problem: null, unmoved: false, again: false, lowSpace: false, mayClear: false, round: null, signedOut: false, until: null, retryAt: null };
});
afterEach(() => vi.useRealTimers());

describe('Jira GRW-798 — a refused bill, opened from the till’s question', () => {
  const open = (lang: 'en' | 'hi' = 'en') => words(page(createElement(RefusedBillDialog, { id: 'b1', branches: ['mg'], onRetry: () => undefined, onClose: () => undefined }), lang));
  it('says its number, its amount, its reason, that it does not go by itself, and has Retry', () => {
    till.bills = [bill(1, { state: 'refused', reason: 'Only 1 left of Bat' })];
    expect(open()).toBe('Bill A01 of ₹100 was refused Only 1 left of Bat It does not go by itself. Do not bill it again. Put this right, then tap Retry. Close Retry');
    expect(open('hi')).toContain('अपने आप नहीं जाएगा');
    expect(open('hi')).toContain('फिर से भेजें');
  });
  it('no internet: Retry says so. Saved before: nothing to retry. Sent meanwhile: nothing is shown', () => {
    till.bills = [bill(1, { state: 'refused', reason: 'x' })];
    online = false;
    expect(open()).toContain('Needs internet');
    online = true;
    till.bills = [bill(1, { state: 'refused', code: 'idempotency_key_in_use' })];
    expect(open()).toContain('An earlier version of this bill is already saved.');
    expect(open()).not.toContain('Retry');
    till.bills = [];
    expect(open()).toBe('');
  });
  it('D4 — Remove is the owner’s and a manager’s; a cashier is told whom to ask; offline nobody can', () => {
    till.bills = [bill(1, { state: 'refused', reason: 'x' })];
    const bar = (role: string, lang: 'en' | 'hi' = 'en') => page(createElement(OfflineTillBar, { branch: 'mg', branches: ['mg'] }), lang, { ...session, role } as SessionInfo);
    const remove = (h: string) => /<button[^>]*>Remove<\/button>/.exec(h)?.[0] ?? null;
    expect(remove(bar('owner'))).not.toContain('disabled');
    for (const role of ['receptionist', 'staff']) {
      expect(remove(bar(role))).toBeNull();
      expect(words(bar(role))).toContain('Only the owner or a manager can remove this bill.');
    }
    expect(words(bar('receptionist', 'hi'))).toContain('यह बिल सिर्फ़ मालिक या मैनेजर हटा सकते हैं।');
    online = false;
    expect(remove(bar('owner'))).toContain('disabled');
  });
  // Blind QA, 29 Dec 2026 — Remove stood on a manager's own bill, and the server always refused it.
  it.each<[string, object, boolean]>([
    ['one they took', { code: 'cannot_be_saved', givenBy: 'cashier', body: { offline: { takenBy: 'me' } } }, false],
    ['one they sent', { code: 'cannot_be_saved', givenBy: 'me', body: { offline: { takenBy: 'cashier' } } }, false],
    ['one that does not say who took it', { code: 'cannot_be_saved', givenBy: 'cashier', body: { offline: {} } }, false],
    ['one the server does not have: they would be who sent it', { body: { offline: { takenBy: 'cashier' } } }, false],
    ['a cashier’s, sent by the cashier', { code: 'cannot_be_saved', givenBy: 'cashier', body: { offline: { takenBy: 'cashier' } } }, true],
    ['one that is saved already: only the copy here goes', { code: 'idempotency_key_in_use', body: { offline: { takenBy: 'me' } } }, true],
  ])('a manager, %s', (_name, more, may) => {
    till.bills = [bill(1, { state: 'refused', reason: 'x', ...more })];
    const bar = (role: string, lang: 'en' | 'hi' = 'en') => page(createElement(OfflineTillBar, { branch: 'mg', branches: ['mg'] }), lang, { ...session, role, userId: 'me' } as SessionInfo);
    expect(/<button[^>]*>Remove<\/button>/.test(bar('manager'))).toBe(may);
    expect(words(bar('manager')).includes('The owner must remove this bill.')).toBe(!may);
    expect(words(bar('manager', 'hi')).includes('यह बिल मालिक को ही हटाना होगा।')).toBe(!may);
    expect(/<button[^>]*>Remove<\/button>/.test(bar('owner'))).toBe(true);
  });
  it('one the owner removed is said once, by whom; and one that is not what was removed says so', () => {
    const notice = (removed: object) => ({ id: 'n', tenantId: 'biz', branch: 'mg', was: 'F12', now: '', saleId: '', removed }) as unknown as HeldTill['notices'][number];
    till.notices = [notice({ name: 'Kapil', owner: true })];
    expect(words(html())).toContain('Bill F12 was removed by the owner. OK');
    expect(words(html('hi'))).toContain('बिल F12 मालिक ने हटाया।');
    till.notices = [notice({ name: 'Asha', owner: false })];
    expect(words(html())).toContain('Bill F12 was removed by Asha.');
    expect(words(html('hi'))).toContain('बिल F12 Asha ने हटाया।');
    till.notices = [notice({ name: null, owner: false })];
    expect(words(html())).toContain('Bill F12 was removed by a manager.');
    till = { ...till, notices: [], bills: [bill(1, { state: 'refused', reason: 'x', code: 'bill_removed' })] };
    expect(words(html())).toContain('Another bill with this number was removed. This one is not the same, so it stays here. Show it to the owner.');
    expect(words(html('hi'))).toContain('मालिक को दिखाएँ।');
  });
  it('too many bills that cannot be saved today: the bill is still here, in both languages', () => {
    till.bills = [bill(1, { reason: 'Too many', code: 'too_many_not_saved', tries: 1, nextAt: AT })];
    expect(words(html())).toContain('1 bill cannot be sent yet: Too many bills could not be saved today. It stays on this phone and is sent again.');
    expect(words(html('hi'))).toContain('आज बहुत ज़्यादा बिल सेव नहीं हो सके।');
  });
});

describe('the words of the story', () => {
  it('a bill the server failed on: how many wait and when it is tried next', () => {
    till.bills = [bill(1, { tries: 3, nextAt: AT })];
    expect(words(html())).toContain('1 bill is waiting. Next try at 4:20 pm.');
    expect(words(html('hi'))).toContain('1 बिल रुका है। अगली कोशिश 4:20 बजे।');
    expect(tryTime(AT, 'en', 'Asia/Kolkata')).toBe('4:20 pm');
  });
  it('several: the first of their next tries', () => {
    till.bills = [bill(1, { tries: 1, nextAt: AT + 60_000 }), bill(2, { tries: 1, nextAt: AT })];
    expect(words(html())).toContain('2 bills are waiting. Next try at 4:20 pm.');
  });
  it('the server asked to wait: its time, and no button that could do nothing', () => {
    till.bills = [bill(1)];
    till.until = AT;
    expect(words(html())).toContain('1 bill is waiting. Next try at 4:20 pm.');
    expect(html()).not.toContain('Send now');
  });
  it('no connection though the phone says there is one: it waits, and when it is tried next; never "sending"', () => {
    till.bills = [bill(1)];
    till.retryAt = AT;
    expect(words(html())).toContain('1 bill is waiting. Next try at 4:20 pm.');
    expect(words(html())).not.toContain('sending');
    expect(words(html('hi'))).toContain('1 बिल रुका है। अगली कोशिश 4:20 बजे।');
    expect(html(), 'and it may be tried at once').toContain('Send now');
    // Another try is under way, and gets answers.
    till.round = { total: 1, sent: 0 };
    expect(words(html())).toContain('sending 1 order');
  });
  it('signed out: "Sign in to send", with the way there', () => {
    till.bills = [1, 2, 3, 4].map((n) => bill(n));
    till.signedOut = true;
    expect(words(html())).toContain('Sign in to send 4 waiting bills.');
    expect(words(html('hi'))).toContain('4 रुके बिल भेजने के लिए साइन इन करें।');
    expect(html()).toMatch(/<a class="btn otb-retry" href="\/login">Sign in<\/a>/);
  });
  it('saved already under another number: said of a refused bill, which has no Retry, and of one corrected on Orders', () => {
    const en = 'This bill is already saved as No. 214. Do not bill it again.';
    const hi = 'यह बिल No. 214 में सेव है। दोबारा बिल मत बनाएँ।';
    till.bills = [bill(5, { state: 'refused', code: 'idempotency_key_in_use', savedAs: '214', reason: 'x' })];
    expect(words(html())).toContain(`A05 · ₹100 ${en}`);
    expect(words(html('hi'))).toContain(hi);
    expect(html()).not.toContain('Retry');
    till = { ...till, bills: [], notices: [{ id: 'n', branch: 'mg', was: 'A05', now: '214', saleId: 's', saved: true }] };
    expect(words(html())).toContain(`A05 ${en}`);
  });
  it('and on the till that sent it changed: the number, never "ring it up again"', () => {
    const t = ((key: string, v?: { no?: string }) => messages.en.payFlow.changed[key.slice(8)].replace('{no}', v?.no ?? '')) as Parameters<typeof changedWords>[1];
    const refused = (body: object) => new ApiError(409, 'x', 'idempotency_key_in_use', undefined, undefined, body);
    const said = changedWords(refused({ sent: 'bill', savedAs: '214' }), t, 'Orders')!;
    expect(said).toMatch(/^This bill is already saved as No\. 214\. Do not bill it again\./);
    expect(said).not.toContain('ring it up');
    expect(changedWords(refused({ sent: 'bill' }), t, 'Orders')).toMatch(/^This bill was already sent before you changed it/);
  });
});

describe('what waits and why', () => {
  it('the API’s reason is said with the wait, once for all bills it is true of; there is no Remove', () => {
    const reason = 'Your role does not let you do this.';
    till.bills = [bill(1, { tries: 1, nextAt: AT, reason }), bill(2, { tries: 1, nextAt: AT, reason }), bill(3, { tries: 1, nextAt: AT })];
    expect(words(html())).toContain('3 bills are waiting. Next try at 4:20 pm.');
    expect(words(html())).toContain(`2 bills cannot be sent yet: ${reason}`);
    expect(html().match(/Your role does not let you do this/g)).toHaveLength(1);
    expect(html()).not.toContain('Remove');
    till.bills = [bill(1, { tries: 1, nextAt: AT, reason: 'आपका रोल आपको यह करने नहीं देता।' })];
    expect(words(html('hi'))).toContain('1 बिल अभी नहीं भेजा जा सकता: आपका रोल आपको यह करने नहीं देता।');
  });
  it('a bill of a branch that is closed is shown like any other', () => {
    till.bills = [bill(1, { branch: 'closed', tries: 1, nextAt: AT })];
    expect(words(html())).toContain('1 bill is waiting. Next try at 4:20 pm.');
    till.bills = [bill(1, { branch: 'closed', state: 'refused', code: 'invalid_request', reason: 'Pick one of your open branches.' })];
    expect(words(html())).toContain('A01 · ₹100 Pick one of your open branches.');
  });
  // Jira GRW-799 (AC-4) — the story's words, and nobody's name.
  it('bills of another branch: how many, of which branch, who can send them, and what they come to', () => {
    names = { s35: 'Sector 35', air: 'Airport' };
    const body = { customerName: 'Meena Rao', customerPhone: '+919845311101' };
    till.bills = [bill(1, { branch: 's35', body }), bill(2, { branch: 's35', state: 'refused', reason: 'Meena Rao is blocked', body })];
    till.heldTo = 's17';
    expect(html()).toContain('>2 bills of Sector 35 wait. Sign in with a login for Sector 35.<');
    expect(words(html())).toBe('2 bills of Sector 35 wait. Sign in with a login for Sector 35. ₹200 in all.');
    expect(html('hi')).toContain('>Sector 35 के 2 बिल रुके हैं। Sector 35 के लॉगिन से साइन इन करें।<');
    expect(html()).not.toMatch(/Meena|98453/);
    till.bills = [bill(1, { branch: 's35' }), bill(2, { branch: 'air' })];
    expect(words(html())).toBe('1 bill of Sector 35 waits. Sign in with a login for Sector 35. ₹100 in all. 1 bill of Airport waits. Sign in with a login for Airport. ₹100 in all.');
  });
  it('a branch this phone has no name for; and another business’s, of which nothing is said', () => {
    till.bills = [bill(1, { branch: 's35' })];
    till.heldTo = 's17';
    expect(words(html())).toBe('1 bill of another branch waits. Sign in with a login for that branch. ₹100 in all.');
    expect(words(html('hi'))).toContain('दूसरी ब्रांच का 1 बिल रुका है।');
    till.bills = [bill(1, { branch: 's35', tenantId: 'other' })];
    expect(html()).toBe('');
  });
  it('FR-7: a sign-in that takes no payments is told too, and sends nothing', () => {
    names = { mg: 'MG Road' };
    till.bills = [bill(1), bill(2, { state: 'refused', reason: 'x' })];
    const bar = (lang: 'en' | 'hi', more: object) => page(createElement(OfflineTillBar, { shell: true, branch: null, branches: ['mg'], sends: false }), lang, { ...session, ...more } as SessionInfo);
    expect(words(bar('en', { role: 'staff' }))).toBe('2 bills of MG Road wait. Sign in with a login that takes payments. ₹200 in all.');
    expect(words(bar('hi', { role: 'staff' }))).toContain('ऐसे लॉगिन से साइन इन करें जो पैसे ले सकता है।');
    expect(bar('en', { role: 'staff' })).not.toMatch(/<button/);
    expect(words(bar('en', { writable: false })), 'a business that is switched off').toBe('2 bills of MG Road wait. They can be sent when your Growza plan is active again. ₹200 in all.');
    online = false;
    expect(words(bar('en', { role: 'staff' }))).toBe('2 bills of MG Road wait. Sign in with a login that takes payments. ₹200 in all.');
  });
});

describe('the progress', () => {
  it('"3 of 12 sent", as a number; a screen reader hears the change of state, not each bill', () => {
    till.bills = Array.from({ length: 9 }, (_, n) => bill(n));
    till.round = { total: 12, sent: 3 };
    const three = html();
    expect(words(three)).toContain('3 of 12 sent');
    expect(spoken(three)).not.toContain('3 of 12');
    till.bills = till.bills.slice(1);
    till.round = { total: 12, sent: 4 };
    expect(spoken(html())).toBe(spoken(three));
    expect(words(html('hi'))).toContain('12 में से 4 भेजे गए');
    expect(three).not.toContain('Send now');
  });
  it('"Send now" while something waits and nothing is on its way; not with no internet', () => {
    till.bills = [bill(1)];
    expect(html()).toMatch(/<button type="button" class="btn btn-ghost otb-retry">Send now<\/button>/);
    expect(html('hi')).toContain('अभी भेजें');
    online = false;
    expect(html()).not.toContain('Send now');
    expect(read('../styles/99-pos.css')).toMatch(/\.otb-retry \{\s*min-height: 44px;/);
  });
});

describe('where it is', () => {
  it('above any page only when something waits: not for a device that is only full, or only offline', () => {
    expect(html()).toBe('');
    till.lowSpace = true;
    till.damaged = [{ branch: 'mg' }];
    online = false;
    expect(html()).toBe('');
    expect(html('en', false)).not.toBe('');
    till.bills = [bill(1, { tenantId: 'other', branch: 'airport' })];
    expect(html(), 'another business’s').toBe('');
  });
  it('in the shell of every signed-in page, once, and never for a support session', () => {
    expect(read('../layout.tsx')).toMatch(/<div className="content-banners">[\s\S]*\{impersonation \? null : <KeptBills \/>\}\s*<\/div>/);
    expect(read('KeptBills.tsx'), 'only a sign-in that may bill sends, and speaks for the till').toMatch(/return useMayBill\(\) \? <Sending \/> : <Listed \/>;/);
  });
  it('BR-3: only a sign-in that may bill: an owner, a desk; not a cook, a waiter, or a business that is switched off', () => {
    const May = () => String(useMayBill());
    const may = (more: object) => page(createElement(May), 'en', { ...session, ...more } as SessionInfo);
    const role = (pages: object) => ({ role: 'receptionist', areas: { bookings: false, services: false, shop: true, stock: true, pages } });
    expect([may({}), may({ role: 'receptionist' }), may(role({ bookings: 'manage' }))]).toEqual(['true', 'true', 'true']);
    expect([may({ writable: false }), may(role({ kitchen: 'manage' })), may(role({ tables: 'manage' })), may(role({ bookings: 'view' }))]).toEqual(Array(4).fill('false'));
  });
  it('the open list, shelf and Home are read once, when the bills are sent', () => {
    for (const p of ['../orders/OrdersClient.tsx', '../products/ProductsList.tsx', 'home/ShopHome.tsx']) expect(read(p).match(/useKeptSent\(/g), p).toHaveLength(1);
  });
});

describe('FR-5 — no answer about the offers in 8 s: the bill is kept at its own prices', () => {
  const pay = read('../appointments/new/PayFlow.tsx');
  it('not with a coupon, points, or GST known to come on top, nor on a till that cannot keep it; and never one to be paid later', () => {
    // Jira GRW-801 — or anywhere the till has its copy of the money rules: it works the bill out itself, a coupon of the copy too.
    expect(pay).toContain('const unquoted = offersHere && billOffers.late && (ownMoney || (gstKnownInside && !couponOn)) && quotedPoints === 0 && tillLetter(location!) !== null && deviceKey() !== null;');
    expect(pay).toContain('const quoteLate = pointsLate || (offersHere && billOffers.late && !unquoted);');
    expect(pay).toContain('const kept = tillAt && letter && (knownOffline || unquoted) ? await guard((confirmed) => keepOffline(confirmed)) : null;');
    expect(pay).toMatch(/if \(tap\.pending && unquoted\) \{\s*setSaving\(null\);\s*setError\(t\('noQuote'\)\);\s*return;/);
  });
});
