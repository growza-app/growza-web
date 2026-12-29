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

/** Blind QA, 29 Dec 2026 — a bill kept offline sold more than the stock had. "Goes back on the count of: Bat × 1", and nothing went back. */
describe('pieces the sale never took from the stock', () => {
  const open = async (qty: number, goesBackQty: number | undefined) => {
    const items = [{ productId: 'a', name: 'Bat', qty, refundMinor: 45000, taxMinor: 0 }];
    const json = (body: object) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    vi.stubGlobal('fetch', async (url: unknown) =>
      String(url).endsWith('/returns/quote')
        ? json({ refundMinor: 45000, taxRefundMinor: 0, items })
        : json({ visitKey: 'v1', refundMinor: 45000, taxRefundMinor: 0, refundMode: 'cash', restocked: true, items: items.map((i) => ({ ...i, restocked: goesBackQty !== 0 })) }));
    const short = { ...bill, products: [{ productId: 'a', name: 'Bat', priceMinor: '45000', qty, paidMinor: '45000', ...(goesBackQty === undefined ? {} : { goesBackQty }) }] };
    const sheet = run(ReturnProductSheet, { bills: [short], initialBill: short, timezone: 'Asia/Kolkata', todayISO: '2026-12-29', returnWindowDays: 7, onClose: () => {}, onReturned: () => {} } as Parameters<typeof ReturnProductSheet>[0]);
    if (qty > 1) await sheet.press(/^Select all/);
    await new Promise((done) => setTimeout(done, 300));
    await sheet.press(/^Continue/);
    return sheet;
  };
  const said = (sheet: Awaited<ReturnType<typeof open>>) => sheet.words();

  it('none of them: it says so, and asks nothing about the shelf, before and after', async () => {
    const sheet = await open(1, 0);
    expect(said(sheet)).toContain('This sale did not take these from the stock, so nothing goes back on the count.');
    expect(said(sheet)).not.toMatch(/Goes back on the count of|Can be sold again/);
    await sheet.press(/^Confirm return/);
    expect(said(sheet)).toContain('Not taken from the stock, so nothing went back');
    expect(said(sheet)).not.toMatch(/deleted|Can be sold again/);
  });
  it('some of them: only those, before and after', async () => {
    const sheet = await open(3, 2);
    expect(said(sheet)).toContain('Only 2 of these 3 can go back on the count. This sale did not take the rest from the stock.');
    expect(said(sheet)).toContain('Goes back on the count of: Bat × 2');
    await sheet.press(/^Confirm return/);
    expect(said(sheet)).toContain('2 of 3 went back on the count');
  });
  it('all of them, or an API that does not say: as before', async () => {
    for (const all of [1, undefined]) {
      const sheet = await open(1, all);
      expect(said(sheet)).toContain('Goes back on the count of: Bat × 1');
      expect(said(sheet)).not.toMatch(/did not take/);
    }
  });
});
