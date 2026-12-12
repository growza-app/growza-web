'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useDialog } from '../../../shared/a11y/useDialog';
import { useBackCloses } from '../../lib/back-closes';
import AppLink from '../../../shared/AppLink';
import { useBranch } from '../../components/BranchProvider';
import { Pagination } from '../../components/Pagination';
import { SearchClear } from '../../components/SearchClear';
import { useMayOpen, useSession, useWritable } from '../../components/SessionProvider';
import { api, ApiError } from '../../lib/api';
import type { StockSupplier } from '../../lib/api-types';
import { formatPhone } from '../../lib/format';
import { isStockRepeat, newRequestKey } from '../../lib/request-key';

/** The API's page size (`SUPPLIER_PAGE_SIZE`). */
const PAGE_SIZE = 20;
type Field = 'name' | 'phone' | 'gstin' | 'notes' | 'paysIn';
const BLANK = { name: '', phone: '', gstin: '', notes: '', paysIn: '' };

/**
 * Jira GRW-775 (epic GRW-773) — Stock › Suppliers: who a shop's branch buys from. The SAME list the kitchen keeps
 * (`stock_supplier`, Jira GRW-738) read through the same routes; the kitchen's screen (Inventory › Suppliers) is untouched.
 *
 * What a shop's list has that the kitchen's does not: the search runs on the server and the list comes a page at a time
 * (FR-02), the words are the story's (BR-01), and adding sends a request id so a double tap adds one supplier (NFR-09).
 * Archived, never deleted (FR-05): a product that names a supplier keeps naming it.
 */
export function ShopSuppliers() {
  const t = useTranslations('buying.suppliers');
  const session = useSession();
  const branchContext = useBranch();
  const branch = branchContext.multi ? branchContext.choice : (session?.branches?.[0]?.id ?? null);
  const writable = useWritable();
  const mayOpen = useMayOpen();
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [showArchived, setShowArchived] = useState(false);
  const [list, setList] = useState<{ suppliers: StockSupplier[]; total: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<StockSupplier | 'new' | null>(null);
  const [form, setForm] = useState(BLANK);
  const [requestId, setRequestId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; field?: string } | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const closeForm = () => setEditing(null);
  useDialog(sheetRef, { onClose: busy ? undefined : closeForm, active: editing !== null });
  // QA round 3 (#8) — the phone's Back closes the supplier form, not the page.
  useBackCloses(busy ? undefined : closeForm, editing !== null);

  // The search is the server's: wait for a pause in typing, then ask for page 1 of what matches.
  useEffect(() => {
    const id = setTimeout(() => {
      setQuery(q.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(id);
  }, [q]);

  const load = useCallback(async () => {
    if (!branch) return;
    setFailed(false);
    setList(null);
    try {
      const res = await api.searchSuppliers(branch, { q: query, page, archived: showArchived });
      setList({ suppliers: res.suppliers, total: res.total });
    } catch {
      setFailed(true);
    }
  }, [branch, query, page, showArchived]);
  useEffect(() => {
    void load();
  }, [load]);

  const open = (s: StockSupplier | 'new') => {
    if (!writable) return;
    setEditing(s);
    setError(null);
    // One request id per opened form: a second tap on Save, or a resend after a dropped answer, adds no second supplier.
    setRequestId(s === 'new' ? newRequestKey() : '');
    setForm(s === 'new' ? BLANK : { name: s.name, phone: s.phone ?? '', gstin: s.gstin ?? '', notes: s.notes ?? '', paysIn: s.paysInDays == null ? '' : String(s.paysInDays) });
  };

  const save = async (patch?: { archived: boolean }) => {
    if (!editing || !branch || busy) return;
    const name = form.name.trim();
    const phone = form.phone.replace(/\D/g, '');
    const gstin = form.gstin.replace(/\s/g, '').toUpperCase();
    // Jira GRW-780 — days to pay: blank = paid on delivery; a whole number 0–365.
    const paysIn = form.paysIn.trim();
    const paysInDays = paysIn === '' ? null : /^\d{1,3}$/.test(paysIn) && Number(paysIn) <= 365 ? Number(paysIn) : undefined;
    if (!patch) {
      if (!name || name.length > 60) return setError({ text: t('nameNeeded'), field: 'name' });
      if (phone && phone.length !== 10) return setError({ text: t('badPhone'), field: 'phone' });
      if (gstin && !/^[0-9A-Z]{15}$/.test(gstin)) return setError({ text: t('badGstin'), field: 'gstin' });
      if (paysInDays === undefined) return setError({ text: t('badPaysIn'), field: 'paysInDays' });
    }
    setBusy(true);
    setError(null);
    try {
      await api.saveSupplier(
        editing === 'new' ? null : editing.id,
        patch ?? {
          ...(editing === 'new' ? { locationId: branch, idempotencyKey: requestId } : {}),
          name,
          phone: phone || null,
          gstin: gstin || null,
          notes: form.notes.trim() || null,
          paysInDays: paysInDays ?? null,
        },
      );
      setEditing(null);
      await load();
    } catch (err) {
      // The same request id seen before (a resend after a dropped answer): it was added once; show the list as it is.
      if (isStockRepeat(err)) {
        setEditing(null);
        await load();
      } else if (err instanceof ApiError && err.status === 409 && err.field === 'name') setError({ text: t('nameTaken', { name }), field: 'name' });
      else setError(err instanceof ApiError && err.status < 500 ? { text: err.message, field: err.field } : { text: t('saveFailed') });
    } finally {
      setBusy(false);
    }
  };

  if (!branch) return <p className="srp-hint">{t('chooseBranch')}</p>;

  const field = (key: Field, props: { label: string; hint?: string; inputMode?: 'tel' | 'text' | 'numeric'; max: number; ph?: string }) => (
    <div className="prd-field">
      <label className="prd-field-label" htmlFor={`sup-${key}`}>
        {props.label}
      </label>
      <input
        id={`sup-${key}`}
        className="prd-input ks-field"
        value={form[key]}
        maxLength={props.max}
        inputMode={props.inputMode}
        placeholder={props.ph}
        autoCapitalize={key === 'gstin' ? 'characters' : undefined}
        aria-invalid={error?.field === (key === 'paysIn' ? 'paysInDays' : key) || undefined}
        onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
      />
      {props.hint ? <span className="ks-hint">{props.hint}</span> : null}
    </div>
  );
  const title = editing === 'new' ? t('add') : t('edit');
  const searching = query !== '';

  return (
    <div className="ks-body sup-page">
      <div className="pay-backrow">
        <AppLink className="ks-quiet-link inv-back" href="/stock">
          ← {t('back')}
        </AppLink>
        {mayOpen('/stock/to-pay') ? (
          <AppLink className="ks-quiet-link" href="/stock/to-pay">
            {t('owe')} →
          </AppLink>
        ) : null}
      </div>
      <div className="sup-tools">
        <label className="search-wrap sup-search">
          <input
            type="search"
            className="search-input search-input-bare"
            placeholder={t('search')}
            aria-label={t('search')}
            maxLength={60}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <SearchClear value={q} onClear={() => setQ('')} />
        </label>
        {writable ? (
          <button type="button" className="btn ks-add" disabled={list === null && !failed} onClick={() => open('new')}>
            + {t('add')}
          </button>
        ) : null}
      </div>

      {failed ? (
        <div role="alert" className="ks-state ks-state-error">
          <p>{t('loadFailed')}</p>
          <button type="button" className="btn btn-ghost" onClick={() => void load()}>
            {t('retry')}
          </button>
        </div>
      ) : list === null ? (
        <ul className="ks-list" aria-busy="true" aria-label={t('loading')}>
          {[0, 1, 2].map((i) => (
            <li key={i} className="ks-row ks-skel" aria-hidden="true" />
          ))}
        </ul>
      ) : list.suppliers.length === 0 ? (
        <div className="ks-state ks-empty">
          <strong>{searching ? t('noMatch', { q: query }) : t('empty')}</strong>
          {searching ? null : <span>{t('emptyHint')}</span>}
        </div>
      ) : (
        <>
          <ul className="ks-list">
            {list.suppliers.map((s) => {
              const meta = [s.phone ? formatPhone(s.phone) : null, s.gstin, s.archived ? t('archived') : null].filter(Boolean).join(' · ');
              const body = (
                <span className="ks-name">
                  {s.name}
                  {meta ? <span className="ks-meta">{meta}</span> : null}
                </span>
              );
              return (
                <li key={s.id}>
                  {writable ? (
                    <button type="button" className="ks-row ks-row-btn" onClick={() => open(s)}>
                      {body}
                    </button>
                  ) : (
                    <div className="ks-row">{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
          <Pagination page={page} total={list.total} pageSize={PAGE_SIZE} noun={t('noun')} onChange={setPage} />
        </>
      )}

      <div className="ks-pair">
        <button
          type="button"
          className="btn btn-ghost"
          aria-pressed={showArchived}
          onClick={() => {
            setShowArchived((v) => !v);
            setPage(1);
          }}
        >
          {showArchived ? t('hideArchived') : t('showArchived')}
        </button>
      </div>

      {editing ? (
        <div className="modal-backdrop" onClick={busy ? undefined : closeForm}>
          <div ref={sheetRef} className="modal sheet prd-sheet ks-sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
            <div className="sheet-head">
              <button type="button" className="sheet-head-cancel" disabled={busy} onClick={closeForm}>
                {t('close')}
              </button>
              <span className="sheet-head-title">{title}</span>
              <span className="prd-head-spacer" aria-hidden="true" />
            </div>
            <div className="sheet-body prd-form-body">
              {field('name', { label: t('name'), max: 60, ph: t('namePh') })}
              {field('phone', { label: t('phone'), max: 14, inputMode: 'tel', ph: '98765 43210' })}
              {field('gstin', { label: t('gstin'), max: 15, hint: t('gstinHint') })}
              {field('paysIn', { label: t('paysIn'), max: 3, inputMode: 'numeric', ph: '0', hint: t('paysInHint') })}
              {field('notes', { label: t('notes'), max: 200 })}
              {editing !== 'new' && mayOpen(`/stock/suppliers/${editing.id}`) ? (
                <AppLink className="ks-quiet-link pay-account-link" href={`/stock/suppliers/${editing.id}`}>
                  {t('account')} →
                </AppLink>
              ) : null}
              {error ? (
                <div role="alert" className="sheet-foot sheet-foot-error">
                  {error.text}
                </div>
              ) : null}
              {editing !== 'new' ? (
                <div className="prd-action-row prd-action-row-danger">
                  <div className="prd-action-copy">
                    <strong>{editing.archived ? t('restore') : t('archive')}</strong>
                    <span>{editing.archived ? t('restoreHint') : t('archiveHint')}</span>
                  </div>
                  <button type="button" className="btn btn-ghost prd-delete-btn" disabled={busy} onClick={() => void save({ archived: !editing.archived })}>
                    {editing.archived ? t('restore') : t('archiveButton')}
                  </button>
                </div>
              ) : null}
            </div>
            <div className="prd-sheet-footer">
              <button type="button" className="btn prd-footer-save" disabled={busy} onClick={() => void save()}>
                {busy ? t('saving') : t('save')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
