'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { api, ApiError } from '../lib/api';
import type { PayoutApp } from '../lib/api-types';
import { parsePercent, percentText } from '../lib/delivery-payout';
import { IconClose } from '../components/icons';
import { useDialog } from '../../shared/a11y/useDialog';

/**
 * Owner, 2026-12-17 — set a delivery app's commission from Reports › Delivery apps, where the missing number is felt. An order keeps
 * the commission it was rung up at, so a new percentage reaches new orders only; when past orders have none, the sheet asks once
 * whether to give them this one too (only orders with NONE — an order rung up at another percentage keeps it). Owner only: the
 * commission is the owner's own deal with the app (Jira GRW-658), and the API refuses anyone else.
 */
export function CommissionSheet({ apps, first, agreed, onClose, onSaved }: {
  apps: PayoutApp[];
  first?: PayoutApp;
  agreed: Partial<Record<PayoutApp, number>>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations('deliveryPayout');
  const panel = useRef<HTMLDivElement>(null);
  useDialog(panel, { onClose, initialFocus: 'container' });
  const [app, setApp] = useState<PayoutApp>(first && apps.includes(first) ? first : (apps[0] ?? 'swiggy'));
  const [draft, setDraft] = useState(percentText(agreed[app] ?? null));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // After saving: the past orders still without a commission, and the percentage just saved — the question of step two.
  const [ask, setAsk] = useState<{ orders: number; percent: number } | null>(null);
  const name = t(`app.${app}`);

  const choose = (a: PayoutApp) => {
    setApp(a);
    setDraft(percentText(agreed[a] ?? null));
    setError(null);
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const parsed = parsePercent(draft);
    if (!parsed.ok) return setError(t('commission.invalid'));
    setBusy(true);
    setError(null);
    try {
      const res = await api.setDeliveryAppCommission(app, parsed.percent);
      if (parsed.percent !== null && res.withoutCommission > 0) {
        setAsk({ orders: res.withoutCommission, percent: parsed.percent });
        setBusy(false);
        return;
      }
      onSaved();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('error'));
      setBusy(false);
    }
  };

  const fill = async () => {
    if (!ask) return;
    setBusy(true);
    setError(null);
    try {
      await api.setDeliveryAppCommission(app, ask.percent, true);
      onSaved();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('error'));
      setBusy(false);
    }
  };

  return (
    <>
      <div className="sheet-backdrop" onClick={busy ? undefined : onClose} />
      <div className="sheet td-sheet dp-sheet" role="dialog" aria-modal="true" aria-labelledby="dp-cm-h" ref={panel} tabIndex={-1}>
        <div className="sheet-grab" />
        <div className="sheet-head">
          <h2 className="sheet-title" id="dp-cm-h">
            {ask ? t('commission.pastTitle') : t('commission.title')}
          </h2>
          <button type="button" className="td-sheet-close" onClick={ask ? onSaved : onClose} aria-label={t('upload.close')} disabled={busy}>
            <IconClose />
          </button>
        </div>
        {ask ? (
          <div className="dp-sheet-body">
            <p className="dp-preview-sum">{t('commission.pastBody', { n: ask.orders, app: name, percent: percentText(Math.round(ask.percent * 100)) })}</p>
            <p className="dp-hint">{t('commission.pastKeep')}</p>
            {error ? (
              <p className="field-error" role="alert">
                {error}
              </p>
            ) : null}
            <button type="button" className="btn btn-primary dp-send" onClick={() => void fill()} disabled={busy} aria-busy={busy}>
              {t('commission.pastYes', { n: ask.orders, percent: percentText(Math.round(ask.percent * 100)) })}
            </button>
            <button type="button" className="btn btn-ghost dp-send" onClick={onSaved} disabled={busy}>
              {t('commission.pastNo')}
            </button>
          </div>
        ) : (
          <form className="dp-sheet-body" onSubmit={(e) => void save(e)} noValidate>
            {apps.length > 1 ? (
              <fieldset className="dp-field">
                <legend>{t('commission.which')}</legend>
                <div className="page-tabs">
                  {apps.map((a) => (
                    <button key={a} type="button" className={`page-tab${a === app ? ' active' : ''}`} aria-pressed={a === app} onClick={() => choose(a)} disabled={busy}>
                      {t(`app.${a}`)}
                    </button>
                  ))}
                </div>
              </fieldset>
            ) : null}
            <label className="field-label" htmlFor="dp-cm-percent">
              {t('commission.label', { app: name })}
            </label>
            <input
              id="dp-cm-percent"
              className="dp-percent"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              aria-invalid={error ? true : undefined}
              aria-describedby="dp-cm-hint"
            />
            {error ? (
              <p className="field-error" role="alert">
                {error}
              </p>
            ) : (
              <p className="field-hint" id="dp-cm-hint">
                {t('commission.hint')}
              </p>
            )}
            <button type="submit" className="btn btn-primary dp-send" disabled={busy} aria-busy={busy}>
              {t('commission.save')}
            </button>
          </form>
        )}
      </div>
    </>
  );
}
