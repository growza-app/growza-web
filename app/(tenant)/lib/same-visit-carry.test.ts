import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addedWords, extrasFor, keepForBooking, SAME_VISIT_KEY, takeForBooking } from './same-visit-carry';
import { clockWords } from './till-bookings';
import type { BillLine } from '../appointments/new/BillCard';

const here = dirname(fileURLToPath(import.meta.url));
const code = (rel: string) => readFileSync(resolve(here, rel), 'utf8');
const owner = { tenantId: 't1', userId: 'u1' };
const money = (minor: number) => `₹${minor / 100}`;
const facial: BillLine = { serviceId: 's-facial', name: 'Facial', priceMinor: 80_000 };
const haircut: BillLine = { serviceId: 's-cut', name: 'Haircut', priceMinor: 30_000 };
const shampoo: BillLine = { serviceId: '', name: 'Shampoo', priceMinor: 20_000, product: { id: 'p1' } };

describe('QA-A — "Yes, take the booking’s payment" keeps the walk-in bill as extras', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    (globalThis as { window?: unknown }).window = {
      sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
    };
  });
  afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
  });

  it('kept for that booking and person, taken once', () => {
    keepForBooking('B1', [haircut, shampoo], owner);
    expect(takeForBooking(['b2'], owner)).toBeNull();
    expect(store.has(SAME_VISIT_KEY)).toBe(false);
    keepForBooking('B1', [haircut], owner);
    expect(takeForBooking(['b1'], { tenantId: 't1', userId: 'u2' })).toBeNull();
    keepForBooking('B1', [haircut], owner);
    expect(takeForBooking(['b1'], owner, Date.now() + 11 * 60_000)).toBeNull();
    keepForBooking('B1', [haircut, shampoo], owner);
    expect(takeForBooking(['b1'], owner)).toEqual([haircut, shampoo]);
    expect(takeForBooking(['b1'], owner)).toBeNull();
  });

  it('adds every product and each service the booking does not have; a package losing a leg goes at own prices', () => {
    expect(extrasFor([facial], [haircut, shampoo, { ...facial, priceMinor: 70_000 }])).toEqual([haircut, shampoo]);
    const pkg = { id: 'o1', key: 'o1#1', title: 'Glow', priceMinor: 90_000 };
    expect(extrasFor([facial], [{ ...facial, pkg }, { ...haircut, pkg }])).toEqual([haircut]);
    expect(addedWords([haircut, shampoo, shampoo], money)).toBe('Haircut ₹300, Shampoo ×2 ₹400');
  });

  it('both screens keep the lines on Yes and the till adds them to the booking, saying so', () => {
    const flow = code('../appointments/new/PayFlow.tsx');
    expect(flow).toMatch(/keepForBooking\(booked\.id, lines, /);
    expect(flow).toMatch(/const extras = extrasFor\(bookedLines\(\[visit\.appointment, \.\.\.visit\.legs\], nv\.combo\), walkIn\);/);
    expect(flow).toMatch(/setAddedNote\(tb\('sameAdded'/);
    expect(code('../components/NewVisitSheet.tsx')).toMatch(/keepForBooking\(booked\.id, formLines, /);
  });
});

describe('QA-B1 — the booking is the main answer', () => {
  it('Yes is the main button with the focus; No is quiet and pressed twice', () => {
    const dialog = code('../components/SameVisitDialog.tsx');
    expect(dialog).toMatch(/<button ref=\{yesRef\} type="button" className="btn" onClick=\{onYes\}>/);
    expect(dialog).toMatch(/yesRef\.current\?\.focus\(\);/);
    expect(dialog).toMatch(/className="btn btn-ghost"[\s\S]*if \(!armed\) \{\n\s*setArmed\(true\);\n\s*return;\n\s*\}\n\s*onNo\(\);/);
    for (const f of ['../appointments/new/PayFlow.tsx', '../components/NewVisitSheet.tsx']) expect(code(f)).toMatch(/<SameVisitDialog/);
  });
});

describe('QA-B2a — Hindi says "5:15 बजे", not "5:15 pm बजे"', () => {
  it('drops the am/pm in Hindi only', () => {
    const at = '2027-01-01T11:45:00Z';
    expect(clockWords(at, 'hi', 'Asia/Kolkata')).toBe('5:15');
    expect(clockWords(at, 'en', 'Asia/Kolkata').toLowerCase().replace(/\s/g, ' ')).toBe('5:15 pm');
    const hi = JSON.parse(code('../../../messages/hi.json')) as { needsChecking: { flag: Record<string, string> } };
    expect(hi.needsChecking.flag.booking_was_closed_known).not.toMatch(/\{at\} बजे/);
  });
});
