import { readFileSync } from 'node:fs';
import { NextIntlClientProvider } from 'next-intl';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { NeedsChecking } from '../../lib/api-types';

vi.mock('next/navigation', () => ({ usePathname: () => '/', useRouter: () => ({ push: () => undefined, prefetch: () => undefined }), useSearchParams: () => new URLSearchParams() }));
import { flagWords } from './flag-words';
import { NeedsCheckingList } from './NeedsCheckingList';

/**
 * Jira GRW-806, security F1 — a visit paid first at another branch: this branch's "paid twice" says so and this payment only, never a ₹0
 * first payment, and the owner still refunds it or keeps it as an advance.
 */
const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const messages = { en: JSON.parse(read('../../../../messages/en.json')), hi: JSON.parse(read('../../../../messages/hi.json')) };
const detail = { firstElsewhere: true, again: [{ id: 'p1', totalMinor: 70_000, paymentMode: 'cash', at: '2027-01-01T06:00:00.000Z', token: 'W03' }] };
const data = (guest: string | null): NeedsChecking => ({
  count: 1,
  bills: [{
    saleId: 's1', token: 'W03', till: 'W', branch: 'Whitefield', locationId: 'wf', soldAt: '2027-01-01T06:00:00.000Z', totalMinor: 70_000, takenBy: 'Neha', sentBy: null, own: false, guest,
    flags: [{ id: 'f1', code: 'paid_twice', detail, checkedAt: null, checkedBy: null }],
    paidTwice: [{ id: 'p1', amountMinor: 70_000, paymentMode: 'cash', payments: null, soldAt: '2027-01-01T06:00:00.000Z', token: 'W03', decision: null }],
  }],
  notSaved: [], more: { bills: null, notSaved: null },
} as NeedsChecking);
const draw = (guest: string | null, lang: 'en' | 'hi' = 'en') =>
  renderToStaticMarkup(createElement(NextIntlClientProvider, {
    locale: lang, messages: messages[lang], timeZone: 'Asia/Kolkata',
    children: createElement(NeedsCheckingList, {
      data: data(guest), timezone: 'Asia/Kolkata', several: true, shop: false, busy: new Set<string>(), onMark: () => undefined, onSeen: () => undefined,
      loadingMore: null, onMore: () => undefined, onRemove: () => undefined, isOwner: true, onDecide: () => undefined,
    }),
  })).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

describe('Security F1 — paid first at another branch', () => {
  it('the words say this payment only', () => {
    const w = flagWords({ code: 'paid_twice', detail }, { money: (m) => `₹${m / 100}`, when: (iso) => iso });
    expect(w).toMatchObject({ key: 'paid_twice_elsewhere', values: { again: '₹700', againWay: 'cash' } });
    expect(w.values).not.toHaveProperty('first');
  });

  it('named and nameless, en: already paid for ahead at another branch, this payment ₹700 cash; never ₹0; Refund and Keep as advance still there', () => {
    const named = draw('Reema Sood');
    expect(named).toContain('Reema Sood’s visit was already paid for ahead at another branch. This payment: ₹700 cash.');
    expect(named).not.toMatch(/₹0/);
    expect(named).toMatch(/Refund ₹700/);
    expect(named).toMatch(/advance/i);
    const nameless = draw(null);
    expect(nameless).toContain('This visit was already paid for ahead at another branch. This payment: ₹700 cash.');
    expect(nameless).not.toMatch(/₹0/);
  });

  it('hi: said in Hindi, never ₹0', () => {
    const hi = draw('Reema Sood', 'hi');
    expect(hi).toContain('Reema Sood की विज़िट का पैसा पहले ही दूसरी ब्रांच में एडवांस में लिया जा चुका है।');
    expect(hi).toContain('₹700');
    expect(hi).not.toMatch(/₹0/);
    expect(draw(null, 'hi')).toContain('इस विज़िट का पैसा पहले ही दूसरी ब्रांच में एडवांस में लिया जा चुका है।');
  });
});
