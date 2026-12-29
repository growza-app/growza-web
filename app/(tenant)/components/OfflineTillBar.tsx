'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { formatMoney } from '../lib/api';
import {
  dismissRenumbered,
  removeOfflineOrder,
  retryOfflineOrder,
  tillLetter,
  useHeldTill,
  useOnline,
} from '../lib/offline-till';
import type { StoredBill } from '../lib/offline-bill-check';
import { useNouns } from '../lib/use-nouns';
import { useSalesMenu } from '../lib/use-sales-menu';
import { ConfirmDialog } from './ConfirmDialog';
import { IconAlert, IconUpload } from './icons';

/** Review 2026-12-29 — sent before, its answer lost, then changed and kept: that sale is saved. Billed again, it would be sold twice. */
const savedBefore = (i: StoredBill) => i.code === 'idempotency_key_in_use';

const IconOffline = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" focusable="false">
    <path d="M2 8.5a15 15 0 0 1 20 0M5.5 12a10 10 0 0 1 13 0M9 15.5a5 5 0 0 1 6 0M12 19h.01M3 3l18 18" />
  </svg>
);

/**
 * Jira GRW-716 — what the till is holding, said plainly and never in the way: an amber line over the till while it is
 * offline or has orders waiting ("Offline — 3 orders waiting to send"), and under it any order the server refused, with
 * its reason in the server's words and a Retry. Online with nothing waiting, it draws nothing at all.
 *
 * Jira GRW-796 — and what may lose a bill: one that could not be read, a store that does not answer, a full phone, a browser
 * that may clear what waits.
 */
export function OfflineTillBar({
  branch,
  branches,
  onReprint,
}: {
  branch: string | null;
  branches: readonly string[];
  /** L2 — print the kitchen slip again, under the number the server gave the order. A kitchen's till only. */
  onReprint?: (saleId: string) => void;
}) {
  const t = useTranslations('payFlow.offline');
  const { customer } = useNouns();
  const salesMenu = useSalesMenu();
  const online = useOnline();
  const till = useHeldTill();
  const held = till.bills.filter((i) => branches.includes(i.branch));
  const renamed = till.notices.filter((r) => branches.includes(r.branch));
  const [removing, setRemoving] = useState<StoredBill | null>(null);
  const [notRemoved, setNotRemoved] = useState<string | null>(null);
  const waits = held.filter((i) => i.state === 'waiting');
  const waiting = waits.length;
  const failed = held.filter((i) => i.state === 'refused');
  // One that no longer says whose it is, is said at every business of this device: only that there is one.
  const damaged = till.damaged.filter((d) => d.branch === null || branches.includes(d.branch)).length;
  const needHelp = failed.length + damaged;
  const warnings = [
    till.problem ? t('storageProblem') : till.unmoved ? t('unmoved') : null,
    till.lowSpace ? t('lowSpace') : null,
    waiting > 0 && till.mayClear ? t('mayClear') : null,
  ].filter((w): w is string => w !== null);
  if (online && waiting === 0 && needHelp === 0 && renamed.length === 0 && warnings.length === 0) return null;
  const canKeep = branch ? Boolean(tillLetter(branch)) : false;
  const line = !online
    ? waiting > 0
      ? t('offlineWaiting', { n: waiting, total: formatMoney(String(waits.reduce((n, i) => n + i.totalMinor, 0))) })
      : till.problem
        ? null
        : canKeep
          ? t('offlineReady')
          : t('offlineCannot')
    : waiting > 0
      ? t('sending', { n: waiting })
      : null;
  return (
    <div className="otb" role="status" aria-live="polite">
      {line ? (
        <p className={`otb-line${online ? ' is-sending' : ''}`}>
          <span className="otb-icon" aria-hidden="true">
            {online ? <IconUpload /> : <IconOffline />}
          </span>
          <span>
            {line}
            {/* L1 (owner, 2026-11-17) — these orders exist only in this browser until they are sent. */}
            {waiting > 0 ? <span className="otb-keep">{t('keepBrowser')}</span> : null}
          </span>
        </p>
      ) : null}
      {warnings.map((words) => (
        <p key={words} className="otb-line">
          <span className="otb-icon" aria-hidden="true">
            <IconAlert />
          </span>
          <span>{words}</span>
        </p>
      ))}
      {renamed.length > 0 ? (
        <ul className="otb-failed" aria-label={t('renumberedTitle')}>
          {renamed.map((r) => (
            <li key={r.id} className="otb-failed-row">
              <span className="otb-failed-what">{t('renumbered', { was: r.was, now: r.now, client: customer })}</span>
              <span className="otb-actions">
                {onReprint ? (
                  <button type="button" className="btn btn-ghost otb-retry" disabled={!online} onClick={() => onReprint(r.saleId)}>
                    {t('printSlip')}
                  </button>
                ) : null}
                <button type="button" className="btn otb-retry" onClick={() => void dismissRenumbered(r.id)}>
                  {t('ok')}
                </button>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {needHelp > 0 ? (
        <p className="otb-line is-help">
          <span className="otb-icon" aria-hidden="true">
            <IconAlert />
          </span>
          <span>
            {t('needHelp', { n: needHelp })}
            {damaged > 0 ? <span className="otb-keep"> {t('damaged', { n: damaged })}</span> : null}
          </span>
        </p>
      ) : null}
      {failed.length > 0 ? (
        <ul className="otb-failed" aria-label={t('failedTitle')}>
          {failed.map((i) => (
            <li key={i.id} className="otb-failed-row">
              <span className="otb-failed-what">
                <strong>{i.token}</strong> · {formatMoney(String(i.totalMinor))}
                {notRemoved === i.id ? (
                  <span className="otb-failed-why" role="alert">
                    {t('removeFailed')}
                  </span>
                ) : null}
                <span className="otb-failed-why">{savedBefore(i) ? t('changedSaved', { menu: salesMenu }) : (i.reason ?? t('failedUnknown'))}</span>
              </span>
              <span className="otb-actions">
                {savedBefore(i) ? null : (
                  <button type="button" className="btn btn-ghost otb-retry" disabled={!online} onClick={() => void retryOfflineOrder(i.id, branches)}>
                    {online ? t('retry') : t('needsInternet')}
                  </button>
                )}
                {/* L3 (owner, 2026-11-17) — a refusal Retry cannot change: take it off, and bill it again as it should be. */}
                <button type="button" className="btn btn-ghost otb-retry" onClick={() => setRemoving(i)}>
                  {t('remove')}
                </button>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {removing ? (
        <ConfirmDialog
          title={t('removeTitle', { token: removing.token })}
          body={
            savedBefore(removing)
              ? t('removeSavedBody', { menu: salesMenu })
              : t('removeBody', { client: customer, amount: formatMoney(String(removing.totalMinor)) })
          }
          confirmLabel={t('removeGo')}
          cancelLabel={t('removeKeep')}
          tone="danger"
          onConfirm={() => {
            const { id } = removing;
            setNotRemoved(null);
            void removeOfflineOrder(id).then((gone) => setNotRemoved(gone ? null : id));
            setRemoving(null);
          }}
          onCancel={() => setRemoving(null)}
        />
      ) : null}
    </div>
  );
}
