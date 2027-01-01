import { readFileSync } from 'node:fs';
import { NextIntlClientProvider } from 'next-intl';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BillToCheck, NeedsChecking } from '../../lib/api-types';

/** The key each card is drawn with: the server render does not warn of two with one key, so the test reads them itself. */
const { cardKeys, recording } = vi.hoisted(() => {
  const keys: unknown[] = [];
  const record = (real: Record<string, unknown>) => {
    const wrap = (fn: (...a: unknown[]) => unknown) => (type: unknown, props: { className?: string } | null, key?: unknown, ...rest: unknown[]) => {
      if (type === 'li' && props?.className === 'srp-card nc-card') keys.push(key);
      return fn(type, props, key, ...rest);
    };
    return { ...real, ...(real.jsx ? { jsx: wrap(real.jsx as never), jsxs: wrap(real.jsxs as never) } : {}), ...(real.jsxDEV ? { jsxDEV: wrap(real.jsxDEV as never) } : {}) };
  };
  return { cardKeys: keys, recording: record };
});
vi.mock('react/jsx-runtime', async (real) => recording(await real<Record<string, unknown>>()));
vi.mock('react/jsx-dev-runtime', async (real) => recording(await real<Record<string, unknown>>()));
vi.mock('next/navigation', () => ({ usePathname: () => '/', useRouter: () => ({ push: () => undefined, prefetch: () => undefined }), useSearchParams: () => new URLSearchParams() }));
import { billKeyOf, withMarked, withPage } from './flag-words';
import { NeedsCheckingList } from './NeedsCheckingList';

/** Jira GRW-806 (review, round 9) — one visit paid twice at two branches is two items with one id: each its own card, page and mark. */
const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const messages = { en: JSON.parse(read('../../../../messages/en.json')) };
const item = (locationId: string, branch: string, flagId: string, paymentId: string, amountMinor: number): BillToCheck => ({
  saleId: 'v1', token: null, till: 'A', branch, locationId, soldAt: '2027-01-01T06:00:00.000Z', totalMinor: amountMinor, takenBy: 'Neha', sentBy: null, own: false, visit: true, guest: null,
  flags: [{ id: flagId, code: 'paid_twice', detail: { firstElsewhere: locationId === 'wf', again: [{ id: paymentId, totalMinor: amountMinor, paymentMode: 'cash' }] }, checkedAt: null, checkedBy: null }],
  paidTwice: [{ id: paymentId, amountMinor, paymentMode: 'cash', payments: null, soldAt: '2027-01-01T06:00:00.000Z', token: null, decision: null }],
} as BillToCheck);
const two = [item('ind', 'Indiranagar', 'f-ind', 'p-ind', 50_000), item('wf', 'Whitefield', 'f-wf', 'p-wf', 70_000)];

afterEach(() => vi.restoreAllMocks());

describe('One visit at two branches', () => {
  it('two cards, each with its own payment, and no two with one key', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const data = { count: 2, bills: two, notSaved: [], more: { bills: null, notSaved: null } } as unknown as NeedsChecking;
    const html = renderToStaticMarkup(createElement(NextIntlClientProvider, {
      locale: 'en', messages: messages.en, timeZone: 'Asia/Kolkata',
      children: createElement(NeedsCheckingList, { data, timezone: 'Asia/Kolkata', several: true, shop: false, busy: new Set<string>(), onMark: () => undefined, onSeen: () => undefined, loadingMore: null, onMore: () => undefined, onRemove: () => undefined, isOwner: true, onDecide: () => undefined }),
    }));
    expect(html.match(/class="srp-card nc-card"/g)).toHaveLength(2);
    expect(html).toContain('Refund ₹500');
    expect(html).toContain('Refund ₹700');
    expect(errors.mock.calls.map((c) => String(c[0])).filter((m) => /same key/i.test(m))).toEqual([]);
    expect(cardKeys).toHaveLength(2);
    expect(new Set(cardKeys).size).toBe(2);
    expect(new Set(two.map(billKeyOf)).size).toBe(2);
  });

  it('the next page: an item shown already is not shown again; the same visit at the other branch is', () => {
    expect(withPage([two[0]!], [two[0]!, two[1]!]).map(billKeyOf)).toEqual(['v1|ind', 'v1|wf']);
  });

  it('a mark on one branch’s flag leaves the other branch’s item as it is', () => {
    const after = withMarked(two, 'f-wf', { checkedAt: '2027-01-01T07:00:00.000Z', checkedBy: 'Owner' });
    expect(after[1]!.flags[0]).toMatchObject({ checkedAt: '2027-01-01T07:00:00.000Z', checkedBy: 'Owner' });
    expect(after[0]).toBe(two[0]);
  });
});
