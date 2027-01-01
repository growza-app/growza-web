'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { formatMoney, type DiningTable } from '../lib/api';
import { useDialog } from '../../shared/a11y/useDialog';
import { useScrimDismiss } from '../../shared/a11y/scrim-dismiss';
import { billTotal, offlinePrintHead, type CopyBill, type PaymentModeWord } from '../lib/room-keeper';
import { keepTableAction, roomBillOf } from '../lib/room-store';
import { PrintStatusLine, useTicketPrinter } from '../components/TicketPrinter';
import { copyForTill } from '../lib/till-copy';
import { tillLetter } from '../lib/offline-till';
import { slipJobsOf } from '../lib/print/offline-slips';
import { useSession } from '../components/SessionProvider';

/**
 * Jira GRW-807 (FR-6) — a table's bill on the till that runs the room with no internet. From the room's copy with this till's own changes
 * on top: add a round (the order screen), take a dish off (the owner or a manager, asked "was it cooked?"), the service charge, take the
 * payment, free the table (the owner or a manager when dishes are on it, with a reason). Each is kept as the table's change, sent at sync.
 * The bill printed here says the till's token and "GST bill number follows"; printed again after a change, UPDATED.
 */
const MODES = ['cash', 'upi', 'card'] as const satisfies readonly PaymentModeWord[];
/** Blind QA 2027-01-01 — the same reasons as the bill online (`TableBillSheet`): one tap, kept in words; the keyboard only for "Something else". */
const OFF_REASONS = ['changed_mind', 'wrong_dish', 'too_late', 'not_good', 'other'] as const;

export function OfflineTableSheet({
  branch,
  table,
  areaName,
  canManage,
  userId,
  tenantId,
  serviceChargeBp,
  onAddDishes,
  onDone,
}: {
  branch: string;
  table: DiningTable;
  areaName: string;
  /** The owner or a manager (owner decision 2026-11-16). */
  canManage: boolean;
  userId: string | null;
  /** Review S6 — the business, for the till's signature of who took each change. */
  tenantId: string | null;
  serviceChargeBp: number | null;
  onAddDishes: () => void;
  onDone: (said?: string) => void;
}) {
  const t = useTranslations('posTables.room');
  const tables = useTranslations('posTables');
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref, { onClose: () => onDone(), initialFocus: 'container' });
  const scrimDismiss = useScrimDismiss(() => onDone());
  const [bill, setBill] = useState<CopyBill | null>(() => roomBillOf(branch, table.id));
  const [off, setOff] = useState<{ lineId: string; pick: (typeof OFF_REASONS)[number] | null; reason: string; cooked: boolean | null } | null>(null);
  const [freeing, setFreeing] = useState<{ reason: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const money = (minor: number) => formatMoney(String(minor));
  const total = bill ? billTotal(bill) : 0;
  const printer = useTicketPrinter();
  const tPrint = useTranslations('print');
  const locale = useLocale();
  const timezone = useSession()?.timezone ?? 'Asia/Kolkata';
  /** Jira GRW-808 (BR-2) — a dish taken off with no internet: its station gets a Cancel slip, printed here (the kitchen's screen hears at sync). */
  const printCancel = async (lineId: string) => {
    const line = bill?.lines.find((l) => l.id === lineId);
    if (!line) return;
    const copy = await copyForTill(branch).catch(() => null);
    const categoryId = copy?.products.find((p) => p.id === line.productId)?.categoryId ?? null;
    const now = new Date();
    const jobs = slipJobsOf(
      [{ ref: lineId, categoryId, name: line.name, qty: line.qty }],
      copy?.kitchen ?? null,
      {
        letter: tillLetter(branch) ?? 'A', branch,
        day: new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(now),
        when: new Intl.DateTimeFormat(locale === 'hi' ? 'hi-IN' : 'en-IN', { timeZone: timezone, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(now),
        destination: `${tPrint('typeDineIn').toLocaleUpperCase()} · ${table.name}`, offlineToken: null, takenBy: null, saidBy: userId,
      },
      () => undefined,
    ).map((j) => ({ ...j, kot: { ...j.kot, kind: 'cancel' as const } }));
    if (jobs.length > 0) await printer.printOfflineSlips(jobs);
  };

  const keep = async (action: Parameters<typeof keepTableAction>[2], said?: string) => {
    setBusy(true);
    setError(null);
    const kept = await keepTableAction(branch, table.id, action, userId, tenantId);
    setBusy(false);
    if (!kept) {
      setError(t('notKept'));
      return false;
    }
    if (said) onDone(said);
    else setBill(roomBillOf(branch, table.id));
    return true;
  };
  const print = () => {
    if (!bill) return;
    const head = offlinePrintHead(bill, { token: (n) => t('printToken', { token: n }), gstFollows: t('gstFollows'), updated: t('updated') }, null);
    const w = window.open('', '_blank', 'width=380,height=600');
    if (!w) return;
    const rows = bill.lines.filter((l) => l.kind === 'item' && !l.cancelled).map((l) => `<tr><td>${l.qty} × ${escapeHtml(l.name)}</td><td style="text-align:right">${money(l.paidMinor)}</td></tr>`);
    w.document.write(`<pre>${head.map(escapeHtml).join('\n')}</pre><p>${escapeHtml(`${table.name} · ${areaName}`)}</p><table>${rows.join('')}</table><p><b>${money(total)}</b></p>`);
    w.document.close();
    w.print();
  };

  return (
    <div className="pf-keypad-scrim" {...scrimDismiss}>
      <div ref={ref} className="pf-keypad tb-sheet" role="dialog" aria-modal="true" aria-label={`${table.name} · ${areaName}`} tabIndex={-1}>
        <div className="pf-keypad-head tb-head">
          <span className="tb-title">
            <span className="pf-keypad-title tb-title-name">{table.name}</span>
            <span className="tb-title-sub">{[areaName, t('noInternet')].join(' · ')}</span>
          </span>
          <button type="button" className="pf-keypad-clear" onClick={() => onDone()}>
            {t('close')}
          </button>
        </div>
        {error ? (
          <p className="al-error" role="alert">
            {error}
          </p>
        ) : null}
        {!bill ? (
          <div className="rk-sheet-actions">
            <button type="button" className="btn" disabled={busy} onClick={onAddDishes}>
              {t('takeOrder')}
            </button>
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void keep({ kind: 'free', reason: t('guestsLeft') }, t('freedOk', { table: table.name }))}>
              {t('freeAgain')}
            </button>
          </div>
        ) : (
          <>
            <ul className="rk-sheet-lines">
              {bill.lines
                .filter((l) => l.kind === 'item')
                .map((l) => (
                  <li key={l.id} className={`rk-sheet-line${l.cancelled ? ' is-off' : ''}`}>
                    <span>
                      {l.qty} × {l.name || t('dish')}
                    </span>
                    <span>{money(l.paidMinor)}</span>
                    {canManage && !l.cancelled ? (
                      <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setOff({ lineId: l.id, pick: null, reason: '', cooked: null })}>
                        {t('takeOff')}
                      </button>
                    ) : null}
                  </li>
                ))}
            </ul>
            {off ? (
              <div className="rk-sheet-actions">
                <fieldset className="tb-off-reasons">
                  <legend className="field-hint">{t('whyOff')}</legend>
                  <div className="tb-off-chips">
                    {OFF_REASONS.map((k) => (
                      <button
                        key={k}
                        type="button"
                        className={`tb-off-chip${off.pick === k ? ' is-on' : ''}`}
                        aria-pressed={off.pick === k}
                        onClick={() => setOff({ ...off, pick: k, reason: k === 'other' ? '' : tables(`offReasons.${k}`) })}
                      >
                        {tables(`offReasons.${k}`)}
                      </button>
                    ))}
                  </div>
                </fieldset>
                {off.pick === 'other' ? (
                  <label className="field">
                    <span>{tables('whyOffOther')}</span>
                    <input className="input" value={off.reason} maxLength={200} onChange={(e) => setOff({ ...off, reason: e.target.value })} />
                  </label>
                ) : null}
                <fieldset className="field">
                  <legend>{t('cookedAsk')}</legend>
                  <button type="button" className={`btn${off.cooked === true ? '' : ' btn-ghost'}`} aria-pressed={off.cooked === true} onClick={() => setOff({ ...off, cooked: true })}>
                    {t('yes')}
                  </button>
                  <button type="button" className={`btn${off.cooked === false ? '' : ' btn-ghost'}`} aria-pressed={off.cooked === false} onClick={() => setOff({ ...off, cooked: false })}>
                    {t('no')}
                  </button>
                </fieldset>
                <button
                  type="button"
                  className="btn"
                  disabled={busy || !off.reason.trim() || off.cooked === null}
                  onClick={() => void keep({ kind: 'take_off', lineId: off.lineId, reason: off.reason.trim(), cooked: off.cooked === true }).then((ok) => {
                    if (!ok) return;
                    void printCancel(off.lineId);
                    setOff(null);
                  })}
                >
                  {t('takeOffNow')}
                </button>
              </div>
            ) : null}
            {serviceChargeBp ? (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy}
                onClick={() => void keep(bill.serviceChargeBp ? { kind: 'service_charge', on: false } : { kind: 'service_charge', on: true, bp: serviceChargeBp })}
              >
                {bill.serviceChargeBp ? t('scOff') : t('scOn', { rate: String(serviceChargeBp / 100) })}
              </button>
            ) : null}
            <p className="rk-sheet-total">
              <span>{t('total')}</span>
              <span>{money(total)}</span>
            </p>
            {/* Jira GRW-808 (review #5) — the Cancel slip's own state: a failed one, and "Did the kitchen get this?", are said here. */}
            <PrintStatusLine printer={printer} />
            <div className="rk-sheet-actions">
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={onAddDishes}>
                {t('addDishes')}
              </button>
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={print}>
                {t('printBill')}
              </button>
              {MODES.map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() =>
                    void keep(
                      { kind: 'pay', expectedTotalMinor: total, lines: bill.lines.filter((l) => l.kind === 'item' && !l.cancelled).map((l) => ({ id: l.id, qty: l.qty })), paymentMode: mode },
                      t('paidOk', { table: table.name, amount: money(total) }),
                    )
                  }
                >
                  {t(`pay.${mode}`)}
                </button>
              ))}
            </div>
            {canManage ? (
              freeing ? (
                <div className="rk-sheet-actions">
                  <label className="field">
                    <span>{t('whyFree')}</span>
                    <input className="input" value={freeing.reason} maxLength={200} onChange={(e) => setFreeing({ reason: e.target.value })} />
                  </label>
                  <button type="button" className="btn" disabled={busy || !freeing.reason.trim()} onClick={() => void keep({ kind: 'free', reason: freeing.reason.trim(), cooked: true }, t('freedOk', { table: table.name }))}>
                    {t('freeNow')}
                  </button>
                </div>
              ) : (
                <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setFreeing({ reason: '' })}>
                  {t('freeWithDishes')}
                </button>
              )
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
