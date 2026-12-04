'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import AppLink from '../../../shared/AppLink';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useMayOpen, useWritable } from '../../components/SessionProvider';
import { api, ApiError, formatMoney } from '../../lib/api';
import type { DeliveryDetail } from '../../lib/api-types';
import { DeliverySheet } from './DeliverySheet';
import { billDay } from './ShopDeliveries';
import { costMove } from '../../products/cost-line';

/**
 * Jira GRW-776 — one delivery's own page: who from, the bill, the day, each line with its size, count and price, the GST and
 * the total, and the bill's photo. Change opens the same sheet that made it; Delete takes what it added back off the count,
 * and is refused when some of it was sold since (AC-03) — the refusal is said here, in the API's words.
 */
export function DeliveryView({ id, photoFailed = false }: { id: string; photoFailed?: boolean }) {
  const t = useTranslations('buying.deliveries');
  const tRcv = useTranslations('buying.receive');
  const tSup = useTranslations('buying.suppliers');
  const mayOpen = useMayOpen();
  const locale = useLocale();
  const router = useRouter();
  const writable = useWritable();
  const [delivery, setDelivery] = useState<DeliveryDetail | null>(null);
  const [state, setState] = useState<'loading' | 'failed' | 'missing' | 'ready'>('loading');
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [photoNote, setPhotoNote] = useState<string | null>(photoFailed ? t('photoFailed') : null);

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
          <div className="dlv-total">
            <dt>{t('total')}</dt>
            <dd>{money(delivery.totalMinor)}</dd>
          </div>
        </dl>
      ) : null}

      <div className="prd-field">
        <span className="prd-field-label">{t('photo')}</span>
        <div className="dlv-photo-row">
          {delivery.photoUrl ? (
            <a className="ks-photo-link" href={delivery.photoUrl} target="_blank" rel="noreferrer">
              {t('photoView')}
            </a>
          ) : null}
          {writable ? (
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

      {error ? (
        <div role="alert" className="sheet-foot sheet-foot-error">
          {error}
        </div>
      ) : null}

      {writable ? (
        <div className="dlv-actions">
          <button type="button" className="btn" disabled={busy} onClick={() => setEditing(true)}>
            {t('edit')}
          </button>
          <button type="button" className="btn btn-ghost btn-danger" disabled={busy} onClick={() => setConfirmDelete(true)}>
            {t('delete')}
          </button>
        </div>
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
