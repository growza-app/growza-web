import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { areasOf, hasOrderQueue } from '../../lib/areas';
import { billGoesByNumber } from '../../lib/bill-number';
import { nameOrNumber } from '../../lib/name-or-number';
import { billFromDocument, guestName } from '../../lib/print/from-api';
import type { DocumentTicket } from '../../lib/api-types';
import { numberAloneIsACustomer, shopSaleNeedsNoName } from './walk-in-sale';

/**
 * Owner, 2026-12-29 — at a shop, a bill that has only products needs no customer name: "Complete sale" works at once
 * and the sale is the branch's walk-in sale. This replaces the shop part of the owner's 2026-11-22 rule (Jira GRW-747).
 * A salon's bill, and any bill with a service on it, still need a name.
 *
 * Code review, 2026-12-29 — "a shop" is what the session says (`capabilities.saleNeedsNoName`, the API's own answer),
 * not `stock && !bookings`: that is also a salon while the platform's booking flag is off.
 *
 * Re-review, 2026-12-29 — a shop's till has no "Keep payment pending" (the order queue is a kitchen's), so the till
 * holds no rule for a shop bill kept unpaid: that one is the API's only. And the paid screen is given the number of
 * whoever is on the bill, a number typed with no name too.
 *
 * Owner, 2026-12-29 (review finding 3) — at a shop a phone number with no name is a customer, as at a kitchen; and a
 * customer who is a number alone is shown by the number.
 */
const src = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const flow = src('./PayFlow.tsx');
const sheet = src('./ClientSheet.tsx');
const pos = src('../../pos/PosClient.tsx');
const done = src('../../components/PaymentDone.tsx');
const css = src('../../styles/73-pay-flow.css');

/** The kinds of business, as `/me` describes them. */
const SHOP = areasOf({ capabilities: { bookings: false, services: false, stockCounted: true, saleNeedsNoName: true } });
const SALON = areasOf({ capabilities: { bookings: true, services: true, stockCounted: true, saleNeedsNoName: false } });
const KITCHEN = areasOf({ capabilities: { bookings: false, services: false, stockCounted: false, saleNeedsNoName: false } });
/** A salon while the PLATFORM's booking flag is off: `bookings` is false, and the business is still a salon. */
const SALON_FLAG_OFF = areasOf({ capabilities: { bookings: false, services: true, stockCounted: true, saleNeedsNoName: false } });
/** A shop on an API from before this rule: it says nothing, and that API still asks for a name. */
const SHOP_OLD_API = areasOf({ capabilities: { bookings: false, services: false, stockCounted: true } });
type Areas = ReturnType<typeof areasOf>;
/** The till's own line: `const shopTill = productsOnly && shopNoName;` with `shopNoName = areas.saleNeedsNoName === true`. */
const shopTillOf = (areas: Areas, productsOnly = true) => productsOnly && areas.saleNeedsNoName === true;
/** `productsOnly` is the till's own prop: true on a shop's till, a kitchen's, and a salon's "Sell product". */
const rule = (areas: Areas, bill: { productsOnly?: boolean; serviceOnBill?: boolean } = {}) =>
  shopSaleNeedsNoName({
    shopTill: shopTillOf(areas, bill.productsOnly ?? true),
    serviceOnBill: bill.serviceOnBill ?? false,
  });

describe('the rule', () => {
  it('a shop’s bill of products, paid now, needs no name', () => {
    expect(rule(SHOP)).toBe(true);
  });

  it('a bill with a service on it needs a name, at a shop as anywhere', () => {
    expect(rule(SHOP, { serviceOnBill: true })).toBe(false);
    expect(rule(SALON, { productsOnly: false, serviceOnBill: true })).toBe(false);
  });

  it('a salon needs a name even for a bill of products — on its Sell product till and on Record payment', () => {
    expect(rule(SALON)).toBe(false);
    expect(rule(SALON, { productsOnly: false })).toBe(false);
  });

  it('a shop’s till cannot keep a bill unpaid — "Keep payment pending" is drawn only where the queue is, and the queue is a kitchen’s', () => {
    // So the rule asks nothing about an unpaid bill: the API's "an unpaid shop bill says whose it is" is the API's only.
    expect(hasOrderQueue(SHOP)).toBe(false);
    expect(hasOrderQueue(SALON)).toBe(false);
    expect(hasOrderQueue(KITCHEN)).toBe(true);
    expect(pos).toContain('const orderQueue = hasOrderQueue(areas);');
    expect(pos).toContain('onOpenQueue={orderQueue ? () => openQueue(lastQueuedIdRef.current ?? undefined) : undefined}');
    expect(flow.match(/\{onOpenQueue && !payNowNoGuest \? \(\s*<button\s+type="button"\s+className="btn pos-charge-pending"/g)).toHaveLength(2);
    expect(flow.match(/className="btn pos-charge-pending"/g)).toHaveLength(2);
  });

  it('a salon with the platform’s booking flag off is still a salon: a name is needed, as the API says (code review, 2026-12-29)', () => {
    // The old test — stock counted and no bookings — calls this a shop, and offered a sale the API refuses.
    expect(billGoesByNumber(SALON_FLAG_OFF)).toBe(true);
    expect(SALON_FLAG_OFF.saleNeedsNoName).toBeUndefined();
    expect(rule(SALON_FLAG_OFF)).toBe(false);
    // A real shop with that flag off sends the same `/me` as with it on: no name needed.
    expect(rule(SHOP)).toBe(true);
  });

  it('the session’s answer is read only when it is said: an older API says nothing, and the till asks for a name as that API does', () => {
    expect(SHOP.saleNeedsNoName).toBe(true);
    expect(SALON.saleNeedsNoName).toBeUndefined();
    expect(KITCHEN.saleNeedsNoName).toBeUndefined();
    expect(SHOP_OLD_API.saleNeedsNoName).toBeUndefined();
    expect(rule(SHOP_OLD_API)).toBe(false);
    expect(areasOf(null).saleNeedsNoName).toBeUndefined();
  });

  it('a kitchen is not decided here: its own rule (`guestOptional`, Jira GRW-747) is untouched', () => {
    expect(rule(KITCHEN)).toBe(false);
    expect(flow).toContain('const guestOptional = productsOnly && !counted;');
    expect(flow).toContain('const hidePayUntilGuest = guestOptional && !hasWho && !fromApp && !payNowNoGuest;');
  });
});

describe('the till uses it', () => {
  it('asks the rule with the shop’s own test and the bill’s lines', () => {
    expect(flow).toContain("import { numberAloneIsACustomer, shopSaleNeedsNoName } from './walk-in-sale';");
    // The shop is the session's own answer — never `countedShelf` (`billGoesByNumber`), which stays for the bill number.
    expect(flow).toContain('const shopNoName = areas.saleNeedsNoName === true;');
    expect(flow).toContain('const shopTill = productsOnly && shopNoName;');
    expect(flow).toContain('const serviceOnBill = lines.some((l) => !l.product);');
    expect(flow).toContain('const walkInSale = shopSaleNeedsNoName({ shopTill, serviceOnBill });');
    expect(flow).not.toMatch(/shopTill: productsOnly && countedShelf/);
    expect(flow).toContain('const countedShelf = billGoesByNumber(areas);');
  });

  it('Complete sale and a payment tile go through with nobody', () => {
    // `allowWithoutGuest` is true only for Keep payment pending, which only a kitchen's till has.
    expect(flow).toContain('!(guestOptional && (allowWithoutGuest || payNowNoGuest)) && !walkInSale;');
    expect(flow).toContain('const ok = readyToPay(false);');
    expect(flow).toContain('if (!readyToPay(true)) return;');
    expect(flow).toContain('if (wide && !readyToPay()) return;');
  });

  it('Next on the phone goes on with nobody, and is not drawn as held back', () => {
    expect(flow).toContain("const client_ = !token && client.kind === 'none' && !fromApp && !guestOptional && !walkInSale;");
    expect(flow).toContain('aria-disabled={!(canGoOn || ((guestOptional || walkInSale) && hasService))}');
  });

  it('the customer field is not marked as the next step: the ways to pay are, then Complete sale', () => {
    expect(flow).toContain('const whoDone = hasWho || payNowNoGuest || walkInSale;');
    expect(flow).toContain('const guideClient = Boolean(productsOnly && wide && lines.length > 0 && !whoDone && !fromApp && !badClient);');
  });

  it('the customer field stays where it is, with its search bar and its plus', () => {
    expect(flow).toMatch(/const who = waiter \? null : token \? \(/);
    expect(flow).not.toMatch(/walkInSale \? null/);
    expect(flow).toContain("<button type=\"button\" className=\"pf-who-search\" onClick={() => setWhoOpen('find')}>");
    expect(flow).toContain("aria-label={t('addClient', { client: nounInSentence(clientNoun) })} onClick={() => setWhoOpen('add')}");
  });

  it('a name with no number is still saved as a customer at a shop: only a kitchen keeps it on the bill', () => {
    expect(flow.match(/nameStaysOnBill=\{guestOptional\}/g)).toHaveLength(3);
    expect(flow).not.toMatch(/nameStaysOnBill=\{[^}]*walkInSale/);
  });

  it('the Queue is unchanged: an unpaid bill with nobody is still asked for at a shop', () => {
    expect(pos).toContain('const guestOptional = !areas.stock;');
  });
});

describe('the red "Add a name" on the customer field', () => {
  it('is as it was before this change: drawn while a name was asked for and nobody is on the bill — a shop’s bill of products is never asked', () => {
    // Re-review, 2026-12-29 — the rule added for a mark left by "Keep payment pending" at a shop is gone with the tap that no shop till has.
    expect(flow).toContain("const badClient = Boolean(missing?.client) && !token && client.kind === 'none' && !fromApp;");
    expect(flow).toContain('setMissing({ client: client_, service });');
    expect(flow).not.toMatch(/nameMarkShows|nameAskedAfterMovingOn|movedOn|keptUnpaid|noNameNeeded/);
    expect(src('./walk-in-sale.ts')).not.toMatch(/nameMarkShows|nameAskedAfterMovingOn|keptUnpaid: boolean/);
  });
});

describe('a phone number with no name (owner, 2026-12-29)', () => {
  const enough = (areas: Areas, bill: { productsOnly?: boolean; serviceOnBill?: boolean } = {}) =>
    numberAloneIsACustomer({
      // The till's own `guestOptional`: the products-only till of a business that counts no stock.
      kitchenTill: (bill.productsOnly ?? true) && !areas.stock,
      shopTill: shopTillOf(areas, bill.productsOnly ?? true),
      serviceOnBill: bill.serviceOnBill ?? false,
    });

  it('is a customer on a shop’s bill of products', () => {
    expect(enough(SHOP)).toBe(true);
  });

  it('is a guest at a kitchen, as before', () => {
    expect(enough(KITCHEN)).toBe(true);
  });

  it('is not enough at a salon — on Sell product, on Record payment, or while the platform’s booking flag is off', () => {
    expect(enough(SALON)).toBe(false);
    expect(enough(SALON, { productsOnly: false })).toBe(false);
    expect(enough(SALON_FLAG_OFF)).toBe(false);
  });

  it('is not enough on a bill with a service on it, or on an older API that still asks for the name', () => {
    expect(enough(SHOP, { serviceOnBill: true })).toBe(false);
    expect(enough(SHOP_OLD_API)).toBe(false);
  });

  it('the sheet: Save works with a number alone where the till says so, and the name is not marked as needed there', () => {
    expect(flow).toContain('const numberAlone = numberAloneIsACustomer({ kitchenTill: guestOptional, shopTill, serviceOnBill });');
    expect(flow.match(/numberAloneSaves=\{numberAlone\}/g)).toHaveLength(3);
    expect(sheet).toContain('numberAloneSaves = nameStaysOnBill,');
    // The rule is `whoIsAdded` (lib/name-or-number.ts), tested by value in lib/a-customer-without-a-name.test.ts.
    expect(sheet).toContain("const adds = whoIsAdded({ name: newName, stored: newPhone.length > 0 ? toStoredPhone(newPhone) : null, numberAloneSaves, nobodyAllowed: Boolean(onNobody) });");
    expect(sheet).toContain('const enoughToSave = adds !== null;');
    // QA, 2026-12-29 — "Walk-in" typed with no number takes whoever was on the bill off it, only where a bill may have nobody.
    expect(flow.match(/\{\.\.\.\(guestOptional \|\| walkInSale \? \{ onNobody: \(\) => \{ setClient\(\{ kind: 'none' \}\); closeWho\(\); \} \} : \{\}\)\}/g)).toHaveLength(3);
    // A half-typed or bad number keeps Save off, with the words under the field that were there before.
    expect(sheet).toContain('disabled={saving || !enoughToSave || problem !== null}');
    expect(sheet).toContain('if (!enoughToSave || problem !== null || saving) return;');
    // The number goes with the sale, which finds or makes the customer by it.
    expect(sheet).toContain("if (adds === 'number' && stored) return onPick({ id: null, name: null, waPhone: stored });");
    expect(flow).toContain("...(named.name ? { customerName: named.name } : {}), ...(named.phone ? { customerPhone: named.phone } : {})");
    // "Optional" beside Name, as at a kitchen; the label's own word is "Name", with no "required" in either language.
    expect(sheet).toContain("{numberAloneSaves ? <span className=\"field-optional\" aria-hidden=\"true\">{tc('optional')}</span> : null}");
    for (const file of ['en', 'hi']) {
      const words = JSON.parse(src(`../../../../messages/${file}.json`)) as { payFlow: { nameOptional: string } };
      expect(words.payFlow.nameOptional).not.toMatch(/\*|required|ज़रूरी|जरूरी/i);
    }
    // A name with no number at a shop is still a saved customer: the kitchen's "stays on this bill" line is the kitchen's alone.
    expect(sheet).toContain("{nameStaysOnBill ? <p className=\"field-hint pf-client-keep\">{t('keepInList', { list: listName })}</p> : null}");
  });
});

describe('a customer who is a number alone is shown by the number', () => {
  it('the name where there is one; the number, as +91 98765 43210, where there is not; "No name" only with neither', () => {
    expect(nameOrNumber('Farah', '+919845012002', 'No name')).toBe('Farah');
    expect(nameOrNumber(null, '+919845012010', 'No name')).toBe('+91 98450 12010');
    expect(nameOrNumber('  ', '+919845012010', 'No name')).toBe('+91 98450 12010');
    expect(nameOrNumber(null, null, 'No name')).toBe('No name');
    expect(nameOrNumber(undefined, undefined, 'नाम नहीं')).toBe('नाम नहीं');
  });

  it('the till’s customer bar and the search sheet, the Customers list, Orders and one order use it', () => {
    expect(flow.match(/nameOrNumber\(client\.name, client\.phone, nv\.noName\)/g)).toHaveLength(3);
    expect(sheet).toContain('<span className="pf-client-match-name">{nameOrNumber(c.name, c.waPhone, nv.noName)}</span>');
    // Every place that names a customer, however often the card says it: none falls back to "No name" past the number.
    const list = src('../../customers/CustomersClient.tsx');
    expect(list.match(/nameOrNumber\(c\.name, c\.waPhone, t\('unnamed'\)\)/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
    expect(list).not.toContain("c.name ?? t('unnamed')");
    expect(src('../../orders/OrdersClient.tsx')).toContain("const whoOf = (r: OrderListRow) => nameOrNumber(r.who?.name, r.who?.phone, t('list.noName'));");
    // Re-review, 2026-12-29 — and Shop Home: today's orders (the wide list and the phone's) and Recent orders.
    const home = src('../../components/home/ShopHome.tsx');
    expect(home.match(/nameOrNumber\(o\.who\?\.name, o\.who\?\.phone, s\.noNameCustomer\)/g)).toHaveLength(2);
    // Jira GRW-809 (Q5) — the queue card's rows are the Queue screen's.
    expect(home).toContain('nameOrNumber(tk.customerName, tk.customerPhone ?? tk.customerNumber, s.noNameCustomer)');
    expect(home).not.toMatch(/o\.who\?\.name\?\.trim\(\) \|\| s\.noNameCustomer/);
    expect(src('../../orders/[id]/OrderClient.tsx')).toContain("{nameOrNumber(order.client.name, order.client.phone, t('list.noName'))}");
  });

  it('the printed bill: the number on its Name line; a name as before; nobody has no Name line', () => {
    const doc = (who: { customerName: string; customerPhone?: string }) =>
      ({
        docType: 'receipt', number: 'KC/2026-27/0007', issuedAt: '2026-12-29T10:00:00.000Z', status: 'issued',
        supplier: { legalName: 'Kurta Corner', tradeName: null, address: null, gstin: null, phone: null, fssai: null, footer: null },
        cashierName: 'Suresh', lines: [], subTotalMinor: 89_900, discountMinor: 0, taxableMinor: 89_900, cgstMinor: 0, sgstMinor: 0, igstMinor: 0, roundOffMinor: 0, grandTotalMinor: 89_900, channel: 'counter', paymentModes: ['cash'], rewardPointsUsed: 0,
        ...who,
      }) as unknown as DocumentTicket;
    const words = { docTitle: () => 'Receipt', tax: () => 'Tax', paidBy: () => 'Cash', orderType: {} } as unknown as Parameters<typeof billFromDocument>[1];
    const fmt = { figure: String, money: String, when: String } as Parameters<typeof billFromDocument>[2];
    expect(billFromDocument(doc({ customerName: '', customerPhone: '+919845012010' }), words, fmt).customerName).toBe('+91 98450 12010');
    expect(billFromDocument(doc({ customerName: 'Farah' }), words, fmt).customerName).toBe('Farah');
    expect(billFromDocument(doc({ customerName: '' }), words, fmt).customerName).toBeNull();
    expect(billFromDocument(doc({ customerName: 'Walk-in' }), words, fmt).customerName).toBeNull();
  });

  it('the receipt the till makes with no internet names them by the same rule (review, 2026-12-29)', () => {
    expect(guestName('', '+919845012010')).toBe('+91 98450 12010');
    expect(guestName('Farah', '+919845012002')).toBe('Farah');
    expect(guestName('', null)).toBeNull();
    expect(flow).toContain("customerName: client.kind === 'none' ? null : guestName(client.name ?? '', client.phone),");
  });
});

describe('the paid screen', () => {
  it('with no number on the bill, Send on WhatsApp asks for it and keeps it on the sale — the same screen a kitchen’s walk-in gets', () => {
    // Re-review, 2026-12-29 — the number of whoever is on the bill: a customer on file, and a number typed with no name
    // (`kind: 'named'`), which used to leave the WhatsApp box empty.
    expect(flow).toContain("phone: token?.customerPhone ?? visit?.appointment.customerPhone ?? (client.kind !== 'none' ? (client.phone ?? null) : null),");
    expect(flow).not.toContain("(client.kind === 'existing' ? client.phone : null),");
    expect(done).toContain('const res = await api.assignClientToSale(appointmentId, { phone: typed });');
    // No shop, kitchen or salon switch on that screen: one path for every walk-in sale.
    expect(done).not.toMatch(/useAreas|billGoesByNumber|guestOptional/);
  });
});

describe('344px', () => {
  it('adds nothing to the screen: no new element, no new words, no new style', () => {
    expect(flow).not.toMatch(/walkInSale \? \(|walkInSale && </);
    expect(css).not.toMatch(/walk-in-sale|walkin-sale/);
  });
});
