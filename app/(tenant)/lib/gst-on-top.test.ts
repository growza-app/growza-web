import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { offlineDevice } from './test-support/offline-device';

/**
 * Review, 2026-12-29 (Jira GRW-797) — "GST comes on top" was forgotten with each bill: a slow quote, and the till took ₹100 of a bill
 * the server records as ₹105. Now the device remembers it for the branch, from any quote, and what it does not know it does not guess.
 */
const quote = vi.fn();
vi.mock('./api', () => ({ api: { billOffersQuote: (...a: unknown[]) => quote(...a) } }));
const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');
const ask = (location: string) => ({ location, products: [{ productId: 'bat', qty: 1, paidMinor: 10_000 }], couponCode: null, discountMinor: 0, customerId: null });
const load = async () => {
  vi.resetModules();
  return { ...(await import('./gst-on-top')), ...(await import('./use-bill-offers')) };
};
let device: ReturnType<typeof offlineDevice>;
beforeEach(() => {
  device = offlineDevice();
  quote.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

it('is remembered from a quote, for its branch, and after a reload', async () => {
  const till = await load();
  expect(till.gstOnTop('mg'), 'not known yet').toBeNull();
  quote.mockResolvedValueOnce({ bogo: [], taxOnTop: true, taxMinor: 500, dueMinor: 10_500 }).mockResolvedValueOnce({ bogo: [], dueMinor: 10_000 });
  await till.askOffers(ask('mg'));
  await till.askOffers(ask('airport'));
  const again = await load();
  expect([again.gstOnTop('mg'), again.gstOnTop('airport'), again.gstOnTop('third')]).toEqual([true, false, null]);
});
it('follows the owner’s setting: the next quote says it anew', async () => {
  const till = await load();
  quote.mockResolvedValueOnce({ bogo: [] }).mockResolvedValueOnce({ bogo: [], taxOnTop: true });
  await till.askOffers(ask('mg'));
  await till.askOffers(ask('mg'));
  expect(till.gstOnTop('mg')).toBe(true);
});
it('an open order carries the rule of its own day, a quote that failed says nothing, and a blocked storage knows nothing', async () => {
  const till = await load();
  quote.mockResolvedValueOnce({ bogo: [], taxOnTop: true }).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue({ bogo: [] });
  await till.askOffers({ saleId: 's1', couponCode: null, discountMinor: 0 });
  await till.askOffers(ask('mg')).catch(() => undefined);
  expect(till.gstOnTop('mg')).toBeNull();
  device.storage.setItem = () => {
    throw new Error('blocked');
  };
  await till.askOffers(ask('mg'));
  expect(till.gstOnTop('mg')).toBeNull();
});
it('is known before the first quote: `/me` says it of each branch, for a cashier too, and it is there after a reload with no internet', async () => {
  const till = await load();
  till.rememberGstOf([{ id: 'mg', taxOnTop: false }, { id: 'airport', taxOnTop: true }]);
  const again = await load();
  expect([again.gstOnTop('mg'), again.gstOnTop('airport')]).toEqual([false, true]);
  // The owner turns "GST on top" on: the next `/me` says so.
  again.rememberGstOf([{ id: 'mg', taxOnTop: true }]);
  expect(again.gstOnTop('mg')).toBe(true);
});
it('an API that does not say it changes nothing', async () => {
  const till = await load();
  till.rememberGst('mg', true);
  till.rememberGstOf([{ id: 'mg' }, { id: 'airport' }]);
  till.rememberGstOf(undefined);
  expect([till.gstOnTop('mg'), till.gstOnTop('airport')]).toEqual([true, null]);
});
it('the shell remembers it each time the page brings `/me`', () => {
  const shell = read('../components/KeptBills.tsx');
  expect(shell).toContain('useEffect(() => rememberGstOf(session?.branches), [session?.branches]);');
});
it('the till keeps a bill at its own prices only where GST is known to be in them or its money rules work it out (Jira GRW-801), and else says what to do', () => {
  const pay = read('../appointments/new/PayFlow.tsx');
  expect(pay).toContain('const gstKnownInside = location ? gstOnTop(location) === false : false;');
  expect(pay).toContain('const unquoted = offersHere && billOffers.late && (ownMoney || (gstKnownInside && !couponOn)) && quotedPoints === 0');
  expect(pay).toContain("const noQuote = t(offersHere && billOffers.late && !gstKnownInside && !ownMoney ? 'noQuoteGst' : 'noQuote');");
  expect(pay).toContain(': quoteLate && noQuote), reason]');
  const words = (lang: string) => (JSON.parse(read(`../../../messages/${lang}.json`)) as { payFlow: Record<string, string> }).payFlow.noQuoteGst;
  expect(words('en')).toBe('No answer, so the GST on this bill is not known. Nothing was saved. Check the internet and tap "Try again".');
  expect(words('hi')).toBe('जवाब नहीं मिला, इसलिए इस बिल का GST पता नहीं है। कुछ सेव नहीं हुआ। इंटरनेट देखें और "फिर कोशिश करें" दबाएँ।');
});

it('a full phone: the old rule never stays in the place of the new one', async () => {
  const till = await load();
  till.rememberGst('mg', false);
  const set = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
    throw new Error('QuotaExceededError');
  });
  till.rememberGst('mg', true);
  expect(till.gstOnTop('mg'), 'not known, never the old "no"').toBeNull();
  set.mockRestore();
  till.rememberGst('mg', true);
  expect(till.gstOnTop('mg')).toBe(true);
});
