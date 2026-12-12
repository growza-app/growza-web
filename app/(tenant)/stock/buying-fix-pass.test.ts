import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../lib/api';
import type { DeliveryDetail, Product } from '../lib/api-types';
import { DIARY_AREAS, type PageGrid } from '../lib/areas';
import { canSee, seesCost } from '../lib/nav-policy';
import { DATE_REFUSALS, readDates, type DateDraft } from '../lib/receive-dates';
import { keepKeyAfter, keyForBody } from '../lib/request-key';
import { confirmShows, ledgerKindKey, mayChangeShelf } from '../products/throw-away-words';
import { groupsOf, readDraft } from './deliveries/delivery-draft';
import { mayDiscardHeld } from './find-batch/find-batch-words';
import { sendBackWhen } from './deliveries/send-back-text';
import { goneLine, mayReopenOrder, settleKey } from './orders/receipt-words';
import { localiseApiMessage } from '../lib/api-messages';
import { formatAuditAction, UNLABELLED_ACTION } from '../../admin/lib/audit-fields';

/**
 * Jira GRW-773 · GRW-774 — the fix pass after the code review of Buying (775–781) and Expiry (782–788): one case per web finding and
 * per web half of an owner default. Each failed before its fix.
 */
const root = join(__dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const messages = (lang: 'en' | 'hi') => JSON.parse(readFileSync(join(root, '../../messages', `${lang}.json`), 'utf8'));
const SHOP = { ...DIARY_AREAS, bookings: false, services: false, shop: true, stock: true, buying: true };
const withGrid = (pages: PageGrid) => ({ ...SHOP, pages });

describe('review #3 · #4 · D9 — a viewer who is sent no cost is not offered what is nothing but cost', () => {
  const stockKeeper = withGrid({ services: 'manage' });
  const withReports = withGrid({ services: 'manage', reports: 'view' });

  it('seesCost says what the API’s viewerSeesCost says', () => {
    expect(seesCost(null)).toBe(true);
    expect(seesCost('owner')).toBe(true);
    expect(seesCost('manager')).toBe(true);
    expect(seesCost('manager', undefined, stockKeeper)).toBe(false);
    expect(seesCost('manager', undefined, withReports)).toBe(true);
    expect(seesCost('receptionist')).toBe(false);
    expect(seesCost('receptionist', ['sales'])).toBe(true);
  });

  it('What I owe and a supplier’s account are closed to the stock keeper; the suppliers list and deliveries stay open', () => {
    expect(canSee('/stock/to-pay', 'manager', undefined, true, stockKeeper)).toBe(false);
    expect(canSee('/stock/suppliers/s-1', 'manager', undefined, true, stockKeeper)).toBe(false);
    expect(canSee('/stock/suppliers', 'manager', undefined, true, stockKeeper)).toBe(true);
    expect(canSee('/stock/deliveries', 'manager', undefined, true, stockKeeper)).toBe(true);
    expect(canSee('/stock/to-pay', 'manager', undefined, true, withReports)).toBe(true);
    expect(canSee('/stock/suppliers/s-1', 'manager', undefined, true, withReports)).toBe(true);
    expect(canSee('/stock/to-pay', 'owner', undefined, true, SHOP)).toBe(true);
  });

  it('the supplier page guards under its own address, so the screen guard asks the cost too', () => {
    expect(read('stock/suppliers/[id]/page.tsx')).toMatch(/await guardScreen\(`\/stock\/suppliers\/\$\{encodeURIComponent\(id\)\}`\);/);
  });

  it('Stock came in, Change, Send back and Delete are drawn only for a viewer sent the cost', () => {
    expect(read('stock/deliveries/ShopDeliveries.tsx')).toMatch(/const writable = useWritable\(\) && seesCost;/);
    const view = read('stock/deliveries/DeliveryView.tsx');
    expect(view).toMatch(/const writesMoney = writable && seesCost;/);
    expect(view).toMatch(/\{writesMoney \? \(\s*<div className="dlv-actions">/);
    expect(read('products/ProductsList.tsx')).toMatch(/seesCostHere \? \[\{ label: t\('stockCameInLink'\)/);
    expect(read('products/ExpiringBatches.tsx')).toMatch(/const maySendBack = mayThrow && seesCost && mayOpen/);
  });
});

describe('review #7 — Find a batch is the owner’s and a manager’s, by address too', () => {
  it('a desk or a staff login is not offered it; nor (QA round 3 #1) a custom role that works like Manager', () => {
    expect(canSee('/stock/find-batch', 'receptionist', undefined, true, withGrid({ services: 'manage', reports: 'view' }))).toBe(false);
    expect(canSee('/stock/find-batch', 'staff', undefined, true, withGrid({ services: 'manage', reports: 'view' }))).toBe(false);
    expect(canSee('/stock/find-batch', 'manager', undefined, true, withGrid({ services: 'manage' }))).toBe(false);
    expect(canSee('/stock/find-batch', 'manager', undefined, true, SHOP)).toBe(true);
    expect(canSee('/stock/find-batch', 'owner', undefined, true, SHOP)).toBe(true);
  });
});

describe('review #8 — the expiry switch and split follow the API’s rule', () => {
  it('owner, manager, or a role holding Stock at Change; nobody else', () => {
    expect(mayChangeShelf(null)).toBe(true);
    expect(mayChangeShelf('manager')).toBe(true);
    expect(mayChangeShelf('receptionist')).toBe(false);
    expect(mayChangeShelf('receptionist', { services: 'view' })).toBe(false);
    expect(mayChangeShelf('receptionist', { services: 'manage' })).toBe(true);
    expect(read('products/ExpiryPanel.tsx')).toMatch(/const writable = useWritable\(\) && mayChangeShelf\(session\?\.role, session\?\.areas\?\.pages\);/);
  });
});

describe('review #6 — the one-batch throw-away confirm names what "How many" says', () => {
  it('2 of 10 says 2 and a fifth of the cost; blank or bad says the whole batch', () => {
    expect(confirmShows('2', 10, 15000)).toEqual({ n: 2, costMinor: 3000 });
    expect(confirmShows('', 10, 15000)).toEqual({ n: 10, costMinor: 15000 });
    expect(confirmShows('11', 10, 15000)).toEqual({ n: 10, costMinor: 15000 });
    expect(confirmShows('3', 10, null)).toEqual({ n: 3, costMinor: null });
    expect(read('products/ThrowAwayDialog.tsx')).toMatch(/n: one!\.n/);
  });
});

describe('review #9 — Make orders orders what is on screen, once', () => {
  it('the same body keeps its id; a changed body gets a new one', () => {
    const slot = { key: null as string | null, body: null as string | null };
    const a = keyForBody(slot, '[1]');
    expect(keyForBody(slot, '[1]')).toBe(a);
    const b = keyForBody(slot, '[1,2]');
    expect(b).not.toBe(a);
  });

  it('a branch change clears the ticks, and an id already saved goes to the orders instead of showing red', () => {
    const src = read('stock/order/OrderClient.tsx');
    expect(src).toMatch(/setScope\(branch\);\s*\/\/[^\n]*\n\s*setTicked\(\{\}\);/);
    expect(src).toMatch(/if \(isStockRepeat\(e\)\) \{[\s\S]*?router\.push\('\/stock\/orders'\);/);
  });
});

describe('review #10 — Hold keeps its id after a dropped answer, and the page reads again', () => {
  it('a refusal drops the id; a network fault or a server error keeps it', () => {
    expect(keepKeyAfter(new TypeError('Failed to fetch'))).toBe(true);
    expect(keepKeyAfter(new ApiError(502, 'down'))).toBe(true);
    expect(keepKeyAfter(new ApiError(409, 'no'))).toBe(false);
    const src = read('stock/find-batch/FindBatch.tsx');
    expect(src).toMatch(/if \(!keepKeyAfter\(err\)\) holdKey\.current = null;/);
    expect(src).toMatch(/retry\(\);\s*\} finally/);
  });
});

describe('review #11 · #12 — money and time in the reader’s and the business’s terms', () => {
  it('the Expired list says the cost in the reader’s language', () => {
    expect(read('products/ExpiringBatches.tsx')).toContain("formatMoney(b.costMinor, 'INR', locale)");
  });

  it('a send-back’s time is the business’s, not the phone’s', () => {
    const iso = '2026-12-05T20:00:00.000Z'; // 01:30 on 6 Dec in India
    expect(sendBackWhen(iso, 'Asia/Kolkata', 'en')).toMatch(/6 Dec.*1:30/);
    expect(sendBackWhen(iso, 'UTC', 'en')).toMatch(/5 Dec.*8:00/);
    expect(read('stock/deliveries/DeliveryView.tsx')).toContain('sendBackWhen(b.createdAt, session?.timezone, locale)');
  });
});

describe('review #2 · #13 — dates on a saved delivery line', () => {
  const row = (expires: string, qty = '', batch = ''): DateDraft => ({ key: `k${expires}${qty}`, expires, batch, qty });
  const saved = [{ qty: 10, expiresOn: '2026-11-30', batchNo: 'B-1' }];

  it('a date that passed since stays when no more of it came (the API’s rule); more of it is refused', () => {
    expect(readDates({ lineId: 'l1', dates: [row('30/11/2026', '', 'b-1')], savedDates: saved }, 10, '2026-12-06')).toMatchObject({ ok: true });
    expect(readDates({ lineId: 'l1', dates: [row('30/11/2026', '', 'B-1')], savedDates: saved }, 8, '2026-12-06')).toMatchObject({ ok: true });
    expect(readDates({ lineId: 'l1', dates: [row('30/11/2026', '', 'B-1')], savedDates: saved }, 11, '2026-12-06')).toEqual({ ok: false, problem: 'expired' });
    // Another batch number on that date is new stock.
    expect(readDates({ lineId: 'l1', dates: [row('30/11/2026', '', 'B-2')], savedDates: saved }, 10, '2026-12-06')).toEqual({ ok: false, problem: 'expired' });
    // A new line never carries a past date.
    expect(readDates({ dates: [row('30/11/2026', '', 'B-1')], savedDates: saved }, 10, '2026-12-06')).toEqual({ ok: false, problem: 'expired' });
  });

  it('a saved delivery opened again carries its saved dates, so readDraft lets the bill be fixed', () => {
    const soap = { id: 'p-soap', name: 'Soap', priceMinor: '5000', costMinor: '3000', stock: 10, hasExpiry: true, barcode: null, sku: null } as unknown as Product;
    const d = {
      id: 'd1',
      lines: [{ id: 'l1', productId: 'p-soap', variantId: null, name: 'Soap', sizeLabel: null, qty: 10, priceMinor: 3000, stock: 10, batches: saved }],
    } as unknown as DeliveryDetail;
    const groups = groupsOf(d, [soap]);
    expect(groups[0]!.sizes[0]!.savedDates).toEqual(saved);
    const out = readDraft(groups, '2026-12-06');
    expect([...out.problems.values()]).toEqual([]);
    expect(out.lines[0]).toMatchObject({ id: 'l1', qty: 10, batches: [{ qty: 10, expiresOn: '2026-11-30', batchNo: 'B-1' }] });
  });

  it('more than 20 dates is said in the reader’s language, and the API’s too_many_dates maps to it', () => {
    const many = Array.from({ length: 21 }, (_, i) => row(`${String(i + 1).padStart(2, '0')}/01/2028`, '1'));
    expect(readDates({ dates: many }, 21, '2026-12-06')).toEqual({ ok: false, problem: 'tooManyDates' });
    expect(DATE_REFUSALS.too_many_dates).toBe('tooManyDates');
    expect(messages('en').buying.dates.tooManyDates).toBeTruthy();
    expect(messages('hi').buying.dates.tooManyDates).toBeTruthy();
  });
});

describe('review #5 — an order line whose product was deleted is kept, never dropped by a Save', () => {
  it('the draft keeps it, and Save says so instead of sending the order without it', () => {
    expect(goneLine([{ productId: 'p', name: 'Socks', sizeLabel: 'M' }])).toBeNull();
    expect(goneLine([{ productId: 'p', name: 'Socks', sizeLabel: null }, { productId: null, name: 'Caps', sizeLabel: 'Red' }])).toBe('Caps · Red');
    const src = read('stock/orders/OrderView.tsx');
    expect(src).not.toMatch(/\.filter\(\(l\) => l\.productId !== null\)/);
    expect(src).toMatch(/const gone = goneLine\(lines\);\s*if \(gone\) return setError\(t\('goneLine'/);
    expect(messages('en').buying.orders.goneLine).toContain('{name}');
    expect(messages('hi').buying.orders.goneLine).toContain('{name}');
  });
});

describe('D16 · API review #7 — Re-open is the owner’s and a manager’s, with its own request id', () => {
  it('a manager may re-open; the desk may not', () => {
    expect(mayReopenOrder('owner')).toBe(true);
    expect(mayReopenOrder('manager')).toBe(true);
    expect(mayReopenOrder(null)).toBe(true);
    expect(mayReopenOrder('receptionist')).toBe(false);
  });

  it('Close’s id is never sent with Re-open', () => {
    let n = 0;
    const fresh = () => `k${++n}`;
    const close = settleKey(null, 'close', fresh);
    expect(settleKey(close, 'close', fresh)).toBe(close);
    const reopen = settleKey(close, 'reopen', fresh);
    expect(reopen.key).not.toBe(close.key);
  });
});

describe('GRW-787 TODO — the product sheet history says Expired for a throw-away', () => {
  it('a damaged row with reason expired reads "Expired — thrown away"', () => {
    expect(ledgerKindKey({ kind: 'damaged', reason: 'expired' })).toBe('thrownExpired');
    expect(ledgerKindKey({ kind: 'damaged', reason: null })).toBe('damaged');
    expect(ledgerKindKey({ kind: 'sold' })).toBe('sold');
    expect(messages('en').products.ledger.kind.thrownExpired).toBe('Expired — thrown away');
    expect(messages('hi').products.ledger.kind.thrownExpired).toBeTruthy();
  });
});

describe('GRW-785/786 TODO — the laptop Home tells expired items sent on online orders too', () => {
  it('the laptop’s Needs attention list carries the card, not only the phone', () => {
    const src = read('components/home/ShopHome.tsx');
    expect(src).toMatch(/if \(data\?\.expiredOnline && data\.expiredOnline\.units > 0 && can\('\/orders'\)\) \{\s*attention\.push\(/);
  });
});

describe('owner default (review-api-expiry #4) — a held batch still in date can be thrown away from Find a batch', () => {
  const held = { heldAt: '2026-12-05T10:00:00.000Z', onShelf: 10, expiresOn: '2027-06-30', productGone: false };
  it('offered for a held, dated batch with units; never for one not held, empty, undated or of a deleted product', () => {
    expect(mayDiscardHeld(held)).toBe(true);
    expect(mayDiscardHeld({ ...held, heldAt: null })).toBe(false);
    expect(mayDiscardHeld({ ...held, onShelf: 0 })).toBe(false);
    expect(mayDiscardHeld({ ...held, expiresOn: null })).toBe(false);
    expect(mayDiscardHeld({ ...held, productGone: true })).toBe(false);
  });

  it('the confirm asks why (Recalled by default, or Damaged) and sends it as the API’s `reason`', () => {
    const dialog = read('products/ThrowAwayDialog.tsx');
    expect(dialog).toContain("useState<'recalled' | 'damaged'>('recalled')");
    expect(dialog).toContain('...(batch.heldBatchNo !== undefined ? { reason: heldReason } : {})');
    expect(read('stock/find-batch/FindBatch.tsx')).toMatch(/canHold && mayDiscardHeld\(b\)/);
    for (const lang of ['en', 'hi'] as const) {
      const m = messages(lang);
      for (const k of ['confirmHeld', 'whyHeld', 'whyRecalled', 'whyDamaged']) expect(m.products.throwAway[k], `${lang} ${k}`).toBeTruthy();
      expect(m.buying.findBatch.throwAway).toBeTruthy();
      expect(m.products.ledger.kind.thrownRecalled).toBeTruthy();
    }
  });
});

describe('D23 — cash paid to a supplier comes off the cash drawer', () => {
  it('the day sheet draws the line and counts a day that only paid out as one when cash moved', () => {
    const drawer = read('components/home/CashDrawer.tsx');
    expect(drawer).toMatch(/\(d\.paidOutMinor \?\? 0\) > 0/);
    expect(drawer).toContain('{t.cashPaidSuppliers}');
    expect(read('lib/home-copy.ts')).toMatch(/cashPaidSuppliers: S\('Cash paid to suppliers', '[^']+'\)/);
  });
});

describe('API fix pass 8332d334 — its new sentences and audit action reach the dashboard', () => {
  it('GRW-783 old_line_dates is said in Hindi, the line name kept', () => {
    const en = "Rice 5kg came in before dates were switched on, so dates can't be added to it here. Leave its dates empty, or split them on the product.";
    expect(localiseApiMessage(en, 'hi')).toMatch(/^Rice 5kg तारीखें चालू होने से पहले/);
    expect(localiseApiMessage(en.replace('Rice 5kg', 'This line'), 'hi')).toMatch(/^यह लाइन /);
    expect(localiseApiMessage('Stock with no date or batch number cannot be held. Give it its date first, then hold that batch.', 'hi')).not.toMatch(/^Stock/);
  });

  it('D44 stock.warn_days_set has a filter entry and a label', () => {
    expect(read('../admin/components/AuditLogList.tsx')).toContain("'stock.warn_days_set'");
    expect(formatAuditAction('stock.warn_days_set')).not.toBe(UNLABELLED_ACTION);
  });
});
