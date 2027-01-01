import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { keepForBooking, SAME_VISIT_KEY, takeForBooking } from './same-visit-carry';
import type { BillLine } from '../appointments/new/BillCard';

/** Jira GRW-806 round 7 — the code review (R7-3, R7-4, E2, E4), blind QA re-test 3 (QR-1 to QR-3) and owner decision D3. */
const here = dirname(fileURLToPath(import.meta.url));
const code = (rel: string) => readFileSync(resolve(here, rel), 'utf8');
const messages = (lang: 'en' | 'hi') => JSON.parse(code(`../../../messages/${lang}.json`)) as Record<string, Record<string, unknown>>;
const haircut: BillLine = { serviceId: 's-cut', name: 'Haircut', priceMinor: 30_000 };
const shampoo: BillLine = { serviceId: '', name: 'Shampoo', priceMinor: 20_000, product: { id: 'p1' } };

describe('QR-1 — "Yes, same visit" never drops the walk-in bill', () => {
  const store = new Map<string, string>();
  let blocked = false;
  beforeEach(() => {
    store.clear();
    blocked = false;
    const guard = <T,>(f: () => T) => {
      if (blocked) throw new Error('SecurityError');
      return f();
    };
    (globalThis as { window?: unknown }).window = {
      sessionStorage: {
        getItem: (k: string) => guard(() => store.get(k) ?? null),
        setItem: (k: string, v: string) => guard(() => void store.set(k, v)),
        removeItem: (k: string) => guard(() => void store.delete(k)),
      },
    };
  });
  afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
  });

  it('a session with no user id (a dev or support sign-in) carries the service and the product to the booking', () => {
    const nobody = { tenantId: 't1', userId: null };
    expect(keepForBooking('B1', [haircut, shampoo], nobody)).toBe(true);
    expect(store.has(SAME_VISIT_KEY)).toBe(true);
    expect(takeForBooking(['b1'], nobody)).toEqual([haircut, shampoo]);
    // Taken once; another tenant's, or a named person's, is not this one.
    expect(takeForBooking(['b1'], nobody)).toBeNull();
    keepForBooking('B1', [haircut], nobody);
    expect(takeForBooking(['b1'], { tenantId: 't2', userId: null })).toBeNull();
    keepForBooking('B1', [haircut], nobody);
    expect(takeForBooking(['b1'], { tenantId: 't1', userId: 'u1' })).toBeNull();
  });

  it('storage blocked: the lines go in memory through the same navigation', () => {
    blocked = true;
    expect(keepForBooking('B1', [haircut, shampoo], { tenantId: 't1', userId: 'u1' })).toBe(true);
    expect(takeForBooking(['B1'], { tenantId: 't1', userId: 'u1' })).toEqual([haircut, shampoo]);
  });

  it('nowhere to keep them (no tenant): told, and the walk-in bill stays open with a plain message', () => {
    expect(keepForBooking('B1', [haircut], { tenantId: null, userId: null })).toBe(false);
    expect(keepForBooking('B1', [], { tenantId: null, userId: null })).toBe(true);
    const flow = code('../appointments/new/PayFlow.tsx');
    expect(flow).toMatch(/if \(!keepForBooking\(booked\.id, lines, [^)]*\)\) \{\s*setSameStuck\(true\);\s*return;\s*\}\s*router\.push/);
    expect(code('../components/NewVisitSheet.tsx')).toMatch(/if \(!keepForBooking\(booked\.id, formLines, [^)]*\)\) \{\s*setSameStuck\(true\);\s*return;\s*\}\s*router\.push/);
    // Sent with lines and none arrived: the booking bill says so, never a bare bill in silence.
    expect(flow).toMatch(/if \(!walkIn\) \{\s*if \(sent\) setSameLost\(true\);/);
    for (const lang of ['en', 'hi'] as const) {
      const tb = messages(lang).tillBookings as Record<string, string>;
      expect(tb.sameLost).toBeTruthy();
      expect(tb.sameStuck).toBeTruthy();
    }
  });
});

describe('QR-2, QR-3 — the question after one "No"', () => {
  it('no empty box under the question, and the note says it plainly (en + hi)', () => {
    const dialog = code('../components/SameVisitDialog.tsx');
    expect(dialog).toMatch(/<p className=\{armed \? 'confirm-detail' : 'sr-only'\} role="status">/);
    expect((messages('en').tillBookings as Record<string, string>).sameNoAgainSaid).toBe('Pressed once. Press again to save this as a second visit.');
    expect((messages('hi').tillBookings as Record<string, string>).sameNoAgainSaid).not.toMatch(/“/);
  });
});

describe('R7-3 — the one-page form asks per bill and per guest, from a list read again', () => {
  it('"No" is for that guest on this bill, and the list is keyed by bill and guest and read again while open', () => {
    const sheet = code('../components/NewVisitSheet.tsx');
    expect(sheet).toMatch(/notSameVisit\.current = `\$\{attemptKey\}\|\$\{guestKey\(client\)\}`;/);
    expect(sheet).toMatch(/notSameVisit\.current === `\$\{attemptKey\}\|\$\{guestKey\(client\)\}`/);
    expect(sheet).toMatch(/const listKey = askBranch \? `\$\{askBranch\}\|\$\{attemptKey\}\|\$\{guestNow\}` : null;/);
    expect(sheet).toMatch(/setInterval\(\(\) => setListTick\(\(n\) => n \+ 1\), DAY_LIST_FRESH_MS\)/);
    expect(sheet).not.toMatch(/notSameVisit = useRef\(false\)/);
  });
});

describe('R7-4 — the one-page form holds services only: its products are billed on the till, which carries them', () => {
  it('its bill has no product line, and "Add products" hands the bill to the till, whose Yes keeps products', () => {
    const sheet = code('../components/NewVisitSheet.tsx');
    // What it sends: services (`billedLegs`), never `products`.
    expect(sheet).not.toMatch(/\bproducts: /);
    expect(sheet).toMatch(/carryToTill\(/);
    // The till's Yes keeps every product of the bill (extrasFor keeps each product line).
    expect(code('./same-visit-carry.ts')).toMatch(/if \(l\.product\) return \[l\];/);
  });
});

describe('D3 — offline, today’s customers by name only', () => {
  it('the client sheet searches them by name, and a number typed says so (en + hi)', () => {
    const sheet = code('../appointments/new/ClientSheet.tsx');
    expect(sheet).toMatch(/today\.filter\(\(c\) => !typed \|\| c\.name\.toLowerCase\(\)\.includes\(lower\)\)/);
    expect(sheet).toMatch(/byNumberOffline \? <p className="pf-client-note" role="status">\{t2\('searchByNameOffline'\)\}<\/p> : null/);
    expect((messages('en').tillPerson as Record<string, string>).searchByNameOffline).toBe('Search by name while offline.');
    expect((messages('hi').tillPerson as Record<string, string>).searchByNameOffline).toBeTruthy();
    expect(code('../appointments/new/PayFlow.tsx')).not.toMatch(/rememberCustomer\([^;]*phone/);
  });
});

describe('E2, E4 — a leg paid for ahead, after the bill', () => {
  it('the Fix sheet says what is left to take', () => {
    expect(code('../components/CorrectBookingSheet.tsx')).toMatch(/err\.code === 'paid_ahead'[\s\S]*t\('paidAhead'/);
    for (const lang of ['en', 'hi'] as const) expect((messages(lang).chrome as Record<string, Record<string, string>>).correct!.paidAhead).toMatch(/\{paid\}[\s\S]*\{left\}/);
  });

  it('paid for more than it costs: Needs checking says how much, for the owner', async () => {
    const { flagWords } = await import('../reports/needs-checking/flag-words');
    const say = { money: (m: number) => `₹${m / 100}`, when: (iso: string) => iso.slice(11, 16) };
    expect(flagWords({ code: 'booking_moved', detail: { later: true, part: true, toStartAt: '2027-01-02T09:30:00Z', legs: [{ service: 'Hair spa', paidMinor: 90_000, bookedMinor: 70_000, overMinor: 20_000 }] } }, say)).toMatchObject({
      values: { overService: 'Hair spa', overPaid: '₹200' }, also: ['prepaid_over'],
    });
    expect(flagWords({ code: 'booking_moved', detail: { later: true, part: true, toStartAt: '2027-01-02T09:30:00Z', legs: [{ service: 'Hair spa', paidMinor: 70_000, bookedMinor: 70_000 }], over: [{ service: 'Hair spa', overMinor: 50_000 }] } }, say)).toMatchObject({
      values: { overPaid: '₹500' }, also: ['prepaid_over'],
    });
    for (const lang of ['en', 'hi'] as const) expect((messages(lang).needsChecking as Record<string, Record<string, string>>).flag!.prepaid_over).toMatch(/\{overPaid\}[\s\S]*\{overService\}|\{overService\}[\s\S]*\{overPaid\}/);
  });
});
