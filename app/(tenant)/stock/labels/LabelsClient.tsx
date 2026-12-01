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

/**
 * Owner, 2026-11-29 — "I want to generate the barcode for the product which I am going to upload". Make a code for every
 * product and size that has none (the API's own sequence, EAN-13 with the in-store prefix 29), then print labels: the
 * name, the size, the price and the barcode, as many as there are on the shelf, on A4 sheets or a label printer's roll.
 * Printing is the browser's own print; the sheet is drawn in millimetres so it lands on the labels.
 */

export const PRESETS = {
  a4_65: { page: 'A4', cols: 5, w: 38.1, h: 21.2, top: 10.7, left: 4.7, gap: 2.5 },
  a4_24: { page: 'A4', cols: 3, w: 64, h: 33.9, top: 13.1, left: 7.2, gap: 2.5 },
  roll_50x25: { page: '50mm 25mm', cols: 1, w: 50, h: 25, top: 0, left: 0, gap: 0 },
  roll_38x25: { page: '38mm 25mm', cols: 1, w: 38, h: 25, top: 0, left: 0, gap: 0 },
} as const;
export type Preset = keyof typeof PRESETS;

/** One thing a label is printed for: a product with no sizes, or one size. */
interface LabelItem {
  key: string;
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
          name: p.name,
          size: s.option2 ? `${s.option1} / ${s.option2}` : s.option1,
          priceMinor: Number(s.priceMinor ?? p.priceMinor),
          code: s.barcode,
          stock: s.stock,
        });
      }
    } else if ((p.variantCount ?? 0) === 0) {
      out.push({ key: p.id, name: p.name, size: null, priceMinor: Number(p.priceMinor), code: p.barcode, stock: p.stock });
    }
  }
  return out;
}

/** An EAN-13 as an SVG: the bars from `ean13Bars`, the digits under them in the usual 1 · 6 · 6 groups, quiet zones each side. */
export function Barcode({ code }: { code: string }) {
  const c = asEan13(code)!;
  const q = 9;
  return (
    <svg className="lbl-code" viewBox={`0 0 ${95 + 2 * q} 62`} preserveAspectRatio="none" role="img" aria-label={c}>
      <rect x="0" y="0" width={95 + 2 * q} height="62" fill="#fff" />
      {ean13Bars(c).map(([x, w]) => (
        <rect key={x} x={q + x} y="0" width={w} height={isGuardModule(x) ? 54 : 50} fill="#000" />
      ))}
      <text x={q - 2} y="61" fontSize="9" textAnchor="end" fill="#000">{c[0]}</text>
      <text x={q + 24} y="61" fontSize="9" textAnchor="middle" fill="#000" letterSpacing="1.2">{c.slice(1, 7)}</text>
      <text x={q + 71} y="61" fontSize="9" textAnchor="middle" fill="#000" letterSpacing="1.2">{c.slice(7)}</text>
    </svg>
  );
}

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
  const [preset, setPreset] = useState<Preset>('a4_65');
  const [showPrice, setShowPrice] = useState(true);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [making, setMaking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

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
  /*
   * Stock redesign 2026-11-30 — Print label on a product's row opens here with `?product=`: that product (each of its
   * sizes) is found and set to one label each, the rest at none. Once, when the shelf first loads.
   */
  const only = params.get('product');
  // Jira GRW-770 — from an import's Done screen ("Make barcodes, then print labels"): the products that file made, handed
  // over in this tab's sessionStorage (a few thousand ids do not fit in an address).
  const fromImport = params.get('from') === 'import';
  const preset_ = useRef(false);
  useEffect(() => {
    if ((!only && !fromImport) || preset_.current || !products) return;
    preset_.current = true;
    if (fromImport) {
      // The labels the import's barcodes were just made for: each by its own key (a product, or one of its sizes).
      const keys = new Set(takeImportedIds());
      const mine = items.filter((i) => keys.has(i.key));
      setCounts(Object.fromEntries(mine.filter((i) => asEan13(i.code)).map((i) => [i.key, 1])));
      return;
    }
    const mine = items.filter((i) => i.key === only || i.key.startsWith(`${only}|`));
    if (mine.length === 0) return;
    setQ(mine[0]!.name);
    setCounts(Object.fromEntries(mine.filter((i) => asEan13(i.code)).map((i) => [i.key, 1])));
  }, [only, fromImport, products, items]);
  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    return term ? items.filter((i) => `${i.name} ${i.size ?? ''} ${i.code ?? ''}`.toLowerCase().includes(term)) : items;
  }, [items, q]);
  const missing = items.filter((i) => !i.code).length;
  // How many labels of each: what the owner typed or filled, else none. QA 2026-11-30 (L2) — it opened at one label per
  // piece on the shelf, "Print 1,160 labels": one tap spent eighteen sheets. Now the owner says how many, or taps a fill.
  const countOf = (i: LabelItem) => counts[i.key] ?? 0;
  const fill = (how: 'one' | 'stock') =>
    setCounts((c) => {
      const next = { ...c };
      for (const i of shown) if (asEan13(i.code)) next[i.key] = how === 'one' ? 1 : Math.max(0, Math.min(500, i.stock));
      return next;
    });
  const printable = shown.filter((i) => asEan13(i.code));
  const total = printable.reduce((n, i) => n + countOf(i), 0);
  const money = (m: number) => formatMoney(m, 'INR', locale);

  const make = async () => {
    if (!branch || making) return;
    setMaking(true);
    setNotice(null);
    try {
      const res = await api.makeBarcodes(branch);
      setNotice(t('made', { n: res.products + res.sizes }));
      await load();
    } catch (err) {
      setNotice(err instanceof ApiError && err.status < 500 ? err.message : t('failed'));
    } finally {
      setMaking(false);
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
  const sheet: LabelItem[] = printable.flatMap((i) => Array.from({ length: Math.min(countOf(i), 500) }, () => i));
  return (
    <div className="lbl">
      <div className="lbl-tools">
        <label className="search-wrap lbl-search">
          <input type="search" className="search-input search-input-bare" placeholder={t('search')} aria-label={t('search')} value={q} onChange={(e) => setQ(e.target.value)} />
          <SearchClear value={q} onClear={() => setQ('')} />
        </label>
        <label className="lbl-field">
          <span>{t('size')}</span>
          <select className="input" value={preset} onChange={(e) => setPreset(e.target.value as Preset)}>
            {(Object.keys(PRESETS) as Preset[]).map((k) => (
              <option key={k} value={k}>
                {t(`presets.${k}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="lbl-check">
          <input type="checkbox" checked={showPrice} onChange={(e) => setShowPrice(e.target.checked)} />
          <span>{t('showPrice')}</span>
        </label>
      </div>
      <div className="lbl-actions">
        <button type="button" className="btn btn-ghost" disabled={printable.length === 0} onClick={() => fill('one')}>
          {t('fillOne')}
        </button>
        <button type="button" className="btn btn-ghost" disabled={printable.length === 0} onClick={() => fill('stock')}>
          {t('fillStock')}
        </button>
        {missing > 0 ? (
          <button type="button" className="btn btn-ghost" disabled={making} onClick={() => void make()}>
            {making ? t('making') : t('make', { n: missing })}
          </button>
        ) : null}
        <button type="button" className="btn btn-primary" disabled={total === 0} onClick={() => window.print()}>
          {t('print', { n: total })}
        </button>
      </div>
      {notice ? (
        <p className="srp-hint" role="status">
          {notice}
        </p>
      ) : null}
      {total === 0 && printable.length > 0 ? <p className="srp-hint">{t('howManyHint')}</p> : null}
      <p className="srp-hint">{t('note')}</p>
      <ul className="lbl-list">
        {shown.map((i) => {
          const ok = asEan13(i.code);
          return (
            <li key={i.key} className="lbl-row">
              <div className="lbl-main">
                <span className="lbl-name">
                  {i.name}
                  {i.size ? <span className="lbl-size"> · {i.size}</span> : null}
                </span>
                <span className="lbl-meta">
                  {money(i.priceMinor)} · <span className={ok ? 'mono' : 'lbl-warn'}>{i.code ? (ok ? i.code : t('cannotDraw')) : t('noCode')}</span>
                </span>
              </div>
              <label className="lbl-count">
                <span className="sr-only">{t('howMany')}</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={500}
                  className="input"
                  disabled={!ok}
                  value={ok ? countOf(i) : 0}
                  onChange={(e) => setCounts((c) => ({ ...c, [i.key]: Math.max(0, Math.min(500, Math.trunc(Number(e.target.value) || 0))) }))}
                />
              </label>
            </li>
          );
        })}
      </ul>

      {/* What the printer gets: the page is the label sheet, in millimetres. Hidden on screen. */}
      <style>
        {/* i18n-ok: CSS for the printer, not words */}
        {`@media print { @page { size: ${p.page}; margin: 0; } }`}
      </style>
      <div className={`lbl-print ${p.cols === 1 ? 'is-roll' : ''}`} aria-hidden="true" style={{ paddingTop: `${p.top}mm`, paddingLeft: `${p.left}mm`, gridTemplateColumns: `repeat(${p.cols}, ${p.w}mm)`, columnGap: `${p.gap}mm` }}>
        {sheet.map((i, n) => (
          <div key={`${i.key}-${n}`} className="lbl-label" style={{ width: `${p.w}mm`, height: `${p.h}mm` }}>
            <span className="lbl-l-name">
              {i.name}
              {i.size ? ` · ${i.size}` : ''}
            </span>
            {showPrice ? <span className="lbl-l-price">{money(i.priceMinor)}</span> : null}
            <Barcode code={i.code!} />
          </div>
        ))}
      </div>
    </div>
  );
}
