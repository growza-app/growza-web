'use client';

import { formatTokenNo } from '../../pos/pos-helpers';
import { useCallback, useRef, useState } from 'react';
import AppLink from '../../../shared/AppLink';
import { useLocale, useTranslations } from 'next-intl';
import { chargeName, reasonWords } from '../../lib/built-in-words';
import { billGoesByNumber } from '../../lib/bill-number';
import { api, ApiError, formatMoney } from '../../lib/api';
import type { OrderDetail, ReturnSaleProductsResponse } from '../../lib/api-types';
import { PageHeader } from '../../components/PageHeader';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { DocumentAction } from '../../components/DocumentAction';
import { PrinterButton, PrintStatusLine, useTicketPrinter } from '../../components/TicketPrinter';
import { IconPrint } from '../../components/icons';
import { billOff, linesAreAsDrawn, orderLineAmounts, pointsSpentOn } from '../../lib/order-discount';
import { offlineNote } from '../../lib/offline-words';
import { ReturnProductSheet, type ReturnableSaleBill } from '../../sales/ReturnProductSheet';
import { KNOWN_STATES } from '../../lib/orders-filter';
import { useAreas, useSession, useWritable } from '../../components/SessionProvider';
import { computeReturnWindow, isItemLine, itemLines } from '../../sales/sales-helpers';
import { returnReasonShown } from '../../lib/return-reasons';
import { intlLocale } from '../../lib/format';
import { SwapSizeSheet } from './SwapSizeSheet';
import { EditBillSheet } from '../../components/EditBillSheet';
import { editedBy, isDiscountEdit, isPaidByEdit } from '../../lib/edit-bill';
import { batchWords } from './line-batches';
import { AttachClientSheet } from './AttachClientSheet';
import { AddNumberSheet } from './AddNumberSheet';
import { OrderMarketplaceLine } from './OrderMarketplaceLine';
import { useNouns } from '../../lib/use-nouns';
import { isDeliveryApp } from '../../lib/order-channels';
import { useBranch } from '../../components/BranchProvider';
import { nameOrNumber } from '../../lib/name-or-number';

/**
 * Jira GRW-615 — an order's own screen.
 *
 * One column, laid out at 344px: who it is for, then the items, then the money, then what happened. The next move is ONE
 * full-width button in a bar that stays above the bottom nav — reachable with a thumb while holding a parcel — and the
 * rarer moves (cancel, came back) sit behind a quiet "More" with plain names.
 *
 * What it offers comes from the API (`order.moves`, computed from the state machine), never from here (BR-01): this
 * component has no list of what can follow what, and so cannot disagree with the server about it. A tap sends the state
 * the screen BELIEVES the order is in, so an order moved on another device is refused with a sentence and the screen
 * redraws from the truth — AC-02. The button is disabled while its request is out, so a double tap moves the order once.
 *
 * Nothing animates: the state chip simply changes (UX-08).
 */
/** "Shirt (28)" → "28": a sized line's name carries its size in the last brackets, so a note on the line can say just which. */
const sizeIn = (name: string): string => /\(([^()]*)\)\s*$/.exec(name)?.[1] ?? name;

export function OrderClient({
  id,
  initial,
  timezone,
  returnWindowDays,
  openReturn = false,
}: {
  id: string;
  /** Null when the first read failed: the screen shows the retry instead of a blank page. */
  initial: OrderDetail | null;
  timezone: string;
  returnWindowDays: number;
  /** Jira GRW-798 — opened to return something: the sheet is there at once. */
  openReturn?: boolean;
}) {
  const t = useTranslations('orders');
  const tTables = useTranslations('posTables');
  const tPrint = useTranslations('print');
  const tEdit = useTranslations('orders.editBill');
  const locale = useLocale();
  const writable = useWritable();
  // Restaurant QA 2026-10-24 — who the order is for, in the business's word (Guest, Customer).
  const nouns = useNouns();
  const session = useSession();
  // A kitchen keeps no count, so the API answers `restocked: false` for every return for want of a shelf: saying so
  // on the order would read as a write-off of a dish nobody wrote off.
  const counted = useAreas().stock;
  // Owner, 2026-12-02 — a shop's order is named by its bill's number, the one on the customer's bill (billGoesByNumber).
  const shopBills = billGoesByNumber(useAreas());
  // Jira GRW-713 — this device's printer: reprint the kitchen's tickets, print the bill on the roll.
  const printer = useTicketPrinter();
  // A business with several branches: which one a counter order was rung up at. Each counts its tokens from 1.
  const branchContext = useBranch();
  const severalBranches = branchContext.ready && branchContext.multi;

  const [order, setOrder] = useState<OrderDetail | null>(initial);
  // Jira GRW-720 — Dine-in to Takeaway and back, one at a time, with its refusal said beside it.
  const [changingType, setChangingType] = useState(false);
  const [typeError, setTypeError] = useState<string | null>(null);
  const [failed, setFailed] = useState(initial === null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  // QA 2026-10-23 — a move that cannot be taken back is asked about first. "Cancel this order" fired on one tap from the
  // More menu; cancelled and came back are final states, nothing moves an order out of them.
  const [confirming, setConfirming] = useState<'cancelled' | 'returned' | null>(null);
  // Jira GRW-737 — the server asked whether the kitchen had already cooked it (`cooked_unknown`); answered here, required.
  const [askCooked, setAskCooked] = useState(false);
  const [cooked, setCooked] = useState<boolean | undefined>(undefined);
  const [cookedError, setCookedError] = useState<string | null>(null);
  // QA 2026-10-23 — what came back can be sold again (back on the shelf) or not (kept off it): asked with "came back", where there is a shelf.
  const [saleable, setSaleable] = useState(true);
  const [returning, setReturning] = useState(openReturn);
  // Owner, 2026-12-26 — "Edit bill": a missed discount, or the way it was paid, put right after the money is in.
  const [editingBill, setEditingBill] = useState(false);
  // Jira GRW-617 — the line whose size is being swapped.
  const [swapping, setSwapping] = useState<string | null>(null);
  // Jira GRW-613 — "This is a client of ours", for a buyer the shop recognises.
  const [attaching, setAttaching] = useState(false);
  // Jira GRW-747 — "Add guest's number", for a counter order kept under a name alone.
  const [addingNumber, setAddingNumber] = useState(false);
  // One move at a time, however fast the button is tapped. `busy` is state and so is stale until the next render: two taps
  // inside the same frame both saw it false, and the second went out with the old state and was refused as "moved on" —
  // a refusal of the person's OWN first tap (found in the browser). A ref is what the second tap reads.
  const inFlight = useRef(false);

  const refresh = useCallback(async () => {
    try {
      setOrder(await api.order(id));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [id]);

  // Typed lookups, not `t(`..${x}`)`: the message keys are checked, and a key that does not exist cannot compile.
  const stateWords: Record<(typeof KNOWN_STATES)[number], string> = {
    done: t('states.done'),
    new: t('states.new'),
    packed: t('states.packed'),
    sent: t('states.sent'),
    delivered: t('states.delivered'),
    cancelled: t('states.cancelled'),
    returned: t('states.returned'),
  };
  const stateWord = (s: string): string => stateWords[s as keyof typeof stateWords] ?? t('list.unknownState');
  const channelWords: Record<string, string> = {
    counter: t('channels.counter'),
    flipkart: t('channels.flipkart'),
    amazon: t('channels.amazon'),
    swiggy: t('channels.swiggy'),
    zomato: t('channels.zomato'),
  };
  const channelWord = (c: string): string => channelWords[c] ?? c;
  const moveWords: Record<string, string> = {
    packed: t('detail.moves.packed'),
    sent: t('detail.moves.sent'),
    delivered: t('detail.moves.delivered'),
    cancelled: t('detail.moves.cancelled'),
    returned: t('detail.moves.returned'),
  };
  const confirmWords = {
    cancelled: {
      title: t('detail.confirmMove.cancelled.title'),
      body: t('detail.confirmMove.cancelled.body'),
      confirm: t('detail.confirmMove.cancelled.confirm'),
      keep: t('detail.confirmMove.cancelled.keep'),
    },
    returned: {
      title: t('detail.confirmMove.returned.title'),
      body: t('detail.confirmMove.returned.body'),
      confirm: t('detail.confirmMove.returned.confirm'),
      keep: t('detail.confirmMove.returned.keep'),
      question: t('detail.confirmMove.returned.saleableQuestion'),
      yes: t('detail.confirmMove.returned.saleableYes'),
      no: t('detail.confirmMove.returned.saleableNo'),
    },
  };
  const modeWords: Record<string, string> = { cash: t('detail.modes.cash'), card: t('detail.modes.card'), upi: t('detail.modes.upi'), other: t('detail.modes.other') };
  // Jira GRW-809 (FR-3) — how an order was paid, for its timeline: a split names every way.
  const paidWords = (to: string | null): string => (order?.payments && order.payments.length > 1 ? order.payments.map((p) => modeWords[p.mode] ?? p.mode).join(' + ') : (modeWords[to ?? ''] ?? to ?? ''));

  const when = (iso: string) => new Intl.DateTimeFormat(intlLocale(locale), { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: timezone }).format(new Date(iso));
  // Jira GRW-637 — "Flipkart refunded ₹450 on 12 May": the marketplace's name as the owner reads it, and the day in the shop's own timezone.
  const refundChannelWord = (c: string) => (c === 'flipkart' ? t('refunds.flipkart') : c === 'amazon' ? t('refunds.amazon') : (channelWords[c] ?? c.charAt(0).toUpperCase() + c.slice(1)));
  const refundDay = (iso: string) => new Intl.DateTimeFormat(intlLocale(locale), { day: 'numeric', month: 'short', timeZone: timezone }).format(new Date(iso));
  const money = (minor: string | number | undefined): string | null => (minor === undefined ? null : formatMoney(minor, 'INR', locale));

  /** A tap on a move: the two final ones are asked about first, the rest go straight through. */
  const ask = (to: string) => {
    if (to === 'cancelled' || to === 'returned') {
      setMoreOpen(false);
      setConfirming(to);
      return;
    }
    void move(to);
  };

  const move = async (to: string, extra: { saleable?: boolean; cooked?: boolean } = {}) => {
    if (!order || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setNotice(null);
    setMoreOpen(false);
    try {
      const moved = await api.moveOrder(order.id, to, order.status, extra);
      const back = moved.cameBack;
      if (back?.detail) setNotice(t('detail.cameBackResult.notRecorded', { reason: back.detail }));
      else if (back?.recorded && back.units > 0) setNotice(extra.saleable === false ? t('detail.cameBackResult.writtenOff', { count: back.units }) : t('detail.cameBackResult.back', { count: back.units }));
      await refresh();
    } catch (error) {
      if (error instanceof ApiError && error.code === 'cooked_unknown') {
        setAskCooked(true);
        setCooked(undefined);
        setConfirming('cancelled');
      } else if (error instanceof ApiError && error.code === 'move_not_allowed') {
        // The order is not where this screen thought: say where it is now, and redraw from the truth (AC-02).
        const now = (error.body as { status?: string } | undefined)?.status ?? order.status;
        setNotice(t('detail.movedOn', { state: stateWord(now) }));
        await refresh();
      } else {
        setNotice(t('detail.moveFailed'));
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  if (failed || !order) {
    return (
      <>
        <PageHeader title={t('list.orderCode', { code: id.slice(0, 8).toUpperCase() })} />
        <div className="page-body ord-page">
          <div className="ord-state" role="alert">
            <p>{t('detail.loadError')}</p>
            <button type="button" className="btn" onClick={() => void refresh()}>
              {t('list.error.retry')}
            </button>
          </div>
        </div>
      </>
    );
  }

  const code = order.id.slice(0, 8).toUpperCase();
  const isCounter = order.channel === 'counter';
  // Jira GRW-747 — a takeaway paid with nobody named ("Take payment now", or Skip in Pickup) is on the branch's Walk-in row.
  // That is nobody yet, so its number can still be added here, as for an order kept under a name alone.
  const walkIn = order.client?.anonymous === true;
  /*
   * Owner, 2026-10-24 — an order a delivery app brought (Swiggy, Zomato). Rung up at the till and done when the rider took
   * it: there is no marketplace to tell anything, no parcel, and its guest is the app's (kept on the order, not in the list).
   */
  const fromApp = isDeliveryApp(order.channel);
  const hasMoney = order.totalMinor !== undefined;
  const offerPrimary = writable && order.moves.primary !== null && moveWords[order.moves.primary] !== undefined;
  const more = writable ? order.moves.more.filter((m) => moveWords[m] !== undefined) : [];
  const hasBar = offerPrimary || more.length > 0;
  const hasSide = hasMoney || hasBar;
  // The server says who may swap (the very function that would refuse it); the screen also holds it while the business is read-only.
  const canSwap = writable && order.canSwap;
  const swapLine = swapping ? order.lines.find((l) => l.id === swapping) : undefined;
  const soldDayISO = new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date(order.soldAt));
  const windowExpired = !computeReturnWindow(soldDayISO, new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date()), returnWindowDays).eligible;
  const isOwner = !session || session.role === null || session.role === 'owner';
  // QA 13 Nov 2026, bug 6 — the server says who may take a return, as it does for a swap: the owner and, since the owner's decision that day, a
  // manager. Before, a manager was shown "Return items" and refused on Save. An older API sends nothing and keeps it the owner's.
  const canReturn = writable && (order.canReturn ?? isOwner);
  // An online order that is still to send and has nowhere to go says so, plainly, instead of showing an empty block.
  const toSend = order.status === 'new' || order.status === 'packed';
  const noAddress = !isCounter && toSend && !order.buyer?.address;

  const isPaidCounter = !isCounter || (order.payments?.length ?? 0) > 0;
  const pointsSpent = pointsSpentOn(order);
  const pointsMinor = Number(pointsSpent?.discountMinor ?? 0);
  const off = billOff(order.lines, pointsMinor, order.offers ?? []);
  const lineAmounts = orderLineAmounts(order.lines, pointsMinor);
  // QA, 2026-12-29 — the points stood below the Total: they come off lines that say what the till drew, so they are above it there. An
  // order from before has lines that are what was paid, its points already off them: a note below, as it was.
  const pointsAbove = linesAreAsDrawn(order.lines, pointsMinor);
  const pointsRow = pointsSpent ? (
    <div className="ord-d-note">
      <dt>{t('detail.pointsUsed')}</dt>
      <dd>{t('detail.pointsUsedValue', { points: pointsSpent.points, off: money(pointsSpent.discountMinor) ?? '' })}</dd>
    </div>
  ) : null;
  /*
   * QA 2026-11-14, F21 — a bill every unit of which came back has nothing on it to put on paper: the API's bill is only
   * what was delivered and kept (`readBill`), so it answers the receipt preview 404 "That bill was not found", and the
   * button then vanished on its own a moment later. The question is not asked: with nothing kept, there is no receipt
   * control at all, from the first paint.
   */
  const somethingKept = order.lines.some((l) => l.qty > l.returnedQty);
  // Owner, 2026-12-26 — the server says who may edit THIS paid bill (owner or manager, own branch, inside the return window).
  const canEditBill = writable && hasMoney && isCounter && isPaidCounter && somethingKept && order.canEditBill === true && (order.totalMinor ?? 0) > 0;
  const returnable: ReturnableSaleBill | null =
    isCounter && hasMoney && order.lines.every((l) => l.priceMinor !== undefined) && isPaidCounter
      ? {
          key: order.id,
          startAt: order.soldAt,
          dayISO: new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date(order.soldAt)),
          locationId: order.locationId,
          clientName: nameOrNumber(order.client?.name ?? order.buyer?.name, order.client?.phone, t('list.noName')),
          clientPhone: null,
          billNo: order.billNo ?? null,
          // Jira GRW-724 — the service charge is not a dish to bring back, nor is the GST added on top: each goes back with the dishes that do.
          products: itemLines(order.lines).filter((l) => !l.cancelReason).map((l) => ({
            id: l.id,
            productId: l.productId,
            // A sized line is named by its own id (lineReturnId), which needs the size here: without it a sized line was named by its
            // product and the server refused it — and after a swap the old and new lines would have shared that one id.
            variantId: l.variantId,
            name: l.name,
            priceMinor: l.priceMinor!,
            qty: l.qty,
            returnedQty: l.returnedQty,
            paidMinor: l.paidMinor!,
            returnedMinor: l.returnedMinor,
            sku: l.sku,
            barcode: l.barcode,
            productGone: l.productGone,
            goesBackQty: l.goesBackQty,
          })),
          productsPaidMinor: order.lines.reduce((n, l) => n + Number(l.paidMinor), 0),
          totalMinor: order.totalMinor!,
          paymentModes: order.payments?.map((p) => p.mode),
        }
      : null;

  return (
    <>
      {/* QA 10 Nov 2026 — titled by the token the guest holds (#08), as the list and Home show it; the code stays in the line below.
          Owner's review 2026-11-13 — on a counted shelf the token is a queue number and the code is what the receipt carries, so
          the two are no longer both said as "Order #…": the title says "Token 5", the line below "Order #7D9906BA".
          QA, 2026-12-29 — a restaurant's too, once its bill has a printed number: that number, never the code. */}
      <PageHeader
        title={
          order.billNo && (shopBills || !(order.tokenNo || order.offlineToken))
            ? t('list.billTitle', { no: order.billNo })
            : order.offlineToken
            ? t('list.orderCode', { code: order.offlineToken })
            : order.tokenNo && counted
              ? t('list.tokenTitle', { n: formatTokenNo(order.tokenNo).slice(1) })
              : t('list.orderCode', { code: order.tokenNo ? formatTokenNo(order.tokenNo).slice(1) : code })
        }
      />
      {/* Laptop sweep 2026-11-22 — from 1100px the order is two columns: who and what on the left, the money and what to
          do next on the right, instead of one 640px column with half the screen empty. On a phone the wrappers draw
          nothing (display: contents) and the order of the blocks is the one it always was. */}
      <div className={`page-body ord-page ord-detail ${hasBar ? 'has-bar' : ''} ${hasSide ? 'has-side' : ''}`} aria-busy={busy || undefined}>
        <div className="ord-d-main">
          <section className="ord-d-head">
            {/* QA, 2026-12-29 — a counter order is `done` once rung up; until it is paid it says so, as the list and Home do. */}
            <span className={`ord-state-chip ${order.paymentPending ? 'ord-s-waiting' : `ord-s-${order.known ? order.status : 'unknown'}`}`}>{order.paymentPending ? t('list.paymentPending') : stateWord(order.status)}</span>
            <span className="ord-d-meta">
              {when(order.soldAt)} · {channelWord(order.channel)}
              {/* Develop QA 2026-12-04 (D2) — a shop's bill titled by its number says no "Order #…" as well: one bill, one
                  number, and "#1802593D" read like the token a shop never shows. The code stays wherever a token is the title. */}
              {(order.tokenNo || order.offlineToken) && !(shopBills && order.billNo) ? ` · ${order.billNo ? t('list.billTitle', { no: order.billNo }) : t('list.orderCode', { code })}` : ''}
              {isCounter && severalBranches && order.branchName ? ` · ${order.branchName}` : ''}
              {order.externalRef ? ` · ${fromApp ? t('detail.appOrderRef', { ref: order.externalRef }) : order.externalRef}` : ''}
            </span>
          </section>
          {/* Jira GRW-716 — taken while the till was offline; BR-04 says so plainly when it reached us more than a day later, or its time could not be believed. */}
          {order.offlineToken ? <p className={`ord-offline-note${order.sentLate ? ' is-late' : ''}`}>{t(offlineNote(order))}</p> : null}

          {!isCounter && !fromApp ? (
            <OrderMarketplaceLine
              orderId={order.id}
              channel={channelWord(order.channel)}
              messages={order.marketplace}
              canRetry={order.canRetryMarketplace === true}
              timezone={timezone}
              onChanged={() => void refresh()}
            />
          ) : null}

          {!isCounter && order.branchName ? <p className="ord-d-quiet ord-d-branch">{fromApp ? t('detail.takenAt', { branch: order.branchName }) : t('detail.bookedAt', { branch: order.branchName })}</p> : null}

          {notice ? (
            <p className="ord-d-notice" role="alert">
              {notice}
            </p>
          ) : null}

          <section className="ord-d-block" aria-label={t('detail.forTitle')}>
            <h2>{order.client ? t('detail.client', { customer: nouns.Customer }) : fromApp ? nouns.Customer : t('buyer.title')}</h2>
            {/* Owner's review 2026-11-13 — a known customer is a door to their card; a walk-in's name stays text. */}
            {order.client ? (
              <AppLink className="ord-d-name ord-d-name-link" href={`/customers?open=${encodeURIComponent(order.client.id)}`}>
                {/* Owner, 2026-12-29 — a customer who is a number alone is shown by the number. */}
                {nameOrNumber(order.client.name, order.client.phone, t('list.noName'))}
              </AppLink>
            ) : null}
            {walkIn && isCounter && writable ? (
              <div className="ord-d-buyer-actions">
                <button type="button" className="ord-d-attach" onClick={() => setAddingNumber(true)}>
                  {t('addNumber.action', { customer: nouns.customer })}
                </button>
              </div>
            ) : null}
            {order.buyer ? (
              <>
                {!order.client ? <p className="ord-d-name">{order.buyer.name ?? t('list.noName')}</p> : null}
                {!order.client ? <p className="ord-d-quiet">{fromApp ? t('buyer.fromApp', { channel: channelWord(order.channel) }) : t('buyer.notAClient')}</p> : null}
                {/*
                  Jira GRW-613 — the buyer is somebody the shop already knows. Offered only where it can do anything:
                  a buyer with no client yet, and a role the API would accept (`useWritable` carries the business's
                  read-only state and the role grid's). Never matched for them (BR-02) — the sheet is a search.
                */}
                {!order.client && writable ? (
                  <div className="ord-d-buyer-actions">
                    {/*
                      Jira GRW-747 (FR-04) — a counter order kept under a name alone: the number they give later makes them a
                      guest, and this order their visit. An app's guest is the app's, so it is offered on the counter's only.
                    */}
                    {isCounter ? (
                      <button type="button" className="ord-d-attach" onClick={() => setAddingNumber(true)}>
                        {t('addNumber.action', { customer: nouns.customer })}
                      </button>
                    ) : null}
                    <button type="button" className="ord-d-attach" onClick={() => setAttaching(true)}>
                      {t('attach.action', { customer: nouns.customer })}
                    </button>
                  </div>
                ) : null}
                {order.buyer.address ? (
                  <p className="ord-d-address">
                    <span className="ord-d-label">{t('detail.address')}</span>
                    {order.buyer.address}
                  </p>
                ) : null}
                {order.buyer.contact ? (
                  <p className="ord-d-address">
                    <span className="ord-d-label">{t('detail.contact')}</span>
                    {order.buyer.contact}
                  </p>
                ) : null}
              </>
            ) : order.buyerRedactedAt ? (
              <p className="ord-d-quiet">{t('detail.detailsRemoved')}</p>
            ) : !order.client && isCounter ? (
              /*
               * Owner, 2026-11-23 — a till bill paid with nobody on it has nobody (no client, no name). Said so, and its
               * number can still be added here: that makes the guest, and the bill earns their points then.
               */
              <>
                <p className="ord-d-name">{t('list.noName')}</p>
                <p className="ord-d-quiet">{t('buyer.notAClient')}</p>
                {writable ? (
                  <div className="ord-d-buyer-actions">
                    <button type="button" className="ord-d-attach" onClick={() => setAddingNumber(true)}>
                      {t('addNumber.action', { customer: nouns.customer })}
                    </button>
                  </div>
                ) : null}
              </>
            ) : null}
            {noAddress ? <p className="ord-d-warn">{t('detail.noAddress')}</p> : null}
          </section>

          <section className="ord-d-block" aria-label={t('detail.itemsTitle')}>
            <h2>{t('detail.itemsTitle')}</h2>
            {order.lines.length === 0 ? (
              <p className="ord-d-warn">{t('detail.noLines')}</p>
            ) : (
              <ul className="ord-d-lines">
                {order.lines.map((l, i) => (
                  <li key={l.id}>
                    <span className="ord-d-line-name">
                      {l.kind === 'service_charge' ? chargeName(l.name, tTables) : l.name}
                      {/* QA, 2026-12-29 — taken off before it was paid for: it read "× 3 ₹0", a dish sold for nothing. */}
                      {l.cancelReason ? <span className="ord-d-quiet"> · {t('detail.takenOff', { reason: reasonWords(l.cancelReason, tTables) })}</span> : null}
                      {/* Jira GRW-808 (FR-3) — its kitchen slip, printed at the till with no internet; or "the kitchen did not get it", with who said so. */}
                      {l.kitchenSlip?.notGotSaidBy ? (
                        <span className="ord-d-quiet"> · {t('detail.slipNotGot', { name: l.kitchenSlip.notGotSaidBy })}</span>
                      ) : l.kitchenSlip?.printedOfflineAt ? (
                        <span className="ord-d-quiet"> · {t('detail.slipPrinted', { number: l.kitchenSlip.tillSlip ?? '', when: when(l.kitchenSlip.printedOfflineAt) })}</span>
                      ) : null}
                      {l.kitchenSlip?.checkWithCounter ? <span className="ord-d-quiet"> · {t('detail.slipCheck')}</span> : null}
                      {isItemLine(l) && l.returnedQty - l.swappedQty > 0 ? <span className="ord-d-quiet"> · {t('detail.cameBack', { count: l.returnedQty - l.swappedQty })}</span> : null}
                      {l.swappedQty > 0 ? <span className="ord-d-quiet"> · {t('detail.swap.swapped', { count: l.swappedQty })}</span> : null}
                      {l.swappedFromId ? <span className="ord-d-quiet"> · {t('detail.swap.swappedFrom', { name: sizeIn(order.lines.find((o) => o.id === l.swappedFromId)?.name ?? '') })}</span> : null}
                    </span>
                    <span className="ord-d-line-qty">{isItemLine(l) ? t('detail.times', { count: l.qty }) : ''}</span>
                    {l.cancelReason ? null : l.paidMinor !== undefined ? <span className="ord-d-line-amount">{money(lineAmounts[i]!)}</span> : null}
                    {canSwap && l.swappable ? (
                      <button type="button" className="btn btn-ghost ord-d-line-swap" onClick={() => setSwapping(l.id)}>
                        {t('detail.swap.action')}
                      </button>
                    ) : null}
                    {/* Jira GRW-784 — which batches the line took ("Batch B-221 × 6"). Sent for the owner and a manager only. */}
                    {l.batches && l.batches.length > 0 ? (
                      <ul className="ord-d-line-batches" aria-label={t('detail.batchesTitle')}>
                        {l.batches.map((b, n) => {
                          const w = batchWords(b, locale);
                          return <li key={`${b.batchNo ?? ''}|${b.expiresOn ?? ''}|${n}`}>{t(`detail.${w.key}`, w.values)}</li>;
                        })}
                      </ul>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {(order.returns ?? []).length > 0 ? (
            <section className="ord-d-block" aria-label={t('detail.returnsTitle')}>
              <h2>{t('detail.returnsTitle')}</h2>
              <ul className="ord-d-lines">
                {/* The words typed in the "Reason" box win over "No reason given" and "Something else"; a picked reason keeps its name beside them. */}
                {(order.returns ?? []).map((r) => ({ r, why: returnReasonShown(r) })).map(({ r, why }) => (
                  <li key={`${r.at}-${r.kind}-${r.reasonCode ?? ''}-${r.units}`}>
                    <span className="ord-d-line-name">
                      {r.kind === 'undelivered' ? t('detail.undelivered') : t('detail.customerReturn')}
                      {r.kind === 'customer' && why.key ? <span className="ord-d-quiet"> · {t(`returnReasons.${why.key}`)}</span> : null}
                      {why.words ? <span className="ord-d-quiet"> · {why.words}</span> : null}
                      {counted && !r.restocked ? <span className="ord-d-quiet"> · {t('detail.notRestocked')}</span> : null}
                      {r.saleableDefaulted ? <span className="ord-d-quiet"> · {t('detail.saleableAssumed')}</span> : null}
                      {/* Owner, 2026-11-14 (returns QA, loophole 2) — who gave it back: their name, else their role. */}
                      {r.by || r.byRole ? (
                        <span className="ord-d-quiet"> · {t('detail.by', { name: r.by || t(`returns.byRole.${r.byRole}` as 'returns.byRole.owner') })}</span>
                      ) : null}
                    </span>
                    <span className="ord-d-line-qty">{t('detail.times', { count: r.units })}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {(order.refunds ?? []).length > 0 ? (
            <section className="ord-d-block" aria-label={t('detail.refundsTitle')}>
              <h2>{t('detail.refundsTitle')}</h2>
              <ul className="ord-d-lines">
                {(order.refunds ?? []).map((f) => (
                  <li key={f.id}>
                    <span className="ord-d-line-name">
                      {f.refundedBy === 'marketplace' ? t('detail.marketplaceRefunded', { channel: refundChannelWord(f.channel), date: refundDay(f.refundedAt) }) : t('detail.shopRefunded', { date: refundDay(f.refundedAt) })}
                      {order.lines.find((l) => l.id === f.lineId)?.name ? <span className="ord-d-quiet"> · {order.lines.find((l) => l.id === f.lineId)?.name}</span> : null}
                      <span className="ord-d-quiet"> · {t('detail.refundRef', { ref: f.externalRef })}</span>
                    </span>
                    <span className="ord-d-line-qty" aria-hidden="true" />
                    <span className="ord-d-line-amount">{money(f.amountMinor)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

        </div>

        {hasSide ? (
          <div className="ord-d-side">
            {hasMoney ? (
              <section className="ord-d-block" aria-label={t('detail.moneyTitle')}>
                <h2>{t('detail.moneyTitle')}</h2>
                <dl className="ord-d-money">
                  {/* QA 2026-11-15 — the discount the counter gave: the lines carry what was charged and said nothing of it.
                      QA 2026-12-29 — the lines carry what the till drew now (`orderLineAmounts`): less this, they come to the total. */}
                  {/* QA, 2026-12-29 — a coupon by its name, never inside "Discount on the bill". */}
                  {/* QA, 2026-12-29 — a total typed up at the till: the lines stay at their prices, as on the paid screen. */}
                  {off.addedMinor > 0 ? (
                    <div>
                      <dt>{t('detail.added')}</dt>
                      <dd>+{money(off.addedMinor)}</dd>
                    </div>
                  ) : null}
                  {off.offers.map((o) => (
                    <div key={`${o.kind}-${o.name}`} className="ord-d-discount">
                      <dt>{o.name}</dt>
                      <dd>−{money(o.offMinor)}</dd>
                    </div>
                  ))}
                  {off.restMinor > 0 ? (
                    <div className="ord-d-discount">
                      <dt>{t('detail.discountGiven')}</dt>
                      <dd>−{money(off.restMinor)}</dd>
                    </div>
                  ) : null}
                  {/* Jira GRW-725 — why the owner gave the whole bill free, kept on the bill (0195). */}
                  {order.discountReason ? (
                    <div className="ord-d-note ord-d-discount-reason">
                      <dt>{t('detail.discountReason')}</dt>
                      <dd>{order.discountReason}</dd>
                    </div>
                  ) : null}
                  {pointsAbove ? pointsRow : null}
                  <div>
                    <dt>{t('detail.total')}</dt>
                    <dd>{money((order.totalMinor ?? 0) + (order.refundedMinor ?? 0))}</dd>
                  </div>
                  {/* QA, 2026-12-29 — the lines are as they were sold, so is the Total; it was what was left, with "Given back" below it. */}
                  {order.refundedMinor ? (
                    <>
                      <div>
                        <dt>{t('detail.givenBack')}</dt>
                        <dd>−{money(order.refundedMinor)}</dd>
                      </div>
                      <div>
                        <dt>{t('detail.billNow')}</dt>
                        <dd>{money(order.totalMinor)}</dd>
                      </div>
                    </>
                  ) : null}
                  {pointsAbove ? null : pointsRow}
                  {/* Owner, 2026-12-26 — every change made after the bill was paid: what, how it went back, who, when, why. */}
                  {(order.billEdits ?? []).map((e) => (
                    <div key={`${e.at}-${e.afterMinor}`} className="ord-d-note ord-d-bill-edit">
                      <dt>{isDiscountEdit(e) ? tEdit('discountLater') : tEdit('paidByTitle')}</dt>
                      <dd>
                        {isDiscountEdit(e) ? (
                          <span>
                            −{money(e.discountMinor ?? 0)} · {tEdit('givenBackBy', { mode: modeWords[e.refundMode ?? ''] ?? e.refundMode ?? '' })}
                          </span>
                        ) : null}
                        {e.creditAgainstInvoice ? <span>{tEdit('creditOwed', { number: e.creditAgainstInvoice })}</span> : null}
                        {isPaidByEdit(e) ? <span>{tEdit('paidByChanged', { from: modeWords[e.paidByBefore ?? ''] ?? e.paidByBefore ?? '—', to: modeWords[e.paidByAfter ?? ''] ?? e.paidByAfter ?? '' })}</span> : null}
                        <span className="ord-d-bill-edit-who">
                          {tEdit('by', { name: editedBy(e, (r) => tEdit(`roles.${r}`)), when: when(e.at) })}
                          {e.reason ? ` · ${e.reason}` : ''}
                        </span>
                      </dd>
                    </div>
                  ))}
                  {(order.payments ?? []).map((p) => (
                    <div key={p.mode}>
                      {/* An app's order was paid to the app: "Paid on Swiggy", never "Paid by other". */}
                      <dt>{fromApp && p.mode === 'other' ? t('detail.paidOn', { channel: channelWord(order.channel) }) : t('detail.paidBy', { mode: modeWords[p.mode] ?? p.mode })}</dt>
                      <dd>{money(p.amountMinor)}</dd>
                    </div>
                  ))}
                </dl>
                {/*
                  * Jira GRW-720 — how this order is eaten, and (owner or manager, until the bill prints) the one change that
                  * matters: the guest at the table wants it packed, or the takeaway guest decides to sit. A change to takeaway
                  * prints the kitchen a PACK IT slip. Whether THIS viewer may change THIS order is the server's to say
                  * (`typeChangeable`, the same rule the route enforces), never worked out here from a role.
                  */}
                {order.orderType && order.orderType !== 'delivery' ? (
                  <div className="ord-d-type">
                    <span className="ord-d-type-word">
                      {t(`types.${order.orderType}`)}
                      {order.tableName ? ` · ${order.tableName}` : ''}
                    </span>
                    {writable && order.typeChangeable ? (
                      <button
                        type="button"
                        className="btn btn-ghost"
                        disabled={changingType}
                        onClick={async () => {
                          const to = order.orderType === 'dine_in' ? 'takeaway' : 'dine_in';
                          setChangingType(true);
                          setTypeError(null);
                          try {
                            const done = await api.changeOrderType(order.id, to);
                            // Jira GRW-733 — a pack slip for each station that is making part of it.
                            const packSlips = done.packSlips && done.packSlips.length > 0 ? done.packSlips : done.packSlip;
                            if (packSlips) void printer.printKot(packSlips, { tokenNo: order.tokenNo ?? null, channel: order.channel, orderType: 'takeaway' });
                            await refresh();
                          } catch (e) {
                            setTypeError(e instanceof ApiError ? e.message : t('types.changeFailed'));
                          } finally {
                            setChangingType(false);
                          }
                        }}
                      >
                        {order.orderType === 'dine_in' ? t('types.makeTakeaway') : t('types.makeDineIn')}
                      </button>
                    ) : null}
                    {typeError ? (
                      <p className="al-error" role="alert">
                        {typeError}
                      </p>
                    ) : null}
                  </div>
                ) : null}
                {/*
                  * Owner, 2026-11-16 — "simplify this page": one block, three rows, in the order a counter reaches for them.
                  *   1. Print bill (filled) and the printer — plus Reprint KOT while the kitchen still has the order to make.
                  *      A finished order needs no KOT: the dish is cooked and gone.
                  *   2. The receipt: View it, and WhatsApp as its round mark beside it.
                  *   3. Return items, a quiet link: it moves money and is the rare act.
                  * QA 2026-11-14 — with every unit come back there is nothing to print, show or give back: no block at all.
                  */}
                {(() => {
                  const canPrintBill = isCounter && isPaidCounter && somethingKept;
                  const canReprintKot = !counted && (isCounter || fromApp) && toSend;
                  const showReceipt = isPaidCounter && somethingKept;
                  const showReturn = somethingKept && Boolean(returnable && canReturn);
                  if (!canPrintBill && !canReprintKot && !showReceipt && !showReturn && !canEditBill) return null;
                  return (
                    <div className="ord-d-paper">
                      {canPrintBill || canReprintKot ? (
                        <div className="tp-actions">
                          <div className="tp-actions-row">
                            {canPrintBill ? (
                              <button type="button" className="btn" disabled={printer.status.state === 'printing'} onClick={() => void printer.printBill(order.id)}>
                                <IconPrint />
                                {tPrint('printBill')}
                              </button>
                            ) : null}
                            {/* Owner, 2026-11-16 — "view receipt not required": the bill goes out on paper or on WhatsApp, both here. */}
                            {canPrintBill ? <DocumentAction visitKey={order.id} sendOnly /> : null}
                            {canReprintKot ? (
                              <button type="button" className="btn btn-ghost" disabled={printer.status.state === 'printing'} onClick={() => void printer.reprintKots(order.id)}>
                                <IconPrint />
                                {tPrint('reprintKot')}
                              </button>
                            ) : null}
                            <PrinterButton printer={printer} />
                          </div>
                          <PrintStatusLine printer={printer} />
                        </div>
                      ) : null}
                      {showReceipt && !canPrintBill ? <DocumentAction visitKey={order.id} primary compact /> : null}
                      {showReturn || canEditBill ? (
                        <div className="ord-d-quiet-links">
                          {canEditBill ? (
                            <button type="button" className="ord-d-return-link" onClick={() => setEditingBill(true)}>
                              {tEdit('open')}
                            </button>
                          ) : null}
                          {showReturn ? (
                            <button type="button" className="ord-d-return-link" onClick={() => setReturning(true)}>
                              {t('detail.returnItems')}
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  );
                })()}
              </section>
            ) : null}


            {hasBar ? (
              <div className="ord-d-bar">
                {moreOpen && more.length > 0 ? (
                  <ul className="ord-d-more" role="menu">
                    {more.map((m) => (
                      <li key={m} role="none">
                        <button type="button" role="menuitem" className="ord-d-more-item" disabled={busy} onClick={() => ask(m)}>
                          {moveWords[m]}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
                <div className="ord-d-bar-row">
                  {more.length > 0 ? (
                    <button type="button" className="btn ord-d-more-btn" aria-haspopup="menu" aria-expanded={moreOpen} onClick={() => setMoreOpen((o) => !o)}>
                      {t('detail.more')}
                    </button>
                  ) : null}
                  {offerPrimary ? (
                    <button type="button" className="btn btn-primary ord-d-primary" disabled={busy} onClick={() => ask(order.moves.primary!)}>
                      {moveWords[order.moves.primary!]}
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        <section className="ord-d-block ord-d-history-block" aria-label={t('detail.historyTitle')}>
          <h2>{t('detail.historyTitle')}</h2>
          <ol className="ord-d-history">
            <li>
              <span>
                {order.channel === 'counter'
                  ? t('detail.placedCounter')
                  : fromApp
                    ? t('detail.placedApp', { channel: channelWord(order.channel) })
                    : t('detail.placed', { channel: channelWord(order.channel) })}
              </span>
              <span className="ord-d-quiet">{when(order.soldAt)}</span>
            </li>
            {order.history.map((h, i) => (
              <li key={i}>
                <span>
                  {h.kind === 'items_added'
                    ? t('detail.itemsAdded', { items: h.items ?? '' })
                    : h.kind === 'paid'
                      ? t('detail.paidBy', { mode: paidWords(h.to) })
                      : h.kind === 'handed_over'
                        ? t('detail.handedOver')
                        : h.kind === 'status_change'
                    ? // Something done to the order that moved it nowhere (a dish taken off, a table changed) read "Unknown · by Asha".
                      h.to ? t('detail.movedTo', { state: stateWord(h.to) }) : t('detail.orderChanged')
                    : h.kind === 'client_attached'
                      ? t('detail.clientAttached', { customer: nouns.customer })
                      : h.kind === 'exchange'
                        ? t('detail.swap.history', { from: h.from ?? '', to: h.to ?? '' })
                        : t('detail.buyerErased')}
                  {h.by ? <span className="ord-d-quiet"> · {t('detail.by', { name: h.by })}</span> : null}
                  {h.slipAt ? <span className="ord-d-quiet"> · {t('detail.slipAt', { when: when(h.slipAt) })}</span> : null}
                  {typeof h.cooked === 'boolean' ? <span className="ord-d-quiet"> · {t(h.cooked ? 'detail.wasCooked' : 'detail.notCooked')}</span> : null}
                </span>
                <span className="ord-d-quiet">{when(h.at)}</span>
              </li>
            ))}
          </ol>
        </section>
      </div>

      {confirming ? (
        <ConfirmDialog
          title={confirmWords[confirming].title}
          body={confirmWords[confirming].body}
          confirmLabel={confirmWords[confirming].confirm}
          cancelLabel={confirmWords[confirming].keep}
          tone="danger"
          busy={busy}
          error={cookedError}
          onCancel={() => {
            setConfirming(null);
            setAskCooked(false);
            setCookedError(null);
          }}
          onConfirm={() => {
            const to = confirming;
            if (to === 'cancelled' && askCooked && cooked === undefined) {
              setCookedError(tTables('cookedNeeded'));
              return;
            }
            setConfirming(null);
            setCookedError(null);
            void move(to, to === 'returned' && counted ? { saleable } : to === 'cancelled' && askCooked ? { cooked } : {});
          }}
        >
          {confirming === 'cancelled' && askCooked ? (
            <fieldset className="tb-cooked">
              <legend className="field-hint">{tTables('cookedQuestion')}</legend>
              <div className="tb-cooked-pair">
                <button type="button" className={`btn btn-ghost ${cooked === false ? 'is-on' : ''}`} aria-pressed={cooked === false} onClick={() => setCooked(false)}>
                  {tTables('cookedNo')}
                </button>
                <button type="button" className={`btn btn-ghost ${cooked === true ? 'is-on' : ''}`} aria-pressed={cooked === true} onClick={() => setCooked(true)}>
                  {tTables('cookedYes')}
                </button>
              </div>
              <span className="field-hint">{tTables('cookedHint')}</span>
            </fieldset>
          ) : null}
          {confirming === 'returned' && counted ? (
            <fieldset className="ord-d-saleable">
              <legend>{confirmWords.returned.question}</legend>
              <label>
                <input type="radio" name="saleable" checked={saleable} onChange={() => setSaleable(true)} />
                {confirmWords.returned.yes}
              </label>
              <label>
                <input type="radio" name="saleable" checked={!saleable} onChange={() => setSaleable(false)} />
                {confirmWords.returned.no}
              </label>
            </fieldset>
          ) : null}
        </ConfirmDialog>
      ) : null}

      {attaching && order.buyer ? (
        <AttachClientSheet
          orderId={order.id}
          buyerName={order.buyer.name}
          buyerContact={order.buyer.contact}
          locationId={order.locationId}
          onClose={() => setAttaching(false)}
          onAttached={() => {
            setAttaching(false);
            void refresh();
          }}
        />
      ) : null}

      {addingNumber ? (
        <AddNumberSheet
          orderId={order.id}
          name={order.buyer?.name ?? null}
          onClose={() => setAddingNumber(false)}
          onAdded={() => {
            setAddingNumber(false);
            void refresh();
          }}
        />
      ) : null}

      {swapLine ? (
        <SwapSizeSheet
          order={order}
          line={swapLine}
          isOwner={isOwner}
          windowExpired={windowExpired}
          windowDays={returnWindowDays}
          onClose={() => setSwapping(null)}
          onSwapped={() => {
            setSwapping(null);
            void refresh();
          }}
          // A swap whose answer was lost may have happened: redraw from the server so the sheet never offers units already swapped.
          onUnsure={() => void refresh()}
        />
      ) : null}

      {editingBill && canEditBill ? (
        <EditBillSheet
          orderId={order.id}
          totalMinor={order.totalMinor ?? 0}
          paidBy={(order.payments ?? []).map((p) => p.mode)}
          paidInParts={(order.payments?.length ?? 0) > 1}
          isOwner={isOwner}
          onClose={() => setEditingBill(false)}
          onSaved={() => {
            setEditingBill(false);
            void refresh();
          }}
        />
      ) : null}

      {returning && returnable && canReturn ? (
        <ReturnProductSheet
          bills={[returnable]}
          initialBill={returnable}
          timezone={timezone}
          todayISO={new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date())}
          returnWindowDays={returnWindowDays}
          onClose={() => setReturning(false)}
          onBillChanged={() => void refresh()}
          onReturned={(_res: ReturnSaleProductsResponse) => {
            setReturning(false);
            void refresh();
          }}
        />
      ) : null}
    </>
  );
}
