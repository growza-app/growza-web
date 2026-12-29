import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { canSee, gridCanSee } from '../lib/nav-policy';
import { homeCopy } from '../lib/home-copy';
import { buildDailyTokens, formatTokenNo, mayTakeReturns, posModeOf, posQueueStorageKey, returnLookbackFrom } from './pos-helpers';
import type { Appointment } from '../lib/api-types';

const src = (rel: string) => readFileSync(resolve(__dirname, rel), 'utf8');

describe('who is offered the POS tab', () => {
  it('gives it to whoever may open the till, and to nobody else', () => {
    expect(canSee('/pos', 'owner')).toBe(true);
    expect(canSee('/pos', 'manager')).toBe(true);
    expect(canSee('/pos', 'receptionist')).toBe(true);
    expect(canSee('/pos', 'staff')).toBe(false);
  });

  it('is exactly the answer the old till address gave, for every role', () => {
    for (const role of ['owner', 'manager', 'receptionist', 'staff'] as const) {
      expect(canSee('/pos', role)).toBe(canSee('/products/sell', role));
    }
  });

  it('opens only once the business is live', () => {
    expect(canSee('/pos', 'owner', undefined, false)).toBe(false);
    expect(canSee('/pos', 'owner', undefined, true)).toBe(true);
  });
});

describe('the role grid treats POS as the till', () => {
  const grid = { bookings: 'manage', clients: 'none', services: 'manage', offers: 'none', staff: 'none', attendance: 'none', reports: 'none', settings: 'none' } as const;
  it('opens for a role holding Bookings and Stock at Change, and for no one without both', () => {
    expect(gridCanSee('/pos', grid)).toBe(true);
    expect(gridCanSee('/pos', { ...grid, services: 'none' })).toBe(false);
    expect(gridCanSee('/pos', { ...grid, bookings: 'none' })).toBe(false);
  });
  it('needs Change, not See: there is no read-only till', () => {
    expect(gridCanSee('/pos', { ...grid, bookings: 'view' })).toBe(false);
  });
});

describe('Return mode follows the refund rule the API enforces', () => {
  it('owner, manager and a session with no role may take returns', () => {
    expect(mayTakeReturns('owner')).toBe(true);
    expect(mayTakeReturns('manager')).toBe(true);
    expect(mayTakeReturns(null)).toBe(true);
  });

  it('a front desk may only when the owner has opened Sales to them', () => {
    expect(mayTakeReturns('receptionist')).toBe(false);
    expect(mayTakeReturns('receptionist', ['todo', 'overview'])).toBe(false);
    expect(mayTakeReturns('receptionist', ['sales'])).toBe(true);
  });

  it('a member who holds a role may when the role can change Reports (owner, 13 Nov 2026), and not otherwise', () => {
    expect(mayTakeReturns('manager', undefined, { reports: 'manage', bookings: 'manage' })).toBe(true);
    expect(mayTakeReturns('receptionist', ['sales'], { bookings: 'manage', clients: 'manage' })).toBe(false);
    expect(mayTakeReturns('manager', undefined, { reports: 'view' })).toBe(false);
    // An older caller passing only "holds a role" stays closed.
    expect(mayTakeReturns('manager', undefined, true)).toBe(false);
  });

  it('a stylist never may', () => {
    expect(mayTakeReturns('staff', ['sales'])).toBe(false);
  });

  it('?mode=return opens Return only for someone who may use it', () => {
    expect(posModeOf('return', true)).toBe('return');
    expect(posModeOf('return', false)).toBe('sell');
    expect(posModeOf(undefined, true)).toBe('sell');
    expect(posModeOf('anything', true)).toBe('sell');
  });
});

describe('how far back Return looks', () => {
  it('is 60 days when the window is shorter, the whole window when it is longer', () => {
    expect(returnLookbackFrom('2026-10-22', 7)).toBe('2026-08-24');
    expect(returnLookbackFrom('2026-10-22', 59)).toBe('2026-08-24');
    expect(returnLookbackFrom('2026-10-22', 90)).toBe('2026-07-24');
  });

  it('survives a nonsense window', () => {
    expect(returnLookbackFrom('2026-10-22', Number.NaN)).toBe('2026-08-24');
  });
});

describe('the POS tab is wired into every menu', () => {
  it('names itself in English and Hindi', () => {
    expect(homeCopy('en', {}).nav.pos).toBe('POS');
    expect(homeCopy('hi', {}).nav.pos).not.toBe('');
  });

  it('is in the sidebar right under Home, and absent when the business has no products', () => {
    const sidebar = src('../components/Sidebar.tsx');
    expect(sidebar).toContain("...(products === false ? [] : [{ href: '/pos', label: t.nav.pos, icon: <IconPos />, className: 'nav-pos' }])");
    expect(sidebar.indexOf("href: '/pos'")).toBeGreaterThan(sidebar.indexOf("href: '/', label: t.nav.home"));
    expect(sidebar.indexOf("href: '/pos'")).toBeLessThan(sidebar.indexOf("href: '/orders'"));
  });

  it('is the first row of the phone menu, with the same products rule', () => {
    const more = src('../more/page.tsx');
    expect(more).toContain("...(products ? [{ href: '/pos', label: nav.nav.pos, icon: <IconPos /> }] : [])");
  });
});

describe('the POS screen', () => {
  const page = src('./page.tsx');
  const client = src('./PosClient.tsx');

  it('asks what the till always asked: the screen guard, the go-live gate and the payment permission', () => {
    expect(page).toContain("await guardScreen('/pos')");
    expect(page).toContain("await guardLive('/pos')");
    expect(page).toContain("mayUse(me.member?.role, 'visit.recordPayment'");
  });

  it('names the till as a shop does, from the same heading /orders/new uses', () => {
    expect(page).toContain('homeCopy(await serverLang(), me.labels).shop.takeOrder');
    expect(client).toContain('heading={heading}');
  });

  it('draws the Sell | Return tabs only for someone who may take a return', () => {
    expect(client).toContain('{canReturn ? (');
    expect(page).toContain('mayTakeReturns(me.member?.role, me.reportTabs, areas.pages ?? false)');
  });

  it('keeps the till mounted under the return sheet so a sale in progress is never lost', () => {
    expect(client).toContain('<SellProductClient');
    expect(client.indexOf('<SellProductClient')).toBeLessThan(client.indexOf('<ReturnProductSheet'));
  });

  it('reads the bills when Return opens, and only the latest open may answer', () => {
    expect(client).toContain('includeSales: true');
    expect(client).toContain('opened.current');
    expect(client).toContain('setBills(null)');
  });

  it('refreshes shelf stock and queue totals in place when a return or exchange is recorded', () => {
    const sellClient = src('../products/sell/SellProductClient.tsx');
    const payFlow = src('../appointments/new/PayFlow.tsx');
    expect(client).toContain('reloadKey={reloadKey}');
    expect(client).toContain('setReloadKey((k) => k + 1);');
    expect(client).toContain('void loadTodayTokens();');
    expect(sellClient).toContain('reloadKey={reloadKey}');
    expect(payFlow).toContain('if (!reloadKey) return;');
  });

  it('hides daily revenue and per-order money on the Queue board when the desk may not view sales/returns', () => {
    // Owner, 2026-11-03 — the day's total went with the KPI cards; the board now carries no figure of its own,
    // which is the strongest form of this rule. What is left is the money ON a token, still gated.
    expect(client).not.toContain('pos-queue-kpi');
    expect(client).toContain('{canReturn ? <span className="pos-qcard-item-amt">{formatMoney(String(item.paidMinor))}</span> : null}');
    expect(client).toContain('{canReturn ? <strong className="pos-qcard-total">{formatMoney(String(tk.totalMinor))}</strong> : <span />}');
  });

  it('supports toggleable full-screen POS terminal mode with keyboard shortcuts and rich bill drawer', () => {
    const payFlow = src('../appointments/new/PayFlow.tsx');
    const deskGrid = src('../appointments/new/DeskServiceGrid.tsx');
    const posBill = src('../appointments/new/PosBillRows.tsx');
    const css = src('../styles/99-pos.css');
    expect(client).toContain('pos-shell is-fullscreen');
    expect(client).toContain('pos-fs-bar');
    expect(client).toContain('enterFullScreen');
    expect(client).toContain('exitFullScreen');
    expect(client).toContain('requestFullscreen');
    expect(client).toContain("document.addEventListener('fullscreenchange', onFsChange)");
    expect(deskGrid).toContain("e.key === 'F2'");
    expect(deskGrid).toContain('pf-tile-inbill');
    expect(payFlow).toContain("e.key === 'F4'");
    expect(payFlow).toContain("e.key === 'F8'");
    expect(payFlow).toContain("e.key === 'F9'");
    expect(payFlow).toContain('<PosBillRows');
    expect(payFlow).toContain('pos-charge-cta');
    expect(payFlow).toContain('completePosSale');
    expect(payFlow).toContain('guideClient');
    expect(payFlow).toContain('guideMode');
    expect(payFlow).toContain('guideReady');
    expect(payFlow).toContain("t('desk.needPaymentMode')");
    // Owner, 2026-11-03 — with nothing to clear, Back goes Home instead of nowhere. QA 2026-12-29 — only a paid bill is cleared.
    expect(payFlow).toContain("if (productsOnly && lines.length > 0 && (addingTo || step === 'done')) {\n      nextCustomer();\n      return;\n    }");
    expect(posBill).toContain('pos-bill-stepper');
    expect(css).toContain('.pos-shell.is-fullscreen');
    expect(css).toContain('.pos-cat-pills-wrap');
    // Owner, 10 Nov 2026 — the next step is a green hairline and a light fill: no halo, no pulse.
    expect(css).not.toMatch(/pos-step-pulse|pos-cta-ready-pulse/);
  });

  it('gives Back somewhere to arrive when there is no bill to clear', () => {
    // Owner, 2026-11-03 — reported as "the Sell back button is not working". It cleared the bill, and on an
    // empty till that clears nothing and goes nowhere, so an arrow at the top of the screen looked broken.
    expect(src('../appointments/new/PayFlow.tsx')).toContain('if (productsOnly && lines.length > 0 && (');
  });

  it('gives every control on the Queue board a 44px target', () => {
    const css = src('../styles/99-pos.css');
    // "+ New order" was 38px, "Back to queue" 32px and "Mark completed" — the one a desk taps all day — 36px.
    for (const sel of ['.pos-queue-new-btn', '.pos-qcard-recall-btn', '.pos-qcard-complete-btn']) {
      const block = css.slice(css.indexOf(`\n${sel} {`));
      expect(block.slice(0, block.indexOf('}')), sel).toContain('min-height: 2.75rem;');
    }
  });

  it('leaves no POS class on the screen with no styling behind it', () => {
    /*
     * Owner, 2026-11-03 — the check that four regressions in one change got past.
     *
     * Simplifying the Queue board removed markup, and the rules for it were removed by matching class names.
     * Several of those rules were shared blocks — one selector list covering the removed token strip AND
     * classes still on the screen — so taking the block out took the survivors' styling with it. The channel
     * pill lost its tint, the status dots lost their size and rendered as nothing, and three buttons lost
     * their focus ring. Every one of the 4,100 tests passed: not one of them asks whether a class that is
     * rendered has any CSS at all.
     *
     * Both directions, because the mistake runs both ways: a class on the screen with no rule is invisible
     * styling, and a rule with no class is a block waiting to be read as still in use.
     */
    const css = src('../styles/99-pos.css');
    // Only what the markup puts in a `className`, so an import path like `./pos-helpers` is not read as one.
    const inMarkup = new Set(
      // Jira GRW-747 — the Pickup card's own editor is drawn by its own file, inside the card.
      [...(client + src('./PickupCardEdit.tsx')).matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)]
        .flatMap((m) => (m[1] ?? m[2] ?? '').split(/[\s'"`${}?:+]+/))
        .filter((c) => /^pos-[a-z0-9-]+$/.test(c)),
    );
    const inCss = new Set([...css.matchAll(/\.(pos-[a-z0-9-]+)/g)].map((m) => m[1]!));
    /*
     * `pos-fs-exit` is a marker and nothing else: the Exit button takes its whole look from `.pos-fs-btn`
     * beside it, and this name is here only so a reader can find that one button. Anything else that lands
     * in this list is a class whose styling has gone, not a second marker — add to it only when the class
     * genuinely carries no look of its own.
     */
    const markersOnly = new Set(['pos-fs-exit']);
    expect([...inMarkup].filter((c) => !inCss.has(c) && !markersOnly.has(c)), 'rendered, but no CSS').toEqual([]);
    // The other way: a block nobody renders reads as still in use, and the next person edits around it. The
    // till's own screens (the bill drawer, the keypad, the category pills) live in other files, so skip those.
    const elsewhere = /^pos-(bill|cat|step|charge|held|search|filter|wide|kbd|note|fail|tab|body|shell)/;
    expect([...inCss].filter((c) => !inMarkup.has(c) && !elsewhere.test(c)), 'CSS, but nothing renders it').toEqual([]);
  });

  it("puts the till's Back in the bar and keeps the title row off the screen", () => {
    const css = src('../styles/99-pos.css');
    const pay = src('../appointments/new/PayFlow.tsx');
    // The POS asks the flow not to draw its own header, and takes the flow's own `leave` to drive the button —
    // the control moved, what it does did not.
    expect(client).toContain('hideHead');
    expect(client).toContain('leaveRef={leaveRef}');
    expect(client).toContain('onClick={() => leaveRef.current?.()}');
    expect(pay).toContain('{hideHead ? null : (');
    expect(pay).toContain('leaveRef.current = leave;');
    // And released when the flow goes: the ref outlives it, so a Back arrow left pointing at a gone screen's
    // `leave` is exactly the stale closure the assignment above exists to avoid.
    expect(pay).toMatch(/return \(\) => \{\s*leaveRef\.current = null;/);
    // Beside the button the tabs share the row instead of claiming one: basis 0, or a wrapping row breaks
    // before it shrinks and the button costs the row the title just gave back.
    expect(css).toMatch(/\.pos-bar-back \+ \.page-tabs\.pos-tabs \{\s*flex: 1 1 0%;\s*min-width: 0;/);
    // The wide till draws its own header with its own Back, so this one steps aside there.
    expect(css).toMatch(/@media \(min-width: 1101px\) \{\s*\.pos-bar-back \{\s*display: none;/);
  });

  it('provides Option C daily resetting token numbers and the Queue board that carries them', () => {
    const css = src('../styles/99-pos.css');
    expect(posModeOf('queue', true)).toBe('queue');
    expect(posModeOf('queue', false)).toBe('queue');
    expect(formatTokenNo(1)).toBe('#01');
    expect(formatTokenNo(14)).toBe('#14');
    expect(posQueueStorageKey('loc-1', '2026-10-24')).toBe('growza.pos.queue.loc-1.2026-10-24');

    const nowMs = Date.parse('2026-10-24T13:00:00Z');
    const sampleRows: Appointment[] = [
      {
        id: 'sale-1',
        startAt: '2026-10-24T11:30:00Z',
        endAt: '2026-10-24T11:30:00Z',
        status: 'completed',
        createdVia: 'dashboard',
        channel: 'counter',
        customerName: 'Vikram Negi',
        customerPhone: null,
        serviceId: null,
        serviceName: '',
        priceMinor: null,
        paidAmountMinor: null,
        paymentMode: 'upi',
        providerId: null,
        providerName: null,
        bookingGroupId: null,
        offerTitle: null,
        comboPriceMinor: null,
        locationId: 'loc-1',
        bookedAhead: false,
        movedTo: null,
        reminderSent: false,
        customerIsNew: false,
        products: [{ id: 'vp-1', productId: 'p-1', name: 'County Tikka', priceMinor: '25000', qty: 2, paidMinor: '50000', returnedQty: 0, returnedMinor: '0' }],
        payments: [],
        refunds: [],
      },
      {
        id: 'sale-2',
        startAt: '2026-10-24T12:55:00Z',
        endAt: '2026-10-24T12:55:00Z',
        status: 'completed',
        createdVia: 'dashboard',
        channel: 'swiggy',
        customerName: 'Karan Rawat',
        customerPhone: null,
        serviceId: null,
        serviceName: '',
        priceMinor: null,
        paidAmountMinor: null,
        paymentMode: 'other',
        providerId: null,
        providerName: null,
        bookingGroupId: null,
        offerTitle: null,
        comboPriceMinor: null,
        locationId: 'loc-1',
        bookedAhead: false,
        movedTo: null,
        reminderSent: false,
        customerIsNew: false,
        products: [{ id: 'vp-2', productId: 'p-2', name: 'Chicken Roll', priceMinor: '15000', qty: 1, paidMinor: '15000', returnedQty: 0, returnedMinor: '0' }],
        payments: [],
        refunds: [],
      },
    ];

    const tokens = buildDailyTokens(sampleRows, 'loc-1', {}, nowMs);
    expect(tokens.map((t) => [t.tokenLabel, t.state, t.itemsSummary])).toEqual([
      ['#01', 'completed', '2× County Tikka'],
      ['#02', 'preparing', 'Chicken Roll'],
    ]);

    const overridden = buildDailyTokens(sampleRows, 'loc-1', { 'sale-2': 'completed' }, nowMs);
    expect(overridden[1]?.state).toBe('completed');

    const recalled = buildDailyTokens(sampleRows, 'loc-1', { 'sale-1': `preparing:${nowMs - 2 * 60_000}` }, nowMs);
    expect(recalled[0]?.state).toBe('preparing');
    expect(recalled[0]?.elapsedMin).toBe(2);

    expect(client).toContain('pos-queue-board');
    /*
     * Owner, 2026-11-03 — the Sell tab carries no queue of its own any more. The bar's "Next token" pill and its
     * "Completed today" button went first, then the live strip beneath them: at 344px a chip was 300px wide, so
     * 0.92 of one was on screen and fifteen orders meant 4,377px of sideways scrolling to reach the last. The
     * Queue tab is one tap away, its tab badge carries the count, and its board holds every token at full width.
     */
    for (const dead of ['pos-bar-completed', 'pos-next-token-pill', 'pos-token-strip', 'pos-token-chip']) {
      expect(client, dead).not.toContain(dead);
      expect(css, dead).not.toContain(dead);
    }
    expect(css).toContain('.pos-queue-board');
  });

  it('lets the till send an order to Queue with payment pending and lets the desk settle it there', () => {
    const payFlow = src('../appointments/new/PayFlow.tsx');
    const css = src('../styles/99-pos.css');

    expect(payFlow).toContain('sendPosPending');
    expect(payFlow).toContain('pos-charge-pending');
    expect(payFlow).toContain("t(qk('desk.keepPendingInQueue'))");
    expect(payFlow).toContain('...(pending ? { paymentPending: true } : {}),');
    expect(payFlow).toContain('setQueuedBanner({ tokenNo, amountMinor: paidMinor, saleId: result.appointmentId, kot: result.kot, channel })');
    expect(payFlow).toContain('pos-charge-queued');
    expect(client).toContain('settleAndCompleteToken');
    expect(client).toContain('const settled = await settleOnce(tk.id, {');
    expect(client).toContain('QueueTokenPayScreen');
    expect(client).toContain('setSettledReceipt({');
    // A table's receipt returns to the tables; Pickup's says how many still wait ("Back to pickup (2)", owner 2026-11-23).
    expect(client).toMatch(/payingTable !== null\s*\? t\('backToTablesDone'\)/);
    expect(client).toContain(": t(qk('backToQueueDone'))");

    for (const sel of ['.pos-charge-pending', '.pos-charge-queued-link']) {
      const block = css.slice(css.indexOf(`\n${sel} {`));
      expect(block.slice(0, block.indexOf('}')), sel).toContain('min-height: 2.75rem;');
    }

    const nowMs = Date.parse('2026-10-24T13:00:00Z');
    const unpaidOldRow: Appointment = {
      id: 'sale-pending-1',
      startAt: '2026-10-24T11:00:00Z',
      endAt: '2026-10-24T11:00:00Z',
      status: 'completed',
      createdVia: 'dashboard',
      channel: 'counter',
      customerName: 'Aarav Bist',
      customerPhone: null,
      serviceId: null,
      serviceName: '',
      priceMinor: null,
      paidAmountMinor: null,
      paymentMode: null,
      providerId: null,
      providerName: null,
      bookingGroupId: null,
      offerTitle: null,
      comboPriceMinor: null,
      locationId: 'loc-1',
      bookedAhead: false,
      movedTo: null,
      reminderSent: false,
      customerIsNew: false,
      products: [{ id: 'vp-p1', productId: 'p-1', name: 'Masala Chai', priceMinor: '4000', qty: 2, paidMinor: '8000', returnedQty: 0, returnedMinor: '0' }],
      payments: [],
      refunds: [],
    };
    const [token] = buildDailyTokens([unpaidOldRow], 'loc-1', {}, nowMs);
    expect(token?.paymentPending).toBe(true);
    // An unpaid order in Queue stays 'preparing' even 120 minutes later until payment is taken and marked done.
    expect(token?.elapsedMin).toBe(120);
    expect(token?.state).toBe('preparing');

    // Even a localStorage 'completed' override cannot hide an unpaid pending order from the Preparing column.
    const [withOverride] = buildDailyTokens([unpaidOldRow], 'loc-1', { 'sale-pending-1': 'completed' }, nowMs);
    expect(withOverride?.state).toBe('preparing');

    // A service appointment with paymentMode === null is never misclassified as an unpaid counter product sale.
    const serviceRow: Appointment = {
      ...unpaidOldRow,
      id: 'appt-svc-1',
      channel: undefined,
      serviceId: 'svc-1',
      serviceName: 'Haircut',
      priceMinor: '50000',
      products: [],
    };
    const [svcToken] = buildDailyTokens([serviceRow], 'loc-1', {}, nowMs);
    expect(svcToken?.paymentPending).toBe(false);

    // A ₹0 free counter meal or 100%-points sale has paymentMode === null AND paymentPending === false:
    // it is already settled and never treated as an unpaid queue order.
    const freeMealRow: Appointment = {
      ...unpaidOldRow,
      id: 'sale-free-meal',
      paymentMode: null,
      paymentPending: false,
      products: [{ id: 'vp-free', productId: 'p-1', name: 'Rumali Roti', priceMinor: '2000', qty: 2, paidMinor: '0', returnedQty: 0, returnedMinor: '0' }],
    };
    const [freeToken] = buildDailyTokens([freeMealRow], 'loc-1', {}, nowMs);
    expect(freeToken?.paymentPending).toBe(false);
    expect(freeToken?.state).toBe('completed');
  });

  it('hides payment options when a restaurant order has no guest yet, then prompts to add the guest in Queue before showing the payment screen', () => {
    const payFlow = src('../appointments/new/PayFlow.tsx');
    expect(payFlow).toContain('const guestOptional = productsOnly && !counted;');
    expect(payFlow).toContain('const hidePayUntilGuest = guestOptional && !hasWho && !fromApp && !payNowNoGuest;');
    expect(payFlow).toContain('hidePayUntilGuest ? null : (');
    expect(client).toContain('function isWalkInToken(');
    expect(client).toContain('api.assignClientToSale(');
    expect(client).toContain('<ClientSheet');
    expect(client).toContain(') : !anonymous ? (');
    expect(client).toContain('{named ? (');
  });

  it('deep-links each Home queue row to its token on /pos?mode=queue and scrolls that token card into view', () => {
    const shopHome = src('../components/home/ShopHome.tsx');
    expect(shopHome).toContain('`/pos?mode=queue&token=${encodeURIComponent(tk.id)}`');
    expect(page).toContain('initialToken={params.token}');
    expect(client).toContain('id={`pos-token-${tk.id}`}');
    expect(client).toContain("el?.scrollIntoView?.({ behavior: 'smooth', block: 'center' })");
  });
});
