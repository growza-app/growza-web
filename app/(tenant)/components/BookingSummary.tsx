'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { pickNoun } from '../lib/nouns';

import { api, formatMoney, formatTime, type Appointment, type BillEditState, type BookingCorrection, type Service } from '../lib/api';
import { chargeName } from '../lib/built-in-words';
import { formatDateWithWeekday } from '../lib/format';
import { billAsRungUp, bookingBill, clientNameLabel, formatDuration, packagesOf, type BookingGroup } from '../lib/appointment-display';
import { taxInsideOf, type TaxInside } from '../lib/bill-number';
import { dialable } from './BookingSheet';
import { CorrectBookingSheet } from './CorrectBookingSheet';
import { IconCheck, IconClose, IconEdit, IconPackages, IconPhone, IconReturn } from './icons';
import { useMayUse, useSession, useWritable } from './SessionProvider';
import { EditBillSheet } from './EditBillSheet';
import { editedBy, isDiscountEdit, isPaidByEdit } from '../lib/edit-bill';
import { useLabel } from './LabelsProvider';
import { useNouns } from '../lib/use-nouns';
import { useDialog } from '../../shared/a11y/useDialog';
import { nameOrNumber } from '../lib/name-or-number';
import { OfflineMoneyLines } from './OfflineMoneyLines';

const PAYMENT_MODE_KEYS = ['cash', 'card', 'upi', 'other'] as const;

/**
 * A finished booking is a receipt, not a to-do — so tapping one shows what
 * actually happened (every service availed, its stylist, what it cost, and how
 * it was paid) instead of the confirmed booking's action sheet. Read-only — except that the owner may correct a
 * wrong amount or service after the fact (`booking.correct`).
 */
export function BookingSummary({
  booking,
  timezone,
  onClose,
  inline = false,
  onReturnProducts,
}: {
  booking: BookingGroup;
  timezone: string;
  onClose: () => void;
  /** Owner, 2026-10-14 — drawn in place in the Bookings desk's right panel: no backdrop, no focus trap. */
  inline?: boolean;
  /** Optional handler to open the product return sheet for this bill from the Sales register. */
  onReturnProducts?: () => void;
}) {
  const t = useTranslations('chrome.summary');
  const tc = useTranslations('chrome');
  const tn = useTranslations('nouns');
  const tfix = useTranslations('chrome.correct');
  const tEdit = useTranslations('orders.editBill');
  const tOrders = useTranslations('orders');
  const tTables = useTranslations('posTables');
  const { product } = useNouns();
  const mayCorrect = useMayUse('booking.correct');
  const [services, setServices] = useState<Service[] | null>(null);
  const [correcting, setCorrecting] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [corrections, setCorrections] = useState<BookingCorrection[]>([]);
  // Owner, 2026-12-26 — "Edit bill": a missed discount (given back, and how), or how it was paid (the owner's), on a paid visit.
  const [editingBill, setEditingBill] = useState(false);
  const [billState, setBillState] = useState<BillEditState | null>(null);
  const router = useRouter();
  const session = useSession();
  const writable = useWritable();
  // The bill's key as the edit route takes it: a visit's group id, or its one leg's id (a shop's sale row carries the sale's id).
  const billKey = booking.appointments[0]?.bookingGroupId ?? booking.appointments[0]?.id ?? null;
  const hasFinished = booking.appointments.some((a) => a.status === 'completed');
  const offlineLeg = booking.appointments.find((a) => a.takenOfflineAt);
  const offlineToken = booking.appointments.find((a) => a.offlineToken)?.offlineToken ?? null;
  const mayAsk = writable && hasFinished && (session?.role == null || session.role === 'owner' || session.role === 'manager');
  // Review 2 #1 #5 #7 — whether THIS viewer may edit it now, what an edit can discount and the edits so far, all from the server:
  // the button is drawn exactly when the route would take it. A failed read draws no button and no history.
  useEffect(() => {
    if (!mayAsk || !billKey) return;
    let live = true;
    api.billEdit(billKey).then((s) => live && setBillState(s), () => {});
    return () => {
      live = false;
    };
  }, [mayAsk, billKey]);
  // Jira GRW-801 (AC-2) — a paid bill whose prices hold the GST says how much, as its receipt does: from what its document would say.
  const [taxInside, setTaxInside] = useState<TaxInside | null>(null);
  // A sale of products alone carries its money on the lines, not on the visit.
  const paidBill = booking.appointments.some((a) => a.paidAmountMinor != null) || (booking.products ?? []).some((p) => p.paidMinor != null);
  useEffect(() => {
    setTaxInside(null);
    if (!billKey || !paidBill) return;
    let live = true;
    api.documentPreview(billKey).then((p) => live && setTaxInside(taxInsideOf(p)), () => {});
    return () => {
      live = false;
    };
  }, [billKey, paidBill]);
  const serviceLegs = booking.appointments.filter((a) => Boolean(a.serviceId || a.serviceName));
  const firstId = serviceLegs[0]?.id;
  // The owner sees what was changed on a finished visit, so a figure that moved is never a mystery. A failed read
  // just shows nothing: the receipt above is still right.
  useEffect(() => {
    if (!mayCorrect || !firstId) return;
    let live = true;
    api.bookingCorrections(firstId).then((r) => live && setCorrections(r.corrections), () => {});
    return () => {
      live = false;
    };
  }, [mayCorrect, firstId]);
  const locale = useLocale();
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialog(dialogRef, { onClose: inline ? undefined : onClose, active: !inline });
  const providerWord = pickNoun(locale, useLabel('provider', 'Staff member'), tn('staff'));
  // Jira GRW-314 — what the customer actually paid, less anything cancelled at the till, with the
  // combo's discount only where it has not already gone into a paid amount (see `bookingBill`).
  const { totalMinor: servicesPaid, savingsMinor: savings } = bookingBill(booking.appointments);
  /*
   * Jira GRW-801 (FR-4, UI/UX) — the GST added on top is kept as a line of the bill (`kind: 'tax'`), but it is not a product: View bill says
   * it as the receipt does, on its own row after the discount and before the Total, and the items are worked out without it.
   */
  const allLines = booking.products ?? [];
  const products = allLines.filter((p) => p.kind !== 'tax');
  const taxOnTopMinor = allLines.filter((p) => p.kind === 'tax').reduce((sum, p) => sum + Math.max(0, Number(p.paidMinor || 0)), 0);
  const productsRefunded = allLines.reduce((sum, p) => sum + Math.max(0, Number(p.returnedMinor || 0)), 0);
  const productsPaid = allLines.reduce(
    (sum, p) => sum + Math.max(0, Number(p.paidMinor || 0) - Number(p.returnedMinor || 0)),
    0,
  );
  const totalPaid = servicesPaid + productsPaid;
  const freeReason = booking.appointments.find((a) => a.discountReason)?.discountReason ?? null;
  const paymentMode = booking.appointments.find((a) => a.paymentMode)?.paymentMode ?? null;
  // QA, 2026-12-29 — what the bill took off, as the receipt says it: the lines at their prices, then the discount and the points.
  const rung = billAsRungUp(booking.appointments, products);
  const subtotal = totalPaid + savings + productsRefunded - taxOnTopMinor + (rung ? rung.discountMinor + rung.pointsMinor + rung.offers.reduce((n, o) => n + o.offMinor, 0) - rung.addedMinor : 0);
  const pricesShown =
    booking.appointments.some((a) => a.priceMinor != null || a.paidAmountMinor != null) || products.length > 0;
  const paidOf = (a: Appointment) => a.paidAmountMinor ?? a.priceMinor ?? '0';
  const dateLine = formatDateWithWeekday(booking.startAt, timezone, { locale });

  const openCorrect = async () => {
    setLoadFailed(false);
    try {
      setServices(services ?? (await api.services()));
      setCorrecting(true);
    } catch {
      setLoadFailed(true);
    }
  };

  const canEditBill = mayAsk && billState?.canEdit === true;
  const modeWord = (m: string | null) => ((PAYMENT_MODE_KEYS as readonly string[]).includes(m ?? '') ? tc(`pay.${m as (typeof PAYMENT_MODE_KEYS)[number]}`) : (m ?? '—'));

  if (editingBill && billState) {
    return (
      <EditBillSheet
        orderId={billState.visitKey}
        totalMinor={billState.totalMinor}
        paidBy={billState.paidWays}
        paidInParts={billState.paidInParts}
        isOwner={billState.isOwner}
        onClose={() => setEditingBill(false)}
        onSaved={() => {
          setEditingBill(false);
          router.refresh();
          onClose();
        }}
      />
    );
  }

  if (correcting && services) {
    return (
      <CorrectBookingSheet
        appointment={booking.appointments[0]!}
        legs={booking.appointments.filter((a) => a.status === 'completed')}
        services={services}
        timezone={timezone}
        onClose={() => {
          setCorrecting(false);
          onClose();
        }}
      />
    );
  }

  return (
    <>
      {!inline && <div className="sheet-backdrop" onClick={onClose} />}
      <div
        className={inline ? 'sheet sheet-inline bk-sheet-inline' : 'sheet'}
        role={inline ? 'region' : 'dialog'}
        aria-modal={inline ? undefined : 'true'}
        aria-label={t('aria', { name: nameOrNumber(booking.customerName, booking.customerNumber, t('fallbackName')) })}
        ref={dialogRef}
      >
        {!inline && <div className="sheet-grab" />}

        <div className="summary-head">
          <span className="summary-badge">
            <IconCheck />
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="summary-title">
              {/* GRW-166 — nothing at all when the salon withholds it, and no
                  call button without a number to dial. */}
              {clientNameLabel(booking, tOrders('list.noName'))}
              <a
                className="call"
                href={`tel:${dialable(booking.customerPhone ?? '')}`}
                aria-label={tc('call')}
                hidden={!booking.customerPhone}
                onClick={(e) => e.stopPropagation()}
              >
                <IconPhone />
              </a>
            </div>
            <div className="summary-sub">
              {t('finished')} · {dateLine} · {formatTime(booking.startAt, timezone)}
              {booking.totalMin > 0 ? ` · ${formatDuration(booking.totalMin, locale)}` : ''}
            </div>
            {/* Jira GRW-805 (FR-4) — billed at the counter with no internet: at the time it was paid, with its till's token (on its first leg). */}
            {offlineLeg ? (
              <div className="summary-sub bk-taken-offline">
                {tc('sheet.takenOffline')}
                {offlineToken ? ` · ${offlineToken}` : ''}
              </div>
            ) : null}
            {/* Round 4 (Q3 — FR-5) — a leg of it was saved over another visit on the same chair. */}
            {booking.appointments.some((a) => a.overlapsAnother) ? <div className="summary-sub bk-card-also bk-overlaps">{tc('sheet.overlapsAnother')}</div> : null}
            {/* Jira GRW-806 (review F2, F5) — paid for ahead; reopened by a payment taken offline. */}
            <OfflineMoneyLines legs={booking.appointments} timezone={timezone} className="summary-sub" />
            {/* QA, 2026-12-29 — a bill may carry more than one package (owner, 2026-10-15): each is named. */}
            {packagesOf(booking.appointments).map((title) => (
              <div className="summary-combo" key={title}>
                <span className="chip chip-combo"><IconPackages /> {title}</span>
              </div>
            ))}
          </div>
          {inline && (
            <button type="button" className="icon-btn bk-sheet-close" onClick={onClose} aria-label={tc('close')}>
              <IconClose />
            </button>
          )}
        </div>

        {/*
          Everything between the client's name and the buttons scrolls (owner, 2026-10-13: "if the list exceeds
          will it be scrollable?"). It did not: the sheet is a fixed-height column with `overflow: hidden`, so a
          bridal package of eight services pushed the total — and the last services — out through the bottom of
          the sheet with no way to reach them. The header stays, the buttons stay, the receipt moves between them.
        */}
        <div className="summary-scroll">
        {/* Jira GRW-480 (Q-1) — the API sends no prices to a stylist the owner keeps off the money. */}
        {serviceLegs.length > 0 && (
          <>
            <div className="summary-section-label">{t('services')}</div>
            {serviceLegs.map((a) => (
              <div className="summary-row" key={a.id}>
                <span className="summary-avatar">{a.serviceName.slice(0, 1).toUpperCase()}</span>
                <div className="summary-info">
                  <div className="summary-service">{a.serviceName}</div>
                  <div className="summary-stylist">{a.providerName ?? t('noStaff', { label: providerWord.toLowerCase() })}</div>
                </div>
                {/* Jira GRW-314 — a service cancelled at the till is listed, but is not on the bill. */}
                {a.status === 'cancelled' ? (
                  <span className="summary-price">{t('cancelled')}</span>
                ) : pricesShown ? (
                  <span className="summary-price">{formatMoney(rung ? String(rung.legMinor.get(a.id) ?? 0) : paidOf(a))}</span>
                ) : null}
              </div>
            ))}
          </>
        )}

        {products.length > 0 && (
          <>
            <div className="summary-section-label">{t('products')}</div>
            {products.map((p, idx) => {
              const name = chargeName(p.name, tTables);
              const retQty = Math.max(0, Number(p.returnedQty || 0));
              // QA, 2026-12-29 — what was sold; what went back is its own line below ("Refunded"), so the lines add up to the Subtotal.
              const soldMinor = Math.max(0, Number(p.paidMinor || 0));
              return (
                <div className="summary-row" key={`${p.productId ?? p.name}-${idx}`}>
                  <span className="summary-avatar">{name.slice(0, 1).toUpperCase()}</span>
                  <div className="summary-info">
                    <div className="summary-service">
                      {p.qty > 1 ? `${name} × ${p.qty}` : name}
                      {retQty > 0 ? (
                        <span className="summary-returned-tag">
                          {t('returnedBadge', { n: retQty })}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  {pricesShown ? <span className="summary-price">{formatMoney(String(rung ? rung.productMinor[idx]! : soldMinor))}</span> : null}
                </div>
              );
            })}
          </>
        )}

        {pricesShown && (
        <div className="summary-totals">
          {(savings > 0 || productsRefunded > 0 || rung || taxOnTopMinor > 0) && (
            <div className="summary-line">
              <span>{t('subtotal')}</span>
              <span>{formatMoney(String(subtotal))}</span>
            </div>
          )}
          {savings > 0 && (
            <div className="summary-line">
              <span><IconPackages /> {t('combo', { title: booking.offerTitle ?? '' })}</span>
              <span className="summary-discount">− {formatMoney(String(savings))}</span>
            </div>
          )}
          {rung && rung.addedMinor > 0 && (
            <div className="summary-line">
              <span>{t('added')}</span>
              <span>+ {formatMoney(String(rung.addedMinor))}</span>
            </div>
          )}
          {rung?.offers.map((o) => (
            <div className="summary-line" key={`${o.kind}-${o.name}`}>
              <span>{o.name}</span>
              <span className="summary-discount">− {formatMoney(String(o.offMinor))}</span>
            </div>
          ))}
          {rung && rung.discountMinor > 0 && (
            <div className="summary-line">
              <span>{t('discount')}</span>
              <span className="summary-discount">− {formatMoney(String(rung.discountMinor))}</span>
            </div>
          )}
          {rung && rung.pointsMinor > 0 && (
            <div className="summary-line">
              <span>{t('points')}</span>
              <span className="summary-discount">− {formatMoney(String(rung.pointsMinor))}</span>
            </div>
          )}
          {taxOnTopMinor > 0 && (
            <div className="summary-line">
              <span>{t('gstOnTop')}</span>
              <span>+ {formatMoney(String(taxOnTopMinor))}</span>
            </div>
          )}
          {productsRefunded > 0 && (
            <div className="summary-line">
              <span>{t('refunded')}</span>
              <span className="summary-refund">− {formatMoney(String(productsRefunded))}</span>
            </div>
          )}
          {/* Review of GRW-801 (#3) — what the Total holds, from the bill after any return: after Refunded, so the rows add up in order. */}
          {taxInside ? (
            <>
              <div className="summary-line">
                <span>{t('beforeGst')}</span>
                <span>{formatMoney(String(taxInside.taxableMinor))}</span>
              </div>
              <div className="summary-line">
                <span>{t('gstIncluded')}</span>
                <span>{formatMoney(String(taxInside.taxMinor))}</span>
              </div>
            </>
          ) : null}
          <div className="summary-line summary-line-total">
            <span>{t('total')}</span>
            <span className="summary-total-value">{formatMoney(String(totalPaid))}</span>
          </div>
          {booking.payments && booking.payments.length > 1 ? (
            <div className="summary-line">
              <span>{t('paidBy')}</span>
              <span>
                {booking.payments
                  .map((pm) =>
                    (PAYMENT_MODE_KEYS as readonly string[]).includes(pm.mode)
                      ? `${tc(`pay.${pm.mode as (typeof PAYMENT_MODE_KEYS)[number]}`)} (${formatMoney(pm.amountMinor)})`
                      : pm.mode,
                  )
                  .join(' + ')}
              </span>
            </div>
          ) : paymentMode && (
            <div className="summary-line">
              <span>{t('paidBy')}</span>
              <span>{(PAYMENT_MODE_KEYS as readonly string[]).includes(paymentMode) ? tc(`pay.${paymentMode as (typeof PAYMENT_MODE_KEYS)[number]}`) : paymentMode}</span>
            </div>
          )}
          {/* Jira GRW-725 — why the owner gave the whole bill free, as every leg of it keeps it (0195). */}
          {freeReason ? (
            <div className="summary-line summary-free-reason">
              <span>{t('freeReason')}</span>
              <span>{freeReason}</span>
            </div>
          ) : null}
        </div>
        )}

        {corrections.length > 0 && (
          <>
            <div className="summary-section-label">{tfix('historyTitle')}</div>
            {corrections.map((c) => (
              <div className="summary-correction" key={c.at}>
                <div className="summary-correction-when">
                  {formatDateWithWeekday(c.at, timezone, { locale, withYear: false })} · {formatTime(c.at, timezone)}
                </div>
                {c.changes.map((ch) => (
                  <div className="summary-line" key={ch.appointmentId}>
                    <span>
                      {ch.beforeService && ch.afterService && ch.beforeService !== ch.afterService
                        ? `${ch.beforeService} → ${ch.afterService}`
                        : (ch.afterService ?? ch.beforeService ?? '')}
                    </span>
                    <span>
                      {ch.beforeMinor !== null ? `${formatMoney(String(ch.beforeMinor))} → ` : ''}
                      {formatMoney(String(ch.afterMinor))}
                    </span>
                  </div>
                ))}
                {/*
                  * Jira GRW-648 — and what it did to the client's points, which moved without anybody asking
                  * for them to. Absent when a correction moved none, and on every correction made before
                  * they started following the money.
                  */}
                {c.pointsMoved !== 0 && (
                  <div className="summary-line">
                    <span>{tfix('pointsTitle')}</span>
                    <span>
                      {c.pointsMoved < 0
                        ? tfix('pointsTakenBack', { n: -c.pointsMoved })
                        : tfix('pointsAdded', { n: c.pointsMoved })}
                    </span>
                  </div>
                )}
                {c.reason && <div className="summary-correction-reason">{c.reason}</div>}
              </div>
            ))}
          </>
        )}

        {/* Owner, 2026-12-26 (review 2 #7) — every change made to the bill after it was paid: who, when, why, what moved. */}
        {billState && billState.edits.length > 0 && (
          <>
            <div className="summary-section-label">{tEdit('historyTitle')}</div>
            {billState.edits.map((e) => (
              <div className="summary-correction" key={`${e.at}-${e.afterMinor}`}>
                <div className="summary-correction-when">
                  {formatDateWithWeekday(e.at, timezone, { locale, withYear: false })} · {formatTime(e.at, timezone)} · {editedBy(e, (r) => tEdit(`roles.${r}`))}
                </div>
                {isDiscountEdit(e) && (
                  <div className="summary-line">
                    <span>{tEdit('discountLater')}</span>
                    <span>
                      −{formatMoney(String(e.discountMinor ?? 0))} · {tEdit('givenBackBy', { mode: modeWord(e.refundMode) })}
                    </span>
                  </div>
                )}
                {isPaidByEdit(e) && (
                  <div className="summary-line">
                    <span>{tEdit('paidByChanged', { from: modeWord(e.paidByBefore), to: modeWord(e.paidByAfter) })}</span>
                  </div>
                )}
                {e.creditAgainstInvoice ? <div className="summary-correction-reason">{tEdit('creditOwed', { number: e.creditAgainstInvoice })}</div> : null}
                {e.reason && <div className="summary-correction-reason">{e.reason}</div>}
              </div>
            ))}
          </>
        )}

        {loadFailed && (
          <div role="alert" style={{ padding: '10px 0 0', fontSize: 13, color: 'var(--danger)' }}>
            {tfix('loadFailed')}
          </div>
        )}
        </div>

        <div className="modal-actions summary-actions">
          {onReturnProducts ? (
            <button type="button" className="btn btn-ghost" onClick={onReturnProducts}>
              <IconReturn />
              {t('returnProducts', { product })}
            </button>
          ) : null}
          {canEditBill ? (
            <button type="button" className="btn btn-ghost" onClick={() => setEditingBill(true)}>
              <IconEdit />
              {tEdit('open')}
            </button>
          ) : null}
          {mayCorrect && booking.appointments.some((a) => a.status === 'completed') && serviceLegs.length > 0 && (
            <button type="button" className="btn btn-ghost" onClick={openCorrect}>
              <IconEdit />
              {tfix('item')}
            </button>
          )}
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {tc('close')}
          </button>
        </div>
      </div>
    </>
  );
}
