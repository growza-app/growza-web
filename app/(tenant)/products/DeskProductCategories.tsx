'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import type { ProductCategory } from '../lib/api-types';
import { IconCheck, IconChevronDown, IconEdit, IconPlus, IconSearch } from '../components/icons';
import { useAreas } from '../components/SessionProvider';

export const ALL_CATEGORIES = '';
export const NO_CATEGORY = '\u0000none';

/**
 * Owner, 2026-10-14 (0117) — the left column of the wide Products screen: the shelf's categories, as the
 * Services desk has them (`DeskCategories`). All with the live count, each category with its own, Uncategorised
 * when anything has none, and a row to add one. Deleting is behind Edit, so a mis-click cannot be destructive.
 */
export function DeskProductCategories({
  picked,
  categories,
  allCount,
  noneCount,
  onPick,
  onAdd,
  onDelete,
}: {
  picked: string;
  categories: readonly ProductCategory[];
  allCount: number;
  noneCount: number;
  onPick: (id: string) => void;
  onAdd?: (name: string) => Promise<void>;
  onDelete?: (c: ProductCategory) => void;
}) {
  const t = useTranslations('products.categories');
  const [addOpen, setAddOpen] = useState(false);
  const counted = useAreas().stock;
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const addRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (addOpen) addRef.current?.focus();
  }, [addOpen]);

  const add = async () => {
    const name = adding.trim();
    if (!name || !onAdd) return;
    setBusy(true);
    setError(null);
    try {
      await onAdd(name);
      setAdding('');
      addRef.current?.focus();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : t('failed'));
    } finally {
      setBusy(false);
    }
  };

  const row = (id: string, name: string, n: number, c?: ProductCategory) => (
    <li key={id || 'all'} className="prd-cat-li">
      <button type="button" className={`svc-desk-cat ${picked === id ? 'is-on' : ''}`} aria-pressed={picked === id} onClick={() => onPick(id)}>
        <span className="svc-desk-cat-name" title={name}>
          {name}
        </span>
        <span className="svc-desk-n">{n}</span>
      </button>
      {editing && c && onDelete ? (
        <button type="button" className="prd-cat-del" aria-label={t('deleteNamed', { name })} onClick={() => onDelete(c)}>
          ×
        </button>
      ) : null}
    </li>
  );

  return (
    <>
      <div className="svc-desk-left-head">
        <h2 className="pf-wide-h">{t('title')}</h2>
        {onDelete && categories.length > 0 ? (
          <button type="button" className="svc-desk-manage" onClick={() => setEditing((v) => !v)}>
            {editing ? t('done') : t('edit')}
          </button>
        ) : null}
      </div>
      <ul className="svc-desk-cats">
        {/* A kitchen's categories hold dishes, not products (`catalog.stock_counted` off). */}
        {row(ALL_CATEGORIES, t(counted ? 'all' : 'allDishes'), allCount)}
        {categories.map((c) => row(c.id, c.name, c.count, c))}
        {noneCount > 0 ? row(NO_CATEGORY, t('none'), noneCount) : null}
      </ul>
      {onAdd &&
        (addOpen ? (
          <div className="svc-desk-addcat">
            <input
              ref={addRef}
              type="text"
              value={adding}
              maxLength={60}
              placeholder={t('addPlaceholder')}
              aria-label={t('addPlaceholder')}
              disabled={busy}
              onChange={(e) => setAdding(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void add();
                if (e.key === 'Escape') {
                  setAddOpen(false);
                  setAdding('');
                  setError(null);
                }
              }}
            />
            <div className="svc-desk-addcat-actions">
              <button type="button" className="btn" disabled={busy || !adding.trim()} onClick={() => void add()}>
                {t('add')}
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy}
                onClick={() => {
                  setAddOpen(false);
                  setAdding('');
                  setError(null);
                }}
              >
                {t('cancel')}
              </button>
            </div>
            {error && (
              <p role="alert" className="field-error">
                {error}
              </p>
            )}
          </div>
        ) : (
          <button type="button" className="svc-cat-addrow svc-desk-addrow" onClick={() => setAddOpen(true)}>
            <IconPlus />
            {t('addRow')}
          </button>
        ))}
    </>
  );
}

/**
 * Owner, 2026-10-17 — Multi-select Categories filter dropdown on the Products and Count stock screens,
 * using the same `.sls-dd` checkbox + search dropdown pattern as Sales.
 */
export function ProductCategoriesDropdown({
  selected,
  categories,
  noneCount,
  onToggle,
  onClear,
  onAdd,
  onRename,
  onDelete,
  fixedMenu = false,
  brands,
}: {
  selected: readonly string[];
  categories: readonly ProductCategory[];
  noneCount: number;
  /** Jira GRW-770 — the brands in use at the branch, ticked like a category (`brand:<name>` in `selected`). */
  brands?: readonly { key: string; name: string; count: number }[];
  onToggle: (id: string) => void;
  onClear: () => void;
  onAdd?: (name: string) => Promise<void>;
  /** A category's name was never changeable here: Edit offered a delete and nothing else. */
  onRename?: (c: ProductCategory, name: string) => Promise<void>;
  onDelete?: (c: ProductCategory) => void;
  /** Owner's review 2026-11-13 — inside a scroller the menu would be clipped: pin it to the viewport under the button. */
  fixedMenu?: boolean;
}) {
  const t = useTranslations('products.categories');
  const [open, setOpen] = useState(false);
  const [menuTop, setMenuTop] = useState(0);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [adding, setAdding] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);
  const addRef = useRef<HTMLInputElement>(null);
  const renameRef = useRef<HTMLInputElement>(null);

  const closeMenu = () => {
    setOpen(false);
    setQuery('');
    setEditing(false);
    setRenamingId(null);
    setAddOpen(false);
    setAdding('');
    setError(null);
  };

  useEffect(() => {
    if (addOpen) addRef.current?.focus();
  }, [addOpen]);
  useEffect(() => {
    if (renamingId) renameRef.current?.focus();
  }, [renamingId]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        closeMenu();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (renamingId) {
        setRenamingId(null);
        setError(null);
        return;
      }
      if (addOpen) {
        setAddOpen(false);
        setAdding('');
        setError(null);
        return;
      }
      closeMenu();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    // Review 2026-11-13 — a menu pinned to the viewport would float away from its button as the page scrolls or
    // the phone turns; it closes instead, the same way a tap outside closes it.
    if (fixedMenu) {
      window.addEventListener('scroll', closeMenu, true);
      window.addEventListener('resize', closeMenu);
    }
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      if (fixedMenu) {
        window.removeEventListener('scroll', closeMenu, true);
        window.removeEventListener('resize', closeMenu);
      }
    };
  }, [open, addOpen, renamingId, fixedMenu]);

  const add = async () => {
    const name = adding.trim();
    if (!name || !onAdd) return;
    setBusy(true);
    setError(null);
    try {
      await onAdd(name);
      setAdding('');
      addRef.current?.focus();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : t('failed'));
    } finally {
      setBusy(false);
    }
  };

  const rename = async (c: ProductCategory) => {
    const name = renameText.trim();
    if (!onRename || busy) return;
    if (!name || name === c.name) {
      setRenamingId(null);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onRename(c, name);
      setRenamingId(null);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : t('failed'));
    } finally {
      setBusy(false);
    }
  };

  const q = query.trim().toLowerCase();
  const shownCats = q ? categories.filter((c) => c.name.toLowerCase().includes(q)) : categories;
  const showNone = (noneCount > 0 || selected.includes(NO_CATEGORY)) && (!q || t('none').toLowerCase().includes(q));
  const shownBrands = (brands ?? []).filter((b) => !q || b.name.toLowerCase().includes(q) || selected.includes(b.key));

  return (
    <div className="sls-dd prd-cat-dd" ref={wrapRef}>
      <button
        type="button"
        className={`sls-dd-btn ${selected.length > 0 ? 'is-active' : ''}`}
        aria-expanded={open}
        onClick={() => {
          if (open) return closeMenu();
          if (fixedMenu && wrapRef.current) setMenuTop(wrapRef.current.getBoundingClientRect().bottom + 6);
          setOpen(true);
        }}
      >
        <span>
          {t('title')}
          {selected.length > 0 ? ` (${selected.length})` : ''}
        </span>
        <IconChevronDown />
      </button>

      {open ? (
        <div className={`sls-dd-menu prd-cat-dd-menu ${fixedMenu ? 'is-fixed' : ''}`} style={fixedMenu ? { top: menuTop, maxHeight: `calc(100dvh - ${menuTop}px - 16px)` } : undefined} role="group" aria-label={t('title')}>
          <div className="sls-dd-head">
            <label className="search-wrap sls-dd-search">
              <IconSearch />
              <input
                type="text"
                className="search-input search-input-bare"
                placeholder={t('searchPlaceholder')}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            {selected.length > 0 || query.trim() ? (
              <button
                type="button"
                className="sls-dd-clear"
                onClick={() => {
                  onClear();
                  setQuery('');
                }}
              >
                {t('clear')}
              </button>
            ) : null}
            {(onDelete || onRename) && categories.length > 0 ? (
              <button
                type="button"
                className="sls-dd-clear"
                onClick={() => {
                  setEditing((v) => !v);
                  setRenamingId(null);
                  setError(null);
                }}
              >
                {editing ? t('done') : t('edit')}
              </button>
            ) : null}
          </div>

          <div className="sls-dd-list">
            {shownCats.length === 0 && !showNone && shownBrands.length === 0 ? (
              <div className="sls-dd-empty">{t('noMatch')}</div>
            ) : (
              <>
                {shownCats.map((c) => {
                  const checked = selected.includes(c.id);
                  return (
                    <div key={c.id} className="prd-cat-dd-row">
                      {editing && onRename && renamingId === c.id ? (
                        <>
                          <input
                            ref={renameRef}
                            type="text"
                            className="prd-cat-rename"
                            value={renameText}
                            maxLength={60}
                            aria-label={t('renameNamed', { name: c.name })}
                            disabled={busy}
                            onFocus={(e) => e.target.select()}
                            onChange={(e) => setRenameText(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void rename(c);
                            }}
                          />
                          <button
                            type="button"
                            className="prd-cat-edit"
                            aria-label={t('renameSave')}
                            disabled={busy || !renameText.trim()}
                            onClick={() => void rename(c)}
                          >
                            <IconCheck />
                          </button>
                        </>
                      ) : (
                        <label className="sls-check-row">
                          <input type="checkbox" checked={checked} onChange={() => onToggle(c.id)} />
                          <span className="sls-check-main">{c.name}</span>
                          <span className="sls-check-sub">({c.count})</span>
                        </label>
                      )}
                      {editing && onRename && renamingId !== c.id ? (
                        <button
                          type="button"
                          className="prd-cat-edit"
                          aria-label={t('renameNamed', { name: c.name })}
                          onClick={() => {
                            setRenamingId(c.id);
                            setRenameText(c.name);
                            setError(null);
                          }}
                        >
                          <IconEdit />
                        </button>
                      ) : null}
                      {editing && onDelete ? (
                        <button
                          type="button"
                          className="prd-cat-del"
                          aria-label={t('deleteNamed', { name: c.name })}
                          onClick={() => {
                            closeMenu();
                            onDelete(c);
                          }}
                        >
                          ×
                        </button>
                      ) : null}
                    </div>
                  );
                })}
                {showNone ? (
                  <label className="sls-check-row">
                    <input
                      type="checkbox"
                      checked={selected.includes(NO_CATEGORY)}
                      onChange={() => onToggle(NO_CATEGORY)}
                    />
                    <span className="sls-check-main">{t('none')}</span>
                    <span className="sls-check-sub">({noneCount})</span>
                  </label>
                ) : null}
                {shownBrands.length > 0 ? (
                  <>
                    <div className="sls-dd-sub" role="presentation">
                      {t('brands')}
                    </div>
                    {shownBrands.map((b) => (
                      <label key={b.key} className="sls-check-row">
                        <input type="checkbox" checked={selected.includes(b.key)} onChange={() => onToggle(b.key)} />
                        <span className="sls-check-main">{b.name}</span>
                        <span className="sls-check-sub">({b.count})</span>
                      </label>
                    ))}
                  </>
                ) : null}
              </>
            )}
          </div>

          {error && renamingId ? (
            <p role="alert" className="field-error prd-cat-dd-error">
              {error}
            </p>
          ) : null}

          {onAdd ? (
            <div className="prd-cat-dd-foot">
              {addOpen ? (
                <div className="svc-desk-addcat">
                  <input
                    ref={addRef}
                    type="text"
                    value={adding}
                    maxLength={60}
                    placeholder={t('addPlaceholder')}
                    aria-label={t('addPlaceholder')}
                    disabled={busy}
                    onChange={(e) => setAdding(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void add();
                      if (e.key === 'Escape') {
                        e.stopPropagation();
                        setAddOpen(false);
                        setAdding('');
                        setError(null);
                      }
                    }}
                  />
                  <div className="svc-desk-addcat-actions">
                    <button type="button" className="btn" disabled={busy || !adding.trim()} onClick={() => void add()}>
                      {t('add')}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={busy}
                      onClick={() => {
                        setAddOpen(false);
                        setAdding('');
                        setError(null);
                      }}
                    >
                      {t('cancel')}
                    </button>
                  </div>
                  {error && (
                    <p role="alert" className="field-error">
                      {error}
                    </p>
                  )}
                </div>
              ) : (
                <button type="button" className="svc-cat-addrow svc-desk-addrow" onClick={() => setAddOpen(true)}>
                  <IconPlus />
                  {t('addRow')}
                </button>
              )}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
