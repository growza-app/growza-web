import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';
import type { Appointment } from './api-types';
import { clientNameLabel, groupBookings } from './appointment-display';
import { localiseApiMessage } from './api-messages';
import { isNoNameWord, listedClient, realName, whoIsAdded } from './name-or-number';
import type { TodoClient } from './report-types';
import { PaymentDone } from '../components/PaymentDone';
import { ApiError } from './api';
import { deletedCustomer } from './deleted-customer';
import { RestoreCustomer } from '../components/RestoreCustomer';
import { buildDailyTokens, guestKept, guestWhoStays, mayChangeGuest, namedAtTable, nameOnBill } from '../pos/pos-helpers';
import { isWalkInToken, tableBillToken, tokenGuest } from '../pos/PosClient';
import { MessageClientsSheet } from '../reports/MessageClientsSheet';

vi.mock('next/navigation', () => ({ useRouter: () => ({}), useSearchParams: () => new URLSearchParams(), usePathname: () => '/pos' }));

/**
 * QA, 2026-12-29 — faults found by using the app, on customers who are a number and no name:
 * 1. the till's token board named a guest by `customerPhone`, which every login is sent; the name's place is `customerNumber`'s;
 * 2. "No name" and "Walk-in" typed into the name box were saved as a name;
 * 3. on a phone "Delete this customer?" opened behind the customer's card;
 * 4. three sentences that did not say what to do.
 */
const src = (f: string) => readFileSync(resolve(__dirname, '..', f), 'utf8');
const NOW = Date.parse('2026-12-29T10:05:00.000Z');
const sale = (who: Partial<Appointment>): Appointment =>
  ({
    id: 's2', startAt: '2026-12-29T10:00:00.000Z', endAt: '2026-12-29T10:00:00.000Z', status: 'completed', createdVia: 'dashboard', channel: 'counter',
    customerName: null, customerPhone: null, serviceId: null, serviceName: '', priceMinor: null, paidAmountMinor: null, paymentMode: null, paymentPending: true,
    tokenNo: 2, providerId: null, providerName: null, reminderSent: false, customerIsNew: false, bookingGroupId: null, offerId: null, offerTitle: null, comboPriceMinor: null, locationId: 'b1',
    products: [{ productId: 'p1', name: 'Cold Coffee', priceMinor: '16000', qty: 1, paidMinor: '16000' }],
    ...who,
  }) as unknown as Appointment;
const token = (who: Partial<Appointment>) => buildDailyTokens([sale(who)], null, {}, NOW)[0]!;
const words = { nobody: 'Counter guest', noName: 'No name' };

describe('the till’s token board (finding 1)', () => {
  it('a guest whose number this login is not sent: "No name", and still a guest — never asked for again, never a walk-in', () => {
    const tk = token({ customerId: 'c1', guestOnFile: true });
    expect(tokenGuest(tk, words)).toBe('No name');
    expect(isWalkInToken(tk)).toBe(false);
    expect(tk.customerId).toBe('c1');
  });

  it('a login that may see it reads the number; a phone alone, with no `customerNumber`, is never the name', () => {
    expect(tokenGuest(token({ customerId: 'c1', customerPhone: '+919876600022', customerNumber: '+919876600022' }), words)).toBe('+91 98766 00022');
    const phoneOnly = token({ customerId: 'c1', customerPhone: '+919876600022' });
    expect(tokenGuest(phoneOnly, words)).toBe('No name');
    expect(isWalkInToken(phoneOnly)).toBe(false);
  });

  it('a name is the name, and an order with nobody is as it was', () => {
    expect(tokenGuest(token({ customerId: 'c2', customerName: 'Farah', customerPhone: '+919876600024' }), words)).toBe('Farah');
    expect(tokenGuest(token({}), words)).toBe('Counter guest');
  });

  it('a booking on any screen is named the same way', () => {
    const [g] = groupBookings([sale({ customerPhone: '+919876600022' })]);
    expect(clientNameLabel(g!, 'No name')).toBe('No name');
    const [seen] = groupBookings([sale({ customerPhone: '+919876600022', customerNumber: '+919876600022' })]);
    expect(clientNameLabel(seen!, 'No name')).toBe('+91 98766 00022');
  });

  it('no screen puts a booking’s or an order’s `customerPhone` in the name’s place', () => {
    for (const f of [
      'pos/PosClient.tsx', 'appointments/page.tsx', 'appointments/new/DeskUnpaid.tsx', 'appointments/BookingsList.tsx', 'components/CheckoutSheet.tsx', 'components/BookingSummary.tsx',
      'components/DaySchedule.tsx', 'components/CorrectBookingSheet.tsx', 'components/MoveBookingSheet.tsx', 'components/BookingSheet.tsx', 'search/SearchClient.tsx', 'lib/appointment-display.ts',
    ]) expect(src(f), f).not.toMatch(/nameOrNumber\([^()]*customerPhone|customerName \?\? [\w.]*customerPhone/);
  });
});

describe('"No name" and "Walk-in" are not a name (finding 2)', () => {
  it('in any case, with any spaces, in both languages; every word the app itself shows for nobody', () => {
    const shown = [en, hi].flatMap((m) => [m.newVisit.noName, m.tokens.noName, m.payFlow.noName, m.orders.list.noName, m.search.unknown, m.chrome.unknown, m.customers.unnamed, m.status.walkIn, m.pos.walkInGuest]);
    for (const w of [...shown, 'NO NAME', ' noname ', '(no name)', 'walk–in', 'walk in', 'WALKIN']) expect(isNoNameWord(w), w).toBe(true);
    for (const w of ['Walkin Sharma', 'Noname Singh', 'Nona Me', 'Walker', '']) expect(isNoNameWord(w), w).toBe(false);
    expect(realName('  Asha ')).toBe('Asha');
    expect(realName('Walk-in')).toBe('');
  });

  it('Add new customer: with a number it is the number alone; with none it is nobody; where a name is needed it is not enough', () => {
    const till = { numberAloneSaves: true, nobodyAllowed: true };
    const salon = { numberAloneSaves: false, nobodyAllowed: false };
    expect(whoIsAdded({ name: 'Walk-in', stored: '+919876600022', ...till })).toBe('number');
    expect(whoIsAdded({ name: 'No name', stored: null, ...till })).toBe('nobody');
    expect(whoIsAdded({ name: '', stored: null, ...till })).toBeNull();
    expect(whoIsAdded({ name: 'Walkin Sharma', stored: null, ...till })).toBe('named');
    expect(whoIsAdded({ name: 'Walk-in', stored: '+919876600022', ...salon })).toBeNull();
    expect(whoIsAdded({ name: 'नाम नहीं', stored: null, ...salon })).toBeNull();
    expect(whoIsAdded({ name: 'Asha', stored: null, ...salon })).toBe('named');
  });

  it('every other name box reads the word as an empty one', () => {
    expect(src('appointments/new/ClientSheet.tsx')).toContain("{isNoNameWord(newName) ? <p className=\"field-hint\"");
    expect(src('pos/PosClient.tsx')).toContain("(byNameOnly && realName(nameDraft) !== '')");
    expect(src('pos/TableBillSheet.tsx')).toContain('const name = realName(guestName);');
    expect(src('components/home/NewTokenSheet.tsx')).toContain('if (!realName(name)) {');
    expect(src('components/NewVisitSheet.tsx').match(/if \(!realName\(newName\)\) \{/g)).toHaveLength(2);
  });
});

describe('a question opened from the customer’s card is in front of it (finding 3)', () => {
  it('the card is above every ordinary dialog, so its own is lifted above the card', () => {
    const css = src('styles/65-narrower-viewports.css');
    const z = (re: RegExp, text: string) => Number(re.exec(text)?.[1] ?? NaN);
    const card = z(/\.cpc \{[^}]*z-index: (\d+)/, css);
    expect(z(/\.modal-backdrop \{[^}]*z-index: (\d+)/, src('styles/13-clickable-free-time-slot-booking-modal.css'))).toBeLessThan(card);
    expect(z(/\.cpc ~ \.modal-backdrop \{[^}]*z-index: (\d+)/, css)).toBeGreaterThan(card);
    // The one question the card asks is drawn after the card, beside it, which is what the rule reads.
    const jsx = src('components/ClientProfileCard.tsx');
    expect(jsx.match(/<ConfirmDialog/g)).toHaveLength(1);
    expect(jsx.indexOf('<ConfirmDialog')).toBeGreaterThan(jsx.indexOf('</footer>'));
  });
});

describe('the words (finding 4)', () => {
  it('(a) a login that can save only the number is told to take the name off, in both languages', () => {
    expect(en.payFlow.onlyTheNumber).toBe('This login can save only the number. Take the name off, then save.');
    expect(hi.payFlow.onlyTheNumber).toMatch(/नंबर.*नाम हटा/);
    const sheet = src('appointments/new/ClientSheet.tsx');
    expect(sheet).toContain("e.code === 'capability_denied'");
    expect(sheet).toContain("t('onlyTheNumber')");
  });

  it('(b) a number already saved with no name: the number, whose it is, and where the name goes — in Hindi too', () => {
    const say = (noun: string) => localiseApiMessage(`+91 98766 00700 is already a ${noun} with no name. Add the name on the ${noun}’s own page.`, 'hi');
    expect(say('customer')).toBe('+91 98766 00700 पहले से ग्राहक है, बिना नाम के। नाम उस ग्राहक के अपने पेज पर जोड़ें।');
    expect(say('guest')).toContain('मेहमान');
  });

  it('(c) the card’s title writes the number as the list does, and once', () => {
    const jsx = src('components/ClientProfileCard.tsx');
    expect(jsx).toContain('isNumberAlone(profile.name) ? formatPhone(profile.name) : profile.name');
  });
});

describe('after the payment of a guest whose number this login is not sent (review, 2026-12-29)', () => {
  const paid = (locale: 'en' | 'hi', over: object) =>
    renderToStaticMarkup(
      createElement(NextIntlClientProvider, {
        locale, messages: locale === 'en' ? en : hi, timeZone: 'Asia/Kolkata',
        children: createElement(PaymentDone, { appointmentId: 's2', totalMinor: 16_000, mode: 'cash', modeLabel: 'Cash', summary: 'Token #02', bill: [[{ t: 'Total: ₹160', bold: true }]], phone: null, onNextCustomer: () => {}, onDone: () => {}, ...over } as never),
      }),
    );

  it('says a customer is already on the bill, before a number is typed; says nothing where nobody is, or the number is known', () => {
    expect(paid('en', { guestOnFile: true })).toContain('is already on this bill. A number typed here only gets the bill.');
    expect(paid('hi', { guestOnFile: true })).toContain('इस बिल पर पहले से है। यहाँ लिखे नंबर पर सिर्फ़ बिल जाएगा।');
    expect(paid('en', {})).not.toContain('already on this bill');
    expect(paid('en', { guestOnFile: true, phone: '+919876600022' })).not.toContain('already on this bill');
  });

  it('a number typed there is never saved on the bill; it is sent without the guest’s points balance, and recorded', () => {
    expect(src('components/PaymentDone.tsx')).toContain('onNumberGiven={givenPhone || guestHidden ? undefined : keepClient}');
    expect(src('components/ReceiptShare.tsx')).toContain('const elsewhere = Boolean(digits && (phone ? digits !== waDigits(phone) : numberHidden));');
  });

  it('every screen that takes a payment passes it on', () => {
    expect(src('pos/PosClient.tsx')).toContain('guestOnFile={settledReceipt.guestOnFile}');
    expect(src('appointments/new/PayFlow.tsx')).toContain('guestOnFile={(token ?? visit?.appointment)?.guestOnFile === true}');
    expect(src('components/NewVisitSheet.tsx')).toContain("guestOnFile={stage.client.kind === 'existing' && stage.client.guestOnFile === true}");
    // And the visit form does not offer to add a number to a client who has one.
    expect(src('components/NewVisitSheet.tsx')).toContain("{selected.kind === 'existing' && !selected.phone && !selected.guestOnFile ? (");
  });
});

describe('a name alone and the guest already on the bill (review, 2026-12-29)', () => {
  it('takes their place only where the desk can see who that is; a guest shown as "No name" stays', () => {
    expect(nameOnBill(token({ customerId: 'c1', customerNumber: '+919876600022', customerPhone: '+919876600022' }), 'Rahul')).toEqual({ name: 'Rahul', replaceGuest: true });
    expect(nameOnBill(token({ customerId: 'c2', customerName: 'Farah', customerPhone: '+919876600024' }), 'Rahul')).toEqual({ name: 'Rahul', replaceGuest: true });
    expect(nameOnBill(token({ customerId: 'c1', guestOnFile: true }), 'Rahul')).toEqual({ name: 'Rahul' });
    expect(nameOnBill(token({}), 'Rahul')).toEqual({ name: 'Rahul' });
  });

  it('a guest the server kept is said to be there, and the typed name is not shown as theirs', () => {
    expect(src('pos/PosClient.tsx')).toMatch(/const stays = guestWhoStays\(picked, res\);\s+if \(stays\) \{[\s\S]{0,900}setSettleError\(tPay\(picked\.id \|\| picked\.waPhone \? 'guestStaysNumber' : 'guestStays'/);
    expect(en.payFlow.guestStays).toContain('already on this bill');
    expect(hi.payFlow.guestStays).toContain('पहले से');
  });
});

describe('two desks on one bill (review, 2026-12-29)', () => {
  it('a guest this desk never saw: no typed name and no number stands for them, so a second try does not take their place', () => {
    const typed = token({ customerName: 'Rahul' });
    const kept = { ...typed, ...guestKept('c9') };
    expect(kept).toMatchObject({ customerId: 'c9', customerName: '', customerPhone: null, guestOnFile: true });
    expect(tokenGuest(kept, words)).toBe('No name');
    expect(isWalkInToken(kept)).toBe(false);
    expect(nameOnBill(kept, 'Rahul')).toEqual({ name: 'Rahul' });
    expect(src('pos/PosClient.tsx')).toContain('const kept = guestKept(stays);');
  });

  it('a waiter’s name: it is the guest’s only when nobody was on the bill; else the bill is paid as the guest’s who stays', () => {
    const table = token({});
    expect(namedAtTable(table, 'Rahul', null)).toMatchObject({ customerId: null, customerName: 'Rahul' });
    expect(namedAtTable(table, 'Rahul', null).guestOnFile).toBeUndefined();
    expect(namedAtTable(table, 'Rahul', 'c9')).toMatchObject({ customerId: 'c9', customerName: '', customerPhone: null, guestOnFile: true });
    const pos = src('pos/PosClient.tsx');
    expect(pos).toContain('const { customerId } = await api.assignClientToSale(payingToken.id, { name: guestName });');
    expect(pos).toContain('paying = namedAtTable(payingToken, guestName, customerId);');
    expect(pos).toContain('await settleAndCompleteToken(paying, ways, redeemPoints, billOff);');
  });
});

describe('a client with no name, to a login that may not open Clients (security, 2026-12-29)', () => {
  const person = (who: Partial<TodoClient>): TodoClient => ({ customerId: 'c1', name: null, initial: '', waPhone: null, optedOut: false, lastVisitDays: 35, intervalDays: 30, avgTicketMinor: 40000, usualService: null, ...who });
  const sheet = (l: 'en' | 'hi', clients: TodoClient[]) =>
    renderToStaticMarkup(
      createElement(NextIntlClientProvider, { locale: l, messages: l === 'en' ? en : hi, timeZone: 'Asia/Kolkata' } as never, createElement(MessageClientsSheet, { title: 'Due back', clients, text: () => 'Hi', onClose: () => {} })),
    );

  it('a booking keeps that there is a client, through the grouping every screen reads', () => {
    expect(groupBookings([sale({ guestOnFile: true })])[0]!.guestOnFile).toBe(true);
    expect('guestOnFile' in groupBookings([sale({ customerName: 'Farah' })])[0]!).toBe(false);
  });

  it('What to do: “No name”, no WhatsApp and no Call, and it does not say that no number is saved', () => {
    for (const [l, name, why] of [['en', 'No name', 'Your login cannot see the number'], ['hi', 'बिना नाम', 'आपका लॉगिन यह नंबर नहीं देख सकता']] as const) {
      const html = sheet(l, [person({ numberHidden: true })]);
      expect(html).toContain(name);
      expect(html).toContain(why);
      expect(html).not.toMatch(/wa\.me|tel:/);
      expect(html).not.toContain(l === 'en' ? 'No number saved' : hi.reports.todo.sheet.noPhone);
    }
    const seen = sheet('en', [person({ name: '+919876600901', initial: '+', waPhone: '+919876600901' })]);
    expect(seen).toContain('+91 98766 00901');
    expect(seen).toContain('wa.me/919876600901');
    expect(sheet('en', [person({ name: 'Isha', initial: 'I' })])).toContain('No number saved');
  });

  it('every list of the older reports, Home’s card and the file name them by one rule', () => {
    expect(listedClient({ name: null, initial: '' }, 'No name')).toEqual({ text: 'No name', initial: '–', nobody: true });
    expect(listedClient({ name: '+919876600901', initial: '+' }, 'No name')).toEqual({ text: '+91 98766 00901', initial: '#', nobody: false });
    expect(listedClient({ name: 'Isha', initial: 'I' }, 'No name')).toEqual({ text: 'Isha', initial: 'I', nobody: false });
    for (const f of ['reports/CustomersTab.tsx', 'reports/MessageClientsSheet.tsx', 'components/home/DueBackCard.tsx', 'reports/export.ts']) expect(src(f), f).toContain('listedClient(');
    expect(src('components/home/DueBackCard.tsx')).toContain("greetByName(client.name, (name) => t('dueBack.text', { name, business }))");
  });
});

describe('“This login can save only the number” (review, 2026-12-29)', () => {
  it('is said only where a number alone can be saved', () => {
    const sheet = src('appointments/new/ClientSheet.tsx');
    expect(sheet.match(/t\('onlyTheNumber'\)/g)).toHaveLength(3);
    expect(sheet).toContain('prefill?.nameRefused && numberAloneSaves ?');
    expect(sheet).toContain('out.check.nameRefused && numberAloneSaves ?');
  });
});

describe('a number typed over a guest this login is not told of (QA, 2026-12-29)', () => {
  it('the guest stays, as with a name; anything the server did write is the typed guest’s', () => {
    const number = { id: null, waPhone: '+919876600908' };
    const typed = { id: null, waPhone: null };
    expect(guestWhoStays(number, { customerId: 'c1', guestStays: true })).toBe('c1');
    expect(guestWhoStays({ id: 'c7', waPhone: '+919876600907' }, { customerId: 'c1', guestStays: true })).toBe('c1');
    expect(guestWhoStays(number, { customerId: 'c8' })).toBeNull();
    // An API from before the word: a name alone never makes a customer, so one in the answer is the guest who was there.
    expect(guestWhoStays(typed, { customerId: 'c1' })).toBe('c1');
    expect(guestWhoStays(typed, { customerId: null })).toBeNull();
  });

  it('is said in the same words, about the number', () => {
    expect(en.payFlow.guestStaysNumber).toBe('A {client} is already on this bill, and stays on it. The number was not added.');
    expect(hi.payFlow.guestStaysNumber).toContain('नंबर नहीं जोड़ा गया');
  });
});

describe('a deleted customer’s number is where they are restored (QA, 2026-12-29)', () => {
  const said = 'That number belongs to a customer who was deleted. Restore them first, or use a different number.';
  const refusal = (body: object) => new ApiError(409, said, 'customer_deleted', undefined, 'phone', body);
  const button = (l: 'en' | 'hi', shown: string | null, body: object = { customerId: 'c5' }) =>
    renderToStaticMarkup(
      createElement(NextIntlClientProvider, { locale: l, messages: l === 'en' ? en : hi, timeZone: 'Asia/Kolkata' } as never, createElement(RestoreCustomer, { refused: deletedCustomer(refusal(body), () => {}), shown })),
    );

  it('is offered only when the answer names the record, and only beside that answer', () => {
    expect(deletedCustomer(refusal({ customerId: 'c5' }), () => {})).toMatchObject({ customerId: 'c5', message: said });
    expect(deletedCustomer(refusal({}), () => {})).toBeNull();
    expect(deletedCustomer(new ApiError(409, 'x', 'already_a_client', undefined, 'phone', { customerId: 'c5' }), () => {})).toBeNull();
    expect(deletedCustomer(new Error('offline'), () => {})).toBeNull();
    expect(button('en', said)).toMatch(/<button[^>]*>Restore customer<\/button>/);
    expect(button('hi', said)).toContain('वापस लाएँ');
    expect(button('en', 'Only 3 left of Cotton Kurta')).toBe('');
    expect(button('en', null)).toBe('');
    expect(button('en', said, {})).toBe('');
  });

  it('is on "Add customer", the guest sheet, the till’s own refusal and the payment screen, and each goes on after it', () => {
    expect(src('customers/CustomersClient.tsx')).toContain('<RestoreCustomer refused={refused} shown={error} />');
    expect(src('appointments/new/ClientSheet.tsx')).toContain('<RestoreCustomer refused={refused} shown={error} />');
    // Paid by one tap: in the one box every step of the till says a refusal in.
    // QA, 2026-12-29 — "Restore customer" took the payment with no word of it.
    expect(src('appointments/new/PayFlow.tsx').match(/<RestoreCustomer refused=\{deletedGuest\} shown=\{reason\} finishes=\{!refusedPending\} \/>/g)).toHaveLength(1);
    expect(src('appointments/new/PayFlow.tsx').match(/\{errorBox\((true)?\)\}/g)).toHaveLength(4);
    expect(src('appointments/new/PayFlow.tsx')).toMatch(/deletedCustomer\(e, \(\) => \{\s+setError\(null\);\s+setSaving\(mode\);\s+setHeldTap\(\{ mode, pending \}\);/);
    expect(src('pos/PosClient.tsx')).toContain('deletedCustomer(e, () => void attachClientToToken(tk, picked))');
    expect(src('pos/PosClient.tsx').match(/<RestoreCustomer refused=\{refused\} shown=\{error\} \/>/g)).toHaveLength(1);
    expect(src('pos/PosClient.tsx').match(/^ *\{errorBox\}$/gm)).toHaveLength(2);
  });

  it('a refusal is over, with its button, once the way of paying, the customer or the lines change: the payment after Restore is the one on screen', () => {
    const pay = src('appointments/new/PayFlow.tsx');
    expect(pay).toMatch(/if \(!deletedGuest\) return;\s+setDeletedGuest\(null\);\s+setError\(\(now\) => \(now === deletedGuest\.message \? null : now\)\);[\s\S]{0,300}\}, \[selectedMode, splitting, firstWay, client, lines\]\);/);
    // On a phone the tile is the payment: a second tap lets go of the first one's Restore.
    expect(pay).toMatch(/setSaving\(mode\);\s+setError\(null\);\s+if \(quoteLate\) askQuoteAgain\(\);\s+setDeletedGuest\(null\);\s+if \(quoting\)/);
    // And one that was still restoring when the refusal went does not pay after all.
    expect(src('components/RestoreCustomer.tsx')).toContain('if (open.current === refused) refused.again();');
  });

  it('is on a visit’s form, a new token and an order’s "Add number" too: there the form stays as typed, to be saved again', () => {
    expect(src('components/NewVisitSheet.tsx').match(/<RestoreCustomer refused=\{refused\} shown=\{stage\.message\} \/>/g)).toHaveLength(1);
    expect(src('components/NewVisitSheet.tsx').match(/\{(pageForm && )?errorBox\}/g)).toHaveLength(3);
    expect(src('components/NewVisitSheet.tsx').match(/setRefused\(deletedCustomer\(error, \(\) => keepForm\(client\)\)\);/g)).toHaveLength(2);
    expect(src('components/home/NewTokenSheet.tsx')).toContain('<RestoreCustomer refused={refused} shown={error} />');
    expect(src('orders/[id]/AddNumberSheet.tsx')).toContain('<RestoreCustomer refused={refused} shown={error} />');
    // Another number typed: Restore was for the one before, on every form that has it.
    expect(src('components/NewVisitSheet.tsx')).toContain('useEffect(() => setRefused(null), [newPhone, selected]);');
    for (const [file, set] of [['components/home/NewTokenSheet.tsx', 'setPhone\\(v\\)'], ['orders/[id]/AddNumberSheet.tsx', 'setPhone\\(v\\)'], ['customers/CustomersClient.tsx', 'setPhone\\(v\\)'], ['appointments/new/ClientSheet.tsx', 'setNewPhone\\(digits\\)']] as const) {
      expect(src(file), file).toMatch(new RegExp(`${set};\\s+setRefused\\(null\\);`));
    }
  });

  it('a login that may not restore reads that the number cannot be used, in Hindi too', () => {
    expect(localiseApiMessage('This number cannot be used now. Ask the owner.', 'hi')).toBe('यह नंबर अभी इस्तेमाल नहीं हो सकता। मालिक से पूछें।');
    expect(deletedCustomer(new ApiError(409, 'x', 'number_not_usable', undefined, 'phone', {}), () => {})).toBeNull();
  });

  it('the refusal reads in Hindi, for both its endings and every noun', () => {
    for (const [noun, who] of [['customer', 'ग्राहक'], ['client', 'ग्राहक'], ['guest', 'मेहमान']]) {
      const first = `That number belongs to a ${noun} who was deleted.`;
      for (const [next, hiNext] of [['Restore them first, or use a different number.', 'पहले उन्हें वापस लाएँ'], ['Use a different number.', 'दूसरा नंबर इस्तेमाल करें']]) {
        const text = localiseApiMessage(`${first} ${next}`, 'hi');
        expect(text).toContain(`हटाए गए ${who}`);
        expect(text).toContain(hiNext);
        expect(text).not.toMatch(/[A-Za-z]/);
      }
    }
  });
});

describe('the button that changes an order’s guest is there only where it can work (review, 2026-12-29)', () => {
  const hidden = { guestOnFile: true, customerName: '', customerNumber: undefined };
  it('not for a guest this login is not told of, unless it added them itself', () => {
    expect(mayChangeGuest(hidden)).toBe(false);
    expect(mayChangeGuest({ ...hidden, guestMayChange: true })).toBe(true);
    expect(mayChangeGuest({ ...hidden, customerName: 'Gauri' })).toBe(true);
    expect(mayChangeGuest({ ...hidden, customerNumber: '+919876600001' })).toBe(true);
    expect(src('pos/PosClient.tsx')).toMatch(/\{mayChangeGuest\(token\) \? \(\s+<button\s+type="button"\s+className="pf-who-clear"/);
  });
  it('a name typed over a guest they added takes that guest’s place', () => {
    expect(nameOnBill({ customerId: 'c1', customerName: '', customerNumber: undefined, guestMayChange: true }, 'Rahul')).toEqual({ name: 'Rahul', replaceGuest: true });
    expect(nameOnBill({ customerId: 'c1', customerName: '', customerNumber: undefined }, 'Rahul')).toEqual({ name: 'Rahul' });
    // The one it just added: their id is not sent to a login that may not see them.
    expect(nameOnBill({ customerId: null, customerName: '', customerNumber: undefined, guestOnFile: true, guestMayChange: true }, 'Rahul')).toEqual({ name: 'Rahul', replaceGuest: true });
  });
  it('the board and a table’s order both carry it, and it goes when another desk’s guest stays', () => {
    const row = { id: 's1', startAt: '2026-12-29T05:00:00Z', channel: 'counter', customerId: 'c1', customerName: null, customerPhone: null, guestOnFile: true, guestMayChange: true, paymentPending: true, products: [{ id: 'l1', name: 'Cold Coffee', qty: 1, paidMinor: '16000' }] };
    expect(buildDailyTokens([row] as never, null, {}, Date.parse('2026-12-29T05:05:00Z'))[0]).toMatchObject({ guestOnFile: true, guestMayChange: true });
    const order = { id: 's1', soldAt: '2026-12-29T05:00:00Z', channel: 'counter', lines: [], client: { id: 'c1', name: null, anonymous: false, mayChange: true } };
    expect(tableBillToken(order as never, 'T3')).toMatchObject({ guestMayChange: true });
    expect(guestKept('c2').guestMayChange).toBeUndefined();
  });
});

describe('a table’s bill names its guest (QA, 2026-12-29)', () => {
  const pos = src('pos/PosClient.tsx');
  it('"Skip" is not offered on it: the server refuses such a payment', () => {
    expect(pos).toMatch(/\{\.\.\.\(payingTable !== null\s+\? \{\}\s+: guestOptional && !waiter && payingToken/);
  });
  it('a waiter who types "Walk-in" is told why there is nothing to pay with, in the guest’s own noun', () => {
    expect(pos).toContain("{byNameOnly && anonymous && isNoNameWord(nameDraft) ? <p className=\"field-hint\" role=\"status\">{tPay('wordNeedsName', { word: nameDraft.trim(), client: nounInSentence(clientNoun) })}</p> : null}");
  });
  it('and on the guest sheet, where nobody is no answer and no number is typed, the reason says a name is needed', () => {
    expect(src('appointments/new/ClientSheet.tsx')).toContain("t(numberAloneSaves && (onNobody || newPhone.length > 0) ? 'wordIsNoName' : 'wordNeedsName'");
  });
});
