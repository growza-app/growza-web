'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import AppLink from '../../../../shared/AppLink';
import { useDialog } from '../../../../shared/a11y/useDialog';
import { useBackCloses } from '../../../lib/back-closes';
import { ConfirmDialog } from '../../../components/ConfirmDialog';
import { Pagination } from '../../../components/Pagination';
import { useSession, useWritable } from '../../../components/SessionProvider';
import { api, ApiError, formatMoney } from '../../../lib/api';
import type { ClearedBill, SupplierAccount, SupplierPayMode, SupplierPaymentRow } from '../../../lib/api-types';
import { businessToday, parseRupees } from '../../../lib/kitchen-units';
import { isStockRepeat, newRequestKey } from '../../../lib/request-key';
import { billDay } from '../../deliveries/ShopDeliveries';
import { billState, owedHeadline, payFromTill, refusedWords, tillChoice } from '../../to-pay/pay-words';

/** The API's page size (`PAYABLE_PAGE_SIZE`), for bills and for payments. */
const PAGE_SIZE = 20;
const MODES: readonly SupplierPayMode[] = ['cash', 'upi', 'bank', 'cheque'];

/**
 * Jira GRW-780 (epic GRW-773) — one supplier's page: what you owe them (or what they owe you, after a return), the part overdue,
 * their bills (owed first, oldest due first; red only when overdue) and the payments made, a page of each. Pay opens a sheet:
 * how much (up to what is owed), how, the day and a note; it goes to the oldest bills first and says which bills it reached. The
 * owner undoes a payment — one recorded on another day needs a reason.
 */
export function SupplierAccountView({ id }: { id: string }) {
  const t = useTranslations('buying.pay');
  const locale = useLocale();
  const session = useSession();
  const writable = useWritable();
  const isOwner = session?.role === 'owner';
  const [billsPage, setBillsPage] = useState(1);
  const [paymentsPage, setPaymentsPage] = useState(1);
  const [account, setAccount] = useState<SupplierAccount | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed' | 'missing'>('loading');
  const [paying, setPaying] = useState(false);
  const [undoing, setUndoing] = useState<SupplierPaymentRow | null>(null);
  const [notice, setNotice] = useState<{ text: string; cleared: ClearedBill[] } | null>(null);
  const money = (minor: number) => formatMoney(minor, 'INR', locale);

  const load = useCallback(async () => {
    setState((s) => (s === 'ready' ? s : 'loading'));
    try {
      setAccount((await api.supplierAccount(id, { billsPage, paymentsPage })).account);
      setState('ready');
    } catch (err) {
      setState(err instanceof ApiError && err.status === 404 ? 'missing' : 'failed');
    }
  }, [id, billsPage, paymentsPage]);
  useEffect(() => {
    void load();
  }, [load]);

  const back = (
    <AppLink className="ks-quiet-link inv-back" href="/stock/to-pay">
      ← {t('accountBack')}
    </AppLink>
  );
  if (state === 'missing') {
    return (
      <div className="ks-body sup-page pay-page">
        {back}
        <div role="alert" className="ks-state ks-state-error">
          <p>{t('notFound')}</p>
        </div>
      </div>
    );
  }
  if (state === 'failed' && !account) {
    return (
      <div className="ks-body sup-page pay-page">
        {back}
        <div role="alert" className="ks-state ks-state-error">
          <p>{t('loadFailed')}</p>
          <button type="button" className="btn btn-ghost" onClick={() => void load()}>
            {t('retry')}
          </button>
        </div>
      </div>
    );
  }
  if (!account) {
    return (
      <div className="ks-body sup-page pay-page">
        {back}
        <div className="pay-head pay-skel" aria-busy="true" aria-label={t('loading')} />
        <ul className="ks-list" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <li key={i} className="ks-row ks-skel" />
          ))}
        </ul>
      </div>
    );
  }

  const { supplier } = account;
  const head = owedHeadline(account.balanceMinor);
  const canPay = writable && account.balanceMinor > 0;

  const billWords = (b: SupplierAccount['bills'][number]) => {
    const s = billState(b);
    const text =
      s.key === 'statePaid'
        ? t('statePaid')
        : s.key === 'statePart'
          ? t('statePart', { amount: money(b.owedMinor) })
          : t(s.key, { date: billDay(b.dueOn, locale) });
    return { text, overdue: s.overdue };
  };
  const clearedName = (c: ClearedBill) => c.billNo ?? t('billOf', { date: billDay(c.boughtOn, locale) });

  return (
    <div className="ks-body sup-page pay-page">
      {back}
      <section className="pay-head" aria-live="polite">
        <h2 className="pay-name">{supplier.name}</h2>
        <p className="pay-headline">
          {head.key === 'youOwe'
            ? t('youOwe', { amount: money(head.amountMinor) })
            : head.key === 'owesYou'
              ? t('owesYou', { name: supplier.name, amount: money(head.amountMinor) })
              : t('owesNothing')}
        </p>
        {account.overdueMinor > 0 ? <p className="pay-overdue">{t('overdueLine', { amount: money(account.overdueMinor) })}</p> : null}
        {head.key === 'owesYou' ? <p className="ks-hint">{t('creditHint')}</p> : null}
        <p className="ks-meta">
          {[t('paysIn', { n: supplier.paysInDays ?? 0 }), supplier.phone, supplier.archived ? t('archived') : null].filter(Boolean).join(' · ')}
        </p>
        {canPay ? (
          <button
            type="button"
            className="btn btn-primary pay-open"
            onClick={() => {
              setNotice(null);
              setPaying(true);
            }}
          >
            {t('pay')}
          </button>
        ) : null}
      </section>

      {notice ? (
        <div className="pay-notice" role="status">
          <p>{notice.text}</p>
          {notice.cleared.length > 0 ? (
            <ul className="pay-cleared">
              {notice.cleared.map((c) => (
                <li key={c.id}>{c.owedMinor > 0 ? t('clearedPart', { bill: clearedName(c), amount: money(c.owedMinor) }) : t('clearedPaid', { bill: clearedName(c) })}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {state === 'failed' ? (
        <div role="alert" className="sheet-foot sheet-foot-error">
          {t('loadFailed')}{' '}
          <button type="button" className="btn btn-ghost" onClick={() => void load()}>
            {t('retry')}
          </button>
        </div>
      ) : null}

      <h3 className="pay-section">{t('billsTitle')}</h3>
      {account.billCount === 0 ? (
        <div className="ks-state ks-empty">
          <span>{t('noBills')}</span>
        </div>
      ) : (
        <>
          <ul className="ks-list">
            {account.bills.map((b) => {
              const w = billWords(b);
              const meta = [b.billNo ? t('billLine', { bill: b.billNo, date: billDay(b.boughtOn, locale) }) : t('noBill', { date: billDay(b.boughtOn, locale) }), b.orderNumber ? t('fromOrder', { n: b.orderNumber }) : null, b.sentBackMinor ? t('sentBackLine', { amount: money(b.sentBackMinor) }) : null]
                .filter(Boolean)
                .join(' · ');
              return (
                <li key={b.id}>
                  <AppLink className="ks-row ks-row-btn dlv-row-link pay-row" href={`/stock/deliveries/${b.id}`}>
                    <span className="ks-name">
                      {meta}
                      <span className={w.overdue ? 'pay-overdue pay-row-overdue' : 'ks-meta'}>{w.text}</span>
                    </span>
                    <strong className="dlv-amount pay-amount">{money(b.totalMinor)}</strong>
                  </AppLink>
                </li>
              );
            })}
          </ul>
          <Pagination page={billsPage} total={account.billCount} pageSize={PAGE_SIZE} noun={t('billsNoun')} onChange={setBillsPage} />
        </>
      )}

      <h3 className="pay-section">{t('paymentsTitle')}</h3>
      {account.paymentCount === 0 ? (
        <div className="ks-state ks-empty">
          <span>{t('noPayments')}</span>
        </div>
      ) : (
        <>
          <ul className="ks-list">
            {account.payments.map((p) => {
              const meta = [
                t('byLine', { mode: t(`modes.${p.mode}`), date: billDay(p.paidOn, locale) }),
                p.purchaseId ? (p.purchaseBillNo ? t('withDelivery', { bill: p.purchaseBillNo }) : t('withDeliveryNoBill')) : null,
                // Fix pass 2 — cash that never left the till is said, so the drawer's figure reads right.
                p.mode === 'cash' && p.fromTill === false ? t('notFromTill') : null,
                p.createdBy ? t('by', { name: p.createdBy }) : null,
              ]
                .filter(Boolean)
                .join(' · ');
              return (
                <li key={p.id} className="ks-row pay-row pay-payment">
                  <span className="ks-name">
                    <strong className="pay-amount">{money(p.amountMinor)}</strong>
                    <span className="ks-meta">{meta}</span>
                    {p.note ? <span className="ks-meta">{p.note}</span> : null}
                  </span>
                  {isOwner && writable ? (
                    <button type="button" className="btn btn-ghost pay-undo" onClick={() => setUndoing(p)}>
                      {t('undo')}
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <Pagination page={paymentsPage} total={account.paymentCount} pageSize={PAGE_SIZE} noun={t('paymentsNoun')} onChange={setPaymentsPage} />
        </>
      )}

      {paying ? (
        <PaySheet
          account={account}
          onClose={() => setPaying(false)}
          onStale={() => void load()}
          onPaid={(made) => {
            setPaying(false);
            setNotice(made ? { text: t('paidDone', { amount: money(made.amountMinor) }), cleared: made.cleared } : { text: t('repeat'), cleared: [] });
            setPaymentsPage(1);
            void load();
          }}
        />
      ) : null}
      {undoing ? (
        <UndoDialog
          supplierId={supplier.id}
          payment={undoing}
          onClose={() => setUndoing(null)}
          onUndone={() => {
            setUndoing(null);
            setNotice({ text: t('undone'), cleared: [] });
            void load();
          }}
        />
      ) : null}
    </div>
  );
}

/** Pay: how much (up to what is owed), how, the day, a note. One request id per opened sheet, so a double tap pays once. */
function PaySheet({
  account,
  onClose,
  onStale,
  onPaid,
}: {
  account: SupplierAccount;
  onClose: () => void;
  /** QA round 3 (#13) — the API said the amount owed has changed (someone else paid): the page reads the account again. */
  onStale?: () => void;
  /** Paid; null = an earlier tap already saved it. */
  onPaid: (made: { amountMinor: number; cleared: ClearedBill[] } | null) => void;
}) {
  const t = useTranslations('buying.pay');
  const locale = useLocale();
  const timezone = useSession()?.timezone;
  const today = businessToday(timezone);
  const { supplier } = account;
  // QA round 3 (#13) — what is owed as the API last said it: a refusal ("you owe ₹4,800") updates the header at once, and the page's
  // fresh read replaces it, so the sheet never shows two different amounts owed.
  const [owedSaid, setOwedSaid] = useState<number | null>(null);
  useEffect(() => setOwedSaid(null), [account.balanceMinor]);
  const balanceMinor = owedSaid ?? account.balanceMinor;
  const [amount, setAmount] = useState('');
  const [mode, setMode] = useState<SupplierPayMode>('cash');
  /** Fix pass 2 (cash drawer) — "From the till's cash": ticked for cash; only then does it come off today's drawer. */
  const [fromTill, setFromTill] = useState(true);
  const [paidOn, setPaidOn] = useState(today);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field: string | null; text: string } | null>(null);
  const [requestId, setRequestId] = useState(newRequestKey);
  const sheetRef = useRef<HTMLDivElement>(null);
  useDialog(sheetRef, { onClose: busy ? undefined : onClose });
  // QA round 3 (#8) — the phone's Back closes the sheet, not the page.
  useBackCloses(busy ? undefined : onClose);
  const money = (minor: number) => formatMoney(minor, 'INR', locale);
  const till = tillChoice(mode, fromTill, paidOn, today);
  const amountMinor = amount.trim() === '' ? null : parseRupees(amount);

  const save = async () => {
    if (busy) return;
    setError(null);
    if (amountMinor === null || amountMinor <= 0) return setError({ field: 'amountMinor', text: t('badAmount') });
    if (amountMinor > balanceMinor) return setError({ field: 'amountMinor', text: t('overOwed', { name: supplier.name, amount: money(balanceMinor) }) });
    if (!paidOn || paidOn > today) return setError({ field: 'paidOn', text: t('futureDate') });
    setBusy(true);
    try {
      const made = await api.paySupplier(supplier.id, { amountMinor, mode, paidOn, note: note.trim() || null, ...payFromTill(mode, fromTill, paidOn, today), idempotencyKey: requestId });
      onPaid({ amountMinor: made.payment.amountMinor, cleared: made.cleared });
    } catch (err) {
      if (isStockRepeat(err)) return onPaid(null);
      if (err instanceof ApiError && err.status < 500) {
        const body = err.body as { owedMinor?: number; name?: string } | undefined;
        const refused = refusedWords(err.code, body?.owedMinor);
        const name = body?.name ?? supplier.name;
        const text = refused ? t(refused.key, { name, amount: money(refused.amountMinor) }) : err.message;
        setError({ field: err.field ?? null, text });
        if (refused && typeof body?.owedMinor === 'number') {
          setOwedSaid(body.owedMinor);
          onStale?.();
        }
        // Refused: nothing was saved, so the next tap is a new payment.
        setRequestId(newRequestKey());
      } else {
        setError({ field: null, text: t('saveFailed') });
      }
    } finally {
      setBusy(false);
    }
  };

  const fieldErr = (field: string) =>
    error?.field === field ? (
      <span className="dlv-field-error" role="alert">
        {error.text}
      </span>
    ) : null;
  const title = t('payTitle', { name: supplier.name });

  return (
    <div className="modal-backdrop" onClick={busy ? undefined : onClose}>
      <div ref={sheetRef} className="modal sheet prd-sheet ks-sheet pay-sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <button type="button" className="sheet-head-cancel" disabled={busy} onClick={onClose}>
            {t('cancel')}
          </button>
          <span className="sheet-head-title">{title}</span>
          <span className="prd-head-spacer" aria-hidden="true" />
        </div>
        <div className="sheet-body prd-form-body">
          <p className="ks-meta">{t('upTo', { amount: money(balanceMinor) })}</p>
          <div className="prd-field">
            <label className="prd-field-label" htmlFor="pay-amount">
              {t('amount')}
            </label>
            <input
              id="pay-amount"
              className="prd-input ks-field pay-input"
              inputMode="decimal"
              autoComplete="off"
              value={amount}
              maxLength={12}
              aria-invalid={error?.field === 'amountMinor' || undefined}
              onChange={(e) => setAmount(e.target.value)}
            />
            {fieldErr('amountMinor')}
          </div>
          <div className="prd-field" role="group" aria-label={t('mode')}>
            <span className="prd-field-label">{t('mode')}</span>
            <div className="pay-modes">
              {MODES.map((m) => (
                <button key={m} type="button" className="btn btn-ghost pay-mode" aria-pressed={mode === m} onClick={() => setMode(m)}>
                  {t(`modes.${m}`)}
                </button>
              ))}
            </div>
          </div>
          {till.ask ? (
            <label className="pay-till">
              <input type="checkbox" checked={fromTill} onChange={(e) => setFromTill(e.target.checked)} />
              <span>
                <span className="pay-till-label">{t('fromTill')}</span>
                <span className="ks-hint">{t('fromTillHint')}</span>
              </span>
            </label>
          ) : till.earlier ? (
            <span className="ks-hint">{t('notTillEarlier')}</span>
          ) : null}
          <div className="prd-field">
            <label className="prd-field-label" htmlFor="pay-date">
              {t('date')}
            </label>
            <input
              id="pay-date"
              type="date"
              className="prd-input ks-field"
              value={paidOn}
              max={today}
              aria-invalid={error?.field === 'paidOn' || undefined}
              onChange={(e) => setPaidOn(e.target.value)}
            />
            {fieldErr('paidOn')}
          </div>
          <div className="prd-field">
            <label className="prd-field-label" htmlFor="pay-note">
              {t('note')} <span className="ks-hint">({t('optional')})</span>
            </label>
            <input id="pay-note" className="prd-input ks-field" maxLength={200} placeholder={t('notePh')} value={note} onChange={(e) => setNote(e.target.value)} />
            {fieldErr('note')}
          </div>
          <p className="ks-hint">{t('payHint')}</p>
          {error && (error.field === null || !['amountMinor', 'paidOn', 'note'].includes(error.field)) ? (
            <div role="alert" className="sheet-foot sheet-foot-error">
              {error.text}
            </div>
          ) : null}
        </div>
        <div className="prd-sheet-footer">
          <button type="button" className="btn prd-footer-save" disabled={busy} onClick={() => void save()}>
            {busy ? t('saving') : amountMinor && amountMinor > 0 ? t('payButton', { amount: money(amountMinor) }) : t('pay')}
          </button>
        </div>
      </div>
    </div>
  );
}

/** FR-06 — the owner undoes a payment. One recorded today goes with a tap; one from another day needs a reason (BR-04). */
function UndoDialog({ supplierId, payment, onClose, onUndone }: { supplierId: string; payment: SupplierPaymentRow; onClose: () => void; onUndone: () => void }) {
  const t = useTranslations('buying.pay');
  const locale = useLocale();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const needsReason = !payment.today;

  const undo = async () => {
    setError(null);
    if (needsReason && reason.trim() === '') return setError(t('undoReasonNeeded'));
    setBusy(true);
    try {
      await api.undoSupplierPayment(supplierId, payment.id, reason.trim() || null);
      onUndone();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'reason_needed') setError(t('undoReasonNeeded'));
      else setError(err instanceof ApiError && err.status < 500 ? err.message : t('undoFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ConfirmDialog
      title={t('undoTitle')}
      body={t('undoBody', { amount: formatMoney(payment.amountMinor, 'INR', locale), date: billDay(payment.paidOn, locale) })}
      confirmLabel={t('undoButton')}
      cancelLabel={t('keep')}
      tone="danger"
      busy={busy}
      error={error}
      onConfirm={() => void undo()}
      onCancel={onClose}
    >
      {needsReason ? (
        <label className="prd-field">
          <span className="prd-field-label">{t('undoReason')}</span>
          <input className="prd-input ks-field" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
          <span className="ks-hint">{t('undoReasonHint')}</span>
        </label>
      ) : null}
    </ConfirmDialog>
  );
}
