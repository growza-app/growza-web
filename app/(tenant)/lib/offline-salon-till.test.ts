import { readFileSync } from 'node:fs';
import { carryLeftHref } from './pay-token';
import { whileStillAt } from './branch-answer';
import { carriedLines, carryToTill, dropCarry, takeCarry, TILL_CARRY_KEY } from './till-carry';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';
import type { Messages } from '../../../i18n/messages';
import { inVerticalWords } from '../../../i18n/vertical-words';
import { tillFor } from '../../(offline)/till-offline/shell-state';
import { flagWords } from '../reports/needs-checking/flag-words';
import type { KeptBill, KeptService, NewBill } from './offline-bill-check';
import { problemOf, toSend } from './offline-bill-check';
import { aBill } from './test-support/offline-device';
import { contentHash } from './till-people';

/** Jira GRW-805 — a salon bills a walk-in's services with no internet: what the till keeps, sends and says. */
const haircut = (more: Partial<KeptService> = {}): KeptService => ({ serviceId: 'haircut', name: 'Haircut', minutes: 45, listMinor: 50_000, paidMinor: 50_000, ...more });
const cash = (amountMinor: number) => ({ mode: 'cash' as const, amountMinor });
const visit = (more: Partial<NewBill> = {}) => aBill('v', { lines: [], services: [haircut()], totalMinor: 50_000, payments: [cash(50_000)], ...more });

describe('Validations — which salon bill may be kept', () => {
  it('AC-1 — one haircut, paid in cash', () => expect(problemOf(visit())).toBeNull());
  it('AC-4 — haircut, colour and a shampoo bottle on one bill', () => {
    const shampoo = { productId: 'shampoo', name: 'Shampoo', qty: 1, listMinor: 45_000, paidMinor: 45_000 };
    expect(problemOf(visit({ services: [haircut(), haircut({ serviceId: 'colour', name: 'Global colour', minutes: 90, listMinor: 250_000, paidMinor: 250_000 })], lines: [shampoo], totalMinor: 345_000, payments: [cash(345_000)] }))).toBeNull();
  });
  it('a discount is spread across the services (the paid prices are the total)', () => expect(problemOf(visit({ services: [haircut({ paidMinor: 45_000 })], totalMinor: 45_000, payments: [cash(45_000)] }))).toBeNull());
  const bad: Array<[string, Partial<NewBill>, string]> = [
    ['no service and no product', { services: [], totalMinor: 0, payments: [cash(0)] }, 'lines'],
    ['a service of 0 minutes', { services: [haircut({ minutes: 0 })] }, 'lines'],
    ['a service with no id', { services: [haircut({ serviceId: '' })] }, 'lines'],
    ['21 services', { services: Array.from({ length: 21 }, () => haircut({ paidMinor: 100, listMinor: 100 })), totalMinor: 2_100, payments: [cash(2_100)] }, 'lines'],
    ['the services are not the total', { totalMinor: 40_000, payments: [cash(40_000)] }, 'total'],
    ['GST added on top', { gst: { onTop: true, taxMinor: 9_000, quoted: true }, totalMinor: 59_000, payments: [cash(59_000)] }, 'total'],
    ['the payments are not the total', { payments: [cash(40_000)] }, 'paid'],
    ['half a paisa', { services: [haircut({ paidMinor: 10.5 })] }, 'amount'],
  ];
  it.each(bad)('not when %s', (_name, more, why) => expect(problemOf(visit(more))).toBe(why));
});

describe('FR-2 — what is sent for a kept salon bill', () => {
  const kept = (services?: KeptService[]): KeptBill => {
    const { id: _id, bodyFor, ...what } = visit(services ? { services } : {});
    return { v: 1, app: 'dev', ...what, ...(services ? {} : { services: undefined }), tokenNo: 3, body: bodyFor(3) } as KeptBill;
  };
  it('each service with the copy’s price and minutes, in the order it was rung up (BR-1)', () => {
    const sent = toSend(kept([haircut(), haircut({ serviceId: 'shampoo-wash', name: '  ', minutes: 15, listMinor: 20_000 })]));
    expect(sent.offline?.bill?.services).toEqual([{ name: 'Haircut', listMinor: 50_000, minutes: 45 }, { name: 'Service', listMinor: 20_000, minutes: 15 }]);
  });
  it('a shop’s bill sends no services, as before', () => expect(toSend(kept()).offline?.bill).not.toHaveProperty('services'));
  it('public/sw.js sends the same as the page', () => {
    const sw = readFileSync(resolve(__dirname, '../../../public/sw.js'), 'utf8');
    expect(sw).toContain("...(sold ? { services: sold } : {})");
    expect(sw).toContain("services.map((x) => ({ name: x.name?.trim().slice(0, 300) || 'Service', listMinor: x.listMinor, minutes: x.minutes }))");
  });
});

describe('the signature covers the services and the stylist, as the API reads it', () => {
  const base = { customerId: null, customer: 'h', paymentMode: 'cash', payments: null, products: [] };
  it('a shop’s text is unchanged; another stylist or price is another text', async () => {
    const shop = await contentHash(base);
    const riya = await contentHash({ ...base, services: [{ serviceId: 'HAIRCUT', paidAmountMinor: 50_000 }], schedulableId: 'RIYA' });
    expect(await contentHash({ ...base, services: [] })).toBe(shop);
    expect(riya).not.toBe(shop);
    expect(await contentHash({ ...base, services: [{ serviceId: 'haircut', paidAmountMinor: 50_000 }], schedulableId: 'riya' })).toBe(riya);
    expect(await contentHash({ ...base, services: [{ serviceId: 'haircut', paidAmountMinor: 50_000 }], schedulableId: 'kabir' })).not.toBe(riya);
    expect(await contentHash({ ...base, services: [{ serviceId: 'haircut', paidAmountMinor: 40_000 }], schedulableId: 'riya' })).not.toBe(riya);
  });
});

describe('Needs checking — what a visit kept offline says', () => {
  const say = { money: (m: number) => `₹${(m / 100).toFixed(2)}`, when: (iso: string) => iso.slice(11, 16) };
  it.each([
    [{ code: 'staff_off', detail: { why: 'off', name: 'Sana' } }, { key: 'staff_off', values: { name: 'Sana' } }],
    [{ code: 'staff_off', detail: { why: 'other_branch', name: 'Sana' } }, { key: 'staff_other_branch', values: { name: 'Sana' } }],
    [{ code: 'staff_off', detail: { why: 'unknown' } }, { key: 'staff_unknown' }],
    [{ code: 'closed_day', detail: { day: '2027-01-01T09:30:00.000Z' } }, { key: 'closed_day' }],
    [{ code: 'booking_same_time', detail: { bookingId: 'b', startAt: '2027-01-01T09:00:00.000Z' } }, { key: 'booking_same_time', values: { at: '09:00' } }],
    [{ code: 'offer_ended', detail: { packages: 1 } }, { key: 'package_ended' }],
    [{ code: 'item_removed', detail: { items: [{ serviceId: 's', name: 'Hair spa', qty: 1, why: 'service_removed' }] } }, { key: 'item_service_removed', names: ['Hair spa'] }],
    // Review CR1 — deleted outright since, saved from the till's line.
    [{ code: 'item_removed', detail: { items: [{ serviceId: 's', name: 'Threading', qty: 1, why: 'service_removed', deleted: true }] } }, { key: 'item_service_deleted', names: ['Threading'] }],
    // Review S2 — not at this branch when it was sold: saved with nobody.
    [{ code: 'staff_off', detail: { why: 'not_here', name: 'Sana' } }, { key: 'staff_not_here', values: { name: 'Sana' } }],
  ])('%j', (flag, words) => expect(flagWords(flag, say)).toMatchObject(words));
  it('each has words in both languages', () => {
    for (const key of ['item_service_removed', 'item_service_deleted', 'package_ended', 'staff_off', 'staff_other_branch', 'staff_not_here', 'staff_unknown', 'closed_day', 'booking_same_time']) {
      expect((en.needsChecking.flag as Record<string, string>)[key], key).toBeTruthy();
      expect((hi.needsChecking.flag as Record<string, string>)[key], key).toBeTruthy();
    }
  });
});

describe('UI — the words of the story', () => {
  it('no name; no services on this device; the diary', () => {
    // AC-7 — "client" and "services" are the business's own nouns: a dental clinic reads "patient" and "treatments" (i18n/vertical-words).
    expect(en.payFlow.offline.nameMissing).toBe('Add the client’s name to finish this bill.');
    const dental = inVerticalWords(en as Messages, { customer: 'Patient', customers: 'Patients', service: 'Treatment', services: 'Treatments' }) as typeof en;
    expect(dental.payFlow.offline.nameMissing).toBe('Add the patient’s name to finish this bill.');
    expect(dental.payFlow.offline.servicesMissing).toBe('Open the till once with the internet on to load your treatments.');
    expect(hi.payFlow.offline.nameMissing).toBe('बिल पूरा करने के लिए मेहमान का नाम लिखें।');
    expect(en.payFlow.offline.servicesMissing).toBe('Open the till once with the internet on to load your services.');
    expect(en.payFlow.offline.diaryChanged).toBe('Diary may have changed');
    expect(hi.payFlow.offline.diaryChanged).toBeTruthy();
  });
});

describe('the till with no internet opens at Record payment', () => {
  const session = (role: string) => ({ session: { role, reportTabs: undefined, areas: undefined } }) as unknown as Parameters<typeof tillFor>[0];
  it('a salon’s desk asked for Record payment gets it; a shop’s icon opens as before', () => {
    expect(tillFor(session('receptionist'), '/appointments/new')).toBe('/appointments/new');
    expect(tillFor(session('stylist'), '/appointments/new')).not.toBe('/appointments/new');
    expect(tillFor(session('receptionist'), '/')).toBe('/pos');
  });
  it('Jira GRW-806 — and today’s bookings, for whoever takes a visit’s money', () => {
    expect(tillFor(session('receptionist'), '/appointments')).toBe('/appointments');
    expect(tillFor(session('stylist'), '/appointments')).not.toBe('/appointments');
  });
  it('and the service worker serves the till there', () => {
    const sw = readFileSync(resolve(__dirname, '../../../public/sw.js'), 'utf8');
    expect(sw).toContain("const OPENS_TILL = ['/', '/pos', '/orders/new', '/products/sell', '/appointments/new', '/appointments'];");
  });
});

describe('PayFlow — a salon’s walk-in kept offline', () => {
  const src = readFileSync(resolve(__dirname, '../appointments/new/PayFlow.tsx'), 'utf8');
  it('is kept with its services, paid in full, at the till’s branch; not a booking or a token', () => {
    expect(src).toContain('const walkInTill = !productsOnly && !visit && !token;');
    expect(src).toContain('(legs.length === 0 || walkInTill) && redeemPoints === 0 ? location : null;');
  });
  it('FR-8 — a name is needed; a phone is not', () => {
    expect(src).toContain("if (legs.length > 0 && !(client.kind !== 'none' && client.name?.trim())) throw new BillNotKept('nameMissing');");
  });
  it('FR-2 — with the stylist, or nobody', () => {
    expect(src).toContain("const doneBy = legs.length > 0 && stylistId ? { schedulableId: stylistId } : { noStylist: true as const };");
  });
  it('UI — nobody is shown free or busy with no internet', () => {
    expect(src).toContain("{diaryUnknown ? <p className=\"pf-diary-note\">{t('offline.diaryChanged')}</p> : null}");
  });
});

describe('FR-4 — the diary marks a visit taken offline', () => {
  const sheet = readFileSync(resolve(__dirname, '../components/BookingSheet.tsx'), 'utf8');
  const summary = readFileSync(resolve(__dirname, '../components/BookingSummary.tsx'), 'utf8');
  it('"Walk-in, taken offline", with its till’s token, in both languages', () => {
    expect(sheet).toContain("{appointment.takenOfflineAt ? (");
    expect(sheet).toContain("{appointment.offlineToken ? ` · ${appointment.offlineToken}` : ''}");
    // A finished visit opens as its summary: it says it there.
    expect(summary).toContain("{tc('sheet.takenOffline')}");
    expect(en.chrome.sheet.takenOffline).toBe('Walk-in, taken offline');
    expect(hi.chrome.sheet.takenOffline).toBeTruthy();
  });
});

describe('review of GRW-805 — PayFlow', () => {
  const src = readFileSync(resolve(__dirname, '../appointments/new/PayFlow.tsx'), 'utf8');
  it('CR6 — the offline "far more than usual" question counts the services, as online', () => {
    expect(src).toContain('const paidHere = productLines.reduce((n, p) => n + p.paidMinor, 0) + legs.reduce((n, l) => n + l.paidAmountMinor, 0);');
    expect(src).toContain('if (!largeConfirmed && paidHere > largeAmountCeiling(worth))');
  });
  it('CR7 — staff that arrived never stops the copy’s services standing in for ones that did not', () => {
    // Only the services' answer marks the services arrived; the staff's answer marks the staff.
    expect(src.match(/servicesArrived = true/g)).toHaveLength(1);
    expect(src).toMatch(/\.services\(location \?\? undefined\)\s*\.then\(\(rows\) => \{\s*servicesArrived = true;/);
    expect(src).toMatch(/\.providers\(\{ location \}\)\s*\.then\(\(rows\) => \{\s*if \(gone\) return;\s*staffArrived = true;/);
    expect(src).toContain('if (!servicesArrived) {');
    expect(src).toContain('if (!copyTill || gone || staffArrived) return;');
  });
  it('round 2 R2 — services that arrived never stop the copy’s staff standing in for staff that did not', () => {
    // The staff's own failure reads the copy for its staff alone, whatever the services and products requests did.
    expect(src).toMatch(/\.providers\(\{ location \}\)[\s\S]*?\.catch\(async \(e: unknown\) => \{[\s\S]*?copyTill && neverArrived\(e\) && location \? await copyForTill\(location\) : null;\s*if \(copy\) return staffFromCopy\(copy\);/);
    // The staff part is its own, and the services part uses it.
    expect(src).toContain('const staffFromCopy = (copy');
    expect(src.match(/staffFromCopy\(copy\)/g)).toHaveLength(2);
  });
  it('CR2 — a bill with services and an offer or GST on top is refused before the money is taken, in words that say why', () => {
    expect(src).toContain("if (legs.length > 0 && (totalMinor !== afterOffersMinor || billOffers.taxMinor !== 0)) throw new BillNotKept('visitOffers');");
    // Before the bill is kept, and after the name is asked for.
    expect(src.indexOf("throw new BillNotKept('visitOffers')")).toBeLessThan(src.indexOf('const kept = await keep({'));
    expect(en.payFlow.offline.visitOffers).toMatch(/Connect to the internet/);
    expect(hi.payFlow.offline.visitOffers).toMatch(/इंटरनेट/);
    // And online or offline alike, a bill with a service has no offers worked out on it: they are for a bill of products only.
    expect(src).toContain('const offersHere = Boolean(productsOnly && ');
  });
});

describe('review round 4 of GRW-805', () => {
  const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');
  const pay = read('../appointments/new/PayFlow.tsx');
  const menu = read('../components/ServiceSheet.tsx');
  const form = read('../components/NewVisitSheet.tsx');
  const client = read('../appointments/new/NewBookingClient.tsx');
  const list = read('../appointments/BookingsList.tsx');
  const display = read('./appointment-display.ts');
  const sheet = read('../components/BookingSheet.tsx');
  const summary = read('../components/BookingSummary.tsx');
  const payCss = read('../styles/73-pay-flow.css');
  const formCss = read('../styles/72-walk-in-sheet.css');
  it('Q1 — a salon’s phone till has a Products row that opens the menu on the products, and the services’ search finds products too', () => {
    expect(pay).toContain("{!productsOnly && services && products.length > 0 ? (");
    expect(pay).toMatch(/setMenuKind\('products'\);\s*setMenuOpen\(true\);/);
    expect(pay).toContain("initialKind={productsOnly ? 'products' : menuKind}");
    // Products next to All, not after every kind of service.
    expect(menu).toContain("{['', ...(shelf.length > 0 || initialKind === 'products' ? [PRODUCTS] : []), ...kinds, ...(offers.length > 0 ? [PACKAGES] : [])]");
    expect(menu).toContain('shown.length === 0 && productsToo.length === 0 ? (');
    expect(en.payFlow.searchNoun).toBe('Search {noun}');
    expect(hi.payFlow.searchNoun).toBeTruthy();
  });
  it('Q1 — the one-page form says where products go, and that address is the till between 861 and 1100px too', () => {
    expect(form).toContain("href={`/appointments/new?purpose=payment&tab=products");
    // Round 6 (F1) — while services are on the bill too, until the form's visit is saved.
    expect(form).toContain('{forPayment && onPage && sellsProducts && !linesLocked && !busy && !mayBeSaved ? (');
    expect(client).toContain("if (quick && layout === 'desk' && !wide && initialTab === 'products') {");
    expect(en.payFlow.productsRoute).toBe('Add {noun} to this bill');
    expect(hi.payFlow.productsRoute).not.toMatch(/till|टिल/i);
    expect(formCss).toMatch(/\.wi-products-route a \{[^}]*min-height: 2\.75rem;/);
  });
  it('Q3 — an overlapping visit says so on the list, the timeline, its sheet and its summary', () => {
    expect(display).toContain('...(sorted.some((a) => a.overlapsAnother) ? { overlaps: true } : {}),');
    expect(list.match(/\{b\.overlaps \? <div className="bk-card-also bk-overlaps">\{tsh\('overlapsAnother'\)\}<\/div> : null\}/g)).toHaveLength(2);
    expect(sheet).toContain("{appointment.overlapsAnother ? <div className=\"sheet-sub bk-card-also bk-overlaps\">{tsh('overlapsAnother')}</div> : null}");
    expect(summary).toContain("booking.appointments.some((a) => a.overlapsAnother) ?");
    expect(en.chrome.sheet.overlapsAnother).toBe('Overlaps another visit');
    expect(hi.chrome.sheet.overlapsAnother).toBeTruthy();
  });
  it('Q9 — the Simple/Full switch and the one-page menu’s ‹ › are drawn at 44px', () => {
    expect(payCss).toMatch(/\.pf-mode \{[^}]*min-height: 2\.75rem;/);
    expect(formCss).toMatch(/\.wi-service-pager \.pagination-btn \{[^}]*min-width: 2\.75rem;[^}]*height: 2\.75rem;/);
    expect(form).toContain('<div className="wi-service-pager">');
  });
});

describe('review round 6 of GRW-805', () => {
  const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');
  const pay = read('../appointments/new/PayFlow.tsx');
  const form = read('../components/NewVisitSheet.tsx');
  const menu = read('../components/ServiceSheet.tsx');
  const payCss = read('../styles/73-pay-flow.css');
  it('F1 — the form’s lines go to the till as the till’s: amounts typed, packages at their amount, list prices as none', () => {
    const picked = [
      { serviceId: 'cut', name: 'Haircut', priceMinor: '50000', paidRupees: '500' },
      { serviceId: 'colour', name: 'Colour', priceMinor: '250000', paidRupees: '2200' },
    ];
    expect(carriedLines(picked, [], null)).toEqual([{ serviceId: 'cut', name: 'Haircut' }, { serviceId: 'colour', name: 'Colour', paidMinor: 220_000 }]);
    const pkg = { id: 'o1', key: 'o1#1', title: 'Cut + Colour', priceMinor: '270000', typed: '2600' };
    expect(
      carriedLines(picked, [{ serviceId: 'beard', name: 'Beard', priceMinor: '20000', paidRupees: '200' }, { serviceId: 'cut', name: 'Haircut', priceMinor: '50000', pkg }, { serviceId: 'colour', name: 'Colour', priceMinor: '250000', pkg }], {
        id: 'o1',
        title: 'Cut + Colour',
        priceMinor: '270000',
        typed: '',
      }),
    ).toEqual([
      { serviceId: 'cut', name: 'Haircut', pkg: { id: 'o1', n: 0, title: 'Cut + Colour', priceMinor: 270_000 } },
      { serviceId: 'colour', name: 'Colour', pkg: { id: 'o1', n: 0, title: 'Cut + Colour', priceMinor: 270_000 } },
      { serviceId: 'beard', name: 'Beard' },
      { serviceId: 'cut', name: 'Haircut', pkg: { id: 'o1', n: 1, title: 'Cut + Colour', priceMinor: 260_000 } },
      { serviceId: 'colour', name: 'Colour', pkg: { id: 'o1', n: 1, title: 'Cut + Colour', priceMinor: 260_000 } },
    ]);
  });
  it('F1 — the form hands its bill over as the link is followed, and the till takes it after a branch move has emptied the bill', () => {
    expect(form).toContain('onClick={carryNow}');
    expect(form).toContain('stylist: noStylist ? null : schedulableId,');
    const take = 'const got = takeCarry({ tenantId: session.tenantId, userId: session.userId, branch: location });';
    expect(pay.indexOf(take)).toBeGreaterThan(0);
    // Round 8 — after the effect that empties the bill for another branch, or the move to the form's branch would empty it again.
    expect(pay.indexOf(take)).toBeGreaterThan(pay.indexOf('const branchWas = useRef(location);'));
    // F3 — under the menu's pager, so nothing above it moves when it comes in.
    expect(form.indexOf('onClick={carryNow}')).toBeGreaterThan(form.indexOf('<div className="wi-service-pager">'));
  });
  it('F2 — each half of the full form’s switch is 44px wide; words — the sheet says products with the Products chip on', () => {
    expect(payCss).toMatch(/\.sheet-head \.pf-modes \{[^}]*--pf-modes-w: calc\(2 \* 2\.75rem \+ 6px\);/);
    expect(menu).toContain("const sheetTitle = productsOnly || productMode ? t(counted ? 'desk.products' : 'desk.menu')");
    expect(menu).toContain('const searchLabel = productsOnly || productMode');
  });
});

describe('GRW-805 round 7 — the bill handed from the one-page form to the till', () => {
  const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');
  const pay = read('../appointments/new/PayFlow.tsx');
  const form = read('../components/NewVisitSheet.tsx');
  const signOut = read('./sign-out.ts');
  const slimRail = read('../styles/99-zz-slim-rail.css');
  const payCss = read('../styles/73-pay-flow.css');
  const en = JSON.parse(read('../../../messages/en.json'));
  const hi = JSON.parse(read('../../../messages/hi.json'));
  const withStore = (run: (store: Map<string, string>) => void) => {
    const store = new Map<string, string>();
    const was = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = { sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) } };
    try {
      run(store);
    } finally {
      (globalThis as { window?: unknown }).window = was;
    }
  };
  const bill = { branch: 'b1', lines: [{ serviceId: 'cut', name: 'Haircut' }], stylist: 'riya', client: { kind: 'named' as const, name: 'Leela Menon', phone: '+919812345678' } };
  const asha = { tenantId: 't1', userId: 'asha' };

  it('C1 — the link is not there while a save is on its way, nor once anything the form sent may be saved; the form’s key does not go', () => {
    expect(form).toContain('const mayBeSaved = savedVisit !== null || payLost.current !== null || sentBefore.current !== null;');
    expect(form).toContain('{forPayment && onPage && sellsProducts && !linesLocked && !busy && !mayBeSaved ? (');
    const carryNow = form.slice(form.indexOf('const carryNow = () => {'), form.indexOf('const pageClient = ()'));
    expect(carryNow).not.toContain('attemptKey');
    // A send of the form's own drops a bill handed over before (then Back).
    const submit = form.slice(form.indexOf('const submit = async (client: PickedClient) => {'), form.indexOf("setStage({ step: 'saving', client });\n    try {\n      if (later)"));
    expect(submit).toContain('dropCarry();');
  });

  it('C2 — an offer with no amount is no package: its services go at their own amounts', () => {
    const picked = [{ serviceId: 'cut', name: 'Haircut', priceMinor: '50000', paidRupees: '500' }];
    expect(carriedLines(picked, [], { id: 'o1', title: 'Cut + Colour', priceMinor: null, typed: '' })).toEqual([{ serviceId: 'cut', name: 'Haircut' }]);
    expect(form).toContain('carriedLines(picked, extras, comboActive && offerId ?');
  });

  it('C3 — a carried service this menu does not have is said, in English and Hindi; a package that lost one goes at each one’s own price', () => {
    expect(pay).toContain("t('carry.leftOff', { names: names.join(', ') })");
    expect(pay).toContain("t('carry.ownPrices', { title })");
    expect(pay.match(/className="pf-error pf-left-off"/g)).toHaveLength(2);
    expect(pay.match(/\{carryNote \? \(/g)).toHaveLength(2);
    expect(pay).toContain('if (c.pkg) return [toLine(s)];');
    for (const m of [en, hi]) {
      expect(m.payFlow.carry.leftOff).toContain('{names}');
      expect(m.payFlow.carry.ownPrices).toContain('{title}');
    }
    expect(hi.payFlow.carry.leftOff).not.toMatch(/till/i);
  });

  it('C4 — kept until the bill is sent or cleared: a reload takes it again; a dropped one is gone', () => {
    withStore(() => {
      carryToTill(bill, asha);
      expect(takeCarry({ ...asha, branch: 'b1' })).toMatchObject({ carry: bill });
      expect(takeCarry({ ...asha, branch: 'b1' })).toMatchObject({ carry: bill });
      dropCarry();
      expect(takeCarry({ ...asha, branch: 'b1' })).toBeNull();
    });
    // Once per open, only by the link's address, and dropped once the bill is sent (saving) or has no lines.
    expect(form).toContain('/appointments/new?purpose=payment&tab=products&carry=1');
    expect(pay).toContain("if (carried.current !== 'no' || !carryAsked || initialTab !== 'products' || !services || !location || !session || !branch.ready) return;");
    expect(pay).toContain('if (saving !== null || lines.length === 0) {');
  });

  it('S1 — only the same tenant, person and branch take it (null only at null); another’s is forgotten; sign-out forgets it', () => {
    withStore((store) => {
      carryToTill(bill, asha);
      expect(takeCarry({ tenantId: 't1', userId: 'bina', branch: 'b1' })).toBeNull();
      expect(store.has(TILL_CARRY_KEY)).toBe(false);
      carryToTill(bill, asha);
      expect(takeCarry({ tenantId: 't2', userId: 'asha', branch: 'b1' })).toBeNull();
      carryToTill(bill, asha);
      expect(takeCarry({ ...asha, branch: null })).toEqual({ elsewhere: 'b1' });
      expect(store.has(TILL_CARRY_KEY)).toBe(false);
      carryToTill({ ...bill, branch: null }, asha);
      expect(takeCarry({ ...asha, branch: 'b1' })).toEqual({ elsewhere: null });
      carryToTill({ ...bill, branch: null }, asha);
      expect(takeCarry({ ...asha, branch: null })).toMatchObject({ carry: { branch: null } });
      carryToTill(bill, asha);
      expect(takeCarry({ ...asha, branch: 'b2' })).toEqual({ elsewhere: 'b1' });
      carryToTill(bill, { tenantId: 't1', userId: null });
      expect(store.has(TILL_CARRY_KEY)).toBe(false);
      carryToTill(bill, asha);
      store.set(TILL_CARRY_KEY, JSON.stringify({ ...JSON.parse(store.get(TILL_CARRY_KEY)!), at: Date.now() - 11 * 60_000 }));
      expect(takeCarry({ ...asha, branch: 'b1' })).toBeNull();
    });
    expect(TILL_CARRY_KEY).toBe('growza.till.carry');
    expect(signOut).toContain("const KEPT_IN_THIS_TAB = ['wa-booking:', 'growza.heldBills.', 'growza.toBuyUnsaved.', 'growza.till.carry'];");
  });

  it('N1 — at 861px and up the till’s total bar starts right of the rail; F2b — the head’s gaps, not the 44px halves, give the title room', () => {
    expect(slimRail).toMatch(/\.shell:has\(> \.sidebar\) \.pf:not\(\.pf-wide\) \.pf-tray \{\s*left: calc\(var\(--rail-w\) \+ 0\.75rem\);/);
    expect(payCss).toMatch(/\.sheet-head:has\(> \.pf-modes\) \{\s*column-gap: var\(--sp-2\);/);
    expect(payCss).toMatch(/--pf-modes-w: calc\(2 \* 2\.75rem \+ 6px\);/);
  });

  it('W — the products search counts in the plural: “1 product”, “2 products”', () => {
    expect(en.payFlow.desk.searchProducts).toBe('Search {count, plural, one {# product} other {# products}} or scan barcode');
    expect(hi.payFlow.desk.searchProducts).toMatch(/^\{count, plural, one \{# सामान\} other \{# सामान\}\}/);
  });
});

describe('GRW-805 round 8 — the form’s branch, and a carry with nothing for this menu', () => {
  const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');
  const pay = read('../appointments/new/PayFlow.tsx');
  const form = read('../components/NewVisitSheet.tsx');
  const client = read('../appointments/new/NewBookingClient.tsx');
  const en = JSON.parse(read('../../../messages/en.json'));
  const hi = JSON.parse(read('../../../messages/hi.json'));

  it('1 — the link names the form’s branch, the till opens there before it takes the bill, and another branch’s is said, not dropped silently', () => {
    expect(form).toContain("${listBranch ? `&location=${encodeURIComponent(listBranch)}` : ''}");
    expect(client).toContain("const carryAt = carry ? searchParams.get('location') : null;");
    expect(client.match(/carry=\{carry\} carryAt=\{carryAt\}/g)).toHaveLength(3);
    expect(pay).toContain('?? carryBranch ?? branch.choice ?? branch.one ??');
    expect(pay).toContain("setCarryNote(name ? t('carry.elsewhere', { branch: name }) : t('carry.elsewhereUnnamed'));");
    for (const m of [en, hi]) {
      expect(m.payFlow.carry.elsewhere).toContain('{branch}');
      expect(m.payFlow.carry.elsewhereUnnamed).not.toContain('{');
    }
    expect(hi.payFlow.carry.elsewhere).not.toMatch(/till/i);
  });

  it('QA — a session with no person (the dev session): the bill cannot go, so the link says products go on a new bill', () => {
    expect(form).toContain('const canCarry = Boolean(session?.tenantId && session?.userId);');
    const route = form.slice(form.indexOf('{canCarry ? ('), form.indexOf("tPay('productsRouteNew'"));
    expect(route).toContain('onClick={carryNow}');
    expect(route.split(') : (')[1]).not.toContain('carry=1');
    expect(en.payFlow.productsRouteNew).toBe('Sell {noun} on a new bill');
    expect(hi.payFlow.productsRouteNew).toBe('नए बिल पर {noun} बेचें');
  });

  it('2 — nothing on the carry is on this menu: said, and forgotten, so the next open does not take it again', () => {
    expect(pay).toContain('if (carry.lines.length > 0 && taken.length === 0) dropCarry();');
    // The words are set before it is forgotten.
    expect(pay.indexOf("setCarryNote([t('carry.leftOff'")).toBeLessThan(pay.indexOf('if (carry.lines.length > 0 && taken.length === 0) dropCarry();'));
  });
});

describe('GRW-805 round 9 — the form’s branch is this page’s, and its bill is read against that branch’s menu', () => {
  const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');
  const pay = read('../appointments/new/PayFlow.tsx');
  const client = read('../appointments/new/NewBookingClient.tsx');

  it('1 — every list of services on screen says whose branch it is, and the carry waits for the till’s own', () => {
    expect(pay).not.toMatch(/\bsetServices\(/);
    expect(pay.match(/setServicesFor\(location, /g)?.length).toBe(5);
    const effect = pay.slice(pay.indexOf("if (carried.current !== 'no' || !carryAsked"), pay.indexOf('const got = takeCarry('));
    expect(effect).toContain('if (servicesAt !== location) return;');
    expect(pay).toContain('}, [services, servicesAt, location, session, branch.ready]);');
  });

  it('2 — the till is at the form’s branch for this page only: the header’s remembered branch is not set, and the page names it', () => {
    expect(pay).not.toContain('branch.setBranch(carryAt)');
    expect(pay).toContain("const carryBranch = carryAsked && carryAt && session?.branches?.some((b) => b.id === carryAt) ? carryAt : null;");
    expect(pay.match(/\{token \|\| carryBranch \? \(/g)).toHaveLength(2);
    expect(client).toContain('?? carryBranch ?? branch.choice ?? branch.one ?? null');
  });
});

describe('GRW-805 round 10 — Next customer after the form’s bill is billed at the header’s branch', () => {
  const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');
  const pay = read('../appointments/new/PayFlow.tsx');
  const client = read('../appointments/new/NewBookingClient.tsx');
  it('drops the hand-over and the form’s branch, and keeps the screen', () => {
    expect(carryLeftHref('?purpose=payment&tab=products&carry=1&location=b2')).toBe('/appointments/new?purpose=payment&tab=products');
    expect(carryLeftHref('purpose=payment&tab=products')).toBe('/appointments/new?purpose=payment&tab=products');
    expect(pay).toContain('else if (carryAsked) router.replace(carryLeftHref(window.location.search));');
    expect(client).toContain('else if (carry) router.replace(carryLeftHref(searchParams.toString()));');
  });
});

describe('GRW-805 round 11 — a shelf asked for one branch is not put on another', () => {
  const pay = readFileSync(resolve(__dirname, '../appointments/new/PayFlow.tsx'), 'utf8');
  it('an answer for the branch left is dropped; one for the branch still on screen is put', () => {
    let at: string | null = 'indiranagar';
    const shown: string[][] = [];
    const put = (v: string[]) => void shown.push(v);
    const asked = whileStillAt<string[]>('indiranagar', () => at, put);
    at = 'mg-road';
    asked(['Hair Oil 100 ml']);
    expect(shown).toEqual([]);
    whileStillAt<string[]>('mg-road', () => at, put)(['Shampoo Bottle 250 ml']);
    expect(shown).toEqual([['Shampoo Bottle 250 ml']]);
  });
  it('every shelf the till reads again outside its loading effects goes through it', () => {
    expect(pay).not.toContain('.then(setProducts)');
    expect(pay.match(/void api\.products\(location\)\.then\(productsFor\(location\)\)/g)).toHaveLength(3);
    expect(pay).toContain('const productsFor = (at: string | null) => whileStillAt<Product[]>(at, () => locationNow.current, setProducts);');
  });
});

