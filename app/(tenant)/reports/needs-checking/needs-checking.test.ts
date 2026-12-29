import { readFileSync } from 'node:fs';
import { NextIntlClientProvider } from 'next-intl';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { FlagToCheck, NeedsChecking } from '../../lib/api-types';
import { canSee } from '../../lib/nav-policy';
import type { Areas } from '../../lib/areas';

vi.mock('next/navigation', () => ({ usePathname: () => '/', useRouter: () => ({ push: () => undefined, prefetch: () => undefined }), useSearchParams: () => new URLSearchParams() }));
import { Line } from '../../components/NeedsCheckingLine';
import { NeedsCheckingList } from './NeedsCheckingList';

/** Jira GRW-798 — the owner's list of bills taken with no internet: what each flag says, in both languages, and the one thing to do about it. */
const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const messages = { en: JSON.parse(read('../../../../messages/en.json')), hi: JSON.parse(read('../../../../messages/hi.json')) };
const flag = (code: string, detail: Record<string, unknown> = {}, more: Partial<FlagToCheck> = {}): FlagToCheck => ({ id: `f-${code}`, code, detail, checkedAt: null, checkedBy: null, ...more });
const bill = (flags: FlagToCheck[]) => ({ saleId: 's1', token: 'A05', till: 'A', branch: 'MG Road', locationId: 'mg', soldAt: '2026-12-28T05:30:00.000Z', totalMinor: 105_000, cashier: 'Sunita', flags });
const of = (flags: FlagToCheck[], more: Partial<NeedsChecking> = {}): NeedsChecking => ({ count: 1, bills: [bill(flags)], notSaved: [], ...more });
const draw = (data: NeedsChecking, { lang = 'en', shop = true, several = true }: { lang?: 'en' | 'hi'; shop?: boolean; several?: boolean } = {}) =>
  renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale: lang, messages: messages[lang], timeZone: 'Asia/Kolkata',
      children: createElement(NeedsCheckingList, { data, timezone: 'Asia/Kolkata', several, shop, busy: new Set<string>(), onMark: () => undefined }),
    }),
  );
const words = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

const FLAGS: Array<[string, Record<string, unknown>, string, string]> = [
  ['item_removed', { items: [{ name: 'School Bag (Large)', qty: 1 }] }, 'School Bag (Large). This product was removed after the sale.', 'बिक्री के बाद यह प्रोडक्ट हटाया गया था।'],
  ['price_differs', { soldMinor: 90_000, listMinor: 100_000, items: [{ name: 'Bat' }] }, 'Bat. Sold at ₹900. The list price is ₹1,000.', '₹900 में बिका। लिस्ट की क़ीमत ₹1,000 है।'],
  ['tax_differs', { tookMinor: 5_000, serverMinor: 12_000 }, 'GST taken: ₹50. By today’s settings it is ₹120.', 'GST ₹50 लिया गया। आज की सेटिंग से ₹120 बनता है।'],
  ['offer_ended', { code: 'NEW10', offMinor: 10_000, serverMinor: 0 }, 'Coupon NEW10 is not valid now. ₹100 was taken off.', 'कूपन NEW10 अब मान्य नहीं है। ₹100 कम किए गए थे।'],
  ['offer_ended', { code: null, offMinor: 10_000 }, 'The offer on this bill is not valid now. ₹100 was taken off.', 'इस बिल का ऑफ़र अब मान्य नहीं है। ₹100 कम किए गए थे।'],
  ['coupon_over_limit', { code: 'NEW10', offMinor: 10_000 }, 'Coupon NEW10 was used more times than allowed. ₹100 was taken off.', 'कूपन NEW10 तय सीमा से ज़्यादा बार लगा।'],
  ['large_amount', { totalMinor: 8_500_000 }, 'This is a large amount. Check that it is right.', 'यह बड़ी रकम है।'],
  ['branch_closed', {}, 'This branch was closed after the sale.', 'बिक्री के बाद यह ब्रांच बंद की गई थी।'],
  ['free_bill', { listMinor: 20_000 }, 'This bill was free. The list price is ₹200.', 'यह बिल मुफ़्त था। लिस्ट की क़ीमत ₹200 है।'],
  ['late', { receivedAt: '2026-12-29T05:30:00.000Z' }, 'This bill was sent late. It reached us on 29 Dec', 'यह बिल देर से भेजा गया।'],
  ['late', { receivedAt: '2026-12-29T05:30:00.000Z', counted: [{ productId: 'p', name: 'Bat' }] }, 'Bat. The stock was counted before this bill was sent. Count it again.', 'फिर से गिनें।'],
  ['clock_wrong', { receivedAt: '2026-12-29T05:30:00.000Z' }, 'The time on this phone was wrong. We used the time the bill reached us: 29 Dec', 'इस फ़ोन का समय ग़लत था।'],
  ['customer_missing', {}, 'The customer could not be saved on this bill.', 'इस बिल पर ग्राहक सेव नहीं हो सका।'],
  ['a_flag_of_tomorrow', {}, 'Something on this bill does not match. Check it.', 'इस बिल में कुछ मेल नहीं खाता।'],
];

describe('FR-5 — one card per bill', () => {
  it.each(FLAGS)('%s %j — in plain words, English and Hindi', (code, detail, en, hi) => {
    expect(words(draw(of([flag(code, detail)]))).replace(/ \. /g, '. ').replace(/ ,/g, ',')).toContain(en);
    expect(words(draw(of([flag(code, detail)]), { lang: 'hi' }))).toContain(hi);
  });

  it('the amount, token, till, cashier and branch; three flags are three marks on one card, one of them already made', () => {
    const h = draw(of([flag('branch_closed'), flag('late', { receivedAt: '2026-12-29T05:30:00.000Z' }), flag('large_amount', {}, { checkedAt: '2026-12-29T07:10:00.000Z', checkedBy: 'Asha' })]));
    for (const said of ['₹1,050', 'A05', 'Till A', 'Sunita', 'MG Road']) expect(words(h)).toContain(said);
    expect(h.match(/<li class="srp-card nc-card">/g)).toHaveLength(1);
    expect(h.match(/>Looks right</g)).toHaveLength(2);
    expect(words(h)).toMatch(/Checked by Asha, 29 Dec, 12:40/);
  });

  it('a count is offered only where the shelf was counted without the sale; it opens the shelf of that branch on that product', () => {
    expect(draw(of([flag('late', { counted: [] })]))).not.toContain('Count the stock');
    const counted = of([flag('late', { counted: [{ productId: 'p', name: 'Bat & Ball' }] })]);
    expect(draw(counted)).toContain('href="/stock?branch=mg&amp;find=Bat%20%26%20Ball"');
    expect(draw(counted, { shop: false })).toContain('href="/products?branch=mg&amp;find=Bat%20%26%20Ball"');
  });

  it('"Return this bill" opens the return that exists: on the order, or in a salon’s register on that day', () => {
    expect(draw(of([flag('branch_closed')]))).toContain('href="/orders/s1?return=1"');
    expect(draw(of([flag('branch_closed')]), { shop: false })).toContain('href="/sales?filter=products&amp;date=2026-12-28&amp;to=2026-12-28"');
  });

  it('nothing is red: the money is in', () => {
    expect(draw(of(FLAGS.map(([code, detail], i) => ({ ...flag(code, detail), id: String(i) }))))).not.toMatch(/danger|is-help|rose/);
  });
});

describe('FR-7 — a bill that could not be saved', () => {
  const unsaved = { id: 'u1', key: 'k', token: 'A07', branch: 'MG Road', takenAt: null, receivedAt: '2026-12-29T05:30:00.000Z', totalMinor: 42_000, cashier: 'Sunita', reason: 'total', lines: [{ name: 'Bat', qty: 2 }] };
  it('is said to be out of the sales, with what was on it, and has no mark or Remove yet', () => {
    const h = draw({ count: 1, bills: [], notSaved: [unsaved] });
    expect(words(h)).toContain('The amounts on this bill do not add up, so it is not in your sales.');
    expect(words(h)).toContain('Bat × 2');
    expect(h).not.toContain('<button');
  });
  it('unreadable: no amount, no lines, and still there', () => {
    const h = words(draw({ count: 1, bills: [], notSaved: [{ ...unsaved, totalMinor: null, token: null, lines: [], reason: 'unreadable' }] }));
    expect(h).toContain('Amount not known');
    expect(h).toContain('This bill could not be read, so it is not in your sales.');
  });
});

describe('the empty list, Home, and who sees them', () => {
  const line = (count: number, lang: 'en' | 'hi') =>
    words(renderToStaticMarkup(createElement(NextIntlClientProvider, { locale: lang, messages: messages[lang], timeZone: 'Asia/Kolkata', children: createElement(Line, { count }) })));

  it('says there is nothing', () => {
    expect(words(draw({ count: 0, bills: [], notSaved: [] }))).toContain('No bills need checking.');
  });
  it('FR-6: Home counts them, and says nothing of none', () => {
    expect(line(3, 'en')).toContain('3 offline bills need checking');
    expect(line(1, 'en')).toContain('1 offline bill needs checking');
    expect(line(3, 'hi')).toContain('3 ऑफ़लाइन बिल जाँचने हैं');
    expect(line(0, 'en')).toBe('');
  });
  it('the owner and the manager, in every kind of business; a desk with Reports opened for it does not, nor a role that only looks', () => {
    const at = '/reports/needs-checking';
    for (const role of ['owner', 'manager'] as const) expect(canSee(at, role)).toBe(true);
    for (const role of ['receptionist', 'staff'] as const) expect(canSee(at, role, ['sales', 'reports'])).toBe(false);
    const role = (reports: 'view' | 'manage') => ({ bookings: false, services: false, shop: true, stock: true, pages: { bookings: 'manage', reports } }) as unknown as Areas;
    expect(canSee(at, 'manager', undefined, true, role('manage'))).toBe(true);
    expect(canSee(at, 'manager', undefined, true, role('view'))).toBe(false);
  });
});
