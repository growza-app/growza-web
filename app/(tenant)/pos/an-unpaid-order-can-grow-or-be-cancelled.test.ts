import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildDailyTokens, rungUpItems, settledOff } from './pos-helpers';
import { receiptRows, rowsToText } from '../lib/receipt-text';
import type { Appointment } from '../lib/api-types';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';

/**
 * Owner, 9 Nov 2026 — an order waiting in the Queue for payment can be cancelled, or have more added to it, from its
 * own card; the card fits a 344px phone in two rows (Take payment, then Add items · Cancel order).
 */
const src = (rel: string) => readFileSync(resolve(__dirname, rel), 'utf8');
const client = src('PosClient.tsx');
const payFlow = src('../appointments/new/PayFlow.tsx');
const css = src('../styles/99-pos.css');
const NOW = Date.parse('2026-11-09T09:30:00.000Z');

describe('the unpaid order card', () => {
  it('offers Add items and Cancel order only on a counter order still waiting for payment', () => {
    const card = client.slice(client.indexOf('<div className="pos-qcard-actions">'), client.indexOf('pos-qcard-recall-btn'));
    expect(card).toContain("tk.paymentPending && tk.channel === 'counter' ? (");
    expect(card).toContain('onClick={() => startAddingTo(tk)}');
    expect(card).toContain('setCancelTarget(tk)');
    expect(card).toContain("t('takePayment', { token: tk.tokenLabel })");
  });

  it('asks before cancelling, says what is not collected, and keeps the order on Keep', () => {
    expect(client).toContain('<ConfirmDialog\n          tone="danger"');
    expect(client).toContain("t(qk('cancelOrderBody'), { amount: formatMoney(String(cancelTarget.totalMinor)) })");
    expect(client).toContain('api.cancelPendingCounterSale(tk.id, cancelAskCooked ? cancelCooked : undefined, keys)');
  });

  it('never lets the card grow wider than the phone', () => {
    expect(css).toMatch(/\.pos-queue-cols \{[^}]*grid-template-columns: minmax\(0, 1fr\);/);
    expect(css).toMatch(/\.pos-queue-col \{[^}]*min-width: 0;/);
    // Owner, 2026-11-23 — one row: Take payment gives way (min-width 0), + and ⋮ keep their 44px.
    expect(css).toMatch(/\.pos-qcard-actions-row > \.pos-qcard-complete-btn \{[^}]*min-width: 0;/);
    expect(css).toMatch(/\.pos-qcard-complete-btn > span \{[^}]*white-space: normal;/);
  });
});

describe('Add items', () => {
  it('opens the Sell tab on a fresh cart that adds to the order, with no guest or payment step', () => {
    expect(client).toContain('key={`add-${addingToToken.id}`}');
    expect(client).toContain('api.addToPendingCounterSale(addingToToken.id, products, keys)');
    expect(payFlow).toMatch(/const onNext = \(\) => \{\s*if \(addingTo\) \{\s*void addToOrder\(\);/);
    expect(payFlow).toMatch(/const completePosSale = \(\) => \{\s*if \(addingTo\) \{\s*void addToOrder\(\);/);
    expect(payFlow).toContain('if (addingTo || saving !== null || lines.length === 0 || fromApp) return;');
  });

  it('shows the same dish added twice as one line on the card', () => {
    const order = {
      id: 'farah',
      startAt: '2026-11-09T09:20:00.000Z',
      status: 'completed',
      locationId: 'loc-1',
      customerName: 'Farah Khan',
      channel: 'counter',
      paymentMode: null,
      paymentPending: true,
      products: [
        { productId: 'biryani', name: 'Mutton Biryani', qty: 1, returnedQty: 0, paidMinor: '26000', returnedMinor: '0' },
        { productId: 'raita', name: 'Boondi Raita', qty: 1, returnedQty: 0, paidMinor: '4000', returnedMinor: '0' },
        { productId: 'biryani', name: 'Mutton Biryani', qty: 1, returnedQty: 0, paidMinor: '26000', returnedMinor: '0' },
      ],
    } as unknown as Appointment;
    const [tk] = buildDailyTokens([order], 'loc-1', {}, NOW);
    // Jira GRW-747 — a row also carries what editing it on the card needs (product, price, lines); the row itself is unchanged.
    expect(tk!.items).toMatchObject([
      { name: 'Mutton Biryani', qty: 2, paidMinor: 52000 },
      { name: 'Boondi Raita', qty: 1, paidMinor: 4000 },
    ]);
    expect(tk!.totalMinor).toBe(56000);
  });
});

describe('Add items never costs the desk the bill it was ringing up (owner, 9 Nov 2026)', () => {
  const sell = client.slice(client.indexOf('<div className="pos-body" data-mode={mode} hidden={mode === \'queue\' || addingToToken !== null || payingTable !== null}>'), client.indexOf('{addingToToken ? (\n        <div className="pos-body"'));
  const adding = client.slice(client.indexOf('{addingToToken ? (\n        <div className="pos-body"'));

  it('keeps the Sell till mounted, never re-keyed, and only hidden while adding', () => {
    expect(sell).toContain('<SellProductClient');
    expect(sell, 'a key that changes would remount the till and drop its bill').not.toMatch(/\bkey=/);
    expect(sell).not.toContain('addingTo=');
    expect(sell).toContain("inactive={mode === 'queue' || addingToToken !== null || payingTable !== null}");
  });

  it('adds through a till of its own, which owns Back while it is up', () => {
    expect(adding).toContain('addingTo={{');
    expect(adding).toContain('leaveRef={leaveRef}');
    expect(sell).toContain('leaveRef={addingToToken ? undefined : leaveRef}');
  });

  it('a hidden till answers no shortcut and no scanner', () => {
    expect(payFlow).toContain("useBarcodeScan(!inactive && productsOnly && step === 'what'");
    expect(payFlow).toContain("useBarcodeScan(!inactive && productsOnly && (step === 'how' || step === 'qr')");
    expect(payFlow).toContain("if (inactive || !productsOnly || !wide || step !== 'what') return;");
  });
});

describe('the words', () => {
  it('are there in English and Hindi', () => {
    for (const lang of [en, hi]) {
      for (const k of ['takePayment', 'addItems', 'cancelOrder', 'cancelOrderTitle', 'cancelOrderBody', 'cancelOrderConfirm', 'keepOrder', 'cancelFailed', 'addedToOrder']) {
        expect((lang.pos as Record<string, string>)[k], k).toBeTruthy();
      }
      for (const k of ['addingToOrder', 'stopAdding', 'addToOrder', 'addToOrderShort', 'addingBusy', 'addToOrderFailed']) {
        expect((lang.payFlow.desk as Record<string, string>)[k], k).toBeTruthy();
      }
    }
  });
});

/** QA, 2026-12-29 — ₹100 typed for a dish, 10% off, "Keep payment pending": paid later, the receipt said "@ ₹90" and no discount. */
describe('the receipt of an order paid later', () => {
  const NOW = Date.parse('2026-12-29T06:00:00.000Z');
  type P = NonNullable<Appointment['products']>[number];
  const dosa = (over: Partial<P> = {}): P => ({ id: 'l1', productId: 'dosa', variantId: null, name: 'Dosa + Cheese', priceMinor: '12000', qty: 3, paidMinor: '27000', drawnMinor: '30000', ...over });
  const order = (products: P[]) =>
    buildDailyTokens(
      [{ id: 'o1', startAt: '2026-12-29T05:00:00.000Z', endAt: '2026-12-29T05:00:00.000Z', status: 'completed', serviceName: '', serviceId: null, locationId: 'loc-1', channel: 'counter', paymentMode: null, paymentPending: true, products } as unknown as Appointment],
      'loc-1', {}, NOW,
    )[0]!;
  const copy = { title: 'R', thanks: 'T', services: 'S', products: 'Menu', token: (n: number) => `${n}`, stylist: (n: string) => n, packageName: (t: string) => t, separately: () => '', total: (a: string) => `Total paid: ${a}`, discount: (a: string) => `Discount: −${a}`, extra: (a: string) => `Added: ${a}`, saved: (a: string) => `Saved ${a}`, paidBy: (m: string) => m, seeYou: 'Bye' };
  /** As PosClient builds it: what the order was rung up at, and one discount — what was given then and what is given now. */
  const receipt = (tk: ReturnType<typeof order>, offNow = 0, paid = tk.totalMinor - offNow, took: Array<{ name: string; offMinor: number }> = [], points = 0) => {
    const rung = rungUpItems(tk.items);
    const off = settledOff(rung, offNow, took, paid, points);
    return rowsToText(
      receiptRows({ businessName: null, branchName: null, when: 'now', tokenNo: null, stylist: null, singles: [], pkg: null, products: rung.products, totalMinor: paid, adjustMinor: -off.restMinor, offers: off.offers, taxMinor: off.taxMinor, ...(points > 0 ? { rewards: { redeemedPoints: points / 100, redeemedMinor: points } } : {}), paidBy: 'Cash' }, { ...copy, tax: (a) => `GST added on top: ${a}`, rewardRedeemed: (p, a) => `Points (${p}): −${a}` }, (m) => `₹${m / 100}`),
    );
  };

  it('a total typed up when it was sent: the dish at its price and what was added, with a coupon at payment too (QA, 2026-12-29)', () => {
    const tk = order([dosa({ paidMinor: '40000' })]);
    expect(receipt(tk)).toContain('Added: ₹100\n*Total paid: ₹400*');
    const text = receipt(tk, 8000, 32000, [{ name: 'DROOL20', offMinor: 8000 }]);
    // Jira GRW-801 (UI/UX) — the offers first, then what the counter changed.
    expect(text).toContain('DROOL20: −₹80\nAdded: ₹100\n*Total paid: ₹320*');
    expect(text).toContain('@ ₹100');
  });

  // Review, 2026-12-29 — ₹300 typed up to ₹310, and a buy-get offer of ₹100: the receipt said "Discount −₹90", the order page both.
  it('a total typed up by less than the offer took: both are said, as on the order page', () => {
    const offer = [{ name: 'Buy 2 get 1', offMinor: 10000 }];
    const text = receipt(order([dosa({ paidMinor: '21000' })]), 0, 21000, offer);
    expect(text).toContain('Buy 2 get 1: −₹100\nAdded: ₹10\n*Total paid: ₹210*');
    expect(text).not.toContain('Discount');
    // A dish that does not say what it was drawn at: nobody can say it was typed up, and the order page does not.
    const unsure = receipt(order([dosa({ paidMinor: '21000' }), dosa({ id: 'l2', productId: 'idli', name: 'Idli', qty: 1, paidMinor: '5000', priceMinor: '5000', drawnMinor: null })]), 0, 26000, offer);
    expect(unsure).toContain('Discount: −₹90\n*Total paid: ₹260*');
    expect(unsure).not.toContain('Added');
  });

  it('10% off when it was sent, a coupon and points when it is paid, GST on top: a line each, and they add up', () => {
    // ₹300 − ₹30 = ₹270, 20% coupon −₹54, 30 points −₹30 = ₹186, and 5% GST on that. The order's own GST line was on the ₹270.
    const tk = order([dosa(), { id: 'gst', productId: null, variantId: null, name: 'GST', kind: 'tax', priceMinor: '1350', qty: 1, paidMinor: '1350', drawnMinor: null }]);
    const text = receipt(tk, 5400, 19530, [{ name: 'DROOL20', offMinor: 5400 }], 3000);
    expect(text).toContain('DROOL20: −₹54\nDiscount: −₹30\nPoints (30): −₹30\nGST added on top: ₹9.3\n*Total paid: ₹195.3*');
    expect(text).not.toContain('GST — ');
  });

  it('a buy-get offer the order took when it was sent is named too, and is not called a discount', () => {
    const text = receipt(order([dosa({ paidMinor: '20000' })]), 0, 20000, [{ name: 'Buy 2 get 1', offMinor: 10000 }]);
    expect(text).toContain('Dosa + Cheese × 3 @ ₹100 — ₹300');
    expect(text).toContain('Buy 2 get 1: −₹100\n*Total paid: ₹200*');
    expect(text).not.toContain('Discount');
  });

  it('says the piece price as rung up and one discount: @ ₹100 — ₹300, −₹30, ₹270', () => {
    const tk = order([dosa()]);
    expect(tk.totalMinor).toBe(27000);
    const text = receipt(tk);
    expect(text).toContain('Dosa + Cheese × 3 @ ₹100 — ₹300');
    expect(text).toContain('Discount: −₹30\n*Total paid: ₹270*');
  });

  it('₹20 more off when it is paid is the same one line: −₹50', () => {
    const text = receipt(order([dosa()]), 2000);
    expect(text.match(/Discount/g)).toHaveLength(1);
    expect(text).toContain('Discount: −₹50\n*Total paid: ₹250*');
  });

  it('the same dish added later at another price is not averaged into a price nobody typed', () => {
    const text = receipt(order([dosa({ qty: 1, paidMinor: '9000', drawnMinor: '10000' }), dosa({ id: 'l2', qty: 1, paidMinor: '12000', drawnMinor: '12000' })]));
    expect(text).toContain('Dosa + Cheese × 2 — ₹220');
    expect(text).not.toContain('@');
    expect(text).toContain('Discount: −₹10\n*Total paid: ₹210*');
  });

  it('an order from before, or from an API behind, reads as it did', () => {
    const text = receipt(order([dosa({ drawnMinor: null })]));
    expect(text).toContain('Dosa + Cheese × 3 @ ₹90 — ₹270');
    expect(text).not.toContain('Discount');
  });

  it('is what the POS builds, for an order from the Queue and for a table’s bill', () => {
    const pos = readFileSync(resolve(__dirname, 'PosClient.tsx'), 'utf8');
    expect(pos).toContain('const rung = rungUpItems(tk.items);');
    expect(pos).toContain('products: rung.products,');
    expect(pos).toContain('const off = settledOff(rung, billOff.offMinor, settled.offers?.applied ?? [], paidMinor, discountMinor);');
    expect(pos).toContain('adjustMinor: -off.restMinor,');
    expect(pos).toContain('offers: off.offers,');
    expect(pos).toContain('taxMinor: off.taxMinor,');
    // The % is said only when it is the whole of the discount.
    expect(pos).toContain('discountPct: billOff.offMinor > 0 && off.restMinor === billOff.offMinor ? billOff.pct : null,');
    expect(pos).toContain('const amounts = orderLineAmounts(lines);');
  });
});
