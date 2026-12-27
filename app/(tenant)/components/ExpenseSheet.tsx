'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useDialog } from '../../shared/a11y/useDialog';
import { api, ApiError, formatMoney } from '../lib/api';
import { EXPENSE_CATEGORIES, type Expense, type ExpenseCategory, type ExpenseInput, type ExpensePayees } from '../lib/api-types';
import { parseRupees, rupeesText } from '../lib/kitchen-units';
import { todayInZone } from '../lib/report-dates';
import { ConfirmDialog } from './ConfirmDialog';
import { useSession } from './SessionProvider';

/** Paise: ₹10,00,000 (Jira GRW-789, Validations). */
export const EXPENSE_MAX_MINOR = 100_000_000;
const SOMEONE_ELSE = '__name__';

/** The month before `todayISO`, as a month field takes it (`YYYY-MM`). A salary is usually paid for the month just gone. */
export function lastMonthOf(todayISO: string): string {
  const [y, m] = todayISO.split('-').map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/** The API's field names → the sheet's fields. */
const FIELD_OF: Readonly<Record<string, Problem['field']>> = {
  amountMinor: 'amount',
  spentOn: 'date',
  payee: 'payee',
  salaryMonth: 'month',
  locationId: 'branch',
};

type Problem = { field: 'branch' | 'amount' | 'date' | 'payee' | 'name' | 'month' | null; text: string };

/**
 * Jira GRW-789 — add or change one expense: amount first, then what it was for, then (salary only) who and which month.
 *
 * `desk`: the counter's small cash spends (owner, 2026-12-12) — today's date only, no Salary, each up to the owner's limit.
 * The API refuses the same three; the sheet just never offers them, and says the limit up front.
 *
 * The bill's photo goes up after the save, as a stock-in's does, so a failed upload never costs the expense.
 */
export function ExpenseSheet({
  expense,
  locationId,
  desk = false,
  deskLimitMinor = 0,
  canDelete = false,
  onClose,
  onSaved,
}: {
  /** Absent = a new expense. */
  expense?: Expense;
  /** The branch it is added to; empty when the screen shows every branch, then the sheet asks which. */
  locationId: string;
  desk?: boolean;
  deskLimitMinor?: number;
  canDelete?: boolean;
  onClose: () => void;
  /** After a save or a delete; `note` is a sentence to show (the photo did not go up). */
  onSaved: (note?: string) => void;
}) {
  const t = useTranslations('expenses');
  const locale = useLocale();
  const session = useSession();
  const today = useMemo(() => todayInZone(session?.timezone), [session?.timezone]);
  const money = (minor: number) => formatMoney(minor, 'INR', locale);
  const categories = EXPENSE_CATEGORIES.filter((c) => !desk || c !== 'salary');

  const [amount, setAmount] = useState(expense ? rupeesText(expense.amountMinor) : '');
  const [category, setCategory] = useState<ExpenseCategory>(expense?.category ?? (desk ? 'refreshments' : 'rent'));
  const [spentOn, setSpentOn] = useState(expense?.spentOn ?? today);
  const [month, setMonth] = useState(expense?.salaryMonth ? expense.salaryMonth.slice(0, 7) : lastMonthOf(today));
  // The Paid to choice: a staff id, a typed name already used ("name:Ramesh"), or SOMEONE_ELSE with a new name.
  const [payeeChoice, setPayeeChoice] = useState<string>(
    expense?.payee ? (expense.payee.kind === 'staff' ? expense.payee.id : `name:${expense.payee.name}`) : '',
  );
  const [typedName, setTypedName] = useState('');
  const [payees, setPayees] = useState<ExpensePayees | null>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  useDialog(sheetRef, { onClose: busy || confirmDelete ? undefined : onClose });

  // Every branch shown on the screen behind: the sheet asks which one. One branch, or none listed: the API's own main branch.
  const branches = session?.branches ?? [];
  const [loc, setLoc] = useState(expense?.locationId ?? (locationId || (branches.length === 1 ? branches[0]!.id : '')));
  const askBranch = !expense && !locationId && branches.length > 1;

  const salary = category === 'salary';
  useEffect(() => {
    if (!salary) return;
    let gone = false;
    setPayees(null);
    api
      .expensePayees(loc)
      .then((p) => !gone && setPayees(p))
      .catch(() => !gone && setPayees({ staff: [], typed: [] }));
    return () => {
      gone = true;
    };
  }, [salary, loc]);

  const check = (): { body: ExpenseInput } | Problem => {
    const paise = parseRupees(amount);
    // QA 2026-12-27 (F5) — blank or ₹0 is "Type the amount."; "-50" or "abc" says how to write it.
    // Review 2026-12-27 — digits too long to hold are "too big", not "more than ₹0".
    if (paise === null && /^\d[\d,]*(\.\d{1,2})?$/.test(amount.trim())) return { field: 'amount', text: t('errors.amountTooBig') };
    if (paise === null && amount.trim() !== '') return { field: 'amount', text: t('errors.amountBad') };
    if (paise === null || paise <= 0) return { field: 'amount', text: t('errors.amountMissing') };
    if (paise > EXPENSE_MAX_MINOR) return { field: 'amount', text: t('errors.amountTooBig') };
    if (desk && deskLimitMinor > 0 && paise > deskLimitMinor) return { field: 'amount', text: t('errors.overDeskLimit', { amount: money(deskLimitMinor) }) };
    const day = desk ? today : spentOn;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > today) return { field: 'date', text: t('errors.futureDate') };
    if (askBranch && !loc) return { field: 'branch', text: t('errors.needBranch') };
    const body: ExpenseInput = { ...(loc ? { locationId: loc } : {}), category, amountMinor: paise, spentOn: day, salaryMonth: null, payee: null };
    if (salary) {
      if (!/^\d{4}-\d{2}$/.test(month)) return { field: 'month', text: t('errors.needMonth') };
      body.salaryMonth = month;
      if (payeeChoice === SOMEONE_ELSE) {
        const name = typedName.trim();
        if (!name) return { field: 'name', text: t('errors.needName') };
        body.payee = { kind: 'name', name: name.slice(0, 80) };
      } else if (payeeChoice.startsWith('name:')) body.payee = { kind: 'name', name: payeeChoice.slice(5) };
      else if (payeeChoice) body.payee = { kind: 'staff', id: payeeChoice };
      else return { field: 'payee', text: t('errors.needPayee') };
    }
    return { body };
  };

  const refusal = (e: unknown): string => {
    if (e instanceof ApiError) {
      if (e.code === 'over_desk_limit' && deskLimitMinor <= 0) return t('deskLimitNone');
      if (e.code === 'over_desk_limit') return t('errors.overDeskLimit', { amount: money(deskLimitMinor) });
      if (e.code === 'desk_today_only') return t('errors.deskTodayOnly');
      if (e.code === 'desk_no_salary') return t('errors.deskNoSalary');
    }
    return t('errors.saveFailed');
  };

  const save = async () => {
    if (busy) return;
    const checked = check();
    if (!('body' in checked)) return setProblem(checked);
    setProblem(null);
    setBusy(true);
    try {
      const saved = expense ? await api.updateExpense(expense.id, checked.body) : await api.createExpense(checked.body);
      let note: string | undefined;
      if (photo) {
        try {
          await api.uploadExpensePhoto(saved.id, photo);
        } catch {
          note = t('photoFailed');
        }
      }
      onSaved(note);
    } catch (e) {
      // A field the API refused (a staff payee not in this branch, a month after this one): its sentence, next to that field.
      const at = e instanceof ApiError && e.status === 400 && e.field ? FIELD_OF[e.field] : undefined;
      if (at) setProblem({ field: at === 'payee' && payeeChoice === SOMEONE_ELSE ? 'name' : at, text: (e as ApiError).message });
      else setProblem({ field: null, text: refusal(e) });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!expense || busy) return;
    setBusy(true);
    try {
      await api.deleteExpense(expense.id);
      setConfirmDelete(false);
      onSaved();
    } catch {
      setConfirmDelete(false);
      setProblem({ field: null, text: t('errors.saveFailed') });
    } finally {
      setBusy(false);
    }
  };

  const title = expense ? t('editTitle') : t('addTitle');
  const fieldError = (field: Problem['field']) =>
    problem && problem.field === field ? (
      <p id={`exp-${field}-error`} className="exp-error" role="alert">
        {problem.text}
      </p>
    ) : null;
  const described = (field: Problem['field']) => (problem?.field === field ? `exp-${field}-error` : undefined);

  return (
    <>
      <div className="modal-backdrop" onClick={busy ? undefined : onClose}>
        <div ref={sheetRef} className="modal sheet prd-sheet exp-sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
          <div className="sheet-head">
            <button type="button" className="sheet-head-cancel" disabled={busy} onClick={onClose}>
              {t('cancel')}
            </button>
            <span className="sheet-head-title">{title}</span>
            <span className="prd-head-spacer" aria-hidden="true" />
          </div>
          <div className="sheet-body prd-form-body">
            {desk ? <p className="exp-hint">{t('deskToday', { amount: money(deskLimitMinor) })}</p> : null}

            {askBranch ? (
              <div className="prd-field">
                <label className="prd-field-label" htmlFor="exp-branch">
                  {t('branch')}
                </label>
                <select
                  id="exp-branch"
                  className="exp-input"
                  value={loc}
                  aria-invalid={problem?.field === 'branch' || undefined}
                  aria-describedby={described('branch')}
                  onChange={(e) => setLoc(e.target.value)}
                >
                  <option value="">{t('pickBranch')}</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
                {fieldError('branch')}
              </div>
            ) : null}

            <div className="prd-field">
              <label className="prd-field-label" htmlFor="exp-amount">
                {t('amount')}
              </label>
              <input
                id="exp-amount"
                className="exp-input exp-amount"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={amount}
                aria-invalid={problem?.field === 'amount' || undefined}
                aria-describedby={described('amount')}
                onChange={(e) => setAmount(e.target.value)}
              />
              {fieldError('amount')}
            </div>

            <fieldset className="prd-field exp-cats">
              <legend className="prd-field-label">{t('category')}</legend>
              <div className="exp-chips">
                {categories.map((c) => (
                  <label key={c} className={`exp-chip${c === category ? ' is-on' : ''}`}>
                    <input type="radio" name="exp-category" className="sr-only" value={c} checked={c === category} onChange={() => setCategory(c)} />
                    {t(`categories.${c}`)}
                  </label>
                ))}
              </div>
            </fieldset>

            {salary ? (
              <>
                <div className="prd-field">
                  <label className="prd-field-label" htmlFor="exp-payee">
                    {t('paidTo')}
                  </label>
                  <select
                    id="exp-payee"
                    className="exp-input"
                    value={payeeChoice}
                    aria-invalid={problem?.field === 'payee' || undefined}
                    aria-describedby={described('payee')}
                    onChange={(e) => setPayeeChoice(e.target.value)}
                  >
                    <option value="">{t('pickPerson')}</option>
                    {(payees?.staff ?? []).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                    {(payees?.typed ?? []).map((n) => (
                      <option key={`name:${n}`} value={`name:${n}`}>
                        {n}
                      </option>
                    ))}
                    {/* A typed name kept on an expense being changed, even if it is no longer in the list. */}
                    {payeeChoice.startsWith('name:') && !(payees?.typed ?? []).includes(payeeChoice.slice(5)) ? (
                      <option value={payeeChoice}>{payeeChoice.slice(5)}</option>
                    ) : null}
                    <option value={SOMEONE_ELSE}>{t('someoneElse')}</option>
                  </select>
                  {fieldError('payee')}
                </div>
                {payeeChoice === SOMEONE_ELSE ? (
                  <div className="prd-field">
                    <label className="prd-field-label" htmlFor="exp-name">
                      {t('theirName')}
                    </label>
                    <input
                      id="exp-name"
                      className="exp-input"
                      type="text"
                      maxLength={80}
                      autoComplete="off"
                      value={typedName}
                      aria-invalid={problem?.field === 'name' || undefined}
                      aria-describedby={described('name')}
                      onChange={(e) => setTypedName(e.target.value)}
                    />
                    {fieldError('name')}
                  </div>
                ) : null}
                <div className="prd-field">
                  <label className="prd-field-label" htmlFor="exp-month">
                    {t('month')}
                  </label>
                  <input
                    id="exp-month"
                    className="exp-input"
                    type="month"
                    max={today.slice(0, 7)}
                    value={month}
                    aria-invalid={problem?.field === 'month' || undefined}
                    aria-describedby={described('month')}
                    onChange={(e) => setMonth(e.target.value)}
                  />
                  {fieldError('month')}
                </div>
              </>
            ) : null}

            {desk ? null : (
              <div className="prd-field">
                <label className="prd-field-label" htmlFor="exp-date">
                  {t('date')}
                </label>
                <input
                  id="exp-date"
                  className="exp-input"
                  type="date"
                  max={today}
                  value={spentOn}
                  aria-invalid={problem?.field === 'date' || undefined}
                  aria-describedby={described('date')}
                  onChange={(e) => setSpentOn(e.target.value)}
                />
                {fieldError('date')}
              </div>
            )}

            <div className="prd-field">
              <span className="prd-field-label">{t('photo')}</span>
              <label className="btn btn-ghost ks-photo">
                <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
                  <circle cx="12" cy="13" r="3.5" />
                </svg>
                <span>{photo ? photo.name : expense?.photoUrl ? t('photoChange') : t('photoAdd')}</span>
                <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} />
              </label>
              {expense?.photoUrl && !photo ? (
                <a className="ks-photo-link" href={expense.photoUrl} target="_blank" rel="noreferrer">
                  {t('photoView')}
                </a>
              ) : null}
            </div>

            {problem && problem.field === null ? (
              <div role="alert" className="sheet-foot sheet-foot-error">
                {problem.text}
              </div>
            ) : null}

            {expense && canDelete ? (
              <div className="prd-action-row prd-action-row-danger">
                <div className="prd-action-copy">
                  <strong>{t('delete')}</strong>
                  <span>{t('deleteBody')}</span>
                </div>
                <button type="button" className="btn btn-ghost btn-danger prd-delete-btn" disabled={busy} onClick={() => setConfirmDelete(true)}>
                  {t('delete')}
                </button>
              </div>
            ) : null}
          </div>
          <div className="prd-sheet-footer">
            <button type="button" className="btn prd-footer-save" disabled={busy} aria-busy={busy} onClick={() => void save()}>
              {busy ? t('saving') : t('save')}
            </button>
          </div>
        </div>
      </div>
      {confirmDelete ? (
        <ConfirmDialog
          tone="danger"
          title={t('deleteTitle')}
          body={t('deleteBody')}
          confirmLabel={t('delete')}
          cancelLabel={t('deleteKeep')}
          busy={busy}
          onConfirm={() => void remove()}
          onCancel={() => setConfirmDelete(false)}
        />
      ) : null}
    </>
  );
}
