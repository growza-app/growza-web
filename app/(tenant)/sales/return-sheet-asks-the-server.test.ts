import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import { run } from '../lib/run-component';

/** QA, 2026-12-29 — the return sheet, run for real: every figure it says is the server's, and that figure goes with the return. */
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

const product = (over: object) => ({ id: 'l', productId: 'a', name: 'Cold Drink', priceMinor: '4000', qty: 2, returnedQty: 0, paidMinor: '4000', returnedMinor: '0', kind: 'item', ...over });
const billOf = (products: object[], over: object = {}) => ({
  key: '60fc363c-0000-4000-8000-000000000000', startAt: '2026-12-29T05:30:00Z', dayISO: '2026-12-29', locationId: 'b', clientName: 'Imtiaz Khan', clientPhone: null,
  billNo: '2026-27/0003', products, totalMinor: 4000, paymentModes: ['cash'], ...over,
});
type Answer = [status: number, body: object];
function open(bill: object, answer: (path: string, body: { items: Array<{ productId: string; qty: number }>; expectedRefundMinor?: number }) => Answer) {
  const sent: Array<{ path: string; body: Record<string, unknown> }> = [];
  vi.stubGlobal('fetch', async (url: unknown, init: { body: string }) => {
    const path = String(url).replace(/^.*\/returns/, '/returns');
    const body = JSON.parse(init.body);
    sent.push({ path, body });
    const [status, out] = answer(path, body);
    return new Response(JSON.stringify(out), { status, headers: { 'content-type': 'application/json' } });
  });
  const onReturned = vi.fn();
  const sheet = run(ReturnProductSheet, { bills: [bill], initialBill: bill, timezone: 'Asia/Kolkata', todayISO: '2026-12-29', returnWindowDays: 7, onClose: () => {}, onReturned } as unknown as Parameters<typeof ReturnProductSheet>[0]);
  const asked = async () => {
    await new Promise((done) => setTimeout(done, 300));
    await sheet.settle();
  };
  const total = () => sheet.all('strong').find((n) => n.props.className === 'sls-ret-foot-amount')!.words;
  return { sheet, sent, asked, total, onReturned };
}
const recorded = (q: { refundMinor: number; items: object[] }) => ({ visitKey: '60fc363c-0000-4000-8000-000000000000', refundMode: 'cash', documentNumber: null, replayed: false, restocked: true, ...q, items: q.items.map((i) => ({ ...i, restocked: true, stockAfter: 1 })) });

describe('the return sheet says what the server will give back', () => {
  it('one of a buy-1-get-1 pair: ₹0 with why, never ₹20, and ₹0 is what is sent', async () => {
    const q = { refundMinor: 0, taxRefundMinor: 0, items: [{ productId: 'a', lineId: 'l', name: 'Cold Drink', qty: 1, refundMinor: 0, taxMinor: 0, offerKept: { buy: 1, get: 1 } }] };
    const { sheet, sent, asked, total } = open(billOf([product({})]), (path) => [200, path === '/returns/quote' ? q : recorded(q)]);
    await sheet.press('Return one more Cold Drink');
    expect(total(), 'no figure until it is known').toBe('…');
    await asked();
    expect(total()).toBe('₹0');
    expect(sheet.words()).toContain('The free one stays only with two, so less goes back.');
    expect(sheet.words()).not.toContain('₹20 ');
    await sheet.press(/^Continue/);
    expect(sheet.words()).toContain('The free one stays only with two');
    await sheet.press(/^Confirm return/);
    expect(sent.at(-1)).toMatchObject({ path: '/returns', body: { items: [{ productId: 'l', qty: 1 }], expectedRefundMinor: 0 } });
    expect(sheet.words()).toContain('Return completed');
  });

  it('GST on top and a service charge: no such items, ₹894.88 for the box, and the charge on its own', async () => {
    const box = product({ name: 'Gift Box', qty: 1, paidMinor: '79900', priceMinor: '79900' });
    const bill = billOf([box, product({ id: 't', productId: null, name: 'GST', qty: 1, paidMinor: '9588', kind: 'tax' }), product({ id: 's', productId: null, name: 'Service charge (5%)', qty: 1, paidMinor: '3995', kind: 'service_charge' })]);
    const q = { refundMinor: 93_483, taxRefundMinor: 9_588, items: [{ productId: 'a', lineId: 'l', name: 'Gift Box', qty: 1, refundMinor: 79_900, taxMinor: 9_588 }] };
    const { sheet, sent, asked, total } = open(bill, (path) => [200, path === '/returns/quote' ? q : recorded(q)]);
    const names = sheet.all('strong').filter((n) => n.props.className === 'sls-ret-line-name').map((n) => n.words);
    expect(names).toEqual(['Gift Box']);
    expect(sheet.words()).toContain('1 item');
    await asked();
    expect(total()).toBe('₹934.83');
    expect(sheet.all('strong').find((n) => n.props.className === 'sls-ret-line-refund')!.words).toBe('₹894.88');
    expect(sheet.words()).toContain('with ₹95.88 GST · with ₹39.95 service charge');
    expect(sheet.words()).toContain('Bill 2026-27/0003');
    expect(sheet.words()).not.toContain('60FC363C');
    await sheet.press(/^Continue/);
    await sheet.press('Confirm return · ₹934.83');
    expect(sent.at(-1)!.body.items).toEqual([{ productId: 'l', qty: 1 }]);
    expect(sheet.words()).toContain('Service charge₹39.95');
  });

  it('the sum changed: nothing recorded, the new sum is asked for and must be confirmed', async () => {
    let minor = 0;
    const { sheet, sent, asked, onReturned } = open(billOf([product({})]), (path, body) => {
      const q = { refundMinor: minor, taxRefundMinor: 0, items: [{ productId: 'a', lineId: 'l', name: 'Cold Drink', qty: 1, refundMinor: minor, taxMinor: 0 }] };
      if (path === '/returns/quote') return [200, q];
      return body.expectedRefundMinor === minor ? [200, recorded(q)] : [409, { error: 'refund_changed', detail: 'x', refundMinor: minor }];
    });
    await sheet.press('Return one more Cold Drink');
    await asked();
    await sheet.press(/^Continue/);
    minor = 4_000;
    await sheet.press(/^Confirm return/);
    expect(sheet.words()).toContain('The refund changed');
    expect(onReturned).not.toHaveBeenCalled();
    expect(sheet.button(/^Confirm return/).props.disabled).toBe(true);
    await asked();
    await sheet.press('Confirm return · ₹40');
    expect(onReturned).toHaveBeenCalledTimes(1);
    expect(sent.filter((s) => s.path === '/returns').map((s) => s.body.idempotencyKey)).toHaveLength(2);
  });

  describe('the same dish on two lines (two rounds at a table)', () => {
    const naan = (over: object) => product({ name: 'Naan', productId: 'n', priceMinor: '6000', ...over });
    const twoRounds = () => billOf([naan({ id: 'l1', qty: 1, paidMinor: '6000' }), naan({ id: 'l2', qty: 1, paidMinor: '5000' })]);
    const paid: Record<string, number> = { l1: 6_000, l2: 5_000 };
    const answer = (items: Array<{ productId: string; qty: number }>, lineIds: boolean) => ({
      refundMinor: items.reduce((n, i) => n + paid[i.productId]!, 0),
      taxRefundMinor: 0,
      items: items.map((i) => ({ productId: 'n', ...(lineIds ? { lineId: i.productId } : {}), name: 'Naan', qty: i.qty, refundMinor: paid[i.productId]!, taxMinor: 0 })),
    });

    it('each row is ticked alone, "Select all" takes both, and each says its own sum', async () => {
      const { sheet, sent, asked, total } = open(twoRounds(), (path, body) => [200, path === '/returns/quote' ? answer(body.items, true) : recorded(answer(body.items, true))]);
      (sheet.all('button').filter((b) => b.props['aria-label'] === 'Return one more Naan')[1]!.props.onClick as () => void)();
      await sheet.settle();
      await asked();
      expect(sent.at(-1)!.body.items).toEqual([{ productId: 'l2', qty: 1 }]);
      expect(total()).toBe('₹50');
      await sheet.press(/^Select all/);
      await asked();
      expect(sent.at(-1)!.body.items).toEqual([{ productId: 'l1', qty: 1 }, { productId: 'l2', qty: 1 }]);
      expect(sheet.all('strong').filter((n) => n.props.className === 'sls-ret-line-refund').map((n) => n.words)).toEqual(['₹60', '₹50']);
      await sheet.press(/^Continue/);
      await sheet.press('Confirm return · ₹110');
      const done = sheet.all('div').filter((n) => n.props.className === 'sls-ret-done-item');
      expect(done.map((n) => /₹\d+$/.exec(n.words)?.[0])).toEqual(['₹60', '₹50']);
    });
  });

  it('it could not be asked: said, tried again, and nothing can be confirmed meanwhile; an older API is worked out here', async () => {
    let status = 503;
    const { sheet, asked, total } = open(billOf([product({ qty: 1 })]), () => [status, { error: 'busy', message: 'no' }]);
    await asked();
    expect(sheet.words()).toContain('Could not work out the refund.');
    status = 404;
    await sheet.press('Try again');
    await asked();
    expect(total()).toBe('₹40');
  });
});
