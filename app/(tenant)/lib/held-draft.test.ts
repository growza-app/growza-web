import { afterEach, expect, it, vi } from 'vitest';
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
