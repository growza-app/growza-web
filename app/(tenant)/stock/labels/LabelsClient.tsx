'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { takeImportedIds } from '../../lib/labels-handoff';
import { api, ApiError } from '../../lib/api';
import type { Product } from '../../lib/api-types';
import { formatMoney } from '../../lib/format';
import { asEan13, ean13Bars, isGuardModule } from '../../lib/ean13';
import { useBranch } from '../../components/BranchProvider';
import { useSession } from '../../components/SessionProvider';
import { SearchClear } from '../../components/SearchClear';
import { IconArrowLeft, IconMinus, IconPlus } from '../../components/icons';

/**
 * Owner, 2026-11-29 — "I want to generate the barcode for the product which I am going to upload". Make a code for every
 * product and size that has none (the API's own sequence, EAN-13 with the in-store prefix 29), then print labels: the
 * name, the size, the price and the barcode, as many as there are on the shelf, on A4 sheets or a label printer's roll.
 * Printing is the browser's own print; the sheet is drawn in millimetres so it lands on the labels.
 *
 * Owner, 2026-12-01 — two steps, the way a shop works: first WHICH products and how many (a − / + on each row, a bar
 * pinned at the foot that never scrolls away), then the paper and the price with a picture of the label. A product
 * with no barcode is no longer a separate job: Print makes its code first, saves it, then prints ("auto-make is
 * fine"). The screen opens on the products that have no code yet, at one label each — the usual visit is "new stock
 * came in, label it" — and step 2 says how many sheets that is before anything prints.
 */

/*
 * Owner, 2026-12-01 — `a4_cut` is plain A4 paper or an uncut sticker sheet, cut with scissors: dashed lines run down the
 * middle of a 2 mm gap between labels, so a crooked cut misses the barcode. The pre-cut sheets get no lines — printed
 * beside a sticker's real edge they would only look wrong. 3 × 8 labels of 64 × 33 mm, 9.5 mm clear top and bottom.
 */
export const PRESETS = {
  a4_65: { page: 'A4', cols: 5, w: 38.1, h: 21.2, top: 10.7, left: 4.7, gap: 2.5, rowGap: 0, cut: false },
  a4_24: { page: 'A4', cols: 3, w: 64, h: 33.9, top: 13.1, left: 7.2, gap: 2.5, rowGap: 0, cut: false },
  a4_cut: { page: 'A4', cols: 3, w: 64, h: 33, top: 9.5, left: 7, gap: 2, rowGap: 2, cut: true },
  roll_50x25: { page: '50mm 25mm', cols: 1, w: 50, h: 25, top: 0, left: 0, gap: 0, rowGap: 0, cut: false },
  roll_38x25: { page: '38mm 25mm', cols: 1, w: 38, h: 25, top: 0, left: 0, gap: 0, rowGap: 0, cut: false },
} as const;
export type Preset = keyof typeof PRESETS;
/** Labels on one sheet of the paper: an A4 sheet's rows × columns, a roll one at a time. */
export const PER_SHEET: Record<Preset, number> = { a4_65: 65, a4_24: 24, a4_cut: 24, roll_50x25: 1, roll_38x25: 1 };

/** One thing a label is printed for: a product with no sizes, or one size. */
export interface LabelItem {
  key: string;
  productId: string;
  name: string;
  size: string | null;
  priceMinor: number;
  code: string | null;
  stock: number;
}

export function labelItems(products: readonly Product[]): LabelItem[] {
  const out: LabelItem[] = [];
  for (const p of [...products].sort((a, b) => a.name.localeCompare(b.name))) {
    if (!p.active) continue;
    if (p.sizes && p.sizes.length > 0) {
      for (const s of p.sizes) {
        out.push({
          key: `${p.id}|${s.id}`,
          productId: p.id,
          name: p.name,
          size: s.option2 ? `${s.option1} / ${s.option2}` : s.option1,
          priceMinor: Number(s.priceMinor ?? p.priceMinor),
          code: s.barcode,
          stock: s.stock,
        });
      }
    } else if ((p.variantCount ?? 0) === 0) {
      out.push({ key: p.id, productId: p.id, name: p.name, size: null, priceMinor: Number(p.priceMinor), code: p.barcode, stock: p.stock });
    }
  }
  return out;
}

/**
 * An EAN-13: the bars from `ean13Bars` as an SVG stretched to the space the label leaves, and the digits under them as
 * text in the usual 1 · 6 · 6 groups. Owner, 2026-12-01 — the digits were inside the stretched SVG, so they came out
 * tiny and pulled wide; as text they keep their shape, and a grid in module widths puts each group under its half.
 */
export function Barcode({ code }: { code: string }) {
  const c = asEan13(code)!;
  const q = 9;
  return (
    <span className="lbl-code">
      <svg className="lbl-bars" viewBox={`0 0 ${95 + 2 * q} 50`} preserveAspectRatio="none" role="img" aria-label={c}>
        <rect x="0" y="0" width={95 + 2 * q} height="50" fill="#fff" />
        {ean13Bars(c).map(([x, w]) => (
          <rect key={x} x={q + x} y="0" width={w} height={isGuardModule(x) ? 50 : 45} fill="#000" />
        ))}
      </svg>
      <span className="lbl-digits" aria-hidden="true">
        <span className="lbl-d0">{c[0]}</span>
        <span className="lbl-d1">{c.slice(1, 7)}</span>
        <span className="lbl-d2">{c.slice(7)}</span>
      </span>
    </span>
  );
}

/** A label's words: the name, its size in bold (staff pick a shoe or a jersey by its size), and the price beside them. */
function LabelTop({ item, price }: { item: LabelItem; price: string | null }) {
  return (
    <span className="lbl-l-top">
      <span className="lbl-l-name">
        {item.name}
        {item.size ? <b className="lbl-l-size"> {item.size}</b> : null}
      </span>
      {price ? <span className="lbl-l-price">{price}</span> : null}
    </span>
  );
}


/** A label can be printed when it has a drawable EAN-13, or no code yet (Print makes one). A code that is not an EAN-13 cannot. */
export const printableItem = (i: LabelItem): boolean => !i.code || asEan13(i.code) !== null;

/** How many to type into a count box: whole numbers 0–500, anything else is 0. The box shows "1", never "01". */
export const clampCount = (raw: string): number => Math.max(0, Math.min(500, Math.trunc(Number(raw.replace(/\D/g, '')) || 0)));

/** The products to make codes for before printing: those chosen with no code. Every product at once when that is all of them. */
export function toMake(chosen: readonly LabelItem[], all: readonly LabelItem[]): { all: boolean; productIds: string[] } {
  const ids = [...new Set(chosen.filter((i) => !i.code).map((i) => i.productId))];
  const every = new Set(all.filter((i) => !i.code).map((i) => i.productId));
  return { all: ids.length > 0 && ids.length === every.size, productIds: ids };
}

type Filter = 'missing' | 'chosen' | 'all';

export function LabelsClient() {
  const t = useTranslations('products.labels');
  const locale = useLocale();
  const session = useSession();
  const branchContext = useBranch();
  /*
   * Opened from a branch's Stock (`?location=`): that branch becomes the header's choice, so the header and the labels
   * agree, and picking another branch in the header changes the labels (QA 2026-11-30, F1 — the page kept printing
   * the Stock branch's labels under a header that said another). Until the header has taken it, the link's branch is
   * used; a person who may not choose keeps their own branch, and the server refuses a branch they do not have.
   */
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const fromStock = params.get('location');
  const [adopting, setAdopting] = useState(Boolean(fromStock) && branchContext.multi);
  useEffect(() => {
    if (!adopting || !fromStock) return;
    if (branchContext.choice === fromStock) {
      setAdopting(false);
      const rest = new URLSearchParams(params.toString());
      rest.delete('location');
      router.replace(rest.size > 0 ? `${pathname}?${rest.toString()}` : pathname, { scroll: false });
      return;
    }
    branchContext.setBranch(fromStock);
  }, [adopting, fromStock, branchContext, params, pathname, router]);
  const branch = adopting ? fromStock : branchContext.multi ? branchContext.choice : (session?.branches?.[0]?.id ?? null);
  const [products, setProducts] = useState<Product[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [step, setStep] = useState<'pick' | 'print'>('pick');
  const [preset, setPreset] = useState<Preset>('a4_65');
  const [showPrice, setShowPrice] = useState(true);
  // Owner, 2026-12-01 — a half-used A4 sheet: the first stickers are already gone, so printing starts further on.
  const [startAt, setStartAt] = useState(1);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // Set when the codes were just made: the print waits for the shelf to be read again, so the labels carry them.
  const [printWhenLoaded, setPrintWhenLoaded] = useState(false);

  const load = useCallback(async () => {
    if (!branch) return;
    setFailed(false);
    try {
      setProducts(await api.products(branch));
    } catch {
      setFailed(true);
    }
  }, [branch]);
  useEffect(() => {
    void load();
  }, [load]);

  const items = useMemo(() => (products ? labelItems(products) : []), [products]);
  const missing = items.filter((i) => !i.code).length;
  /*
   * Once, when the shelf first loads. Stock redesign 2026-11-30 — Print label on a product's row opens here with
   * `?product=`: that product (each of its sizes) at one label each. Otherwise the products with no code yet, at one
   * each, and the list shows them (owner, 2026-12-01). With none missing, the screen opens on All, at none.
   */
  const only = params.get('product');
  // Jira GRW-770 — from an import's Done screen ("Make barcodes, then print labels"): the products that file made, handed
  // over in this tab's sessionStorage (a few thousand ids do not fit in an address).
  const fromImport = params.get('from') === 'import';
  const preset_ = useRef(false);
  useEffect(() => {
    if (preset_.current || !products) return;
    preset_.current = true;
    if (fromImport) {
      // Jira GRW-770 — the labels the import's barcodes were just made for: each by its own key (a product, or one of
      // its sizes), one each, and the list shows just those.
      const keys = new Set(takeImportedIds());
      const mine = items.filter((i) => keys.has(i.key));
      setCounts(Object.fromEntries(mine.filter(printableItem).map((i) => [i.key, 1])));
      if (mine.length > 0) setFilter('chosen');
      return;
    }
    if (only) {
      const mine = items.filter((i) => i.key === only || i.key.startsWith(`${only}|`));
      if (mine.length === 0) return;
      setQ(mine[0]!.name);
      setCounts(Object.fromEntries(mine.filter(printableItem).map((i) => [i.key, 1])));
      return;
    }
    const none = items.filter((i) => !i.code);
    if (none.length > 0) {
      setFilter('missing');
      setCounts(Object.fromEntries(none.map((i) => [i.key, 1])));
    }
  }, [only, fromImport, products, items]);

  const countOf = (i: LabelItem) => (printableItem(i) ? (counts[i.key] ?? 0) : 0);
  const chosen = items.filter((i) => countOf(i) > 0);
  const byFilter = filter === 'missing' ? items.filter((i) => !i.code) : filter === 'chosen' ? chosen : items;
  const term = q.trim().toLowerCase();
  const shown = term ? byFilter.filter((i) => `${i.name} ${i.size ?? ''} ${i.code ?? ''}`.toLowerCase().includes(term)) : byFilter;
  const total = chosen.reduce((n, i) => n + countOf(i), 0);
  const products_ = new Set(chosen.map((i) => i.productId)).size;
  const needCodes = chosen.filter((i) => !i.code).length;
  const money = (m: number) => formatMoney(m, 'INR', locale);
  const setCount = (key: string, n: number) => setCounts((c) => ({ ...c, [key]: Math.max(0, Math.min(500, n)) }));
  const fill = (how: 'one' | 'stock') =>
    setCounts((c) => {
      const next = { ...c };
      for (const i of shown) if (printableItem(i)) next[i.key] = how === 'one' ? 1 : Math.max(0, Math.min(500, i.stock));
      return next;
    });

  const choosePaper = (k: Preset) => {
    setPreset(k);
    setStartAt((n) => Math.min(n, PER_SHEET[k]));
  };

  // A step opens at its top: Next tapped at the foot of a long list must not land halfway down the paper choices.
  const go = (to: 'pick' | 'print') => {
    setStep(to);
    window.scrollTo({ top: 0 });
  };

  // The codes were made and the shelf read again: now the sheet carries them, so print.
  useEffect(() => {
    if (!printWhenLoaded) return;
    setPrintWhenLoaded(false);
    window.print();
  }, [printWhenLoaded, products]);

  const print = async () => {
    if (!branch || working || total === 0) return;
    if (needCodes === 0) {
      window.print();
      return;
    }
    setWorking(true);
    setNotice(null);
    try {
      const plan = toMake(chosen, items);
      let made = 0;
      if (plan.all) {
        const res = await api.makeBarcodes(branch);
        made = res.products + res.sizes;
      } else {
        // One request a product, in turn: the server makes a business's codes under one lock, so these never collide.
        for (const id of plan.productIds) {
          const res = await api.makeBarcodes(branch, id);
          made += res.products + res.sizes;
        }
      }
      setNotice(t('made', { n: made }));
      await load();
      setPrintWhenLoaded(true);
    } catch (err) {
      setNotice(err instanceof ApiError && err.status < 500 ? err.message : t('failed'));
    } finally {
      setWorking(false);
    }
  };

  if (!branch) return <p className="srp-hint">{t('chooseBranch')}</p>;
  if (failed)
    return (
      <div className="ord-state" role="alert">
        <p>{t('failed')}</p>
        <button type="button" className="btn" onClick={() => void load()}>
          {t('retry')}
        </button>
      </div>
    );
  if (!products) return <div className="cr-card cr-skeleton" aria-busy="true" />;
  if (items.length === 0) return <p className="srp-hint">{t('empty')}</p>;

  const p = PRESETS[preset];
  const perSheet = PER_SHEET[preset];
  const skip = perSheet > 1 ? Math.min(startAt, perSheet) - 1 : 0;
  const sheets = Math.ceil((skip + total) / perSheet);
  const sample = chosen[0] ?? null;
  const printSheet: LabelItem[] = chosen.filter((i) => asEan13(i.code)).flatMap((i) => Array.from({ length: Math.min(countOf(i), 500) }, () => i));
  const chips: Array<{ key: Filter; n: number }> = [
    ...(missing > 0 ? [{ key: 'missing' as const, n: missing }] : []),
    { key: 'chosen', n: chosen.length },
    { key: 'all', n: items.length },
  ];

  return (
    <div className="lbl">
      {step === 'pick' ? (
        <>
          <label className="search-wrap lbl-search">
            <input type="search" className="search-input search-input-bare" placeholder={t('search')} aria-label={t('search')} value={q} onChange={(e) => setQ(e.target.value)} />
            <SearchClear value={q} onClear={() => setQ('')} />
          </label>
          <div className="prd-chips" role="group" aria-label={t('show')}>
            {chips.map((c) => (
              <button key={c.key} type="button" className={`prd-chip ${filter === c.key ? 'prd-chip-on' : ''}`} aria-pressed={filter === c.key} onClick={() => setFilter(c.key)}>
                {t(`filters.${c.key}`)} <span className="prd-chip-n">{c.n}</span>
              </button>
            ))}
          </div>
          <div className="lbl-fills">
            <button type="button" className="btn btn-ghost" disabled={shown.length === 0} onClick={() => fill('one')}>
              {t('fillOne')}
            </button>
            <button type="button" className="btn btn-ghost" disabled={shown.length === 0} onClick={() => fill('stock')}>
              {t('fillStock')}
            </button>
          </div>
          {shown.length === 0 ? (
            <p className="srp-hint">{filter === 'chosen' && !term ? t('noneChosen') : t('noMatch')}</p>
          ) : (
            <ul className="lbl-list" aria-label={t('listLabel')}>
              <li className="lbl-head" aria-hidden="true">
                <span>{t('colProduct')}</span>
                <span>{t('howMany')}</span>
              </li>
              {shown.map((i) => {
                const ok = printableItem(i);
                const n = countOf(i);
                const label = i.size ? `${i.name} · ${i.size}` : i.name;
                return (
                  <li key={i.key} className={`lbl-row ${n > 0 ? 'is-on' : ''}`}>
                    <div className="lbl-main">
                      <span className="lbl-name">
                        {i.name}
                        {i.size ? <span className="lbl-size"> · {i.size}</span> : null}
                      </span>
                      <span className="lbl-meta">
                        {money(i.priceMinor)} · <span className={i.code && ok ? 'mono' : 'lbl-warn'}>{i.code ? (ok ? i.code : t('cannotDraw')) : t('noCode')}</span>
                      </span>
                    </div>
                    {ok ? (
                      <div className="lbl-step" role="group" aria-label={t('countOf', { name: label })}>
                        <button type="button" className="lbl-step-btn" aria-label={t('less', { name: label })} disabled={n === 0} onClick={() => setCount(i.key, n - 1)}>
                          <IconMinus />
                        </button>
                        <input
                          className="lbl-step-n"
                          type="text"
                          inputMode="numeric"
                          pattern="[0-9]*"
                          aria-label={t('countOf', { name: label })}
                          value={String(n)}
                          onFocus={(e) => e.target.select()}
                          onChange={(e) => setCount(i.key, clampCount(e.target.value))}
                        />
                        <button type="button" className="lbl-step-btn" aria-label={t('more', { name: label })} disabled={n >= 500} onClick={() => setCount(i.key, n + 1)}>
                          <IconPlus />
                        </button>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
          <div className="ro-bar lbl-bar">
            <div className="lbl-bar-sum">
              <span className="lbl-bar-n">{t('labelsN', { n: total })}</span>
              <span className="lbl-meta">{total > 0 ? t('productsN', { n: products_ }) : t('howManyHint')}</span>
            </div>
            <button type="button" className="btn btn-primary" disabled={total === 0} onClick={() => go('print')}>
              {t('next')}
            </button>
          </div>
        </>
      ) : (
        <>
          <button type="button" className="btn btn-ghost lbl-back" onClick={() => go('pick')}>
            <IconArrowLeft />
            {t('backToProducts')}
          </button>
          <section className="lbl-section" aria-labelledby="lbl-preview-h">
            <h2 id="lbl-preview-h" className="lbl-h">
              {t('yourLabel')}
            </h2>
            {sample ? (
              <div className="lbl-preview">
                <div className={`lbl-card ${PRESETS[preset].cut ? 'is-cut' : ''}`}>
                  <LabelTop item={sample} price={showPrice ? money(sample.priceMinor) : null} />
                  {sample.code ? <Barcode code={sample.code} /> : <span className="lbl-card-soon">{t('codeComing')}</span>}
                </div>
              </div>
            ) : null}
            <label className="switch lbl-switch">
              <span className="lbl-switch-text">{t('showPrice')}</span>
              <input type="checkbox" checked={showPrice} onChange={(e) => setShowPrice(e.target.checked)} />
              <span className="switch-track" aria-hidden="true">
                <span className="switch-thumb" />
              </span>
            </label>
          </section>
          <fieldset className="lbl-section lbl-papers">
            <legend className="lbl-h">{t('paper')}</legend>
            {(Object.keys(PRESETS) as Preset[]).map((k) => (
              <label key={k} className={`lbl-paper ${preset === k ? 'is-on' : ''}`}>
                <input type="radio" name="lbl-paper" value={k} checked={preset === k} onChange={() => choosePaper(k)} />
                <span className="lbl-paper-text">
                  <span className="lbl-paper-name">{t(`papers.${k}.name`)}</span>
                  <span className="lbl-meta">{t(`papers.${k}.detail`)}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {perSheet > 1 ? (
            <section className="lbl-section" aria-labelledby="lbl-start-h">
              <div className="lbl-start">
                <h2 id="lbl-start-h" className="lbl-h">
                  {t('startAt')}
                </h2>
                <div className="lbl-step" role="group" aria-label={t('startAt')}>
                  <button type="button" className="lbl-step-btn" aria-label={t('startLess')} disabled={startAt <= 1} onClick={() => setStartAt(Math.max(1, startAt - 1))}>
                    <IconMinus />
                  </button>
                  <input
                    className="lbl-step-n"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    aria-label={t('startAt')}
                    aria-describedby="lbl-start-hint"
                    value={String(startAt)}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => setStartAt(Math.max(1, Math.min(perSheet, clampCount(e.target.value))))}
                  />
                  <button type="button" className="lbl-step-btn" aria-label={t('startMore')} disabled={startAt >= perSheet} onClick={() => setStartAt(Math.min(perSheet, startAt + 1))}>
                    <IconPlus />
                  </button>
                </div>
              </div>
              <p id="lbl-start-hint" className="lbl-meta lbl-start-hint">
                {skip > 0 ? t('startSkipped', { n: skip }) : t('startHint')}
              </p>
            </section>
          ) : null}
          {needCodes > 0 ? (
            <p className="srp-hint">
              {t('willMake', { n: needCodes })} {t('note')}
            </p>
          ) : null}
          {notice ? (
            <p className="srp-hint" role="status">
              {notice}
            </p>
          ) : null}
          <div className="ro-bar lbl-bar">
            <div className="lbl-bar-sum">
              <span className="lbl-bar-n">{t('labelsN', { n: total })}</span>
              <span className="lbl-meta">{PER_SHEET[preset] > 1 ? t('sheetsN', { n: sheets }) : t('rollN', { n: total })}</span>
            </div>
            <button type="button" className="btn btn-primary" disabled={working || total === 0} onClick={() => void print()}>
              {working ? t('making') : t('print', { n: total })}
            </button>
          </div>
        </>
      )}

      {/* What the printer gets: the page is the label sheet, in millimetres. Hidden on screen. */}
      <style>
        {/* i18n-ok: CSS for the printer, not words */}
        {`@media print { @page { size: ${p.page}; margin: 0; } }`}
      </style>
      <div
        className={`lbl-print ${p.cols === 1 ? 'is-roll' : ''} ${p.cut ? 'is-cut' : ''}`}
        aria-hidden="true"
        style={{ paddingTop: `${p.top}mm`, paddingLeft: `${p.left}mm`, gridTemplateColumns: `repeat(${p.cols}, ${p.w}mm)`, columnGap: `${p.gap}mm`, rowGap: `${p.rowGap}mm` }}
      >
        {Array.from({ length: skip }, (_, n) => (
          <div key={`skip-${n}`} className="lbl-label is-skipped" style={{ width: `${p.w}mm`, height: `${p.h}mm` }} />
        ))}
        {printSheet.map((i, n) => (
          <div key={`${i.key}-${n}`} className="lbl-label" style={{ width: `${p.w}mm`, height: `${p.h}mm` }}>
            <LabelTop item={i} price={showPrice ? money(i.priceMinor) : null} />
            <Barcode code={i.code!} />
          </div>
        ))}
      </div>
    </div>
  );
}
