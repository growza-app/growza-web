'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import AppLink from '../../../shared/AppLink';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useMayOpen, useSeesCost, useSession, useWritable } from '../../components/SessionProvider';
import { api, ApiError, formatMoney } from '../../lib/api';
import type { DeliveryDetail, SendBack } from '../../lib/api-types';
import { waLink } from '../../inventory/buy-list';
import { DeliverySheet } from './DeliverySheet';
import { SendBackSheet, type SendBackDone } from './SendBackSheet';
import { sendBackText, sendBackWhen, sentLine } from './send-back-text';
import { billDay } from './ShopDeliveries';
import { costMove } from '../../products/cost-line';
import { batchDate } from '../../products/expiry-words';

/**
 * Jira GRW-776 — one delivery's own page: who from, the bill, the day, each line with its size, count and price, the GST and
 * the total, and the bill's photo. Change opens the same sheet that made it; Delete takes what it added back off the count,
 * and is refused when some of it was sold since (AC-03) — the refusal is said here, in the API's words.
 *
 * Jira GRW-781 — Send back: damaged or wrong goods go back to the supplier (owner or manager, who see the money). The page lists
 * what went back, when, why and by whom (FR-05), what it took off the bill, and offers the owner Undo the same day (BR-04). After a
 * send-back the owner may tell the supplier on WhatsApp with their own tap; Growza sends nothing.
 */
/**
 * `sendBackLine` (Jira GRW-787) — opened from the Stock list's "Send back to supplier" on an expired batch: once the delivery is read,
 * Send back opens on that line with the reason Expired, if the line is on this delivery and the person may send back (as the button).
 */
export function DeliveryView({ id, photoFailed = false, pricesFailed = 0, sendBackLine }: { id: string; photoFailed?: boolean; pricesFailed?: number; sendBackLine?: string }) {
  const t = useTranslations('buying.deliveries');
  const tBack = useTranslations('buying.sendBack');
  const session = useSession();
  const isOwner = session?.role === 'owner';
  const tRcv = useTranslations('buying.receive');
  const tSup = useTranslations('buying.suppliers');
  const tDate = useTranslations('buying.dates');
  const mayOpen = useMayOpen();
  const locale = useLocale();
  const router = useRouter();
  const writable = useWritable();
  // Jira GRW-773 fix pass (D9) — Change, Send back and Delete write what was paid: not offered to a viewer sent no cost (the API refuses).
  const seesCost = useSeesCost();
  const writesMoney = writable && seesCost;
  const [delivery, setDelivery] = useState<DeliveryDetail | null>(null);
  const [state, setState] = useState<'loading' | 'failed' | 'missing' | 'ready'>('loading');
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [photoNote, setPhotoNote] = useState<string | null>(photoFailed ? t('photoFailed') : null);
  /** Owner, 2026-12-27 — sell prices chosen on the delivery that did not change (the delivery itself saved). */
  const [priceNote, setPriceNote] = useState<string | null>(pricesFailed > 0 ? t('pricesFailed', { n: pricesFailed }) : null);
  // Jira GRW-781 — the Send back sheet, the owner's Undo, and what the last send-back did.
  const [sending, setSending] = useState(false);
  const [undoing, setUndoing] = useState<SendBack | null>(null);
  const [sent, setSent] = useState<SendBackDone | null>(null);
  const [backNote, setBackNote] = useState<string | null>(null);
  const [startLine, setStartLine] = useState<string | null>(null);
  const askedOnce = useRef(false);

  const load = useCallback(async () => {
    setState('loading');
    try {
      setDelivery((await api.delivery(id)).delivery);
      setState('ready');
    } catch (err) {
      setState(err instanceof ApiError && err.status === 404 ? 'missing' : 'failed');
    }
  }, [id]);
  useEffect(() => {
    void load();
  }, [load]);
  // Jira GRW-787 — the Expired list's "Send back to supplier": open the sheet on that line, once, as the page's own button would.
  useEffect(() => {
    if (askedOnce.current || !sendBackLine || !delivery || !writesMoney) return;
    askedOnce.current = true;
    if (typeof delivery.totalMinor !== 'number' || !Array.isArray(delivery.sendBacks)) return;
    if (!delivery.lines.some((l) => l.id === sendBackLine)) return;
    if (!delivery.supplierId) {
      setBackNote(tBack('noSupplier'));
      return;
    }
    setStartLine(sendBackLine);
    setSending(true);
  }, [sendBackLine, delivery, writesMoney, tBack]);

  const addPhoto = async (file: File | undefined) => {
    if (!file || !delivery) return;
    setBusy(true);
    setPhotoNote(t('photoSaving'));
    try {
      setDelivery((await api.uploadDeliveryPhoto(delivery.id, file)).delivery);
      setPhotoNote(t('photoAdded'));
    } catch {
      setPhotoNote(t('photoFailed'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!delivery) return;
    setBusy(true);
    try {
      await api.deleteDelivery(delivery.id);
      router.push('/stock/deliveries');
    } catch (err) {
      setConfirmDelete(false);
      setError(err instanceof ApiError && err.status < 500 ? err.message : t('saveFailed'));
    } finally {
      setBusy(false);
    }
  };

  const back = (
    <AppLink className="ks-quiet-link inv-back" href="/stock/deliveries">
      ← {t('title')}
    </AppLink>
  );
  if (state === 'loading')
    return (
      <div className="ks-body dlv-page">
        {back}
        <ul className="ks-list" aria-busy="true" aria-label={t('loading')}>
          {[0, 1, 2].map((i) => (
            <li key={i} className="ks-row ks-skel" aria-hidden="true" />
          ))}
        </ul>
      </div>
    );
  if (state !== 'ready' || !delivery)
    return (
      <div className="ks-body dlv-page">
        {back}
        <div role="alert" className="ks-state ks-state-error">
          <p>{state === 'missing' ? t('notFound') : t('loadFailed')}</p>
          {state === 'failed' ? (
            <button type="button" className="btn btn-ghost" onClick={() => void load()}>
              {t('retry')}
            </button>
          ) : null}
        </div>
      </div>
    );

  const money = (minor: number | null | undefined) => (typeof minor === 'number' ? formatMoney(minor, 'INR', locale) : null);
  return (
    <div className="ks-body dlv-page">
      {back}
      <section className="dlv-head" aria-label={t('title')}>
        <h2 className="dlv-who">{delivery.supplierName ?? t('market')}</h2>
        <p className="ks-meta">
          {[delivery.billNo ? t('bill', { bill: delivery.billNo }) : t('noBill'), billDay(delivery.boughtOn, locale)].join(' · ')}
        </p>
        {/* Jira GRW-780 — when the bill is due, and what was paid with it, with a way to the supplier's bills and payments. */}
        {delivery.supplierId && delivery.dueOn ? <p className="ks-meta">{t('dueLine', { date: billDay(delivery.dueOn, locale) })}</p> : null}
        {typeof delivery.paidWithMinor === 'number' && delivery.paidWithMinor > 0 ? (
          <p className="ks-meta">{t('paidWith', { amount: money(delivery.paidWithMinor)! })}</p>
        ) : null}
        {delivery.supplierId && mayOpen(`/stock/suppliers/${delivery.supplierId}`) ? (
          <AppLink className="ks-quiet-link" href={`/stock/suppliers/${delivery.supplierId}`}>
            {tSup('account')} →
          </AppLink>
        ) : null}
        {/* Jira GRW-779 — received against an order: back to it. */}
        {delivery.orderId && typeof delivery.orderNumber === 'number' ? (
          <AppLink className="ks-quiet-link" href={`/stock/orders/${delivery.orderId}`} aria-label={tRcv('orderLink', { n: delivery.orderNumber })}>
            {tRcv('fromOrder', { n: delivery.orderNumber })}
          </AppLink>
        ) : null}
      </section>

      <ul className="ks-list dlv-lines" aria-label={t('goods')}>
        {delivery.lines.map((l) => (
          <li key={l.id} className="ks-row dlv-line">
            <span className="ks-name">
              {l.name}
              {l.sizeLabel ? <span className="ks-meta">{l.sizeLabel}</span> : null}
              {/* Jira GRW-783 — the dates on the packs this line brought: "6 × 31 Jan 2027 · Batch B-221". */}
              {l.batches?.map((b) => (
                <span key={`${b.expiresOn}|${b.batchNo ?? ''}`} className="ks-meta dlv-line-date">
                  {b.batchNo
                    ? tDate('lineBatch', { qty: b.qty, date: batchDate(b.expiresOn, locale), batch: b.batchNo })
                    : tDate('line', { qty: b.qty, date: batchDate(b.expiresOn, locale) })}
                </span>
              ))}
              {/* Owner, 2026-12-27 — landed cost: what one piece really cost, when GST or transport went into it. Under the name, not in
                  the right-hand sums: QA (344px) — there it squeezed the name to three or four lines. */}
              {typeof l.unitCostMinor === 'number' && typeof l.priceMinor === 'number' && l.unitCostMinor !== l.priceMinor ? (
                <span className="ks-meta">{t('costPaid', { cost: money(l.unitCostMinor)! })}</span>
              ) : null}
            </span>
            <span className="dlv-line-sum">
              <span>
                {l.qty}
                {typeof l.priceMinor === 'number' ? ` × ${money(l.priceMinor)}` : ''}
              </span>
              {typeof l.totalMinor === 'number' ? <strong>{money(l.totalMinor)}</strong> : null}
              {/* Jira GRW-777 FR-03 — what this line did to the cost: "Cost ₹400 → ₹430". */}
              {typeof l.costAfterMinor === 'number' ? (
                <span className="dlv-cost-move">{t('costMove', { move: costMove({ costBeforeMinor: l.costBeforeMinor ?? null, costAfterMinor: l.costAfterMinor }, (m) => money(m)!)! })}</span>
              ) : null}
            </span>
          </li>
        ))}
      </ul>

      {priceNote ? (
        <p className="dlv-field-error" role="alert">
          {priceNote}
        </p>
      ) : null}
      {typeof delivery.totalMinor === 'number' ? (
        <dl className="dlv-totals">
          <div>
            <dt>{t('goods')}</dt>
            <dd>{money(delivery.goodsMinor)}</dd>
          </div>
          {delivery.gstMinor ? (
            <div>
              <dt>{t('gstLine')}</dt>
              <dd>{money(delivery.gstMinor)}</dd>
            </div>
          ) : null}
          {/* Owner, 2026-12-27 — the transport: on the supplier's bill (in the total), or paid to someone else (beside it). */}
          {delivery.transportMinor && delivery.transportOnBill !== false ? (
            <div>
              <dt>{t('transportLine')}</dt>
              <dd>{money(delivery.transportMinor)}</dd>
            </div>
          ) : null}
          <div className="dlv-total">
            <dt>{t('total')}</dt>
            <dd>{money(delivery.totalMinor)}</dd>
          </div>
          {delivery.transportMinor && delivery.transportOnBill === false ? (
            <div>
              <dt>{t('transportElseLine')}</dt>
              <dd>{money(delivery.transportMinor)}</dd>
            </div>
          ) : null}
          {/* Jira GRW-781 — what went back came off the bill. */}
          {typeof delivery.sentBackMinor === 'number' && delivery.sentBackMinor > 0 ? (
            <>
              <div>
                <dt>{tBack('offBill')}</dt>
                <dd>−{money(delivery.sentBackMinor)}</dd>
              </div>
              <div className="dlv-total">
                <dt>{tBack('billNow')}</dt>
                <dd>{money(Math.max(0, delivery.totalMinor - delivery.sentBackMinor))}</dd>
              </div>
            </>
          ) : null}
        </dl>
      ) : null}

      {/* QA round 3 (photo) — the bill's photo carries the supplier's prices: not shown to, nor changed by, a role that is not sent the cost. */}
      {seesCost ? (
        <div className="prd-field">
          <span className="prd-field-label">{t('photo')}</span>
          <div className="dlv-photo-row">
            {delivery.photoUrl ? (
              <a className="ks-photo-link" href={delivery.photoUrl} target="_blank" rel="noreferrer">
                {t('photoView')}
              </a>
            ) : null}
            {writesMoney ? (
              <label className="btn btn-ghost ks-photo" aria-disabled={busy || undefined}>
                <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
                  <circle cx="12" cy="13" r="3.5" />
                </svg>
                <span>{delivery.photoUrl ? t('photoChange') : t('photoAdd')}</span>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="sr-only"
                  disabled={busy}
                  onChange={(e) => {
                    void addPhoto(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
            ) : null}
          </div>
          {photoNote ? (
            <span className={photoNote === t('photoFailed') ? 'dlv-field-error' : 'ks-hint'} role="status">
              {photoNote}
            </span>
          ) : null}
        </div>
      ) : null}

      {/* Jira GRW-781 FR-05 — what went back to the supplier from this delivery. */}
      {Array.isArray(delivery.sendBacks) ? (
        <section className="sbk-section" aria-label={tBack('sectionTitle')}>
          <h3 className="pay-section">{tBack('sectionTitle')}</h3>
          {sent ? (
            <div className="pay-notice sbk-notice" role="status">
              <p>
                {sent.balanceMinor < 0
                  ? tBack('doneCredit', { name: sent.supplier.name, amount: money(-sent.balanceMinor)! })
                  : tBack('done', { amount: money(sent.creditMinor)!, name: sent.supplier.name })}
              </p>
              {(() => {
                const text = sendBackText(
                  { billNo: delivery.billNo, lines: sent.sendBack.lines },
                  {
                    sentBack: tBack('msgSentBack'),
                    bill: (bill) => t('bill', { bill }),
                    size: (size) => tBack('msgSize', { size }),
                    reason: sent.sendBack.reason === 'other' && sent.sendBack.note ? sent.sendBack.note : tBack(`msgReasons.${sent.sendBack.reason}`),
                  },
                );
                return sent.supplier.phone ? (
                  <a className="btn btn-primary sbk-wa" href={waLink(text, sent.supplier.phone)} target="_blank" rel="noreferrer">
                    {tBack('tellOnWhatsApp', { name: sent.supplier.name })}
                  </a>
                ) : (
                  <>
                    <p className="sbk-message">{text}</p>
                    <p className="ks-hint">{tBack('noPhone', { name: sent.supplier.name })}</p>
                  </>
                );
              })()}
            </div>
          ) : null}
          {backNote ? (
            <p className="ks-hint" role="status">
              {backNote}
            </p>
          ) : null}
          {delivery.sendBacks.length === 0 ? (
            <div className="ks-state ks-empty">
              <span>{tBack('empty')}</span>
            </div>
          ) : (
            <ul className="ks-list">
              {delivery.sendBacks.map((b) => (
                <li key={b.id} className="ks-row sbk-row">
                  <span className="ks-name">
                    {b.lines.map((l) => (
                      <span key={l.lineId} className="sbk-row-line">
                        {sentLine(l, { size: (size) => tBack('msgSize', { size }) })}
                      </span>
                    ))}
                    <span className="ks-meta">
                      {[
                        b.reason === 'other' ? b.note : tBack(`reasons.${b.reason}`),
                        b.reason !== 'other' && b.note ? b.note : null,
                        sendBackWhen(b.createdAt, session?.timezone, locale),
                        b.createdBy ? tBack('by', { name: b.createdBy }) : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                  <span className="sbk-row-end">
                    {typeof b.creditMinor === 'number' ? <strong className="dlv-amount">−{money(b.creditMinor)}</strong> : null}
                    {isOwner && writable && b.today ? (
                      <button type="button" className="btn btn-ghost pay-undo" onClick={() => setUndoing(b)}>
                        {tBack('undo')}
                      </button>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {typeof delivery.sendBackCount === 'number' && delivery.sendBackCount > delivery.sendBacks.length ? (
            <p className="ks-hint">{tBack('more', { n: delivery.sendBackCount - delivery.sendBacks.length })}</p>
          ) : null}
        </section>
      ) : null}

      {error ? (
        <div role="alert" className="sheet-foot sheet-foot-error">
          {error}
        </div>
      ) : null}

      {writesMoney ? (
        <div className="dlv-actions">
          <button type="button" className="btn" disabled={busy} onClick={() => setEditing(true)}>
            {t('edit')}
          </button>
          {/* Jira GRW-781 — only for whoever is sent the money (a send-back moves what is owed). */}
          {typeof delivery.totalMinor === 'number' && Array.isArray(delivery.sendBacks) ? (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => {
                setSent(null);
                setBackNote(null);
                // BR-03 — nobody to owe you: say so instead of opening the sheet.
                if (!delivery.supplierId) setBackNote(tBack('noSupplier'));
                else setSending(true);
              }}
            >
              {tBack('open')}
            </button>
          ) : null}
          <button type="button" className="btn btn-ghost btn-danger" disabled={busy} onClick={() => setConfirmDelete(true)}>
            {t('delete')}
          </button>
        </div>
      ) : null}
      {sending ? (
        <SendBackSheet
          delivery={delivery}
          start={startLine ? { lineId: startLine, reason: 'expired' } : undefined}
          onClose={() => {
            setSending(false);
            setStartLine(null);
          }}
          onDone={(done) => {
            setSending(false);
            setStartLine(null);
            if (done) {
              setSent(done);
              setDelivery(done.delivery);
            } else {
              setBackNote(tBack('repeat'));
              void api.delivery(id).then((r) => setDelivery(r.delivery)).catch(() => {});
            }
          }}
        />
      ) : null}
      {undoing ? (
        <ConfirmDialog
          tone="danger"
          title={tBack('undoTitle')}
          body={tBack('undoBody', { items: undoing.lines.map((l) => sentLine(l, { size: (size) => tBack('msgSize', { size }) })).join(', ') })}
          confirmLabel={tBack('undoButton')}
          cancelLabel={tBack('keep')}
          busy={busy}
          onConfirm={() => {
            const target = undoing;
            setBusy(true);
            void api
              .undoSendBack(delivery.id, target.id)
              .then((r) => {
                setDelivery(r.delivery);
                setSent(null);
                setBackNote(tBack('undone'));
              })
              .catch((err: unknown) => setBackNote(err instanceof ApiError && err.status < 500 ? (err.code === 'not_today' ? tBack('notToday') : err.message) : tBack('undoFailed')))
              .finally(() => {
                setBusy(false);
                setUndoing(null);
              });
          }}
          onCancel={() => setUndoing(null)}
        />
      ) : null}

      {editing ? (
        <DeliverySheet
          branchId={delivery.locationId}
          delivery={delivery}
          onClose={() => setEditing(false)}
          onSaved={(saved, outcome) => {
            setEditing(false);
            setError(null);
            if (saved) setDelivery(saved);
            if (outcome.photoFailed) setPhotoNote(t('photoFailed'));
            if (outcome.pricesFailed) setPriceNote(t('pricesFailed', { n: outcome.pricesFailed }));
            // Read again without the skeleton: the photo (sent after the save) and the counts as they are now.
            void api.delivery(id).then((r) => setDelivery(r.delivery)).catch(() => {});
          }}
        />
      ) : null}
      {confirmDelete ? (
        <ConfirmDialog
          tone="danger"
          title={t('deleteTitle')}
          body={t('deleteBody', { n: delivery.units })}
          confirmLabel={t('deleteButton')}
          cancelLabel={t('deleteKeep')}
          busy={busy}
          onConfirm={() => void remove()}
          onCancel={() => setConfirmDelete(false)}
        />
      ) : null}
    </div>
  );
}
