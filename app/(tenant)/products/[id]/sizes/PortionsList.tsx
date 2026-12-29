'use client';

import { useTranslations } from 'next-intl';
import { useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../../../lib/api';
import { NOT_RENEWED } from '../../../lib/session-renewal';
import type { ProductSizes } from '../../../lib/api-types';
import { formatMoney } from '../../../lib/format';
import { IconCheck, IconPlus, IconTrash } from '../../../components/icons';
import { LeaveAsk } from '../../../components/LeaveAsk';
import { useWritable } from '../../../components/SessionProvider';
import { autoFocusField } from '../../../../shared/a11y/soft-keyboard';
import { cleanPrice } from './grid-model';
import type { NotRead } from './SizesScreen';
import { useFreshSizes } from './use-fresh-sizes';
import {
  addPreset,
  firstProblem,
  MAX_PORTION_NAME,
  MAX_PORTIONS,
  newRowId,
  PORTION_PRESETS,
  portionsChanged,
  portionsFrom,
  portionsOnTop,
  portionsRequest,
  priceProblem,
  type PortionChange,
  type PortionRow,
} from './portions-model';

/**
 * A dish's portions: one list of names and prices, for a business that does not count what it sells (owner, 2026-11-23:
 * "anyone who doesn't have much technical knowledge can do it").
 *
 * No option name, no paste box, no grid, no reordering. An empty dish asks one question and offers three big buttons; a
 * dish with portions shows a row each — name, ₹ price, a bin — and "Add another size". Every price is required, so
 * nothing on the till depends on a rule the owner cannot see. The rules live in `portions-model.ts`.
 */
export function PortionsList({ sizes, notRead }: { sizes: ProductSizes; notRead?: NotRead }) {
  const t = useTranslations('products.sizes');
  const writable = useWritable();
  const [current, setCurrent] = useState<ProductSizes>(sizes);
  const loaded = useMemo(() => portionsFrom(current), [current]);
  const [rows, setRows] = useState<PortionRow[]>(loaded);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; id?: string; changes?: PortionChange[] } | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const focusId = useRef<string | null>(null);

  const changed = portionsChanged(rows, loaded);
  const badPrice = rows.some((r) => priceProblem(r.price) !== null);

  const edit = (next: PortionRow[]) => {
    setRows(next);
    setError(null);
    setJustSaved(false);
  };
  const setField = (id: string, field: 'name' | 'price', value: string) =>
    edit(rows.map((r) => (r.id === id ? { ...r, [field]: field === 'price' ? cleanPrice(value) : value.slice(0, MAX_PORTION_NAME) } : r)));
  const addOwn = () => {
    const id = newRowId();
    focusId.current = id;
    edit([...rows, { id, name: '', price: '', saved: false, typed: true }]);
  };
  const addSet = (names: readonly string[]) => {
    const next = addPreset(rows, names);
    focusId.current = next.find((r) => !r.saved && r.price === '')?.id ?? null;
    edit(next);
  };

  const fail = (text: string, id?: string) => {
    setError({ text, id });
    // The field is marked either way; the caret only moves there where no on-screen keyboard would rise over the message.
    if (id && autoFocusField()) document.getElementById(id)?.focus();
  };

  /** "Size Full now sells for ₹350. Look again before you save." — three by name at most, as the shop's grid says it. */
  const changeWords = (all: readonly PortionChange[], left: boolean): string => {
    if (all.length === 0) return t('changedKept');
    const each = all.slice(0, 3).map((c) => (c.kind === 'off' ? t('offNow', { name: c.name }) : t('priceNow', { name: c.name, price: formatMoney(c.priceMinor) })));
    return [...each, all.length > 3 ? t('moreNow', { count: all.length - 3 }) : '', left ? t('lookAgain') : ''].filter(Boolean).join(' ');
  };

  /** The page was read again: what is there now goes under what is typed, as after a refused save. */
  const missed = useFreshSizes(sizes, busy, (now) => {
    const latest = portionsFrom(now);
    setCurrent(now);
    if (!portionsChanged(latest, loaded)) return;
    const next = changed ? portionsOnTop(rows, current, now) : { rows: latest, changes: [] };
    setRows(next.rows);
    if (next.changes.length === 0) return;
    // What is said above Save and not answered yet is still said.
    const all = [...(error?.changes ?? []).filter((c) => !next.changes.some((n) => n.name === c.name)), ...next.changes];
    setError({ text: changeWords(all, portionsChanged(next.rows, latest)), changes: all });
  }, notRead);

  const save = async () => {
    if (busy || !changed || badPrice) return;
    const p = firstProblem(rows);
    if (p) {
      if (p.kind === 'none') return fail(t('portionNeedOne'));
      if (p.kind === 'name') return fail(t('portionNeedName'), `prt-${p.id}-name`);
      if (p.kind === 'tooLong') return fail(t('portionTooLong'), `prt-${p.id}-name`);
      if (p.kind === 'twice') return fail(t('portionTwice', { name: p.name }), `prt-${p.id}-name`);
      return fail(t('portionNeedPrice', { name: p.name }), `prt-${p.id}-price`);
    }
    setBusy(true);
    setError(null);
    try {
      const saved = await api.saveSizeGrid(current.product.id, portionsRequest(rows, current));
      setCurrent(saved);
      setRows(portionsFrom(saved));
      setJustSaved(true);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.field === 'version') {
        const latest = (err.body as { current?: ProductSizes } | undefined)?.current;
        if (latest) {
          const next = portionsOnTop(rows, current, latest);
          const left = portionsChanged(next.rows, portionsFrom(latest));
          setCurrent(latest);
          setRows(next.rows);
          // Nothing of theirs to name and nothing left to save: this very save had gone through, and only its answer was lost.
          if (left || next.changes.length > 0) setError({ text: changeWords(next.changes, left), changes: next.changes });
          else setJustSaved(true);
        } else {
          window.location.reload();
        }
      } else if (err instanceof ApiError && (err.status < 500 || err.code === NOT_RENEWED)) {
        setError({ text: err.message });
      } else {
        setError({ text: t('saveFailed') });
      }
    } finally {
      setBusy(false);
    }
  };

  /** The row just added takes the caret — on a keyboard, never on a phone (`autoFocusField`), where it would cover the list. */
  const focusAdded = (id: string) => (el: HTMLInputElement | null) => {
    if (el && focusId.current === id) {
      focusId.current = null;
      if (autoFocusField()) el.focus();
    }
  };

  return (
    <div className="prt-page">
      <LeaveAsk when={changed} />
      {rows.length === 0 ? (
        <section className="prt-card prt-start" aria-labelledby="prt-ask">
          <p id="prt-ask" className="prt-ask">
            {t('portionsAsk')}
          </p>
          <button type="button" className="btn btn-ghost prt-big" disabled={!writable} onClick={() => addSet(PORTION_PRESETS.halfFull)}>
            <IconPlus aria-hidden="true" />
            {t('portionsHalfFull')}
          </button>
          <button type="button" className="btn btn-ghost prt-big" disabled={!writable} onClick={() => addSet(PORTION_PRESETS.cups)}>
            <IconPlus aria-hidden="true" />
            {t('portionsCups')}
          </button>
          <button type="button" className="btn btn-ghost prt-big prt-own" disabled={!writable} onClick={addOwn}>
            <IconPlus aria-hidden="true" />
            {t('portionsOwn')}
          </button>
        </section>
      ) : (
        <section className="prt-card" aria-label={t('portionsTitle')}>
          <ul className="prt-list">
            {rows.map((r, i) => {
              const nameId = `prt-${r.id}-name`;
              const priceId = `prt-${r.id}-price`;
              const problem = priceProblem(r.price);
              return (
                <li key={r.id} className="prt-item">
                  <div className="prt-row">
                    {!r.typed ? (
                      <span className="prt-name" id={nameId}>
                        {r.name}
                      </span>
                    ) : (
                      <input
                        id={nameId}
                        ref={r.name === '' ? focusAdded(r.id) : undefined}
                        className="prt-name-input"
                        type="text"
                        value={r.name}
                        maxLength={MAX_PORTION_NAME}
                        placeholder={t('portionNamePlaceholder')}
                        aria-label={t('portionNameLabel', { n: i + 1 })}
                        aria-invalid={error?.id === nameId || undefined}
                        disabled={!writable}
                        onChange={(e) => setField(r.id, 'name', e.target.value)}
                      />
                    )}
                    <span className="prt-price">
                      <span className="prt-rupee" aria-hidden="true">
                        ₹
                      </span>
                      <input
                        id={priceId}
                        ref={r.name !== '' ? focusAdded(r.id) : undefined}
                        className="prt-price-input"
                        type="text"
                        inputMode="decimal"
                        value={r.price}
                        placeholder="0"
                        aria-label={t('portionPriceLabel', { name: r.name || t('portionNameLabel', { n: i + 1 }) })}
                        aria-invalid={problem !== null || error?.id === priceId || undefined}
                        aria-describedby={problem !== null ? `${priceId}-err` : undefined}
                        disabled={!writable}
                        onChange={(e) => setField(r.id, 'price', e.target.value)}
                      />
                    </span>
                    {writable ? (
                      <button type="button" className="prt-remove" aria-label={t('portionRemove', { name: r.name || t('portionNameLabel', { n: i + 1 }) })} onClick={() => edit(rows.filter((x) => x.id !== r.id))}>
                        <IconTrash aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                  {problem !== null ? (
                    <span id={`${priceId}-err`} className="field-error prt-price-error" role="alert">
                      {problem === 'tooHigh' ? t('portionPriceTooHigh') : t('portionBadPrice')}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {writable && rows.length < MAX_PORTIONS ? (
            <button type="button" className="prt-add" onClick={addOwn}>
              <IconPlus aria-hidden="true" />
              {t('portionsAdd')}
            </button>
          ) : null}
        </section>
      )}

      {missed ? (
        <p className="szg-note szg-note-warn" role="status">
          {t('notRead')}
        </p>
      ) : null}
      {error ? (
        <p className="szg-error" role="alert">
          {error.text}
        </p>
      ) : null}

      {writable && (rows.length > 0 || loaded.length > 0) ? (
        <div className="settings-savebar settings-savebar-pinned szg-savebar">
          <span className="szg-savebar-meta">{changed ? t('unsavedChanges') : justSaved ? t('allSaved') : t('portionsCount', { count: rows.length })}</span>
          <button type="button" className={`btn szg-save ${justSaved && !changed ? 'is-saved' : ''}`} disabled={busy || !changed || badPrice} aria-live="polite" onClick={() => void save()}>
            {busy ? (
              t('saving')
            ) : justSaved && !changed ? (
              <>
                <IconCheck aria-hidden="true" /> {t('saved')}
              </>
            ) : (
              t('save')
            )}
          </button>
        </div>
      ) : null}
    </div>
  );
}
