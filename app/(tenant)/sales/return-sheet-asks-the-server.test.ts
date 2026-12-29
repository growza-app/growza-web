import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';
import { localiseApiMessage } from '../lib/api-messages';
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
function open(bill: object, answer: (path: string, body: { items: Array<{ productId: string; qty: number }>; expectedRefundMinor?: number }) => Answer | Promise<Answer>, others: object[] = []) {
  const sent: Array<{ path: string; body: Record<string, unknown> }> = [];
  vi.stubGlobal('fetch', async (url: unknown, init?: { body?: string }) => {
    const path = String(url).replace(/^.*\/returns/, '/returns');
    const body = init?.body ? JSON.parse(init.body) : {};
    sent.push({ path, body });
    const [status, out] = await answer(path, body);
    return new Response(JSON.stringify(out), { status, headers: { 'content-type': 'application/json' } });
  });
  const onReturned = vi.fn();
  const sheet = run(ReturnProductSheet, { bills: [bill, ...others], initialBill: bill, timezone: 'Asia/Kolkata', todayISO: '2026-12-29', returnWindowDays: 7, onClose: () => {}, onReturned } as unknown as Parameters<typeof ReturnProductSheet>[0]);
  const asked = async () => {
    // Until the sum is known, or it is said that it is not: never a fixed time, which a busy machine outlasts.
    await vi.waitFor(async () => {
      await sheet.settle();
      const words = sheet.words();
      if (words.includes('…') && !words.includes('Could not work out the refund.')) throw new Error('the sum is still being asked for');
    }, { timeout: 4_000, interval: 25 });
  };
  const total = () => sheet.all('strong').find((n) => n.props.className === 'sls-ret-foot-amount')!.words;
  return { sheet, sent, asked, total, onReturned };
}
const recorded = (q: { refundMinor: number; items: object[] }) => ({ visitKey: '60fc363c-0000-4000-8000-000000000000', refundMode: 'cash', documentNumber: null, replayed: false, restocked: true, ...q, items: q.items.map((i) => ({ ...i, restocked: true, stockAfter: 1 })) });

describe('the return sheet says what the server will give back', () => {
  it('one of a buy-1-get-1 pair: ₹0 with why, never ₹20, and ₹0 is what is sent', async () => {
    const q = { refundMinor: 0, taxRefundMinor: 0, items: [{ productId: 'a', lineId: 'l', name: 'Cold Drink', qty: 1, refundMinor: 0, taxMinor: 0, offerKept: { buy: 1, get: 1 } }] };
    let answerNow = () => {};
    const known = new Promise<void>((done) => (answerNow = done));
    const { sheet, sent, asked, total } = open(billOf([product({})]), async (path) => {
      await known;
      return [200, path === '/returns/quote' ? q : recorded(q)];
    });
    await sheet.press('Return one more Cold Drink');
    expect(total(), 'no figure until it is known').toBe('…');
    answerNow();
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
    let askedAgain: Promise<void> = Promise.resolve();
    let answerNow = () => {};
    const { sheet, sent, asked, onReturned } = open(billOf([product({})]), async (path, body) => {
      if (path === '/returns/quote') await askedAgain;
      const q = { refundMinor: minor, taxRefundMinor: 0, items: [{ productId: 'a', lineId: 'l', name: 'Cold Drink', qty: 1, refundMinor: minor, taxMinor: 0 }] };
      if (path === '/returns/quote') return [200, q];
      return body.expectedRefundMinor === minor ? [200, recorded(q)] : [409, { error: 'refund_changed', detail: 'x', refundMinor: minor }];
    });
    await sheet.press('Return one more Cold Drink');
    await asked();
    await sheet.press(/^Continue/);
    minor = 4_000;
    askedAgain = new Promise((done) => (answerNow = done));
    await sheet.press(/^Confirm return/);
    expect(sheet.words()).toContain('The refund changed');
    expect(onReturned).not.toHaveBeenCalled();
    expect(sheet.button(/^Confirm return/).props.disabled).toBe(true);
    answerNow();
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

  describe('another screen returned some of it first', () => {
    const order = (qty: number, back: number) => ({ id: 'o', lines: [{ ...product({ name: 'Butter Naan', qty, returnedQty: back }), variantId: null, cancelReason: null }] });
    const gone = [409, { error: 'return_qty_exceeded', detail: 'Butter Naan has already been returned in full', remainingQty: 0 }] as Answer;
    const naan = (qty: number) => billOf([product({ name: 'Butter Naan', qty })]);
    const quoted = { refundMinor: 4_000, taxRefundMinor: 0, items: [{ productId: 'a', lineId: 'l', name: 'Butter Naan', qty: 1, refundMinor: 4_000, taxMinor: 0 }] };

    it('the last piece: the bill is read again, nothing is left to tick, and it says so and what to do; no old sum stays', async () => {
      const { sheet, asked, total, onReturned } = open(naan(1), (path) => (path.endsWith('/api/v1/orders/60fc363c-0000-4000-8000-000000000000') ? [200, order(1, 1)] : path === '/returns/quote' ? [200, quoted] : gone));
      await asked();
      await sheet.press(/^Continue/);
      await sheet.press('Confirm return · ₹40');
      await sheet.settle();
      expect(sheet.words()).toContain('Everything on this bill has already been returned. There is nothing left to give back, so you can close this.');
      expect(sheet.words()).not.toContain('returned in full');
      expect(sheet.words()).not.toContain('Confirm return');
      expect(total()).toBe('₹0');
      expect(sheet.button(/^Continue/).props.disabled).toBe(true);
      expect(onReturned).not.toHaveBeenCalled();
    });

    it('one of two is left: the pieces ticked are cut to what is left, and its new sum is asked for', async () => {
      let back = 0;
      const { sheet, sent, asked, total } = open(naan(2), (path, body) => {
        if (path.includes('/orders/')) return [200, order(2, 1)];
        if (back === 1 && body.items[0]!.qty > 1) return gone;
        return path === '/returns/quote' ? [200, { ...quoted, refundMinor: 4_000 * body.items[0]!.qty, items: [{ ...quoted.items[0]!, qty: body.items[0]!.qty, refundMinor: 4_000 * body.items[0]!.qty }] }] : [200, recorded(quoted)];
      });
      await sheet.press(/^Select all/);
      await asked();
      expect(total()).toBe('₹80');
      await sheet.press(/^Continue/);
      back = 1;
      await sheet.press('Confirm return · ₹80');
      await sheet.settle();
      expect(sheet.words()).toContain('Some of this bill was returned on another screen. The bill below is as it is now. Check what is coming back, then continue.');
      await asked();
      expect(sent.at(-1)!.body.items).toEqual([{ productId: 'l', qty: 1 }]);
      expect(total()).toBe('₹40');
    });

    it('a visit of two services: each leg carries all the products, and each is one row, returned once', async () => {
      const oil = (id: string, back: number) => product({ id, productId: `p-${id}`, name: `Oil ${id}`, qty: 2, returnedQty: back });
      const leg = (id: string, hour: string) => ({ id, bookingGroupId: '60fc363c-0000-4000-8000-000000000000', startAt: `2026-12-29T${hour}:30:00Z`, endAt: `2026-12-29T${hour}:50:00Z`, status: 'completed', products: [oil('x', 1), oil('y', 0)] });
      let old = true;
      const { sheet, sent, asked, total } = open(billOf([oil('x', 0), oil('y', 0)]), (path, body) => {
        if (path.includes('/orders/')) return [404, { error: 'not_found' }];
        if (path.includes('/appointments')) return [200, [leg('a1', '05'), leg('a2', '06')]];
        if (old && body.items[0]!.qty > 1) return gone;
        return [200, { refundMinor: 6_000, taxRefundMinor: 0, items: body.items.map((i) => ({ productId: i.productId, lineId: i.productId, name: 'Oil', qty: i.qty, refundMinor: 2_000 * i.qty, taxMinor: 0 })) }];
      });
      await sheet.press(/^Select all/);
      await asked();
      old = false;
      expect(sheet.all('strong').filter((n) => n.props.className === 'sls-ret-line-name').map((n) => n.words)).toEqual(['Oil x', 'Oil y']);
      expect(sent.at(-1)!.body.items).toEqual([{ productId: 'x', qty: 1 }, { productId: 'y', qty: 2 }]);
      expect(total()).toBe('₹60');
    });

    describe('while the bill is being read again', () => {
      /** Two on the bill, one of them gone elsewhere; the bill's own answer is held until `answerNow`. */
      const held = async (others: object[] = []) => {
        let answerNow = () => {};
        const reading = new Promise<Answer>((done) => (answerNow = () => done([200, order(2, 1)])));
        const it = open(naan(2), (path, body) => {
          if (path.includes('/orders/')) return reading;
          return body.items[0]!.productId === 'l' && body.items[0]!.qty > 1 ? gone : [200, { ...quoted, items: [{ ...quoted.items[0]!, lineId: body.items[0]!.productId }] }];
        }, others);
        await it.sheet.press(/^Select all/);
        await vi.waitFor(async () => {
          await it.sheet.settle();
          expect(it.sent.some((s) => s.path.includes('/orders/'))).toBe(true);
        }, { timeout: 4_000, interval: 25 });
        return { ...it, answerNow };
      };

      it('another bill is opened: the late answer does not replace it', async () => {
        const other = billOf([product({ id: 'k', name: 'Lassi', qty: 2 })], { key: '70fc363c-0000-4000-8000-000000000000', clientName: 'Sara Thomas', billNo: '2026-27/0004' });
        const { sheet, answerNow } = await held([other]);
        await sheet.press(/Sara Thomas/);
        answerNow();
        await sheet.settle();
        expect(sheet.all('strong').filter((n) => n.props.className === 'sls-ret-line-name').map((n) => n.words)).toEqual(['Lassi']);
        expect(sheet.words()).not.toContain('returned on another screen');
      });

      it('what was cleared stays cleared; the bill is still drawn as it is now', async () => {
        const { sheet, total, answerNow } = await held();
        await sheet.press('Clear selection');
        answerNow();
        await sheet.settle();
        expect(sheet.words()).toContain('Some of this bill was returned on another screen. The bill below is as it is now.');
        expect(total()).toBe('₹0');
        expect(sheet.button(/^Continue/).props.disabled).toBe(true);
      });
    });

    it('found out when the sum is asked, before Confirm: the same', async () => {
      const { sheet, asked } = open(naan(1), (path) => (path.includes('/orders/') ? [200, order(1, 1)] : gone));
      await asked();
      await sheet.settle();
      expect(sheet.words()).toContain('Everything on this bill has already been returned.');
    });

    it('it could not be read again: said, with what to do', async () => {
      const { sheet, asked } = open(naan(1), (path) => (path === '/returns/quote' ? [200, quoted] : path === '/returns' ? gone : [503, { error: 'busy' }]));
      await asked();
      await sheet.press(/^Continue/);
      await sheet.press('Confirm return · ₹40');
      await sheet.settle();
      expect(sheet.words()).toContain('Some of this bill was returned on another screen. Close this and open the bill again.');
      expect(sheet.words()).not.toContain('Confirm return');
    });

    it('in Hindi too, the server’s own sentence with it', () => {
      const m = hi.sales.returnSheet as unknown as Record<string, string>;
      for (const k of ['allBackNow', 'someBackNow', 'openBillAgain']) expect(m[k]).toMatch(/[\u0900-\u097f]/);
      expect(localiseApiMessage('Butter Naan has already been returned in full', 'hi')).toBe('Butter Naan पूरा वापस हो चुका है');
      expect(localiseApiMessage('Only 1 of Butter Naan can still be returned on this bill', 'hi')).toBe('इस बिल पर Butter Naan में से अब सिर्फ़ 1 वापस हो सकता है');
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
