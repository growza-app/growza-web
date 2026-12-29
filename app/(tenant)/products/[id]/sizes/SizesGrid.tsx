'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError } from '../../../lib/api';
import { NOT_RENEWED } from '../../../lib/session-renewal';
import AppLink from '../../../../shared/AppLink';
import type { ProductSizes } from '../../../lib/api-types';
import { formatMoney } from '../../../lib/format';
import { codeHolder } from '../../../lib/product-match';
import { autoFocusField } from '../../../../shared/a11y/soft-keyboard';
import { IconArrowDown, IconArrowLeft, IconArrowRight, IconArrowUp, IconCheck, IconClose, IconPlus } from '../../../components/icons';
import { LeaveAsk } from '../../../components/LeaveAsk';
import { useWritable } from '../../../components/SessionProvider';
import {
  addAxisValues,
  addSecondAxis,
  anyStocked,
  cellKey,
  cellLabel,
  cleanPrice,
  COLOUR_PRESETS,
  DEFAULT_AXIS_NAMES,
  fillUncounted,
  initialState,
  isDirty,
  layout,
  lockedValues,
  MAX_VALUES,
  moveValue,
  norm,
  offSale,
  PORTION_PRESET_GROUPS,
  problems,
  putOnTop,
  removeSecondAxis,
  removeValue as dropValue,
  rowKey,
  setPriceText,
  rowMixed,
  SIZE_PRESET_GROUPS,
  toRequest,
  willRetire,
  withEarlier,
  withoutFilled,
  type Baseline,
  type Clash,
  type GridState,
} from './grid-model';
import type { NotRead } from './SizesScreen';
import { useFreshSizes } from './use-fresh-sizes';
import { rememberSheet } from '../../shelf-fresh';
import { countProblem, MAX_COUNT, readNewCount } from '../../typed-count';

const SWATCH_KEYS = new Set(['black', 'white', 'brown', 'navy', 'grey', 'gray', 'blue', 'red', 'green', 'beige', 'pink', 'yellow', 'orange', 'maroon', 'olive', 'cream']);

function swatchKey(name: string): string | undefined {
  const k = norm(name);
  if (SWATCH_KEYS.has(k)) return k === 'gray' ? 'grey' : k;
  return undefined;
}

/**
 * Jira GRW-598 — the sizes grid: type the sizes once, fill a grid of counts, save once.
 *
 * Phone first. The options and their sizes are two small cards; the grid scrolls INSIDE its own box with the size
 * column pinned, so the page never scrolls sideways; Save is a bar under the thumb. All the rules (what a blank
 * means, what is sent, what is retired) live in `grid-model.ts` and are tested there — this file only draws them.
 *
 * `counted` is the business's own switch (`catalog.stock_counted`), never its vertical. A business that does not count
 * what it sells — a kitchen — gets the same screen as names and prices only: Half / Full presets instead of S–XXL and
 * waist sizes, no Colour option, no "How many" column, no stock totals, and nothing it can save as a count.
 */
export function SizesGrid({ sizes, counted = true, notRead }: { sizes: ProductSizes; counted?: boolean; notRead?: NotRead }) {
  const t = useTranslations('products.sizes');
  const tp = useTranslations('products');
  const writable = useWritable();
  const router = useRouter();
  const initial = useMemo(() => {
    const loaded = initialState(sizes);
    return counted ? loaded : { ...loaded, state: fillUncounted(loaded.state, loaded.baseline) };
  }, [sizes, counted]);
  const [state, setState] = useState<GridState>(initial.state);
  const [baseline, setBaseline] = useState<Baseline>(initial.baseline);
  const [drafts, setDrafts] = useState<[string, string]>(['', '']);
  const [note, setNote] = useState<string | null>(null);
  const [arrange, setArrange] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const [marked, setMarked] = useState<Set<string>>(new Set());
  /** What somebody else changed under a number typed here, after a refused save: said in full above Save, and beside each box. */
  const [clashes, setClashes] = useState<Clash[]>([]);
  /**
   * QA, 29 Dec 2026 — a product with 40 in stock and no sizes said "0 in stock", and only Save, after every count was typed, said the
   * stock must be 0 first. Said now as the page opens, in place of boxes that could not be saved.
   */
  const [ownStock, setOwnStock] = useState(counted ? (sizes.product.stock ?? 0) : 0);
  useEffect(() => {
    if (ownStock === 0) return;
    // Back from setting it to 0, the router may show the page it kept: ask for the count as it is now.
    api.productSizes(sizes.product.id).then(
      (s) => setOwnStock(s.product.stock ?? 0),
      () => undefined,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sizes.product.id]);

  /** A save refused for that stock: its words are brought onto the screen each time, as an error is. */
  const [stockRefusals, setStockRefusals] = useState(0);
  const ownStockRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (stockRefusals > 0) ownStockRef.current?.scrollIntoView({ block: 'center' });
  }, [stockRefusals]);

  /** With many sizes on a phone the words above Save are off the screen: they are brought onto it. */
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ block: 'center' });
  }, [error]);

  const { rows, columns } = layout(state);
  const dirty = isDirty(state, baseline);
  /** What leaving would lose: a size still in the "Add to Size" box too, but not a count the page filled in by itself. */
  const draft = state.axes.map((_, i) => drafts[i]!.trim()).find((d) => d !== '') ?? '';
  const typed = isDirty(counted ? state : withoutFilled(state, baseline), baseline) || draft !== '';
  // 0222 — each size's own cost, for whoever may see costs: the API sends the style's cost only to them. A kitchen's
  // food cost comes from its recipes, so the column is a counted shop's.
  const seesCost = counted && sizes.product.costMinor !== undefined;
  const retiring = willRetire(state, baseline);
  /** QA, 29 Dec 2026 — the pieces on them: Stock and the till leave out a size that is off, and nothing said so. */
  const retiringStock = retiring.reduce((n, r) => n + r.stock, 0);
  const locked: [Set<string>, Set<string>] = [lockedValues(baseline, 0), lockedValues(baseline, 1)];
  const secondLocked = baseline.sizes.some((s) => s.option2 !== null);
  const off = offSale(state, baseline);
  const names: [string, string] = [state.axes[0]?.name || DEFAULT_AXIS_NAMES[0], state.axes[1]?.name || DEFAULT_AXIS_NAMES[1]];
  /**
   * Owner's review, 26 Dec 2026 — the default option names are saved in English ("Size", "Colour"), so a Hindi screen read
   * "Size में जोड़ें" and a column headed SIZE. Shown in the reader's language when they are still the defaults; a name the
   * owner typed is shown as typed. Only the words on screen change, never what is saved.
   */
  const shownName = (i: 0 | 1): string => (names[i].trim().toLowerCase() === DEFAULT_AXIS_NAMES[i].toLowerCase() ? t(i === 0 ? 'axisSize' : 'axisColour') : names[i]);
  const colourValues = state.axes[1]?.values ?? [];
  const haveSizes = new Set((state.axes[0]?.values ?? []).map(norm));
  const haveColours = new Set(colourValues.map(norm));

  const { colTotals, grandTotal } = useMemo(() => {
    const totals = columns.map((col) => {
      let sum = 0;
      for (const row of rows) {
        sum += readNewCount(state.counts[cellKey(row, col)] ?? '') ?? 0;
      }
      return sum;
    });
    return { colTotals: totals, grandTotal: totals.reduce((a, b) => a + b, 0) };
  }, [rows, columns, state.counts]);

  const edit = (change: (s: GridState) => GridState) => {
    setState((s) => (counted ? change(s) : fillUncounted(change(s), baseline)));
    setJustSaved(false);
    setError(null);
    setMarked(new Set());
  };
  const setAxis = (i: 0 | 1, patch: Partial<GridState['axes'][number]>) => edit((s) => ({ ...s, axes: s.axes.map((a, at) => (at === i ? { ...a, ...patch } : a)) }));

  const applyPasted = (i: 0 | 1, text: string) => {
    if (text.trim() === '') return;
    let repeats = 0;
    let tooMany = false;
    // QA, 29 Dec 2026 — the first colour of a product counted by size takes every piece: said as it happens.
    const moves = i === 1 && colourValues.length === 0 && baseline.sizes.some((s) => s.option2 === null) ? grandTotal : 0;
    const first = moves > 0 ? addAxisValues(state, i, text).state.axes[1]?.values[0] : undefined;
    edit((s) => {
      const r = addAxisValues(s, i, text);
      repeats = r.repeats;
      tooMany = r.tooMany;
      return r.state;
    });
    setNote([first ? t('goToColour', { count: moves, name: first }) : '', repeats > 0 ? t('repeats', { count: repeats }) : '', tooMany ? t('tooMany', { max: MAX_VALUES }) : ''].filter(Boolean).join(' ') || null);
  };

  const add = (i: 0 | 1) => {
    if (drafts[i].trim() === '') return;
    applyPasted(i, drafts[i]);
    setDrafts((d) => (i === 0 ? ['', d[1]] : [d[0], '']));
  };

  const removeValue = (i: 0 | 1, value: string) => {
    setNote(null);
    edit((s) => dropValue(s, i, value));
  };
  const addSecond = () => edit(addSecondAxis);
  const removeSecond = () => {
    setNote(null);
    edit((s) => removeSecondAxis(s, baseline));
  };

  const setCount = (key: string, text: string) => edit((s) => ({ ...s, counts: { ...s.counts, [key]: text } }));
  const setPrice = (row: string, text: string) => edit((s) => setPriceText(s, baseline, row, cleanPrice(text)));

  /**
   * QA, 29 Dec 2026 — "2.5" had no word beside its box, and a typed minus was dropped, so "-3" became 3. The box keeps what was
   * typed and says at once what is wrong, in the words of "Add a product"; Save is off until every count is one.
   */
  const badCount = counted ? problems(state).find((p) => p.issue === 'count') : undefined;
  const countWords = (why: 'notWhole' | 'tooLarge') => (why === 'notWhole' ? tp('ledger.wholeOnly') : tp('form.countTooLarge', { max: MAX_COUNT }));

  const refuse = (message: string, keys: string[] = []) => {
    setError(message);
    setMarked(new Set(keys));
  };

  /** "Size 30 is now 20. Look again before you save." — three sizes by name at most, so it is read. */
  const clashWords = (all: readonly Clash[], left: boolean, axesNow: ProductSizes['axes'], axesWere: ProductSizes['axes'] = baseline.axes): string => {
    const named = all.filter((c) => c.kind !== 'other');
    // QA, 29 Dec 2026 — an option renamed by somebody else was "Someone changed these sizes", with no word of what.
    // The same name as here is no news: it may be this very save, with only its answer lost.
    const renamed = axesNow.flatMap((a, i) => (axesWere[i] && axesWere[i].name !== a.name && state.axes[i]?.name.trim() !== a.name ? [t('renamedNow', { from: axesWere[i].name, to: a.name })] : []));
    if (named.length === 0) return [...renamed, t('changedKept')].join(' ');
    // The sizes somebody took out are said together, first.
    const gone = named.filter((c) => c.kind === 'gone');
    const rest = named.filter((c) => c.kind !== 'gone').slice(0, 3);
    const more = named.length - Math.min(gone.length, 3) - rest.length;
    const each = rest.map((c) => {
      if (c.kind === 'off') return t('offNow', { name: c.label });
      if (c.kind === 'stays') return t('staysNow', { name: c.label });
      if (c.kind === 'price') return t('priceNow', { name: c.label, price: formatMoney(c.priceMinor ?? sizes.product.priceMinor) });
      return t('countNow', { name: c.label, count: c.count });
    });
    const goneWords =
      gone.length > 0
        ? t('goneNow', { name: gone.slice(0, 3).map((c) => c.label).join(', ') })
        : '';
    return [...renamed, goneWords, ...each, more > 0 ? t('moreNow', { count: more }) : '', named.length < all.length ? t('changedKept') : left ? t('lookAgain') : ''].filter(Boolean).join(' ');
  };

  /** The clashes said above Save now, and their words: how a refresh tells them from another error. */
  const said = useRef<{ all: readonly Clash[]; words: string | null; axesWere: ProductSizes['axes'] }>({ all: [], words: null, axesWere: [] });
  const sayClashes = (all: readonly Clash[], words: string | null, axesWere: ProductSizes['axes'] = baseline.axes) => {
    said.current = { all, words, axesWere };
    setError(words);
  };

  /** The page was read again: what is there now goes under what is typed, as after a refused save. */
  const missed = useFreshSizes(sizes, busy, (now) => {
    setOwnStock(counted ? (now.product.stock ?? 0) : 0);
    if (JSON.stringify([now.axes, now.variants]) === JSON.stringify([baseline.axes, baseline.sizes])) return;
    const mine = counted ? state : withoutFilled(state, baseline);
    const next = putOnTop(mine, baseline, now);
    const left = isDirty(next.state, next.baseline);
    // Nothing typed here, so nothing of theirs is gone over.
    if (!left && !isDirty(mine, baseline)) next.clashes = [];
    setState(counted ? next.state : fillUncounted(next.state, next.baseline));
    setBaseline(next.baseline);
    setClashes(left ? withEarlier(clashes, next) : next.clashes);
    // What is said above Save and not answered yet is still said, until it is over; another error there is not touched.
    const saying = error !== null && error === said.current.words;
    if (!saying && next.clashes.length === 0) return;
    const all = saying && left ? withEarlier(said.current.all, next) : next.clashes;
    const axesWere = saying && left ? said.current.axesWere : baseline.axes;
    if (all.length > 0) sayClashes(all, clashWords(all, left, now.axes, axesWere), axesWere);
    // "What you typed is kept", with no size named, is so while there is something to save.
    else if (!left || said.current.all.length > 0) sayClashes([], null);
  }, notRead);

  const save = async () => {
    if (busy || !dirty || badCount) return;
    // QA, 29 Dec 2026 — "UK 10" still in the "Add to Size" box: "All changes saved" was said, and it was not one of them.
    if (draft !== '') return refuse(t('notAdded', { name: draft }));
    const bad = problems(state);
    if (bad[0]) {
      refuse(t(bad[0].issue === 'cost' ? 'badCost' : 'badPrice', { name: bad[0].label }), bad.map((b) => b.key));
      return;
    }
    if (rows.length === 0) return refuse(t('needValues'));
    if (!anyStocked(state, baseline)) return refuse(t('needOneCount'));
    setBusy(true);
    setError(null);
    try {
      const saved = await api.saveSizeGrid(sizes.product.id, toRequest(state, baseline));
      const next = initialState(saved);
      setState(counted ? next.state : fillUncounted(next.state, next.baseline));
      setBaseline(next.baseline);
      setClashes([]);
      setOwnStock(0);
      setJustSaved(true);
      setNote(null);
      // QA, 29 Dec 2026 — browser Back, then Forward, showed the page the router had kept: 9, after 12 was saved.
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && (err.field === 'version' || err.field === 'counts')) {
        // Someone else changed the sizes: nothing was saved. Show what is there now under what was typed here, and say what changed.
        const current = (err.body as { current?: ProductSizes } | undefined)?.current;
        if (current) {
          const next = putOnTop(state, baseline, current);
          setState(counted ? next.state : fillUncounted(next.state, next.baseline));
          setBaseline(next.baseline);
          setClashes(next.clashes);
          router.refresh();
          // Saved is said only when all that was asked for is there: this very save had gone through and only its answer was lost, or
          // the other person did the same. A change that could not be kept is said, with nothing left to save too.
          const left = isDirty(next.state, next.baseline);
          if (left || next.clashes.length > 0) sayClashes(next.clashes, clashWords(next.clashes, left, current.axes));
          else setJustSaved(true);
        } else {
          // No copy of what is there now to show: reload, so the next save is made from the sizes as they are.
          window.location.reload();
        }
      } else if (err instanceof ApiError && err.status === 409 && err.field === 'stock') {
        // Stock came onto the product itself while the sizes were typed: they stay, with how to clear it.
        const held = (err.body as { stock?: number } | undefined)?.stock;
        if (held) {
          setOwnStock(held);
          setStockRefusals((n) => n + 1);
        } else setError(err.message);
      } else if (err instanceof ApiError && (err.status < 500 || err.code === NOT_RENEWED)) {
        const holder = codeHolder(err);
        const cell = (err.body as { cell?: string } | undefined)?.cell;
        setError(holder ? t('codeTaken', { name: cell ?? '', holder: holder.name }) : cell ? `${cell}: ${err.message}` : err.message);
      } else {
        setError(t('saveFailed'));
      }
    } finally {
      setBusy(false);
    }
  };

  const renderValueChips = (i: 0 | 1, values: readonly string[]) => {
    if (values.length === 0) return null;
    return (
      <div className="szg-chips-list">
        {values.map((v) => {
          const isLocked = locked[i].has(norm(v));
          const sw = i === 1 ? swatchKey(v) : undefined;
          return (
            <span key={norm(v)} className="szg-val-chip">
              {sw ? <span className="szg-swatch" data-colour={sw} aria-hidden="true" /> : null}
              <span className="szg-val-chip-text">{v}</span>
              {!isLocked && writable ? (
                <button
                  type="button"
                  className="szg-val-chip-del"
                  aria-label={t('removeValue', { name: v })}
                  onClick={() => removeValue(i, v)}
                >
                  <IconClose aria-hidden="true" />
                </button>
              ) : null}
            </span>
          );
        })}
      </div>
    );
  };

  const renderColourPresets = () => (
    <div className="szg-presets">
      <span className="szg-presets-label">{t('quickColoursLabel')}</span>
      <div className="szg-presets-row">
        {COLOUR_PRESETS.map((c) => {
          const added = haveColours.has(norm(c));
          const sw = swatchKey(c);
          return (
            <button
              key={c}
              type="button"
              className={`szg-preset-chip ${added ? 'is-added' : ''}`}
              disabled={!writable || added}
              onClick={() => applyPasted(1, c)}
            >
              {sw ? <span className="szg-swatch" data-colour={sw} aria-hidden="true" /> : null}
              <span>{c}</span>
            </button>
          );
        })}
      </div>
    </div>
  );

  const optionCard = (i: 0 | 1) => {
    const axis = state.axes[i];
    if (!axis) return null;
    const id = `szg-add-${i}`;
    return (
      <section className="szg-card" aria-labelledby={`szg-opt-${i}`}>
        <div className="szg-card-top">
          <div className="szg-name-row">
            <label id={`szg-opt-${i}`} className="szg-label" htmlFor={`szg-name-${i}`}>
              {t('optionNameLabel')}
            </label>
            <input
              id={`szg-name-${i}`}
              type="text"
              value={axis.name}
              maxLength={30}
              placeholder={t(i === 0 ? 'optionNamePlaceholder' : 'secondNamePlaceholder')}
              disabled={!writable}
              onChange={(e) => setAxis(i, { name: e.target.value })}
            />
          </div>
          {i === 1 ? (
            secondLocked ? (
              <p className="szg-hint">{t('removeSecondLocked')}</p>
            ) : (
              <button type="button" className="btn btn-ghost szg-remove-option" disabled={!writable} onClick={removeSecond}>
                {t('removeSecond')}
              </button>
            )
          ) : null}
        </div>

        {renderValueChips(i, axis.values)}

        <label className="szg-label" htmlFor={id}>
          {t('addValuesLabel', { name: shownName(i) })}
        </label>
        <div className="szg-add">
          <input
            id={id}
            type="text"
            value={drafts[i]}
            inputMode="text"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder={i === 0 ? t(counted ? 'addValuesPlaceholder' : 'addPortionsPlaceholder') : t('addColoursPlaceholder')}
            autoFocus={autoFocusField(i === 0 && sizes.variants.length === 0 && rows.length === 0)}
            disabled={!writable}
            onChange={(e) => setDrafts((d) => (i === 0 ? [e.target.value, d[1]] : [d[0], e.target.value]))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                add(i);
              }
            }}
          />
          <button type="button" className="btn szg-add-btn" disabled={!writable || drafts[i].trim() === ''} onClick={() => add(i)}>
            <IconPlus aria-hidden="true" />
            {t('addValuesButton')}
          </button>
        </div>

        {i === 0 ? (
          <div className="szg-presets">
            <span className="szg-presets-label">{t('quickSizesLabel')}</span>
            <div className="szg-presets-row">
              {(counted ? SIZE_PRESET_GROUPS : PORTION_PRESET_GROUPS).map((g) => {
                const allPresent = g.values.every((v) => haveSizes.has(norm(v)));
                const label =
                  g.id === 'alpha'
                    ? t('presetAlpha')
                    : g.id === 'waist'
                      ? t('presetWaist')
                      : g.id === 'free'
                        ? t('presetFree')
                        : g.id === 'shoe'
                          ? t('presetShoe')
                          : g.id === 'shoeUs'
                            ? t('presetShoeUs')
                            : g.id === 'shoeEu'
                              ? t('presetShoeEu')
                          : g.id === 'ball'
                            ? t('presetBall')
                            : g.id === 'halfFull'
                              ? t('presetHalfFull')
                              : t('presetCups');
                return (
                  <button
                    key={g.id}
                    type="button"
                    className={`szg-preset-chip ${allPresent ? 'is-added' : ''}`}
                    disabled={!writable || allPresent}
                    onClick={() => applyPasted(0, g.values.join(', '))}
                  >
                    <IconPlus aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          renderColourPresets()
        )}
      </section>
    );
  };

  const moveIcons = (i: 0 | 1, at: number, value: string, vertical: boolean) => {
    const values = state.axes[i]!.values;
    const [back, forth] = vertical ? ([IconArrowUp, IconArrowDown] as const) : ([IconArrowLeft, IconArrowRight] as const);
    const Back = back;
    const Forth = forth;
    const go = (by: -1 | 1) => setAxis(i, { values: moveValue(values, at, by) });
    return (
      <span className="szg-arrange">
        <button type="button" className="szg-icon" disabled={at === 0} aria-label={t(vertical ? 'moveUp' : 'moveLeft', { name: value })} onClick={() => go(-1)}>
          <Back aria-hidden="true" />
        </button>
        <button type="button" className="szg-icon" disabled={at === values.length - 1} aria-label={t(vertical ? 'moveDown' : 'moveRight', { name: value })} onClick={() => go(1)}>
          <Forth aria-hidden="true" />
        </button>
        {locked[i].has(norm(value)) ? null : (
          <button type="button" className="szg-icon" aria-label={t('removeValue', { name: value })} onClick={() => removeValue(i, value)}>
            <IconClose aria-hidden="true" />
          </button>
        )}
      </span>
    );
  };

  const blocked = ownStock !== 0 && rows.length === 0;
  const ownStockNote =
    ownStock !== 0 ? (
      <section className="szg-card szg-own-stock" aria-labelledby="szg-own-stock">
        <h2 id="szg-own-stock" className="szg-title">
          {t('ownStockTitle', { count: ownStock })}
        </h2>
        <p className="szg-own-stock-text">{t('ownStockWhy')}</p>
        {writable ? (
          <>
            <p className="szg-own-stock-text">{t('ownStockHow')}</p>
            {blocked ? null : (
              <p id="szg-own-stock-lost" className="szg-own-stock-text is-warn">
                {t('ownStockLost')}
              </p>
            )}
            <AppLink className="btn szg-own-stock-open" href="/products" aria-describedby={blocked ? undefined : 'szg-own-stock-lost'} onClick={() => rememberSheet(sizes.product.id)}>
              {t('ownStockOpen')}
            </AppLink>
          </>
        ) : null}
      </section>
    ) : null;

  const summary = (
    <div className="szg-summary-bar">
      <div className="szg-summary-main">
        <span className="szg-summary-product">{sizes.product.name}</span>
        {counted ? <span className="szg-summary-price">{t('basePriceLabel', { price: formatMoney(sizes.product.priceMinor) })}</span> : null}
        {seesCost ? (
          <span className="szg-summary-price">{sizes.product.costMinor ? t('baseCostLabel', { cost: formatMoney(sizes.product.costMinor) }) : t('baseCostNone')}</span>
        ) : null}
      </div>
      <div className="szg-summary-pills">
        {blocked ? null : <span className="szg-summary-pill">{t('summarySizes', { count: rows.length })}</span>}
        {colourValues.length > 0 ? (
          <span className="szg-summary-pill">{t('summaryColours', { count: colourValues.length })}</span>
        ) : null}
        {counted ? <span className="szg-summary-pill is-stock">{t('summaryUnits', { count: blocked ? ownStock : grandTotal })}</span> : null}
      </div>
    </div>
  );
  if (blocked) {
    return (
      <div className="szg-page">
        {summary}
        {ownStockNote}
      </div>
    );
  }

  return (
    <div className="szg-page">
      <LeaveAsk when={typed} />
      {summary}

      <div className="szg-options-grid">
        {optionCard(0)}
        {state.axes.length > 1 ? (
          optionCard(1)
        ) : !counted ? null : (
          <section className="szg-card szg-colours-invite" aria-labelledby="szg-colours-heading">
            <div className="szg-card-top">
              <div className="szg-colours-title-wrap">
                <h2 id="szg-colours-heading" className="szg-title">
                  {t('coloursTitle')}
                </h2>
                <span className="szg-optional-badge">{t('coloursOptionalBadge')}</span>
              </div>
              <button type="button" className="btn btn-ghost szg-add-option" disabled={!writable} onClick={addSecond}>
                <IconPlus aria-hidden="true" />
                {t('addSecond')}
              </button>
            </div>
            <p className="szg-hint">{t('coloursIntro')}</p>
            {/*
              Owner's review, 26 Dec 2026 — one tap on a colour chip here turned every count into the first colour's, on the page
              an owner opens to count. The chips come with the Colour option itself, after "Add another option, like Colour".
            */}
            {baseline.sizes.length > 0 ? <p className="szg-hint">{t('coloursUpgradeHint')}</p> : null}
          </section>
        )}
      </div>

      {note ? (
        <p className="szg-note" role="status">
          {note}
        </p>
      ) : null}

      <section className="szg-card szg-grid-card" aria-labelledby="szg-grid-title">
        <div className="szg-grid-head">
          <div>
            <h2 id="szg-grid-title" className="szg-title">
              {t(counted ? 'gridTitle' : 'pricesTitle')}
            </h2>
            {rows.length > 0 ? <p className="szg-hint">{t(counted ? 'gridHint' : 'pricesHint')}</p> : null}
          </div>
          {rows.length > 0 ? (
            <button type="button" className="btn btn-ghost szg-arrange-toggle" aria-pressed={arrange} onClick={() => setArrange((a) => !a)}>
              {arrange ? t('arrangeDone') : t('arrange')}
            </button>
          ) : null}
        </div>
        {rows.length === 0 ? (
          <p className="szg-empty">{t(counted ? 'noValues' : 'noPortions')}</p>
        ) : (
          <div className="szg-scroll" role="region" aria-label={t(counted ? 'gridTitle' : 'pricesTitle')} tabIndex={0}>
            <table className={`szg-table ${counted ? '' : 'is-prices-only'}`}>
              <thead>
                <tr>
                  <th scope="col" className="szg-corner">
                    {shownName(0)}
                  </th>
                  {(counted ? columns : []).map((col, at) => {
                    const sw = col !== null ? swatchKey(col) : undefined;
                    return (
                      <th key={col ?? 'count'} scope="col">
                        <span className="szg-colhead">
                          {sw ? <span className="szg-swatch" data-colour={sw} aria-hidden="true" /> : null}
                          <span>{col ?? t('countHead')}</span>
                        </span>
                        {arrange && col !== null ? moveIcons(1, at, col, false) : null}
                      </th>
                    );
                  })}
                  {/*
                    QA 2026-11-30 (D1) — the price and what it was bought for share ONE column: side by side on a laptop,
                    one above the other on a phone, so at 344px the cost box is on the screen instead of 431px to the right.
                  */}
                  {/* Owner, 26 Dec 2026 — "two boxes on every size, Same price / Same cost: confusing". A shop's sizes
                      sell at one price, and a delivery sets what each size cost: price by size lives on the product's
                      Pricing & stock now. A kitchen's portions keep the column: Half and Full exist to be priced. */}
                  {counted && columns.length > 1 ? (
                    <th scope="col" className="szg-total-col">
                      {t('totalRow')}
                    </th>
                  ) : null}
                  {!counted ? (
                    <th scope="col" className="szg-price-col szg-money-col">
                      <span className="szg-money">
                        <span className="szg-money-head">{t('priceHead')}</span>
                      </span>
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, at) => (
                  <tr key={row}>
                    <th scope="row" className="szg-rowhead">
                      <span className="szg-rowname">{row}</span>
                      {arrange ? moveIcons(0, at, row, true) : null}
                    </th>
                    {(counted ? columns : []).map((col) => {
                      const key = cellKey(row, col);
                      const val = state.counts[key] ?? '';
                      const problem = countProblem(val);
                      const errId = `szg-count-err-${at}-${columns.indexOf(col)}`;
                      const offSize = off.get(key);
                      const offId = `szg-off-${at}-${columns.indexOf(col)}`;
                      // Gone once the box says the same as the shelf.
                      const clash = clashes.find((c) => c.key === key && c.kind !== 'stays' && c.kind !== 'gone' && (c.kind === 'count' ? val.trim() === '' || readNewCount(val) !== c.count : val.trim() !== ''));
                      const clashId = `szg-now-${at}-${columns.indexOf(col)}`;
                      const said = [problem !== null ? errId : '', clash ? clashId : '', offSize ? offId : ''].filter(Boolean).join(' ');
                      return (
                        <td key={key}>
                          <input
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            className={`szg-input ${offSize ? 'is-off' : ''} ${(readNewCount(val) ?? 0) > 0 ? 'is-stocked' : ''}`}
                            value={val}
                            placeholder="—"
                            aria-label={t('countOf', { name: cellLabel(row, col) })}
                            aria-invalid={problem !== null || undefined}
                            aria-describedby={said || undefined}
                            disabled={!writable}
                            onChange={(e) => setCount(key, e.target.value)}
                          />
                          {problem !== null ? (
                            <span id={errId} className="field-error szg-count-error" role="alert">
                              {countWords(problem)}
                            </span>
                          ) : null}
                          {clash ? (
                            <span id={clashId} className="szg-cell-note is-changed">
                              {clash.kind === 'count' ? t('boxNow', { count: clash.count }) : t('boxOffNow')}
                            </span>
                          ) : null}
                          {offSize ? (
                            <>
                              <span id={offId} className="szg-cell-note">
                                {t('offWords', { count: offSize.stock })}
                              </span>
                              {writable ? (
                                <button type="button" className="btn btn-ghost szg-sell-again" aria-label={t('sellAgainOf', { name: cellLabel(row, col) })} onClick={() => setCount(key, String(offSize.stock))}>
                                  {t('sellAgain')}
                                </button>
                              ) : null}
                            </>
                          ) : null}
                        </td>
                      );
                    })}
                    {counted && columns.length > 1 ? (
                      <td className="szg-total-col szg-foot-val">{columns.reduce((sum, col) => sum + (readNewCount(state.counts[cellKey(row, col)] ?? '') ?? 0), 0)}</td>
                    ) : null}
                    {!counted ? (
                      <td className="szg-price-col szg-money-col">
                        <span className="szg-money">
                        <input
                          type="text"
                          inputMode="decimal"
                          className="szg-input szg-price"
                          value={state.prices[rowKey(row)] ?? ''}
                          placeholder={state.priceEdited[rowKey(row)] || state.prices[rowKey(row)] ? undefined : mixedOrSame(baseline, row, t('priceMixed'), t('pricePlaceholderDish'))}
                          aria-label={t('priceLabel', { name: row })}
                          aria-invalid={marked.has(rowKey(row)) || undefined}
                          disabled={!writable}
                          onChange={(e) => setPrice(rowKey(row), e.target.value)}
                        />
                        </span>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
              {counted ? (
              <tfoot>
                <tr className="szg-foot-row">
                  <th scope="row" className="szg-rowhead szg-foot-label">
                    {t('totalRow')}
                  </th>
                  {colTotals.map((sum, idx) => (
                    <td key={columns[idx] ?? 'count'} className="szg-foot-val">
                      {sum}
                    </td>
                  ))}
                  {columns.length > 1 ? <td className="szg-total-col szg-foot-val">{grandTotal}</td> : null}
                </tr>
              </tfoot>
              ) : null}
            </table>
          </div>
        )}
      </section>

      {retiring.length > 0 ? (
        <p className="szg-note szg-note-warn" role="status">
          {t('retiring', { count: retiring.length })}
          {counted && retiringStock > 0 ? ` ${t('retiringStock', { count: retiringStock, sizes: retiring.filter((r) => r.stock > 0).length })}` : ''}
        </p>
      ) : null}
      {ownStockNote ? (
        <div ref={ownStockRef} role="alert">
          {ownStockNote}
        </div>
      ) : null}
      {missed ? (
        <p className="szg-note szg-note-warn" role="status">
          {t('notRead')}
        </p>
      ) : null}
      {error ? (
        <p ref={errorRef} className="szg-error" role="alert">
          {error}
        </p>
      ) : null}

      {writable ? (
        <div className="settings-savebar settings-savebar-pinned szg-savebar">
          <span className="szg-savebar-meta">
            {badCount
              ? tp('form.countFieldWhy', { field: badCount.label, why: countWords(countProblem(state.counts[badCount.key] ?? '') ?? 'notWhole') })
              : dirty
                ? t('unsavedChanges')
                : draft !== ''
                  ? t('notAdded', { name: draft })
                : justSaved
                  ? t('allSaved')
                  : counted
                    ? `${t('summarySizes', { count: rows.length })} · ${t('summaryUnits', { count: grandTotal })}`
                    : t('summarySizes', { count: rows.length })}
          </span>
          <button type="button" className={`btn szg-save ${justSaved && !dirty ? 'is-saved' : ''}`} disabled={busy || !dirty || badCount !== undefined} aria-live="polite" onClick={() => void save()}>
            {busy ? (
              t('saving')
            ) : justSaved && !dirty ? (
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

/** A row whose sizes carry different prices says so; one with none says the product's price is used. */
function mixedOrSame(baseline: Baseline, row: string, mixed: string, same: string): string {
  const prices = new Set(baseline.sizes.filter((s) => rowKey(s.option1) === rowKey(row)).map((s) => s.priceMinor ?? ''));
  return prices.size > 1 ? mixed : same;
}
