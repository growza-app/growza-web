'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, ApiError } from '../lib/api';
import { isStockRepeat, newRequestKey } from '../lib/request-key';
import type { ManualMovementKind, Product, StockMovement } from '../lib/api-types';
import { formatMoney, intlLocale } from '../lib/format';
import { mayMoveStock, showsAlertLine, stockMoneyLine } from './stock-money';
import { autoFocusField } from '../../shared/a11y/soft-keyboard';
import { useSession } from '../components/SessionProvider';
import { notForSaleWords, stockTone } from './stock-tone';
import { ReceiveDates } from '../components/ReceiveDates';
import { blankDate, DATE_REFUSALS, readDates, type DateDraft } from '../lib/receive-dates';
import { ledgerKindKey } from './throw-away-words';
import { businessToday } from '../lib/kitchen-units';
import { IconMinus, IconPlus } from '../components/icons';

/**
 * Owner, 2026-10-14 — the Stock part of the product sheet (0116).
 *
 * The count, large. Under it five reasons it changes — a delivery, one used by the business, one damaged, one a
 * client brought back, a recount — each a button that opens a two-field form (how many, a note). Below, the
 * ledger: every change, newest first, with who and when. The words are the same for every kind of business:
 * "Used in-house", never "used in the salon".
 */
export const MOVE_KINDS: readonly ManualMovementKind[] = ['received', 'used', 'damaged', 'returned', 'adjusted'];
export const ADD_KINDS: readonly ManualMovementKind[] = ['received', 'returned', 'adjusted'];
export const REMOVE_KINDS: readonly ManualMovementKind[] = ['used', 'damaged', 'adjusted'];
type ActionKind = ManualMovementKind | 'transfer';
type TileGroup = 'add' | 'remove' | 'move';

function IconPlusCircle() {
  return (
    <svg className="prd-tile-icon" viewBox="0 0 28 28" aria-hidden="true">
      <circle cx="14" cy="14" r="13" fill="currentColor" />
      <path d="M14 8.5v11M8.5 14h11" stroke="var(--surface)" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

function IconMinusCircle() {
  return (
    <svg className="prd-tile-icon" viewBox="0 0 28 28" aria-hidden="true">
      <circle cx="14" cy="14" r="13" fill="currentColor" />
      <path d="M8.5 14h11" stroke="var(--surface)" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

function IconTransferArrows() {
  return (
    <svg className="prd-tile-icon prd-tile-icon-arrows" viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <path
        d="M8 10h12m0 0-3.5-3.5M20 10l-3.5 3.5M20 18H8m0 0 3.5-3.5M8 18l3.5 3.5"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Retail QA, 25 Dec 2026 — a count typed as what the product holds already writes a line that changes nothing. Against the
 * real count, not the shelf's floor of 0: an oversold −3 counted as 0 is a change (code review).
 */
export function countChangesNothing(qtyText: string, stock: number): boolean {
  const t = qtyText.trim();
  return t !== '' && /^\d+$/.test(t) && Number(t) === stock;
}

export function StockPanel({
  product,
  onChanged,
  children,
  seesCost = false,
  onSetCost,
}: {
  product: Product;
  onChanged: (p: Product) => void;
  /** Jira GRW-782 — what sits between the count and its history (the stock by date, when the product has an expiry date). */
  children?: ReactNode;
  /** Owner, 27 Dec 2026 — the money line under the count is for a viewer the API sends cost to (`shelfSeesCost`) only. */
  seesCost?: boolean;
  /** Opens the cost price box (Details) from "No cost price yet". Absent: no link. */
  onSetCost?: () => void;
}) {
  const t = useTranslations('products.ledger');
  const tp = useTranslations('products');
  const tc = useTranslations('common');
  const locale = useLocale();
  const session = useSession();
  const branches = session?.branches ?? [];
  const otherBranches = branches.filter((b) => b.id !== product.locationId);
  const hereName = branches.find((b) => b.id === product.locationId)?.name ?? null;
  // Owner, 27 Dec 2026 — "Move stock" only for a business with 2 or more branches: with one there is nowhere to move it to.
  const canTransfer = mayMoveStock({ role: session?.role, branches, productBranchId: product.locationId });

  const [ledger, setLedger] = useState<StockMovement[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [group, setGroup] = useState<TileGroup | null>(null);
  const [kind, setKind] = useState<ActionKind | null>(null);
  const [toBranchId, setToBranchId] = useState('');
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Retail QA, 25 Dec 2026 — after Confirm the form closes; one line says what happened ("Added 1 · now 17"), until the next tile. */
  const [done, setDone] = useState<string | null>(null);
  /** Jira GRW-783 — "Received" of a product kept by date: the dates on the packs. */
  const [dates, setDates] = useState<DateDraft[]>(() => [blankDate()]);
  const td = useTranslations('buying.dates');
  /**
   * Retail hardening 2026-11-28 — the request id of the action on its way, kept until it is done: "Receive 8" whose
   * answer was lost, tapped again, is the same request and adds 8 once. A new action after a success gets a new id.
   */
  const requestKey = useRef<string | null>(null);

  const load = () =>
    api
      .productMovements(product.id)
      .then((rows) => {
        setLoadFailed(false);
        setLedger(rows);
      })
      // Said, not shown as an empty history: "Nothing has happened" is a claim a failed load cannot make.
      .catch(() => setLoadFailed(true));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product.id]);

  const activeGroup: TileGroup | null = kind === null ? null : group;
  const reasonOptions = activeGroup === 'add' ? ADD_KINDS : activeGroup === 'remove' ? REMOVE_KINDS : null;

  const n = Math.trunc(Number(qty));
  // Retail QA, 25 Dec 2026 — "2.5" was taken as 2 without a word. A count is a whole number: anything else is refused, and said under the field.
  const notWhole = qty.trim() !== '' && !/^\d+$/.test(qty.trim());
  const shelfStock = Math.max(product.stock, 0);
  // A removal or branch transfer cannot exceed what is on this shelf. The server refuses it too; saying so here means
  // the button is off and the sentence is already on the screen.
  const tooMany = (kind === 'transfer' || kind === 'used' || kind === 'damaged') && Number.isFinite(n) && n > shelfStock;
  // QA 2026-11-14 (F12) — a removal is not a move: "Only 8 here to move" was the transfer's sentence on every kind.
  const tooManyKey = kind === 'transfer' ? 'transfer.tooMany' : 'tooManyOnShelf';
  // Jira GRW-783 — stock that came in, of a product kept by date, says the date on its packs (checked as the API checks it).
  const dated = kind === 'received' && product.hasExpiry && Number.isFinite(n) && n > 0 ? readDates({ dates }, n, businessToday(session?.timezone)) : null;
  const sameCount = kind === 'adjusted' && countChangesNothing(qty, product.stock);
  const canGo =
    kind !== null &&
    (dated === null || dated.ok) &&
    qty.trim() !== '' &&
    !notWhole &&
    !sameCount &&
    Number.isFinite(n) &&
    (kind === 'adjusted' ? n >= 0 : n > 0) &&
    (kind !== 'transfer' || toBranchId !== '') &&
    !tooMany;

  const go = async () => {
    if (!kind || !canGo || busy) return;
    setBusy(true);
    setError(null);
    requestKey.current ??= newRequestKey();
    const idempotencyKey = requestKey.current;
    try {
      let updated: Product;
      if (kind === 'transfer') {
        const res = await api.transferProduct(product.id, {
          toLocationId: toBranchId,
          qty: n,
          note: note.trim() || undefined,
          idempotencyKey,
        });
        updated = res.from;
      } else {
        // A recount sends the COUNT: the server sets it under a lock, so a sale since this sheet opened is not undone.
        const body =
          kind === 'adjusted'
            ? { kind, count: n, note: note.trim() || undefined, idempotencyKey }
            : { kind, qty: n, note: note.trim() || undefined, idempotencyKey, ...(dated?.ok && dated.batches ? { batches: dated.batches } : {}) };
        updated = await api.moveStock(product.id, body);
      }
      requestKey.current = null;
      onChanged(updated);
      const now = Math.max(updated.stock, 0);
      setDone(
        kind === 'adjusted'
          ? t('done.count', { count: now })
          : kind === 'transfer'
            ? t('done.move', { n, count: now, branch: otherBranches.find((b) => b.id === toBranchId)?.name ?? '' })
            : t(kind === 'received' || kind === 'returned' ? 'done.add' : 'done.remove', { n, count: now }),
      );
      setGroup(null);
      setKind(null);
      setQty('');
      setNote('');
      setDates([blankDate()]);
      await load();
    } catch (err) {
      // Jira GRW-783 — a date refused by the API is said in the reader's language.
      const reason = err instanceof ApiError ? (err.body as { reason?: string } | undefined)?.reason : undefined;
      if (reason && Object.hasOwn(DATE_REFUSALS, reason)) setError(td(DATE_REFUSALS[reason]!));
      else setError(err instanceof ApiError && err.status < 500 ? err.message : tc('actionFailed'));
      // Already saved, or still being saved: show the count as it is now, and the next tap is a new action.
      if (isStockRepeat(err)) {
        requestKey.current = null;
        void load();
      }
    } finally {
      setBusy(false);
    }
  };

  const tone = stockTone(product);
  /** "5 on the shelf" in red needs its reason: all 5 are past their date. */
  const why = tone === 'ok' ? '' : notForSaleWords(product, tp);
  const money = stockMoneyLine(product, seesCost);
  const rupees = (minor: number) => formatMoney(minor, 'INR', locale);
  // Retail QA, 25 Dec 2026 — Hindi read "7:45 pm": the hour is said the Hindi way, "शाम 7:45", from the locale's own day periods.
  const when = new Intl.DateTimeFormat(intlLocale(locale), {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    ...(locale === 'hi' ? { dayPeriod: 'short' as const } : {}),
  });
  const afterCount =
    kind === 'adjusted' ? n : kind === 'received' || kind === 'returned' ? shelfStock + n : Math.max(0, shelfStock - n);
  /** Retail QA, 25 Dec 2026 — the main button says what it does: "Add 5", "Remove 3", "Move 2", "Set the count to 12". */
  const verb = kind === 'adjusted' ? 'count' : kind === 'transfer' ? 'move' : kind === 'received' || kind === 'returned' ? 'add' : 'remove';
  const goWords = qty.trim() !== '' && !notWhole && (kind === 'adjusted' ? n >= 0 : n > 0) ? t(`go.${verb}`, { n }) : t(`go.${verb}None`);
  /** Retail QA, 25 Dec 2026 — what is wrong with the number, said under the field (and tied to it for a screen reader). */
  const qtyProblem = notWhole ? t('wholeOnly') : tooMany ? t(tooManyKey, { n: Math.max(product.stock, 0) }) : null;
  const minQty = kind === 'adjusted' ? 0 : 1;
  const stepQty = (by: 1 | -1) => {
    const from = qty.trim() === '' || notWhole ? (by > 0 ? minQty - 1 : minQty) : n;
    setQty(String(Math.max(minQty, from + by)));
    setError(null);
  };
  const clearForm = () => {
    setQty('');
    setError(null);
    setDone(null);
  };
  return (
    <div className="sheet-body prd-stock">
      <div className={`prd-count prd-count-${tone}`}>
        <span className="prd-count-n">{shelfStock}</span>
        <span className="prd-count-l">{tone === 'out' && !(why && shelfStock > 0) ? t('outNow') : tone === 'low' ? t('lowNow', { at: product.lowStockAt }) : t('onShelf')}</span>
        {why ? <span className="prd-count-alert">{why}</span> : null}
        {/* Owner, 27 Dec 2026 — the warn line, once: a low count's label already says it ("you asked to be warned at 5"). */}
        {showsAlertLine(tone, product.lowStockAt) ? <span className="prd-count-alert">{t('alertAt', { at: product.lowStockAt })}</span> : null}
      </div>

      {/* Owner, 27 Dec 2026 — what one costs, what it sells at and the margin, for whoever may see cost. */}
      {money.kind === 'line' ? (
        <p className="prd-money">
          {[
            t('money.cost', { cost: rupees(money.costMinor) }),
            t('money.sells', { price: rupees(money.priceMinor) }),
            ...(money.marginPct !== null ? [t('money.margin', { pct: money.marginPct })] : []),
          ].join(' · ')}
        </p>
      ) : money.kind === 'noCost' ? (
        <p className="prd-money prd-money-none">
          <span>{t('money.noCost')}</span>
          {onSetCost ? (
            <button type="button" className="link-btn prd-money-set" onClick={onSetCost}>
              {t('money.setCost')}
            </button>
          ) : null}
        </p>
      ) : null}

      <div className={`prd-moves ${canTransfer ? 'prd-moves-3' : 'prd-moves-2'}`} role="group" aria-label={t('change')}>
        <button
          type="button"
          className={`prd-move prd-move-tile prd-move-add ${activeGroup === 'add' ? 'is-on' : ''}`}
          aria-pressed={activeGroup === 'add'}
          disabled={busy}
          onClick={() => {
            const closing = activeGroup === 'add';
            setGroup(closing ? null : 'add');
            setKind(closing ? null : 'received');
            clearForm();
          }}
        >
          <IconPlusCircle />
          <span className="prd-tile-label">{t('actions.add')}</span>
        </button>

        <button
          type="button"
          className={`prd-move prd-move-tile prd-move-remove ${activeGroup === 'remove' ? 'is-on' : ''}`}
          aria-pressed={activeGroup === 'remove'}
          disabled={busy}
          onClick={() => {
            const closing = activeGroup === 'remove';
            setGroup(closing ? null : 'remove');
            setKind(closing ? null : 'used');
            clearForm();
          }}
        >
          <IconMinusCircle />
          <span className="prd-tile-label">{t('actions.remove')}</span>
        </button>

        {canTransfer ? (
          <button
            type="button"
            className={`prd-move prd-move-tile prd-move-transfer ${activeGroup === 'move' ? 'is-on' : ''}`}
            aria-pressed={activeGroup === 'move'}
            disabled={busy}
            onClick={() => {
              const closing = activeGroup === 'move';
              setGroup(closing ? null : 'move');
              setKind(closing ? null : 'transfer');
              if (!closing) {
                setToBranchId((prev) => (otherBranches.some((b) => b.id === prev) ? prev : (otherBranches[0]?.id ?? '')));
              }
              clearForm();
            }}
          >
            <IconTransferArrows />
            <span className="prd-tile-label">{t('actions.move')}</span>
          </button>
        ) : null}
      </div>

      {done && !kind ? (
        <p className="prd-move-done" role="status">
          {done}
        </p>
      ) : null}

      {kind ? (
        /*
         * Retail QA, 25 Dec 2026 — a real form, so Enter in "How many" confirms. Each field has its label above it and
         * all of them one left edge; the reason chips sit under their label; the count is a visible box between − and +.
         */
        <form
          className="sheet-group prd-move-form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void go();
          }}
        >
          {reasonOptions ? (
            <div className="sheet-row prd-reason-row">
              <span className="sheet-row-label">{t('reason')}</span>
              <div className="prd-reasons" role="group" aria-label={t('reason')}>
                {reasonOptions.map((r) => (
                  <button
                    key={r}
                    type="button"
                    className={`prd-reason-chip ${kind === r ? 'is-on' : ''}`}
                    aria-pressed={kind === r}
                    disabled={busy}
                    onClick={() => {
                      if (r === kind) return;
                      if (r === 'adjusted') setQty(String(shelfStock));
                      else if (kind === 'adjusted') setQty('');
                      setKind(r);
                      setError(null);
                    }}
                  >
                    {t(`kind.${r}`)}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {kind === 'transfer' ? (
            <div className="sheet-row">
              <label className="sheet-row-label" htmlFor="prd-move-branch">
                {t('transfer.toBranch')}
              </label>
              <div className="sheet-row-value">
                <select
                  id="prd-move-branch"
                  value={toBranchId}
                  onChange={(e) => {
                    setToBranchId(e.target.value);
                    setError(null);
                  }}
                >
                  {otherBranches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          ) : null}
          <div className="sheet-row prd-move-qty-row">
            <label className="sheet-row-label" htmlFor="prd-move-qty">
              {kind === 'adjusted' ? t('countIs') : t('howMany')}
            </label>
            <div className="sheet-row-value">
              <div className="sheet-stepper prd-move-stepper">
                <button
                  type="button"
                  className="sheet-stepper-btn"
                  aria-label={t('less')}
                  disabled={busy || qty.trim() === '' || (!notWhole && n <= minQty)}
                  onClick={() => stepQty(-1)}
                >
                  <IconMinus />
                </button>
                <input
                  id="prd-move-qty"
                  className={`sheet-stepper-value ${qtyProblem ? 'field-invalid' : ''}`}
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="0"
                  value={qty}
                  aria-invalid={qtyProblem ? true : undefined}
                  aria-describedby={qtyProblem ? 'prd-move-qty-msg' : undefined}
                  onChange={(e) => {
                    setQty(e.target.value);
                    setError(null);
                  }}
                  autoFocus={autoFocusField(true)}
                />
                <button type="button" className="sheet-stepper-btn" aria-label={t('more')} disabled={busy} onClick={() => stepQty(1)}>
                  <IconPlus />
                </button>
              </div>
            </div>
            {qtyProblem ? (
              <span id="prd-move-qty-msg" className="prd-move-qty-msg" role="alert">
                {qtyProblem}
              </span>
            ) : null}
          </div>
          {kind === 'received' && product.hasExpiry ? (
            <div className="sheet-row prd-move-dates">
              <ReceiveDates dates={dates} who={product.name} bad={dated !== null && !dated.ok} onChange={setDates} />
              {dated && !dated.ok && dates.some((d) => d.expires.trim() !== '') ? (
                <span className="dlv-field-error" role="alert">
                  {td(dated.problem)}
                </span>
              ) : null}
            </div>
          ) : null}
          <div className="sheet-row">
            <label className="sheet-row-label" htmlFor="prd-move-note">
              {t('note')}
            </label>
            <div className="sheet-row-value">
              <input id="prd-move-note" type="text" maxLength={200} value={note} placeholder={t(`noteHint.${kind}`)} onChange={(e) => setNote(e.target.value)} />
            </div>
          </div>
          <div className="prd-move-go">
            {/* Retail QA, 25 Dec 2026 — a live line: the count it will be is read out as the number changes. */}
            <span className="prd-move-after" role="status" aria-atomic="true">
              {sameCount ? t('sameCount') : canGo ? t('after', { n: afterCount }) : ''}
            </span>
            <button type="submit" className="btn" disabled={!canGo || busy}>
              {busy ? tc('working') : goWords}
            </button>
          </div>
          {error ? (
            <div role="alert" className="sheet-foot sheet-foot-error">
              {error}
            </div>
          ) : null}
        </form>
      ) : null}

      {children}

      <h3 className="prd-ledger-h">{t('history')}</h3>
      {loadFailed ? (
        <div role="alert" className="sheet-foot sheet-foot-error">
          {t('loadFailed')}
        </div>
      ) : ledger === null ? (
        <div className="sheet-foot">{tc('loading')}</div>
      ) : ledger.length === 0 ? (
        <div className="sheet-foot">{t('noHistory')}</div>
      ) : (
        <ul className="prd-ledger">
          {ledger.map((m) => (
            <li key={m.id} className="prd-ledger-row">
              {/* Retail QA, 25 Dec 2026 — a sale is the shelf doing its job, not a loss: red is kept for damaged and thrown away. */}
              <span className={`prd-ledger-qty ${m.qty > 0 ? 'prd-ledger-in' : m.kind === 'damaged' ? 'prd-ledger-loss' : 'prd-ledger-out'}`}>
                {m.qty > 0 ? '+' : '−'}
                {Math.abs(m.qty)}
              </span>
              <span className="prd-ledger-what">
                <span className="prd-ledger-kind">{t(`kind.${ledgerKindKey(m)}`)}</span>
                {m.note ? <span className="prd-ledger-note">{m.note}</span> : null}
              </span>
              <span className="prd-ledger-when">
                {when.format(new Date(m.createdAt))}
                {m.byName ? ` · ${m.byName}` : ''}
              </span>
              <span className="prd-ledger-after">{t('afterShort', { n: m.stockAfter })}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
