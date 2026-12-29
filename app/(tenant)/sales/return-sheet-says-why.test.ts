import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import { run, type FakeNode } from '../lib/run-component';

/**
 * Review, 29 Dec 2026 — on a phone Confirm is always in view on the return's review, and the reason it was refused was out of it: the
 * press looked like it did nothing. The sheet is run for real here; where things stand on the screen is spec 57's, in a browser.
 */
vi.mock('react', async (real) => (await import('../lib/run-component')).withHooks(await real()));
vi.mock('next/navigation', () => ({ useRouter: () => ({}), usePathname: () => '/orders' }));
vi.mock('next-intl', async (real) => {
  const intl = await real<typeof import('next-intl')>();
  return { ...intl, useLocale: () => 'en', useTranslations: (namespace: string) => intl.createTranslator({ locale: 'en', messages: en, namespace: namespace as never }) };
});
vi.mock('../../shared/a11y/useDialog', () => ({ useDialog: () => {} }));
vi.mock('../../shared/a11y/soft-keyboard', () => ({ autoFocusField: () => false }));
vi.mock('../lib/barcode-scan', () => ({ useBarcodeScan: () => {} }));
const { ReturnProductSheet } = await import('./ReturnProductSheet');

afterEach(() => vi.unstubAllGlobals());

const bill = {
  key: 'visit:v1',
  startAt: '2026-12-29T05:30:00Z',
  dayISO: '2026-12-29',
  locationId: 'b',
  clientName: 'Imtiaz Khan',
  clientPhone: null,
  products: [{ productId: 'a', name: 'SG batting gloves', priceMinor: '45000', qty: 1, paidMinor: '45000' }],
  totalMinor: 45000,
  paymentModes: ['cash'],
};

describe('a refused return says why where the person is looking', () => {
  it('each refusal is brought into view, the same one a second time too', async () => {
    const answers = ['This bill has changed.', 'This bill has changed.'];
    const json = (body: object, status: number) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    vi.stubGlobal('fetch', async (url: unknown) =>
      String(url).endsWith('/returns/quote')
        ? json({ refundMinor: 45000, taxRefundMinor: 0, items: [{ productId: 'a', name: 'SG batting gloves', qty: 1, refundMinor: 45000, taxMinor: 0 }] }, 200)
        : json({ error: answers.shift() }, 400),
    );
    const sheet = run(ReturnProductSheet, { bills: [bill], initialBill: bill, timezone: 'Asia/Kolkata', todayISO: '2026-12-29', returnWindowDays: 7, onClose: () => {}, onReturned: () => {} } as Parameters<typeof ReturnProductSheet>[0]);
    // The refund is asked a moment after the pieces are picked.
    await new Promise((done) => setTimeout(done, 300));
    await sheet.press(/^Continue/);
    const why = () => sheet.all('div').find((n) => n.props.className === 'sls-ret-error');
    expect(why()).toBeUndefined();
    await sheet.press(/^Confirm return/);
    expect(why()!.words).toBe('This bill has changed.');
    const shown = (why()!.props.ref as { current: FakeNode } | undefined)?.current;
    expect(shown?.scrolled).toEqual([{ block: 'center', behavior: 'smooth' }]);
    await sheet.press(/^Confirm return/);
    expect((why()!.props.ref as { current: FakeNode }).current.scrolled).toHaveLength(2);
    expect(answers).toEqual([]);
  });
});
