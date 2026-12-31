import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { DIARY_AREAS, type PageGrid } from '../lib/areas';
import { backCloser, type BackHistory, type BackWindow } from '../lib/back-closes';
import { localiseApiMessage } from '../lib/api-messages';
import { canSee } from '../lib/nav-policy';
import { leftToSell, maySellExpired } from '../lib/till-expiry';
import type { Product } from '../lib/api-types';
import { mayThrowAway, mayTurnExpiryOff } from '../products/throw-away-words';
import { groupOf, readDraft } from './deliveries/delivery-draft';
import { mayHold } from './find-batch/find-batch-words';
import { mayReopenOrder, orderMoved } from './orders/receipt-words';
import { payFromTill, tillChoice } from './to-pay/pay-words';

/**
 * Jira GRW-773 · GRW-774 — QA round 3 (qa-develop-2026-12-07): one case per web finding, and per web half of an owner default. Each
 * failed before its fix.
 */
const root = join(__dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const messages = (lang: 'en' | 'hi') => JSON.parse(readFileSync(join(root, '../../messages', `${lang}.json`), 'utf8'));
const TODAY = '2026-12-07';
const SHOP = { ...DIARY_AREAS, bookings: false, services: false, shop: true, stock: true, buying: true };
const withGrid = (pages: PageGrid) => ({ ...SHOP, pages });

describe('#3 — cash paid now on Stock came in asks "From the till\'s cash?"', () => {
  it('cash paid today asks, ticked to start; the answer is what is sent', () => {
    expect(tillChoice('cash', true, TODAY, TODAY)).toEqual({ ask: true, send: true, earlier: false });
    expect(tillChoice('cash', false, TODAY, TODAY)).toEqual({ ask: true, send: false, earlier: false });
    expect(tillChoice('upi', true, TODAY, TODAY)).toEqual({ ask: false, send: undefined, earlier: false });
  });
  it('the sheet draws the same box as the Pay sheet and sends `payFromTill` with the payment', () => {
    const sheet = read('stock/deliveries/DeliverySheet.tsx');
    expect(sheet).toMatch(/const \[fromTill, setFromTill\] = useState\(true\)/);
    expect(sheet).toMatch(/till\.ask \? \(\s*<label className="pay-till">/);
    expect(sheet).toMatch(/payFromTill: till\.send/);
    // A back-dated bill still asks: cash from the till left it today, and the API dates that payment today.
    expect(sheet).toMatch(/const till = tillChoice\(payMode, fromTill\);/);
    for (const lang of ['en', 'hi'] as const) expect(messages(lang).buying.pay.fromTill).toBeTruthy();
  });
});

describe('#16 (web half) — a till payment is today\'s; one dated earlier never came out of today\'s till', () => {
  it('cash on an earlier day is not asked and goes as not from the till, on both sheets', () => {
    expect(tillChoice('cash', true, '2026-12-06', TODAY)).toEqual({ ask: false, send: false, earlier: true });
    expect(payFromTill('cash', true, '2026-12-06', TODAY)).toEqual({ fromTill: false });
    expect(payFromTill('cash', true, TODAY, TODAY)).toEqual({ fromTill: true });
    expect(payFromTill('bank', true, '2026-12-06', TODAY)).toEqual({});
    expect(read('stock/suppliers/[id]/SupplierAccountView.tsx')).toMatch(/payFromTill\(mode, fromTill, paidOn, today\)/);
    for (const lang of ['en', 'hi'] as const) expect(messages(lang).buying.pay.notTillEarlier).toBeTruthy();
  });
});

describe('#14 — the Save bar counts the money before every date is in', () => {
  it('12 at ₹450 with no date yet is ₹5,400, and the date is still asked for on the line', () => {
    const g = groupOf({ id: 'whey', name: 'Whey', stock: 0, costMinor: null, hasExpiry: true } as unknown as Product);
    g.sizes[0] = { ...g.sizes[0]!, qty: '12', price: '450' };
    const d = readDraft([g], TODAY);
    expect(d.goodsMinor).toBe(540000);
    expect(d.problems.get(g.key)).toBe('dateNeeded');
    expect(d.lines).toHaveLength(0);
  });
});

/** A history that behaves like a browser's: back() is answered later, with a popstate. */
function fakeBrowser() {
  const entries: unknown[] = [{ __NA: true }];
  let at = 0;
  const pops: Array<() => void> = [];
  const timers: Array<() => void> = [];
  const history: BackHistory = {
    get state() {
      return entries[at];
    },
    get length() {
      return entries.length;
    },
    pushState: (data) => {
      entries.splice(at + 1);
      entries.push(data);
      at++;
    },
    back: () => {
      timers.push(() => {
        if (at === 0) return;
        at--;
        for (const f of [...pops]) f();
      });
    },
  };
  const win: BackWindow = {
    addEventListener: (_t, fn) => pops.push(fn),
    removeEventListener: (_t, fn) => pops.splice(pops.indexOf(fn), 1),
    setTimeout: (fn) => timers.push(fn),
  };
  const tick = () => {
    while (timers.length) timers.shift()!();
  };
  const pressBack = () => {
    at--;
    for (const f of [...pops]) f();
  };
  /** The page is read again: Next writes the entry's state anew and drops the sheet's mark. */
  const refresh = () => void (entries[at] = { __NA: true });
  return { history, win, tick, pressBack, refresh, depth: () => at };
}

describe('#8 — the phone\'s Back closes a sheet, not the page', () => {
  it('opening adds one entry; Back closes the sheet and leaves the page where it was', () => {
    const b = fakeBrowser();
    const onClose = vi.fn();
    backCloser(b.history, b.win, () => onClose);
    expect(b.depth()).toBe(1);
    b.pressBack();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(b.depth()).toBe(0);
  });
  it('while saving, Back keeps the sheet (its entry is put back)', () => {
    const b = fakeBrowser();
    const onClose = vi.fn();
    backCloser(b.history, b.win, () => undefined);
    b.pressBack();
    expect(onClose).not.toHaveBeenCalled();
    expect(b.depth()).toBe(1);
  });
  it('closed by Cancel, the entry is taken off, so the next Back leaves the page as before', () => {
    const b = fakeBrowser();
    const onClose = vi.fn();
    const m = backCloser(b.history, b.win, () => onClose);
    m.dispose();
    b.tick();
    expect(b.depth()).toBe(0);
    expect(onClose).not.toHaveBeenCalled();
  });
  it('a sheet mounted again at once (a re-render) keeps the one entry: Back closes it, and the next Back leaves', () => {
    const b = fakeBrowser();
    const first = backCloser(b.history, b.win, () => vi.fn());
    first.dispose();
    backCloser(b.history, b.win, () => vi.fn());
    b.tick();
    expect(b.depth()).toBe(1);
  });
  it('a save that moves on takes the entry off first and waits, never closing twice', async () => {
    const b = fakeBrowser();
    const onClose = vi.fn();
    const m = backCloser(b.history, b.win, () => onClose);
    const left = m.leave();
    b.tick();
    await left;
    expect(b.depth()).toBe(0);
    expect(onClose).not.toHaveBeenCalled();
  });
  it('the app left and opened again while the sheet is open: Cancel and a save still take the entry off (review, 29 Dec 2026)', async () => {
    const cancelled = fakeBrowser();
    const sheet = backCloser(cancelled.history, cancelled.win, () => vi.fn());
    cancelled.refresh();
    sheet.dispose();
    cancelled.tick();
    expect(cancelled.depth()).toBe(0);

    const saving = fakeBrowser();
    const other = backCloser(saving.history, saving.win, () => vi.fn());
    saving.refresh();
    const left = other.leave();
    saving.tick();
    await left;
    expect(saving.depth()).toBe(0);
  });
  it('the five buying sheets use it', () => {
    for (const f of ['stock/deliveries/DeliverySheet.tsx', 'stock/suppliers/[id]/SupplierAccountView.tsx', 'stock/deliveries/SendBackSheet.tsx', 'stock/suppliers/ShopSuppliers.tsx']) {
      expect(read(f)).toMatch(/useBackCloses\(busy \? undefined : /);
    }
    expect(read('stock/deliveries/DeliverySheet.tsx')).toMatch(/await leave\(\);\s*onSaved\(saved/);
  });
});

describe('#9 — an order that moved on another phone is shown as it is now', () => {
  it('a 409 reads the order again beside the refusal', () => {
    expect(orderMoved(409)).toBe(true);
    expect(orderMoved(400)).toBe(false);
    const view = read('stock/orders/OrderView.tsx');
    expect(view.match(/if \(refusedFor\(err\)\)/g)?.length).toBe(4);
    expect(view).toMatch(/onOrderClosed=\{\(text\) => \{\s*setReceiving\(false\);/);
  });
  it('Stock came in on a cancelled or done order closes the sheet and hands the page the refusal', () => {
    expect(read('stock/deliveries/DeliverySheet.tsx')).toMatch(/err\.code === 'order_cancelled' \|\| err\.code === 'order_done'\)\) \{[^}]*onOrderClosed\(err\.message\)/);
  });
});

describe('#10 — the phone till\'s refusal stays on screen', () => {
  it('the phone\'s messages are pinned above the tiles', () => {
    expect(read('appointments/new/PayFlow.tsx')).toMatch(/exp-till-notes\$\{all \? ' is-pinned' : ''\}/);
    expect(read('styles/99-expiry.css')).toMatch(/\.exp-till-notes\.is-pinned \{\s*position: sticky;\s*top: 0;/);
  });
});

describe('#11 — a till tile says how many can be sold', () => {
  const whey = { id: 'whey', stock: 30, expired: { qty: 20, on: '2026-12-01', since: '2026-12-01' } } as unknown as Product;
  it('30 on the shelf, 20 expired or held: 10 left; after Sell anyway, 30', () => {
    expect(leftToSell(whey)).toBe(10);
    expect(leftToSell(whey, null, (k) => k === 'p:whey')).toBe(30);
    expect(leftToSell({ id: 'bar', stock: 7 } as unknown as Product)).toBe(7);
  });
  it('sizes: each size\'s own refused units come off the product\'s count', () => {
    const tee = {
      id: 'tee',
      stock: 12,
      sizes: [
        { id: 's', stock: 5, expired: { qty: 2, on: null, since: null, held: 2 } },
        { id: 'm', stock: 7 },
      ],
    } as unknown as Product;
    expect(leftToSell(tee)).toBe(10);
    expect(leftToSell(tee, (tee.sizes as never[])[0])).toBe(3);
  });
  it('every till list uses it', () => {
    expect(read('appointments/new/PayFlow.tsx')).toMatch(/t\('left', \{ n: leftToSell\(p, null, \(k\) => sellAnyway\.has\(k\)\) \}\)/);
    expect(read('appointments/new/DeskServiceGrid.tsx')).toMatch(/t\('left', \{ n: leftToSell\(p\) \}\)/);
    expect(read('appointments/new/SizeSheet.tsx')).toMatch(/t\('left', \{ n: leftToSell\(product, size\) \}\)/);
    expect(read('components/ServiceSheet.tsx')).toMatch(/t\('left', \{ n: leftToSell\(p\) \}\)/);
  });
});

describe('#12 · #20 — Throw away never blames a sale that did not happen', () => {
  it('"gone meanwhile" names both ways a piece leaves the shelf, in both languages', () => {
    for (const lang of ['en', 'hi'] as const) {
      const ta = messages(lang).products.throwAway;
      expect(ta.allSold).not.toMatch(/were sold just now|अभी बिक गए}}$/);
      expect(ta.soldMeanwhile).not.toMatch(/were sold just now/);
    }
    expect(messages('en').products.throwAway.allSold).toMatch(/thrown away/);
    expect(messages('en').products.throwAway.soldMeanwhile).toMatch(/thrown away/);
  });
  it('a batch dated today is "still in date", not "isn\'t expired any more"', () => {
    expect(messages('en').products.throwAway.notExpired).toBe('This batch is still in date');
    expect(messages('hi').products.throwAway.notExpired).not.toMatch(/अब एक्सपायर्ड नहीं/);
  });
  it('#7 — a batch that left the shelf refuses only a LOWER count now: the words say that, not "change the count"', () => {
    for (const lang of ['en', 'hi'] as const) {
      const d = messages(lang).buying.dates;
      expect(d.batchSold).not.toMatch(/change the count instead|इसकी जगह गिनती बदलें/);
      expect(d.batchSoldNo).not.toMatch(/change the count instead|इसकी जगह गिनती बदलें/);
    }
    expect(messages('en').buying.dates.batchSold).toMatch(/sold or thrown away/);
  });
  it('#7 — a saved dated line says what a date change moves, in both languages', () => {
    expect(read('stock/deliveries/DeliverySheet.tsx')).toMatch(/g\.hasExpiry && s\.lineId && s\.savedDates && s\.savedDates\.length > 0 && came \? <span className="ks-hint dlv-date-move">\{td\('moveHint'\)\}/);
    for (const lang of ['en', 'hi'] as const) expect(messages(lang).buying.dates.moveHint).toBeTruthy();
  });
  it('a delivery whose pieces were thrown away says so (the API\'s new sentence, in Hindi too)', () => {
    const en = '2 of these are already sold or thrown away — change the count instead';
    expect(localiseApiMessage(en, 'hi')).not.toBe(en);
  });
});

describe('API round 3 sentences — said in Hindi too', () => {
  it('a hidden character, and Find a batch\'s minute limit', () => {
    for (const en of ['That has a hidden character in it. Type it again.', 'Wait a minute, then search again.', 'Wait a minute, then download again.']) {
      expect(localiseApiMessage(en, 'hi')).not.toBe(en);
    }
  });
  it('Find a batch says the 429 sentence, not "couldn\'t load"', () => {
    expect(read('stock/find-batch/FindBatch.tsx')).toMatch(/err\.status === 429\) setSlowDown\(err\.message\)/);
  });
  it('the admin log names a page of Find a batch that showed phones', () => {
    expect(readFileSync(join(root, '../admin/lib/audit-fields.ts'), 'utf8')).toMatch(/'stock\.batch_trace_viewed': 'Batch customers viewed'/);
    expect(readFileSync(join(root, '../admin/components/AuditLogList.tsx'), 'utf8')).toMatch(/'stock\.batch_trace_viewed',/);
  });
});

describe('#13 — the Pay sheet\'s "You owe" follows a refusal', () => {
  it('the amount the API said is shown at once, and the page reads the account again', () => {
    const view = read('stock/suppliers/[id]/SupplierAccountView.tsx');
    expect(view).toMatch(/const balanceMinor = owedSaid \?\? account\.balanceMinor;/);
    expect(view).toMatch(/setOwedSaid\(body\.owedMinor\);\s*onStale\?\.\(\);/);
    expect(view).toMatch(/onStale=\{\(\) => void load\(\)\}/);
  });
});

describe('#18 — 44px targets at 344px, and To buy\'s bar in two lines', () => {
  it('buying sheets\' footer buttons and the date chips are 44px on a phone', () => {
    expect(read('styles/99-deliveries.css')).toMatch(/@media \(max-width: 860px\) \{\s*\.ks-sheet \.prd-sheet-footer \.btn,\s*\.exs-chips \.prd-chip \{\s*min-height: 2\.75rem;/);
  });
  it('To buy\'s pinned bar puts its buttons on one row', () => {
    const css = read('styles/99-supplier-orders.css');
    expect(css).toMatch(/\.ro-bar\.srp-bar \{\s*flex-direction: row;\s*flex-wrap: wrap;/);
    expect(css).toMatch(/\.ro-bar \.sor-make \{\s*display: contents;/);
    expect(css).toMatch(/\.ro-bar \.sor-make \.btn-primary \{\s*flex: 1 1 0;/);
  });
});

describe('photo — a bill\'s photo is cost', () => {
  it('a role that is not sent the cost is not shown the photo, nor offered to add one', () => {
    const view = read('stock/deliveries/DeliveryView.tsx');
    expect(view).toMatch(/\{seesCost \? \(\s*<div className="prd-field">\s*<span className="prd-field-label">\{t\('photo'\)\}/);
    expect(view).toMatch(/\{writesMoney \? \(\s*<label className="btn btn-ghost ks-photo"/);
  });
});

describe('#1 (web half) — owner/manager-only expiry and buying controls are the BUILT-IN roles\'', () => {
  const managerLike = { services: 'manage', reports: 'view' } as PageGrid;
  it('a custom role that works like Manager is not offered them', () => {
    expect(mayThrowAway('manager', managerLike)).toBe(false);
    expect(mayTurnExpiryOff('manager', managerLike)).toBe(false);
    expect(maySellExpired('manager', managerLike)).toBe(false);
    expect(mayHold('manager', managerLike)).toBe(false);
    expect(mayReopenOrder('manager', managerLike)).toBe(false);
    expect(canSee('/stock/find-batch', 'manager', undefined, true, withGrid(managerLike))).toBe(false);
  });
  it('the built-in owner and manager still are', () => {
    expect(mayThrowAway('manager', undefined)).toBe(true);
    expect(maySellExpired('owner', undefined)).toBe(true);
    expect(mayHold(null, undefined)).toBe(true);
    expect(mayReopenOrder('manager', null)).toBe(true);
    expect(canSee('/stock/find-batch', 'manager', undefined, true, SHOP)).toBe(true);
  });
});
