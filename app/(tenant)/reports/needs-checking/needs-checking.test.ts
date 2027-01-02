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
import { reasonOk, RemoveBillDialog } from '../../components/RemoveBillDialog';
import { NeedsCheckingList } from './NeedsCheckingList';

/** Jira GRW-798 — the owner's list of bills taken with no internet: what each flag says, in both languages, and the one thing to do about it. */
const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const messages = { en: JSON.parse(read('../../../../messages/en.json')), hi: JSON.parse(read('../../../../messages/hi.json')) };
const flag = (code: string, detail: Record<string, unknown> = {}, more: Partial<FlagToCheck> = {}): FlagToCheck => ({ id: `f-${code}`, code, detail, checkedAt: null, checkedBy: null, ...more });
const bill = (flags: FlagToCheck[]) => ({ saleId: 's1', token: 'A05', till: 'A', branch: 'MG Road', locationId: 'mg', soldAt: '2026-12-28T05:30:00.000Z', totalMinor: 105_000, takenBy: 'Sunita', sentBy: null, own: false, flags });
const of = (flags: FlagToCheck[], more: Partial<NeedsChecking> = {}): NeedsChecking => ({ count: 1, bills: [bill(flags)], notSaved: [], more: { bills: null, notSaved: null }, ...more });
const draw = (data: NeedsChecking, { lang = 'en', shop = true, several = true }: { lang?: 'en' | 'hi'; shop?: boolean; several?: boolean } = {}) =>
  renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale: lang, messages: messages[lang], timeZone: 'Asia/Kolkata',
      children: createElement(NeedsCheckingList, { data, timezone: 'Asia/Kolkata', several, shop, busy: new Set<string>(), onMark: () => undefined, onSeen: () => undefined, loadingMore: null, onMore: () => undefined, onRemove: () => undefined }),
    }),
  );
const words = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

const FLAGS: Array<[string, Record<string, unknown>, string, string]> = [
  ['item_removed', { items: [{ name: 'School Bag (Large)', qty: 1 }] }, 'School Bag (Large). This product was removed after the sale.', 'बिक्री के बाद यह प्रोडक्ट हटाया गया था।'],
  ['item_removed', { items: [{ name: 'Carry bag', qty: 1, why: 'removed', was: 'Laptop' }] }, 'Carry bag. This product was removed after the sale. In your list its name was Laptop.', 'आपकी लिस्ट में इसका नाम Laptop था।'],
  ['item_removed', { items: [{ name: 'Shirt', qty: 1, why: 'no_size' }] }, 'Shirt. The size was not chosen, so the stock did not change. Count it.', 'साइज़ नहीं चुना गया'],
  ['item_removed', { items: [{ name: 'Shirt (L)', qty: 1, why: 'size_removed' }] }, 'Shirt (L). This size was removed after the sale.', 'बिक्री के बाद यह साइज़ हटाया गया था।'],
  ['item_removed', { items: [{ name: 'Bat', qty: 1, why: 'off_sale' }] }, 'Bat. This product is not on sale now.', 'यह प्रोडक्ट अब बिक्री में नहीं है।'],
  ['item_removed', { items: [{ name: 'Bat', qty: 1, why: 'other_branch' }] }, 'Bat. This product is sold at another branch.', 'यह प्रोडक्ट दूसरी ब्रांच में बिकता है।'],
  ['item_removed', { items: [{ name: 'Pizza + Olives', qty: 1, why: 'addon' }] }, 'Pizza + Olives. These add-ons do not fit this product now.', 'ये ऐड-ऑन अब इस प्रोडक्ट के साथ नहीं हैं।'],
  ['item_removed', { items: [{ name: 'Bat', why: 'removed' }, { name: 'Shirt', why: 'no_size' }] }, 'Bat, Shirt. These products changed after the sale. Check them.', 'बिक्री के बाद ये प्रोडक्ट बदले गए हैं।'],
  ['tax_differs', { tookMinor: 0, serverMinor: 0, inPriceNow: true }, 'This bill had no GST. Your prices include GST now.', 'इस बिल में GST नहीं था।'],
  ['offer_ended', { code: null, offMinor: 10_000, unknown: true }, '₹100 was taken off by an offer that is not yours. Ask who took this bill.', 'जो आपका नहीं है'],
  ['offer_ended', { code: null, offMinor: 10_000, moved: true }, 'The offer was given on other products than now. ₹100 was taken off.', 'ऑफ़र दूसरे प्रोडक्ट पर लगा था।'],
  ['price_differs', { soldMinor: 90_000, listMinor: 100_000, items: [{ name: 'Bat' }] }, 'Bat. Sold at ₹900. The list price is ₹1,000.', '₹900 में बिका। लिस्ट की क़ीमत ₹1,000 है।'],
  ['tax_differs', { tookMinor: 5_000, serverMinor: 12_000 }, 'GST taken: ₹50. By today’s settings it is ₹120.', 'GST ₹50 लिया गया। आज की सेटिंग से ₹120 बनता है।'],
  ['offer_ended', { code: 'NEW10', offMinor: 10_000, serverMinor: 0 }, 'Coupon NEW10 is not valid now. ₹100 was taken off.', 'कूपन NEW10 अब मान्य नहीं है। ₹100 कम किए गए थे।'],
  ['offer_ended', { code: null, offMinor: 10_000 }, 'The offer on this bill is not valid now. ₹100 was taken off.', 'इस बिल का ऑफ़र अब मान्य नहीं है। ₹100 कम किए गए थे।'],
  ['coupon_over_limit', { code: 'NEW10', offMinor: 10_000 }, 'Coupon NEW10 was used more times than allowed. ₹100 was taken off.', 'कूपन NEW10 तय सीमा से ज़्यादा बार लगा।'],
  ['large_amount', { totalMinor: 8_500_000 }, 'This is a large amount. Check that it is right.', 'यह बड़ी रकम है।'],
  // Security review of GRW-801 (#5a) — the yes at the till is shown, and the owner still checks.
  ['large_amount', { totalMinor: 8_500_000, confirmed: true }, 'This is a large amount. The till asked, and the cashier said it is right. Check that it is.', 'काउंटर ने पूछा था और कैशियर ने कहा कि सही है।'],
  // (#5b) — GST moved between lines: the lines are named.
  ['tax_differs', { tookMinor: 2_300, serverMinor: 2_300, lines: [{ name: 'Cap', tookMinor: 1_800, serverMinor: 500 }, { name: 'Shirt', tookMinor: 500, serverMinor: 1_800 }] }, 'Cap, Shirt. GST taken: ₹23. By today’s settings it is ₹23.', 'GST ₹23 लिया गया।'],
  ['branch_closed', {}, 'This branch was closed after the sale.', 'बिक्री के बाद यह ब्रांच बंद की गई थी।'],
  ['free_bill', { listMinor: 20_000 }, 'This bill was free. The list price is ₹200.', 'यह बिल मुफ़्त था। लिस्ट की क़ीमत ₹200 है।'],
  ['late', { receivedAt: '2026-12-29T05:30:00.000Z' }, 'This bill was sent late. It reached us on 29 Dec', 'यह बिल देर से भेजा गया।'],
  // Jira GRW-804 (review C6) — a flag of before 0275 keeps its words; one that says `noneTaken` has the new ones.
  ['late', { receivedAt: '2026-12-29T05:30:00.000Z', counted: [{ productId: 'p', name: 'Bat' }] }, 'Bat. The stock was counted before this bill was sent. Count it again.', 'फिर से गिनें।'],
  ['late', { receivedAt: '2026-12-29T05:30:00.000Z', counted: [{ productId: 'p', name: 'Bat' }], noneTaken: true }, 'Bat. The stock was counted after this sale and before the bill came. The count already had it gone, so it was not taken again.', 'दोबारा नहीं घटाया गया।'],
  ['expired_on_arrival', { items: [{ name: 'Max Protein bar', qty: 2, on: '2026-12-28' }] }, 'Max Protein bar. 2 pieces were in date on the day the till says it was sold', 'टिल की घड़ी जाँचें।'],
  ['time_unproven', { items: [{ name: 'Nivia football', qty: 1, countedAt: '2026-12-29T06:30:00.000Z' }] }, 'Nivia football. 1 piece was sold just before the stock was counted', 'फिर से गिनें।'],
  ['unknown_product', { items: [{ name: 'Sticker', qty: 1, unitMinor: 1000, barcode: '8904028500016', known: { name: 'SG bat', listMinor: 120000 } }] }, 'This barcode is already on a product here: SG bat (₹1,200). Check what was charged.', 'यह बारकोड यहाँ पहले से एक प्रोडक्ट पर है: SG bat (₹1,200)'],
  // Review round 2 (N2) — known and odd: both said; every known product named.
  ['unknown_product', { items: [{ name: 'Sticker', qty: 1, unitMinor: 0, barcode: 'B1', odd: ['price'], known: { name: 'SG bat', listMinor: 120000 } }, { name: 'Tape', qty: 1, unitMinor: 500, barcode: 'B2', known: { name: 'Kookaburra bat', listMinor: 1850000 } }] }, 'These barcodes are already on products here: SG bat (₹1,200); Kookaburra bat (₹18,500). Check what was charged. A price or GST rate on it is not one the till allows.', 'इस पर कीमत या GST दर वह नहीं है जो टिल लेता है।'],
  ['late', { receivedAt: '2026-12-29T05:30:00.000Z', countUnclear: true, unclear: [{ productId: 'p', name: 'Pads' }] }, 'Pads. Stock was changed by hand after this sale, before Growza marked counts. Check the count.', 'गिनती जाँचें।'],
  ['clock_wrong', { takenAt: '2026-12-29T09:30:00.000Z', receivedAt: '2026-12-29T05:30:00.000Z' }, 'The till’s clock was ahead. We used the time the bill reached us: 29 Dec', 'काउंटर की घड़ी आगे थी।'],
  ['clock_wrong', { takenAt: '2026-12-29T01:30:00.000Z', receivedAt: '2026-12-29T05:30:00.000Z' }, 'The time on this bill is before this till was set up. We used the time the bill reached us: 29 Dec', 'इस बिल का समय इस काउंटर के सेट होने से पहले का है।'],
  ['till_lost', { lostAt: '2026-12-28T05:30:00.000Z' }, 'This bill came from a till that is marked as lost.', 'जिसे खोया हुआ बताया गया है।'],
  // Jira GRW-802 (BR-4) — numbered after its month ended.
  ['month_closed', { soldMonth: '2026-03', numberedOn: '2026-04-02', number: 'KG/2025-26/0412' }, 'Sold in March 2026. Its GST bill number KG/2025-26/0412 was given on 2 Apr 2026, after that month ended. Tell your accountant.', 'GST बिल नंबर KG/2025-26/0412'],
  // Review #4 — flagged as it was saved: no number yet; a year that had ended; a time before the till last held nothing.
  ['month_closed', { soldMonth: '2026-11' }, 'Sold in November 2026, but it reached us after that month ended. Check the time with whoever took it, and tell your accountant.', 'वह महीना खत्म होने के बाद मिला'],
  // Re-review #3 — a year that had ended, with the number it got.
  ['month_closed', { soldMonth: '2026-03', pastYear: true, number: 'KG/2025-26/0412', numberedOn: '2026-04-02' }, 'Sold in March 2026, in a financial year that has ended. Its GST bill number KG/2025-26/0412 was given on 2 Apr 2026.', 'इसका GST बिल नंबर KG/2025-26/0412'],
  // Re-review #1 — and one still waiting for its date.
  ['month_closed', { soldMonth: '2026-03', pastYear: true, held: true }, 'It has no GST bill number yet. Check the time with whoever took it, then keep its date or date it today.', 'आज की तारीख दें'],
  // Re-review — once the owner decided, it says what was decided, not that it waits.
  ['month_closed', { soldMonth: '2026-03', pastYear: true, dated: 'kept' }, 'Sold in March 2026, in a financial year that has ended. You kept its date: it gets its GST bill number in that year’s series.', 'आपने इसकी तारीख रखी'],
  ['month_closed', { soldMonth: '2026-03', pastYear: true, dated: 'kept', number: 'KG/2025-26/0412', numberedOn: '2027-01-02' }, 'You kept its date. Its GST bill number KG/2025-26/0412 was given on 2 Jan 2027.', 'इसका GST बिल नंबर KG/2025-26/0412'],
  ['month_closed', { soldMonth: '2026-03', pastYear: true, dated: 'today' }, 'You dated it today: it gets this year’s GST bill number.', 'आपने इसे आज की तारीख दी'],
  ['month_closed', { soldMonth: '2026-03', pastYear: true, dated: 'today', number: 'KG/2026-27/0007', numberedOn: '2027-01-02' }, 'You dated it today. Its GST bill number KG/2026-27/0007 was given on 2 Jan 2027.', 'आपने इसे आज की तारीख दी'],
  ['clock_wrong', { takenAt: '2026-12-29T01:30:00.000Z', receivedAt: '2026-12-29T05:30:00.000Z', heldNoneAt: '2026-12-29T04:30:00.000Z' }, 'The time on this bill is before this till last said it had no bills waiting (29 Dec', 'कोई बिल बाकी नहीं है'],
  ['customer_missing', {}, 'The customer could not be saved on this bill.', 'इस बिल पर ग्राहक सेव नहीं हो सका।'],
  ['short_stock', { items: [{ name: 'Bat', qty: 1 }] }, 'Bat. Sold 1 more than the stock had. Count this product.', 'स्टॉक से 1 ज़्यादा बिका। इस प्रोडक्ट की गिनती करें।'],
  ['short_stock', { items: [{ name: 'Bat', qty: 1 }, { name: 'Ball', qty: 2 }] }, 'Bat, Ball. Sold 3 more than the stock had. Count these products.', 'स्टॉक से 3 ज़्यादा बिका। इन प्रोडक्ट की गिनती करें।'],
  ['expired_sold', { items: [{ name: 'Milk', qty: 2, held: 0, firstOn: '2026-12-24', lastOn: '2026-12-24' }] }, 'Milk. 2 pieces were past their date when they were sold.', '2 पीस की तारीख़ बिक्री के दिन निकल चुकी थी।'],
  ['expired_sold', { items: [{ name: 'Milk', qty: 1, held: 1 }] }, 'Milk. 1 piece was from a batch that is on hold.', '1 पीस रोके गए बैच का था।'],
  ['expired_sold', { items: [{ name: 'Milk', qty: 3, held: 1 }] }, 'Milk. 3 pieces were past their date, or from a batch that is on hold.', '3 पीस की तारीख़ निकल चुकी थी, या वे रोके गए बैच के थे।'],
  ['a_flag_of_tomorrow', {}, 'Something on this bill does not match. Check it.', 'इस बिल में कुछ मेल नहीं खाता।'],
];

const unsaved = { id: 'u1', key: 'k', token: 'A07', branch: 'MG Road', takenAt: null, receivedAt: '2026-12-29T05:30:00.000Z', totalMinor: 42_000, takenBy: null, sentBy: 'Sunita', own: false, reason: 'total', lines: [{ name: 'Bat', qty: 2 }] };

describe('Jira GRW-802 (re-review #1) — a bill of an ended year waits for its date', () => {
  it('two ways on: keep its date, or date it today; none for the one who took it', () => {
    const held = of([flag('month_closed', { soldMonth: '2026-03', pastYear: true, held: true })]);
    expect(words(draw(held))).toContain('Keep its date');
    expect(words(draw(held))).toContain('Date it today');
    expect(words(draw(held, { lang: 'hi' }))).toContain('आज की तारीख दें');
    expect(words(draw({ ...held, bills: [{ ...held.bills[0]!, own: true }] }))).not.toContain('Date it today');
    expect(words(draw(of([flag('month_closed', { soldMonth: '2026-11' })])))).not.toContain('Date it today');
  });
});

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

  it('and only while something of it can be returned', () => {
    const h = (returnable: boolean) => draw({ ...of([]), bills: [{ ...bill([flag('branch_closed')]), returnable }] });
    expect(h(true)).toContain('Return this bill');
    expect(h(false)).not.toContain('Return this bill');
  });

  it('who took it, and who sent it when that is another; a bill that does not say who took it says who sent it', () => {
    const said = (more: object, lang: 'en' | 'hi' = 'en') => words(draw({ ...of([]), bills: [{ ...bill([flag('branch_closed')]), ...more }] }, { lang }));
    expect(said({})).toContain('Taken by Sunita');
    expect(said({})).not.toContain('Sent by');
    expect(said({ sentBy: 'Ravi' })).toContain('Taken by Sunita · Sent by Ravi');
    expect(said({ takenBy: null, sentBy: 'Ravi' })).toContain('Till A · Sent by Ravi');
    expect(said({ sentBy: 'Ravi' }, 'hi')).toContain('बिल बनाया: Sunita · भेजा: Ravi');
  });

  it('a manager’s own bill has no mark: the owner’s to check, and why is said', () => {
    const own = (lang: 'en' | 'hi') => draw({ ...of([]), bills: [{ ...bill([flag('late', { counted: [{ name: 'Bat' }] })]), own: true }] }, { lang });
    expect(own('en')).not.toContain('Looks right');
    expect(words(own('en'))).toContain('You took or sent this bill, so the owner must check it.');
    expect(own('en'), 'the shelf may still be counted').toContain('Count the stock');
    expect(words(own('hi'))).toContain('मालिक');
  });

  it('more than one page: "Show more" for each list that has more', () => {
    const h = (bills: string | null, notSaved: string | null) => draw(of([flag('branch_closed')], { notSaved: [unsaved], more: { bills, notSaved } })).match(/Show more/g)?.length ?? 0;
    expect([h(null, null), h('s1', null), h('s1', 'u1')]).toEqual([0, 1, 2]);
  });

  it('nothing is red: the money is in', () => {
    expect(draw(of(FLAGS.map(([code, detail], i) => ({ ...flag(code, detail), id: String(i) }))))).not.toMatch(/danger|is-help|rose/);
  });
});

describe('FR-7 — a bill that could not be saved', () => {
  it('too little stock: the shelf is counted from here', () => {
    expect(draw(of([flag('short_stock', { items: [{ name: 'Bat', qty: 1 }] })]))).toContain('href="/stock?branch=mg&amp;find=Bat"');
  });
  it('is said to be out of the sales, with what was on it; it has no mark, and Remove', () => {
    const h = draw({ ...of([]), bills: [], notSaved: [unsaved] });
    expect(words(h)).toContain('The amounts on this bill do not add up, so it is not in your sales.');
    expect(words(h)).toContain('Bat × 2');
    expect(h).not.toContain('Looks right');
    expect(h.match(/<button[^>]*>([^<]*)<\/button>/g)).toHaveLength(1);
    expect(h).toMatch(/<button[^>]*class="btn btn-ghost nc-btn"[^>]*>Remove<\/button>/);
  });
  it('D4: a manager’s own has no Remove: why is said', () => {
    const own = (lang: 'en' | 'hi') => draw({ ...of([]), bills: [], notSaved: [{ ...unsaved, takenBy: 'Asha', own: true }] }, { lang });
    expect(own('en')).not.toContain('<button');
    expect(words(own('en'))).toContain('You took or sent this bill, so the owner must check it.');
    expect(words(own('hi'))).toContain('मालिक');
  });
  it('unreadable: no amount, no lines, and still there', () => {
    const h = words(draw({ ...of([]), bills: [], notSaved: [{ ...unsaved, totalMinor: null, token: null, lines: [], reason: 'unreadable' }] }));
    expect(h).toContain('Amount not known');
    expect(h).toContain('This bill could not be read, so it is not in your sales.');
  });
});

describe('saved, and the till had it differently', () => {
  const twice = (more: Partial<NeedsChecking['notSaved'][number]> = {}) =>
    of([], { bills: [], notSaved: [{ ...unsaved, totalMinor: 80_000, saved: { totalMinor: 50_000, lines: [{ name: 'Bat', qty: 1 }] }, ...more }] });

  it('both amounts and what each had, in both languages; one action, and no Remove; it is not said to be out of the sales', () => {
    const h = draw(twice());
    for (const said of ['This bill was saved at ₹500. The till had ₹800.', 'Saved: Bat', 'The till had: Bat × 2', 'A07', 'Sunita']) expect(words(h)).toContain(said);
    expect(words(h)).not.toMatch(/Not saved|not in your sales/);
    expect([...h.matchAll(/<button[^>]*>([^<]*)</g)].map((m) => m[1])).toEqual(['Looks right']);
    const hi = words(draw(twice(), { lang: 'hi' }));
    for (const said of ['यह बिल ₹500 में सेव हुआ। काउंटर पर ₹800 था।', 'सेव हुआ: Bat', 'काउंटर पर था: Bat × 2']) expect(hi).toContain(said);
  });
  it('the same total for other goods; an amount nobody knows', () => {
    expect(words(draw(twice({ totalMinor: 50_000 })))).toContain('This bill was saved with other items. The total is ₹500 on both.');
    expect(words(draw(twice({ totalMinor: null })))).toContain('This bill was saved at ₹500. We do not know the amount the till had.');
    expect(words(draw(twice({ totalMinor: 50_000 }), { lang: 'hi' }))).toContain('यह बिल दूसरे सामान के साथ सेव हुआ। दोनों में कुल ₹500 है।');
    expect(words(draw(twice({ totalMinor: null }), { lang: 'hi' }))).toContain('यह बिल ₹500 में सेव हुआ। काउंटर पर कितनी रकम थी, यह पता नहीं।');
  });
  it('beside one that is not saved: each under its own title, and "Show more" once', () => {
    const h = draw(of([], { bills: [], notSaved: [unsaved, { ...twice().notSaved[0]!, id: 'u2' }], more: { bills: null, notSaved: 'u2' } }));
    expect(words(h)).toMatch(/Not saved .*Saved with a difference/);
    expect(h.match(/Show more/g)).toHaveLength(1);
  });
});

// Blind QA, 29 Dec 2026 — "The money is in and they are saved" stood above bills that are not saved.
describe('each group has its own words, and they are true of it', () => {
  const differs = { ...unsaved, id: 'u2', totalMinor: 80_000, saved: { totalMinor: 50_000, lines: [] } };
  const SAVED = { en: 'Something on these bills does not match.', hi: 'इन बिलों में कुछ मेल नहीं खाता।' };
  const NOT = { en: 'we could not save them. They are not in your sales.', hi: 'सेव नहीं हो सके। ये आपकी बिक्री में नहीं हैं।' };
  const DIFFERS = { en: 'These bills are in your sales, but the till had something else.', hi: 'ये बिल आपकी बिक्री में हैं, पर काउंटर पर कुछ और था।' };
  it.each(['en', 'hi'] as const)('%s', (lang) => {
    const only = (more: Partial<NeedsChecking>) => {
      const h = words(draw(of([], { bills: [], ...more }), { lang }));
      return [SAVED, NOT, DIFFERS].map((w) => h.includes(w[lang]));
    };
    expect(only({ notSaved: [unsaved] })).toEqual([false, true, false]);
    expect(only({ notSaved: [differs] })).toEqual([false, false, true]);
    expect(only({ bills: [bill([flag('branch_closed')])] })).toEqual([true, false, false]);
    const all = words(draw(of([flag('branch_closed')], { notSaved: [unsaved, differs] }), { lang }));
    const at = [NOT, DIFFERS, SAVED].map((w) => all.indexOf(w[lang]));
    expect(at[0]).toBeGreaterThan(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });
});

describe('what was checked, for the owner', () => {
  const checked = { id: 'c1', saleId: 's1', token: 'A05', branch: 'MG Road', totalMinor: 90_000, takenBy: 'Sunita', code: 'price_differs', detail: { soldMinor: 90_000, listMinor: 100_000, items: [{ name: 'Bat' }] }, checkedBy: 'Asha', checkedAt: '2026-12-29T05:30:00.000Z' };
  const none = { ...of([]), count: 0, bills: [] };
  it('the bill, its amount, why, who and when, in both languages; also when nothing is to be checked; nothing to do there', () => {
    const h = draw({ ...none, checked: [checked] });
    expect(words(h)).toContain('No bills need checking.');
    expect(words(h).replace(/ \. /g, '. ')).toMatch(/Checked bills .*₹900 A05 Bat. Sold at ₹900. The list price is ₹1,000. .*Checked by Asha, 29 Dec.* · Taken by Sunita · MG Road/);
    expect(h).toMatch(/<details class="nc-removed"><summary>Checked bills/);
    expect(h).not.toMatch(/<button|danger|rose/);
    expect(words(draw({ ...none, checked: [checked] }, { lang: 'hi' }))).toMatch(/जाँचे हुए बिल .*₹900 में बिका।.*Asha ने देखा, 29/);
  });
  it('one saved differently: both amounts', () => {
    const h = (totalMinor: number | null, lang: 'en' | 'hi' = 'en') => words(draw({ ...none, checked: [{ ...checked, totalMinor: 50_000, code: 'saved_differently', detail: { totalMinor, savedMinor: 50_000 } }] }, { lang }));
    expect(h(80_000)).toContain('This bill was saved at ₹500. The till had ₹800.');
    expect(h(50_000)).toContain('This bill was saved with other items.');
    expect(h(null)).toContain('We do not know the amount the till had.');
    expect(h(80_000, 'hi')).toContain('काउंटर पर ₹800 था।');
  });
  it('none, or a manager, or an older API: no such part; more than a page: "Show more"', () => {
    expect(draw(none)).not.toContain('Checked bills');
    expect(draw({ ...none, checked: [] })).not.toContain('Checked bills');
    expect(draw({ ...none, checked: [checked], more: { bills: null, notSaved: null, checked: 'c1' } })).toContain('Show more');
  });
});

describe('what was removed, for the owner', () => {
  const removed = { id: 'r1', token: 'F12', branch: 'MG Road', totalMinor: 42_000, takenBy: 'Sunita', removedBy: 'Asha', reason: 'Billed again as A09', removedAt: '2026-12-29T05:30:00.000Z', lines: [{ name: 'Bat', qty: 2 }] };
  const none = { ...of([]), count: 0, bills: [] };
  it('its amount, who removed it, when and why, in both languages; also when nothing is to be checked', () => {
    const h = draw({ ...none, removed: [removed] });
    expect(words(h)).toContain('No bills need checking.');
    expect(words(h)).toMatch(/Removed bills .*₹420 F12 Billed again as A09 .*Removed by Asha, 29 Dec/);
    expect(words(h)).toContain('Taken by Sunita');
    expect(words(h)).toContain('Bat × 2');
    expect(h).not.toMatch(/<button|danger|rose/);
    expect(words(draw({ ...none, removed: [removed] }, { lang: 'hi' }))).toMatch(/हटाए गए बिल .*Asha ने हटाया, 29/);
  });
  it('none, or a manager: no such part; more than a page: "Show more"', () => {
    expect(draw(none)).not.toContain('Removed bills');
    expect(draw({ ...none, removed: [] })).not.toContain('Removed bills');
    expect(draw({ ...none, removed: [removed], more: { bills: null, notSaved: null, removed: 'r1' } })).toContain('Show more');
  });
  it('a bill that does not say who took it is not a manager’s to mark, and that is what is said', () => {
    const h = words(draw({ ...of([]), bills: [{ ...bill([flag('branch_closed')]), own: true, takenBy: null, sentBy: 'Sunita' }] }));
    expect(h).toContain('This bill does not say who took it, so the owner must check it.');
    expect(h).not.toContain('You took or sent');
  });
});

describe('the empty list, Home, and who sees them', () => {
  const line = (count: number, lang: 'en' | 'hi') =>
    words(renderToStaticMarkup(createElement(NextIntlClientProvider, { locale: lang, messages: messages[lang], timeZone: 'Asia/Kolkata', children: createElement(Line, { count }) })));

  it('says there is nothing', () => {
    expect(words(draw({ ...of([]), count: 0, bills: [] }))).toContain('No bills need checking.');
  });
  it('FR-6: Home counts them, and says nothing of none', () => {
    expect(line(3, 'en')).toContain('3 bills need checking');
    expect(line(1, 'en')).toContain('1 bill needs checking');
    expect(line(3, 'hi')).toContain('3 बिल जाँचने हैं');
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

describe('D4 — why is it removed', () => {
  const ask = (lang: 'en' | 'hi', more: object = {}) =>
    renderToStaticMarkup(createElement(NextIntlClientProvider, { locale: lang, messages: messages[lang], timeZone: 'Asia/Kolkata', children: createElement(RemoveBillDialog, { token: 'A07', amount: '₹420', detail: 'x', online: true, busy: false, error: null, onRemove: () => undefined, onCancel: () => undefined, ...more }) }));
  it('asks for the reason, in the words of the story, and takes none that is too short', () => {
    expect(words(ask('en'))).toContain('Why remove this bill? The owner can see this.');
    expect(words(ask('hi'))).toContain('यह बिल क्यों हटा रहे हैं? मालिक यह देख सकता है।');
    expect(ask('en')).toMatch(/<textarea[^>]*maxLength="200"/i);
    expect([reasonOk('no'), reasonOk('    abc    '), reasonOk('Wrong'), reasonOk('x'.repeat(200)), reasonOk('x'.repeat(201))]).toEqual([false, false, true, true, false]);
  });
  it('no internet: it says so, and nothing can be removed', () => {
    expect(words(ask('en', { online: false }))).toContain('Needs internet');
  });
});

// Security review of Jira GRW-801 — the server's own judgement of a bill a till worked out from its copy of the rules.
describe('security review of GRW-801 — what the server makes of a till’s paper', () => {
  it('#1 — "GST included" on the paper of a business with no GST then: said, with the bill, its till and who took it', () => {
    const data = of([flag('tax_differs', { tookMinor: 0, serverMinor: 0, gstShown: true, registered: false })]);
    const en = words(draw(data));
    expect(en).toContain('The till’s bill said “GST included”. By your GST settings at that time, this bill has no GST. The saved bill follows your settings.');
    for (const said of ['A05', 'Sunita']) expect(en).toContain(said);
    expect(en).not.toContain('By today’s settings');
    expect(words(draw(data, { lang: 'hi' }))).toContain('Till के बिल पर “GST शामिल” लिखा था। उस समय की आपकी GST सेटिंग से इस बिल में GST नहीं है।');
  });

  it('#2 — the total our rules make of it: what was taken, ours, and the gap either way', () => {
    const less = of([flag('total_differs', { tookMinor: 100_000, serverMinor: 50_000, gapMinor: 50_000 })]);
    expect(words(draw(less))).toContain('Taken: ₹1,000. By your prices, offers and GST at that time it is ₹500. ₹500 more was taken.');
    const more = of([flag('total_differs', { tookMinor: 90_000, serverMinor: 100_000, gapMinor: -10_000 })]);
    expect(words(draw(more))).toContain('Taken: ₹900. By your prices, offers and GST at that time it is ₹1,000. ₹100 less was taken.');
    expect(words(draw(more, { lang: 'hi' }))).toContain('लिया गया: ₹900। उस समय की आपकी क़ीमतों, ऑफ़र और GST से ₹1,000 बनता है। ₹100 कम लिया गया।');
    for (const said of ['A05', 'Sunita']) expect(words(draw(more))).toContain(said);
  });
});

describe('Jira GRW-806 — what a booking paid offline is flagged for', () => {
  const say = { money: (m: number) => `₹${m / 100}`, when: (iso: string) => iso.slice(11, 16) };
  it('moved, cancelled, no-show, paid twice and removed each say what happened', async () => {
    const { flagWords, notSavedWords } = await import('./flag-words');
    expect(flagWords({ code: 'booking_moved', detail: { fromStartAt: '2027-01-01T10:30:00Z', toStartAt: '2027-01-01T11:00:00Z' } }, say)).toMatchObject({ key: 'booking_moved_time', values: { from: '10:30', to: '11:00' } });
    expect(flagWords({ code: 'booking_moved', detail: { fromStartAt: 'x', toStartAt: 'x', fromStylist: 'Riya', toStylist: 'Kabir' } }, say)).toMatchObject({ key: 'booking_moved_stylist', values: { fromStylist: 'Riya', toStylist: 'Kabir' } });
    expect(flagWords({ code: 'booking_was_cancelled', detail: { status: 'cancelled', at: '2027-01-01T07:40:00Z', by: 'Anita' } }, say)).toMatchObject({ key: 'booking_was_cancelled', values: { at: '07:40', by: 'Anita' } });
    expect(flagWords({ code: 'booking_was_cancelled', detail: { status: 'cancelled', at: '2027-01-01T07:40:00Z', by: null, byGuest: true } }, say).key).toBe('booking_was_cancelled_guest');
    expect(flagWords({ code: 'booking_was_cancelled', detail: { status: 'no_show', at: '2027-01-01T07:40:00Z', by: 'Anita' } }, say).key).toBe('booking_was_no_show');
    expect(flagWords({ code: 'paid_twice', detail: { first: { totalMinor: 120_000, paymentMode: 'upi' }, again: [{ totalMinor: 120_000, paymentMode: 'cash' }] } }, say)).toMatchObject({
      key: 'paid_twice', values: { first: '₹1200', firstWay: 'upi', again: '₹1200', againWay: 'cash', n: 1 },
    });
    expect(flagWords({ code: 'booking_removed', detail: { startAt: '2027-01-01T10:30:00Z' } }, say)).toMatchObject({ key: 'booking_removed', values: { at: '10:30' } });
    // Review R1 — moved to a later day: a walk-in, and the booking to check; with the guest's name, or without one.
    // R1-PII — the flag has no name: a name in it is not read either.
    expect(flagWords({ code: 'booking_moved', detail: { later: true, toStartAt: '2027-01-02T09:30:00Z', guest: 'Neha' } }, say)).toEqual({ key: 'booking_moved_later_nameless', names: [], values: { to: '09:30' } });
    // G1 — part of the visit moved later: that service named.
    expect(flagWords({ code: 'booking_moved', detail: { later: true, part: true, toStartAt: '2027-01-02T09:30:00Z', legs: [{ service: 'Hair colour' }] } }, say)).toMatchObject({ key: 'booking_moved_later_part_nameless', values: { to: '09:30', service: 'Hair colour' } });
    // Review F2 — that later booking cancelled since: what was paid for it is said, for the owner to refund or keep as an advance.
    expect(flagWords({ code: 'booking_moved', detail: { later: true, part: true, toStartAt: '2027-01-02T09:30:00Z', legs: [{ service: 'Hair colour' }], cancelled: [{ service: 'Hair colour', prepaidMinor: 120_000, status: 'cancelled' }] } }, say)).toMatchObject({
      key: 'booking_moved_later_part_nameless', values: { paid: '₹1200', gone: 'Hair colour', goneAs: 'cancelled' }, also: ['booking_prepaid_cancelled'],
    });
    // Review F1 — its chair went to a walk-in: said so, never as an ordinary no-show that was reopened.
    expect(flagWords({ code: 'booking_was_cancelled', detail: { status: 'no_show', at: '2027-01-01T07:40:00Z', by: 'Anita', reclaimed: true, known: false } }, say)).toMatchObject({ key: 'booking_was_reclaimed', values: { at: '07:40', by: 'Anita' } });
    expect(notSavedWords('prepaid')).toBe('prepaid');
    // Review P1 — paid for less here than booked: the rest is taken on its day, and said.
    expect(flagWords({ code: 'booking_moved', detail: { later: true, part: true, toStartAt: '2027-01-02T09:30:00Z', legs: [{ service: 'Hair spa', paidMinor: 100, bookedMinor: 70_000, short: true }] } }, say)).toMatchObject({
      values: { shortService: 'Hair spa', shortPaid: '₹1', shortLeft: '₹699' }, also: ['prepaid_short'],
    });
    // K1 — the phone never loaded the list before the cancel; N1b — a close and a payment 40 seconds apart get their own line.
    expect(flagWords({ code: 'booking_was_cancelled', detail: { status: 'cancelled', at: '2027-01-01T07:40:00Z', by: 'Anita', known: false, unproven: true } }, say)).toMatchObject({ key: 'booking_was_cancelled_unproven' });
    expect(flagWords({ code: 'booking_was_cancelled', detail: { status: 'cancelled', at: '2027-01-01T07:40:00Z', by: 'Anita', secondsApart: 40 } }, say)).toMatchObject({ key: 'booking_was_cancelled', also: ['cancel_apart'], values: { n: 40 } });
    expect(flagWords({ code: 'booking_was_cancelled', detail: { status: 'cancelled', at: '2027-01-01T07:40:00Z', by: 'Anita', secondsApart: 180 } }, say).also).toBeUndefined();
    // Security S2 — closed before the phone read the list: not reopened, a new walk-in.
    expect(flagWords({ code: 'booking_was_cancelled', detail: { status: 'cancelled', at: '2027-01-01T07:40:00Z', by: 'Anita', known: true } }, say)).toMatchObject({ key: 'booking_was_closed_known', values: { at: '07:40', by: 'Anita' } });
  });
});

describe('Jira GRW-806 round 4 — drawn', () => {
  const guestBill = (f: FlagToCheck) => ({ ...of([f]), bills: [{ ...bill([f]), guest: 'Neha Kapoor' }] }) as NeedsChecking;
  it('R1-PII, G1 — a booking moved to a later day names the guest as read now, in English and Hindi', () => {
    const moved = flag('booking_moved', { later: true, toStartAt: '2027-01-02T09:30:00Z' });
    expect(words(draw(guestBill(moved)))).toContain('Neha Kapoor’s booking had moved to');
    expect(words(draw(guestBill(moved), { lang: 'hi' }))).toContain('Neha Kapoor की बुकिंग');
    expect(words(draw(of([moved])))).toContain('The booking had moved to');
    const part = flag('booking_moved', { later: true, part: true, toStartAt: '2027-01-02T09:30:00Z', legs: [{ service: 'Hair colour' }] });
    expect(words(draw(guestBill(part)))).toContain('Part of Neha Kapoor’s booking, Hair colour, had moved to');
  });
  it('K1, N1b — "had not loaded today’s bookings", and "40 seconds apart" in its own words', () => {
    expect(words(draw(of([flag('booking_was_cancelled', { status: 'cancelled', unproven: true, known: false })])))).toContain('This phone had not loaded today’s bookings before the cancel');
    const h = words(draw(of([flag('booking_was_cancelled', { status: 'cancelled', at: '2027-01-01T07:40:00Z', by: 'Anita', secondsApart: 40 })])));
    expect(h).toContain('The cancel and the payment were 40 seconds apart.');
    expect(words(draw(of([flag('booking_was_cancelled', { status: 'cancelled', at: '2027-01-01T07:40:00Z', by: 'Anita', secondsApart: 1 })]), { lang: 'hi' }))).toContain('1 सेकंड का फ़र्क');
  });
});

/* Jira GRW-809 — one card can hold several people's flags: each flag's `own` rules its buttons, as the API judges the mark. */
describe('own, flag by flag', () => {
  const mixed = [flag('branch_closed', {}, { own: true }), flag('total_differs', { takenMinor: 100, serverMinor: 200 }, { own: false })];
  const row = (h: string, n: number) => words(h.split('<li class="nc-flag')[n]!);

  it('a manager’s own first flag does not hide the Mark button of a cashier’s later one', () => {
    const h = draw({ ...of([]), bills: [{ ...bill(mixed), own: true }] });
    expect(row(h, 1)).not.toContain('Looks right');
    expect(row(h, 1)).toContain('The owner must check this one.');
    expect(row(h, 2)).toContain('Looks right');
    expect(words(h)).not.toContain('so the owner must check it');
  });

  it('an own flag on a card that is not own has no button; when every flag is own, the card says it once', () => {
    expect(row(draw(of(mixed)), 1)).not.toContain('Looks right');
    const all = words(draw(of(mixed.map((f) => ({ ...f, own: true })))));
    expect(all).not.toContain('Looks right');
    expect(all).not.toContain('The owner must check this one.');
    expect(all).toContain('You took or sent this bill, so the owner must check it.');
  });
});

/* Jira GRW-809 — money taken for a cancelled order waits for Refund or Keep as advance, as a second payment does. */
describe('paid when cancelled', () => {
  const payment = (decision: 'refund' | null) => ({ id: 'p1', amountMinor: 70_000, paymentMode: 'cash' as const, payments: null, soldAt: '2027-01-01T06:00:00.000Z', token: 'A05', decision });
  const owner = (flags: FlagToCheck[], decision: 'refund' | null) =>
    words(renderToStaticMarkup(createElement(NextIntlClientProvider, {
      locale: 'en', messages: messages.en, timeZone: 'Asia/Kolkata',
      children: createElement(NeedsCheckingList, { data: of([], { bills: [{ ...bill(flags), paidTwice: [payment(decision)] }] }), timezone: 'Asia/Kolkata', several: false, shop: false, busy: new Set<string>(), onMark: () => undefined, onSeen: () => undefined, loadingMore: null, onMore: () => undefined, onRemove: () => undefined, isOwner: true, onDecide: () => undefined }),
    })));
  const cancelled = flag('paid_when_cancelled', { takenMinor: 70_000 });

  it('shows Refund and Keep as advance, and no Looks right, until it is decided', () => {
    const h = owner([cancelled], null);
    expect(h).toContain(messages.en.needsChecking.twice.advance);
    expect(h).toContain(messages.en.needsChecking.twice.refund.replace('{amount}', '₹700'));
    expect(h).not.toContain('Looks right');
    const done = owner([{ ...cancelled, checkedAt: '2027-01-01T07:00:00.000Z', checkedBy: 'Farah' }], 'refund');
    expect(done).not.toContain(messages.en.needsChecking.twice.advance);
    expect(done).toContain(messages.en.needsChecking.twice.refunded.replace('{amount}', '₹700'));
  });

  it('shows the payments once when the card also has a second payment', () => {
    const h = owner([flag('paid_twice', { takenMinor: 70_000 }), cancelled], null);
    expect(h.split(messages.en.needsChecking.twice.advance)).toHaveLength(2);
  });
});


/** Jira GRW-809 (QA 2) — an online cancel after its slip is here too: nothing says these bills were taken offline. */
describe('a bill to check that was never offline', () => {
  const cancelled = flag('cancelled_after_slip', { cooked: false, slipAt: '2026-12-29T05:00:00.000Z' });
  const online = of([cancelled], { bills: [{ ...bill([cancelled]), token: '03', till: null }] });

  it('shows its number as #03, under words that fit', () => {
    for (const lang of ['en', 'hi'] as const) {
      const html = draw(online, { lang });
      expect(words(html)).toContain('#03');
      expect(words(html)).not.toMatch(/no internet|offline|इंटरनेट|ऑफ़लाइन/i);
    }
  });

  it('a till’s own token is left as it is', () => {
    expect(words(draw(of([flag('late')], { bills: [{ ...bill([flag('late')]), token: 'A809' }] })))).not.toContain('#A809');
  });

  it('the Home line does not call it offline', () => {
    for (const lang of ['en', 'hi'] as const) expect(messages[lang].needsChecking.home).not.toMatch(/offline|ऑफ़लाइन/i);
  });

  // The stored time is when the kitchen got the order, printed or only on its screen: the order page and Needs checking say the same.
  it('says when the kitchen got it, on the order page as in Needs checking, and never किचन', () => {
    type Words = { orders: { detail: { slipAt: string } }; needsChecking: { flag: Record<string, string> } };
    const [en, hi] = [messages.en as unknown as Words, messages.hi as unknown as Words];
    expect(en.orders.detail.slipAt).toBe('Reached the kitchen {when}');
    expect(hi.orders.detail.slipAt).toBe('रसोई को {when} पर मिला');
    for (const line of [hi.orders.detail.slipAt, hi.needsChecking.flag.cancelled_after_slip!, hi.needsChecking.flag.slip_at!]) {
      expect(line).toContain('रसोई');
      expect(line).not.toMatch(/किचन|पर्ची/);
    }
    expect(JSON.stringify(messages.hi)).not.toMatch(/किचन (पर्च|स्लिप)/);
  });
});
