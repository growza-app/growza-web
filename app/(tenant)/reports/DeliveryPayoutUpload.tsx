'use client';

import { useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { api, ApiError } from '../lib/api';
import type { PayoutApp, PayoutPreview } from '../lib/api-types';
import { formatMoney, intlLocale } from '../lib/format';
import { IconClose } from '../components/icons';
import { useDialog } from '../../shared/a11y/useDialog';

/**
 * Jira GRW-794 — import one weekly payout file. Owner, 2026-12-17: "when we import the file, can we also see the mapping?" Choosing
 * a file reads it first (`?preview=1`, nothing kept) and shows how it was read: which heading of the file each field came from, the
 * headings left unread, the first orders, the count and the money. Only the Import button writes. The column names of the real app
 * files are still a guess (provisional headings), so a wrong match shows here before the owner trusts a number built on it.
 */
export function UploadSheet({ apps, first, branch, onClose, onDone }: { apps: PayoutApp[]; first?: PayoutApp; branch: string; onClose: () => void; onDone: (from: string, to: string) => void }) {
  const t = useTranslations('deliveryPayout');
  const locale = useLocale();
  const panel = useRef<HTMLDivElement>(null);
  useDialog(panel, { onClose, initialFocus: 'container' });
  const [app, setApp] = useState<PayoutApp>(first && apps.includes(first) ? first : (apps[0] ?? 'swiggy'));
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<PayoutPreview | null>(null);
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  // A new file, or another app chosen for the same file: read it again. The last read wins; an older answer arriving late is dropped.
  useEffect(() => {
    if (!file) return;
    const mine = ++seq.current;
    setPreview(null);
    setError(null);
    setReading(true);
    api
      .previewPayoutFile(app, branch, file)
      .then((p) => {
        if (mine === seq.current) setPreview(p);
      })
      .catch((e: unknown) => {
        if (mine === seq.current) setError(e instanceof ApiError ? e.message : t('error'));
      })
      .finally(() => {
        if (mine === seq.current) setReading(false);
      });
  }, [file, app, branch, t]);

  const send = async () => {
    if (!file || !preview) return setError(t('upload.chooseFile'));
    if (preview.alreadyImported) return onDone(preview.periodFrom, preview.periodTo);
    setBusy(true);
    setError(null);
    try {
      const res = await api.uploadPayoutFile(app, branch, file);
      onDone(res.periodFrom, res.periodTo);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('error'));
      setBusy(false);
    }
  };

  const money = (minor: number) => formatMoney(minor, 'INR', locale);
  const day = new Intl.DateTimeFormat(intlLocale(locale), { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const dayOf = (iso: string) => day.format(new Date(`${iso}T00:00:00Z`));
  const found = preview?.columns.filter((c) => c.heading !== null) ?? [];
  const missing = preview?.columns.filter((c) => c.heading === null) ?? [];
  const locked = busy || reading;

  return (
    <>
      <div className="sheet-backdrop" onClick={busy ? undefined : onClose} />
      <div className="sheet td-sheet dp-sheet" role="dialog" aria-modal="true" aria-labelledby="dp-up-h" ref={panel} tabIndex={-1}>
        <div className="sheet-grab" />
        <div className="sheet-head">
          <h2 className="sheet-title" id="dp-up-h">
            {t('upload.title')}
          </h2>
          <button type="button" className="td-sheet-close" onClick={onClose} aria-label={t('upload.close')} disabled={busy}>
            <IconClose />
          </button>
        </div>
        <div className="dp-sheet-body">
          {apps.length > 1 ? (
            <fieldset className="dp-field">
              <legend>{t('upload.which')}</legend>
              <div className="page-tabs">
                {apps.map((a) => (
                  <button key={a} type="button" className={`page-tab${a === app ? ' active' : ''}`} aria-pressed={a === app} onClick={() => setApp(a)} disabled={busy}>
                    {t(`app.${a}`)}
                  </button>
                ))}
              </div>
            </fieldset>
          ) : null}
          <p className="dp-hint">{t('upload.where', { app: t(`app.${app}`) })}</p>
          <label className="dp-file">
            <input
              type="file"
              accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
              disabled={busy}
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
            <span className="dp-file-name">{file ? file.name : t('upload.pick')}</span>
          </label>

          <div aria-live="polite">
            {reading ? <p className="dp-hint">{t('upload.reading')}</p> : null}
            {preview ? (
              <section className="dp-preview" aria-labelledby="dp-pv-h">
                <h3 className="dp-preview-h" id="dp-pv-h">
                  {t('preview.title')}
                </h3>
                <p className="dp-preview-sum">
                  {t('preview.summary', { orders: preview.orders, days: preview.periodFrom === preview.periodTo ? dayOf(preview.periodFrom) : `${dayOf(preview.periodFrom)} – ${dayOf(preview.periodTo)}`, amount: money(preview.netPayoutMinor) })}
                  {preview.cancelled > 0 ? ` · ${t('preview.cancelled', { n: preview.cancelled })}` : ''}
                </p>
                <p className="import-unused">{t('preview.sheet', { name: preview.sheetName })}</p>
                <ul className="import-matched" aria-label={t('preview.columns')}>
                  {found.map((c) => (
                    <li key={c.field}>
                      <span className="import-matched-col">{c.heading}</span>
                      <span className="import-matched-becomes">{t(`preview.field.${c.field}`)}</span>
                    </li>
                  ))}
                </ul>
                {missing.length > 0 ? <p className="import-unused">{t('preview.missing', { names: missing.map((c) => t(`preview.field.${c.field}`)).join(', ') })}</p> : null}
                {preview.unusedHeadings.length > 0 ? <p className="import-unused">{t('preview.unused', { names: preview.unusedHeadings.join(', ') })}</p> : null}

                <h3 className="dp-preview-h">{t('preview.first', { n: preview.sample.length })}</h3>
                <ul className="import-matched dp-preview-orders">
                  {preview.sample.map((o) => (
                    <li key={o.orderRef}>
                      <span className="import-matched-col">
                        {o.orderRef}
                        <span className="dp-preview-day">
                          {dayOf(o.day)}
                          {o.status === 'cancelled' ? ` · ${t('preview.cancelledTag')}` : ''}
                        </span>
                      </span>
                      <span className="import-matched-becomes dp-preview-money">
                        <span>{t('preview.bill', { bill: money(o.billMinor) })}</span>
                        <span>{t('preview.paid', { paid: money(o.netPayoutMinor) })}</span>
                      </span>
                    </li>
                  ))}
                </ul>
                {preview.alreadyImported ? <p className="dp-preview-note">{t('preview.already')}</p> : preview.replacesSameDays ? <p className="dp-preview-note">{t('preview.replaces')}</p> : null}
              </section>
            ) : null}
          </div>

          {error ? (
            <p className="field-error" role="alert">
              {error}
            </p>
          ) : null}
          <button type="button" className="btn btn-primary dp-send" onClick={() => void send()} disabled={locked || !preview} aria-busy={busy}>
            {busy ? t('upload.importing') : preview?.alreadyImported ? t('preview.open') : preview ? t('upload.importN', { count: preview.orders }) : t('upload.send')}
          </button>
        </div>
      </div>
    </>
  );
}
