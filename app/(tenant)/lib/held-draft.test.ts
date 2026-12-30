import { afterEach, expect, it, vi } from 'vitest';
import { FakeStorage } from './test-support/fake-idb';
import { draftKeyOf, heldBillsKey, pageCameBack } from './held-bills';

/** Jira GRW-800 (FR-7) — the bill on the till now comes back with the page. */
afterEach(() => vi.unstubAllGlobals());

it('is kept beside the held ones, under a key sign-out clears too, and is not taken for one of them', () => {
  const held = heldBillsKey('mg', '+919800000001');
  expect(draftKeyOf(held)).toBe('growza.heldBills.draft.mg.+919800000001');
  expect(draftKeyOf(heldBillsKey('air', '+919800000001'))).not.toBe(draftKeyOf(held));
  expect(draftKeyOf(null)).toBeNull();
});
it.each([
  ['reload', false, false, true],
  ['back_forward', false, false, true],
  ['navigate', false, false, false],
  ['navigate', true, false, true],
  ['navigate', false, true, true],
])('%s (let go by the phone: %s, no internet: %s) brings it back: %s', (type, wasDiscarded, shell, back) => {
  vi.stubGlobal('performance', { getEntriesByType: () => [{ type }] });
  vi.stubGlobal('document', { wasDiscarded, querySelector: () => (shell ? {} : null) });
  expect(pageCameBack()).toBe(back);
});

/* Review, 2026-12-30 — the draft names a customer: it goes with the sign-in it was made under, however that ended. */
it.each([
  ['another person is signed in', '+919800000002', []],
  ['the same person is', '+919800000001', ['growza.heldBills.draft.mg.+919800000001']],
  ['nobody is', null, []],
])('%s: what is left of the draft', async (_who, phone, left) => {
  vi.resetModules();
  const kept = new FakeStorage();
  vi.stubGlobal('sessionStorage', kept);
  const bills = await import('./held-bills');
  const [held, draft] = [bills.heldBillsKey('mg', '+919800000001')!, bills.draftKeyOf(bills.heldBillsKey('mg', '+919800000001'))!];
  for (const key of [held, draft]) bills.saveHeldBills(key, [{ id: 'a', heldAt: 1 }]);
  bills.dropDrafts(phone);
  expect(kept.keys().filter((k) => k.includes('.draft.'))).toEqual(left);
  expect(kept.getItem(held), 'one put on hold waits for its own person, as before').not.toBeNull();
  // The till is still on the screen of a tab whose session is over: it writes no draft again.
  bills.saveHeldBills(draft, [{ id: 'a', heldAt: 1 }]);
  expect(kept.getItem(draft) !== null).toBe(phone !== null);
});
