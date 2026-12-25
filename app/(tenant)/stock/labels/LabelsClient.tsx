'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { takeImportedIds } from '../../lib/labels-handoff';
import { api, ApiError } from '../../lib/api';
import type { Product } from '../../lib/api-types';
import { formatMoney } from '../../lib/format';
import { asEan13, ean13Bars, isGuardModule } from '../../lib/ean13';
import { useBranch } from '../../components/BranchProvider';
import { ChooseBranchHere } from '../../components/ChooseBranchHere';
import { useSession } from '../../components/SessionProvider';
import { SearchClear } from '../../components/SearchClear';
import { IconArrowLeft, IconChevronDown, IconDownload, IconMinus, IconPlus, IconPrint, IconShare, IconTag } from '../../components/icons';
import { labelsPdf, pdfFileName, type PdfLabel } from './label-pdf';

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
  a4_65: { page: 'A4', cols: 5, w: 38.1, h: 21.2, top: 10.7, left: 4.7, gap: 2.5, rowGap: 0, cut: false, strip: false },
  a4_24: { page: 'A4', cols: 3, w: 64, h: 33.9, top: 13.1, left: 7.2, gap: 2.5, rowGap: 0, cut: false, strip: false },
  a4_cut: { page: 'A4', cols: 3, w: 64, h: 33, top: 9.5, left: 7, gap: 2, rowGap: 2, cut: true, strip: false },
  roll_50x25: { page: '50mm 25mm', cols: 1, w: 50, h: 25, top: 0, left: 0, gap: 0, rowGap: 0, cut: false, strip: false },
  roll_38x25: { page: '38mm 25mm', cols: 1, w: 38, h: 25, top: 0, left: 0, gap: 0, rowGap: 0, cut: false, strip: false },
  // Owner, 2026-12-12 — a tall tag roll, 30 mm wide and 55 mm long: the name gets four lines, the bars the rest.
  roll_30x55: { page: '30mm 55mm', cols: 1, w: 30, h: 55, top: 0, left: 0, gap: 0, rowGap: 0, cut: false, strip: false },
  /*
   * Owner, 25 Dec 2026 — a 57 mm sticky roll with no gaps (Seznik, for pocket thermal printers). There are no stickers for
   * a printer to stop at: its app fits each PDF page to the head's 48 mm and feeds after every page, so a 38 × 25 label
   * came out 48 mm wide with 45 mm of blank before the next. One page holds the whole strip instead: 48 × 25 labels one
   * under another, 3 mm apart, a dashed line in the gap to cut along. Print (one label a page) gets each label + its gap.
   */
  roll_57: { page: '48mm 28mm', cols: 1, w: 48, h: 25, top: 0, left: 0, gap: 0, rowGap: 3, cut: false, strip: true },
} as const;
export type Preset = keyof typeof PRESETS;
/** The most labels one PDF holds: past this a phone runs out of memory drawing them. */
export const MAX_PDF_LABELS = 2000;
/** What step 2's buttons do with the labels: the browser's print, a PDF saved, or a PDF handed to another app. */
export type Deliver = 'print' | 'download' | 'share';
/** Labels on one sheet of the paper: an A4 sheet's rows × columns, a roll one at a time. */
export const PER_SHEET: Record<Preset, number> = { a4_65: 65, a4_24: 24, a4_cut: 24, roll_50x25: 1, roll_38x25: 1, roll_30x55: 1, roll_57: 1 };

/**
 * Owner, 2026-12-12 — step 2 asks one question first, "How do you print?", then that kind's sizes: three A4 sheets or
 * three label-printer rolls, never six cards in one list.
 */
export const KINDS = { sheet: ['a4_65', 'a4_24', 'a4_cut'], printer: ['roll_50x25', 'roll_38x25', 'roll_30x55', 'roll_57'] } as const satisfies Record<string, readonly Preset[]>;
export type Kind = keyof typeof KINDS;
export const kindOf = (k: Preset): Kind => (PRESETS[k].cols > 1 ? 'sheet' : 'printer');
/** A label's size as it is said: "38 × 21", whole millimetres. */
export const sizeText = (k: Preset): string => `${Math.round(PRESETS[k].w)} × ${Math.round(PRESETS[k].h)}`;

/**
 * Owner, 2026-12-12 — the paper is remembered on this device, for this business: a shop with a label printer chooses its
 * roll once, not on every visit. Each kind keeps its own last size, so switching A4 → printer → A4 comes back to it.
 */
interface PaperMemory {
  last: Preset;
  sheet: Preset;
  printer: Preset;
}
const isPreset = (v: unknown): v is Preset => typeof v === 'string' && Object.hasOwn(PRESETS, v);
export function readPaper(raw: string | null): PaperMemory | null {
  if (!raw) return null;
  try {
    const m = JSON.parse(raw) as Partial<PaperMemory>;
    if (!isPreset(m.last)) return null;
    return {
      last: m.last,
      sheet: isPreset(m.sheet) && kindOf(m.sheet) === 'sheet' ? m.sheet : 'a4_65',
      printer: isPreset(m.printer) && kindOf(m.printer) === 'printer' ? m.printer : 'roll_50x25',
    };
  } catch {
    return null;
  }
}
const paperKey = (tenantId: string | null | undefined) => `growza.labels.paper.${tenantId ?? ''}`;
/** A drawable EAN-13 for the picture of a label whose code is not made yet: grey bars, no digits. */
const SAMPLE_CODE = '2900000000001';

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
  /*
   * The label sheet goes straight under <body>, so in print every other child leaves the page with `display: none`.
   * `visibility: hidden` kept the app's height, and a roll printer fed one blank label for every page of it (QA
   * 2026-12-12: 2 labels came out as 7 pages at 30 × 55). Same fix as the bill copy (72-walk-in-sheet.css). A portal is
   * a child position the server never wrote, so it waits for mount.
   */
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  // Owner, 2026-12-01 — a half-used A4 sheet: the first stickers are already gone, so printing starts further on.
  const [startAt, setStartAt] = useState(1);
  const [counts, setCounts] = useState<Record<string, number>>({});
  // Owner, 2026-12-12 — "Fill all" opens its two choices under it, and says what it just did.
  const [fillOpen, setFillOpen] = useState(false);
  /** What the last bulk choice did. The key and the count, not the sentence, so it follows a change of language. */
  const [filled, setFilled] = useState<{ key: 'filledOne' | 'filledStock' | 'cleared'; n: number } | null>(null);
  const [memory, setMemory] = useState<PaperMemory>({ last: 'a4_65', sheet: 'a4_65', printer: 'roll_50x25' });
  const tenantId = session?.tenantId;
  useEffect(() => {
    let saved: PaperMemory | null = null;
    try {
      saved = readPaper(window.localStorage.getItem(paperKey(tenantId)));
    } catch {
      saved = null;
    }
    if (!saved) return;
    setMemory(saved);
    setPreset(saved.last);
    setStartAt((n) => Math.min(n, PER_SHEET[saved.last]));
  }, [tenantId]);
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // Blind QA, 25 Dec 2026 — "Saved labels-a4-….pdf" stayed under the next paper picked, as if that one were saved too.
  useEffect(() => setNotice(null), [preset]);
  // Set when the codes were just made: the print waits for the shelf to be read again, so the labels carry them.
  /** Retail QA, 25 Dec 2026 — what to do once the missing barcodes are made and the shelf read again. */
  const [afterLoad, setAfterLoad] = useState<Deliver | null>(null);
  /** Whether this browser can hand a file to another app (a phone can; most desktops cannot). */
  const [canShare, setCanShare] = useState(false);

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
    // Owner, 2026-12-12 — open with nothing ticked: the owner picks. The list still opens on the products with no
    // barcode, the ones most likely to need a label.
    if (items.some((i) => !i.code)) setFilter('missing');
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
  const setCount = (key: string, n: number) => {
    setFilled(null);
    setCounts((c) => ({ ...c, [key]: Math.max(0, Math.min(500, n)) }));
  };
  const fill = (how: 'one' | 'stock') => {
    const rows = shown.filter(printableItem);
    setCounts((c) => {
      const next = { ...c };
      for (const i of rows) next[i.key] = how === 'one' ? 1 : Math.max(0, Math.min(500, i.stock));
      return next;
    });
    setFillOpen(false);
    setFilled({ key: how === 'one' ? 'filledOne' : 'filledStock', n: new Set(rows.map((i) => i.productId)).size });
  };
  /** Clear all: unselects what is on screen, so a search or a filter clears only the rows it shows. */
  const shownChosen = shown.filter((i) => countOf(i) > 0);
  const clearAll = () => {
    const keys = new Set(shownChosen.map((i) => i.key));
    setCounts((c) => Object.fromEntries(Object.entries(c).filter(([k]) => !keys.has(k))));
    setFillOpen(false);
    setFilled({ key: 'cleared', n: new Set(shownChosen.map((i) => i.productId)).size });
  };

  const choosePaper = (k: Preset) => {
    setPreset(k);
    setStartAt((n) => Math.min(n, PER_SHEET[k]));
    const next: PaperMemory = { ...memory, last: k, [kindOf(k)]: k };
    setMemory(next);
    try {
      window.localStorage.setItem(paperKey(tenantId), JSON.stringify(next));
    } catch {
      // Private browsing or a full store: the choice still holds for this visit.
    }
  };
  const chooseKind = (kind: Kind) => {
    if (kindOf(preset) !== kind) choosePaper(memory[kind]);
  };

  // A step opens at its top: Next tapped at the foot of a long list must not land halfway down the paper choices.
  const go = (to: 'pick' | 'print') => {
    setStep(to);
    window.scrollTo({ top: 0 });
  };

  // The codes were made and the shelf read again: now the sheet carries them, so print.
  useEffect(() => {
    if (!afterLoad) return;
    setAfterLoad(null);
    void deliver(afterLoad, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once the shelf (with its new codes) has loaded
  }, [afterLoad, products]);
  useEffect(() => {
    try {
      setCanShare(typeof navigator.canShare === 'function' && navigator.canShare({ files: [new File([''], 'labels.pdf', { type: 'application/pdf' })] }));
    } catch {
      setCanShare(false);
    }
  }, []);

  const print = async (how: Deliver = 'print') => {
    if (!branch || working || total === 0) return;
    if (needCodes === 0) {
      void deliver(how, false);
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
      setAfterLoad(how);
    } catch (err) {
      setNotice(err instanceof ApiError && err.status < 500 ? err.message : t('failed'));
    } finally {
      setWorking(false);
    }
  };

  if (!branch) return <ChooseBranchHere text={t('chooseBranch')} />;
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
  /**
   * Retail QA, 25 Dec 2026 — Download and Share hand over a PDF the exact size of the paper: Chrome on Android prints
   * every page on A4 whatever the page asks for, so a roll printer fed a whole A4 length for one tag. Print stays as it was.
   */
  const deliver = async (how: Deliver, afterCodes: boolean) => {
    // The gapless strip is never the browser's print: one label a page is the feed-after-every-label it was made to stop.
    // Its Print makes the PDF and saves it, as Download does (code review, 25 Dec 2026).
    if (how === 'print' && !p.strip) {
      window.print();
      return;
    }
    // Security review, 25 Dec 2026 — 500 copies each was capped, the total was not: a whole shelf × 500 hung the tab.
    if (printSheet.length > MAX_PDF_LABELS) {
      setNotice(t('tooManyForPdf', { max: MAX_PDF_LABELS.toLocaleString(locale) }));
      return;
    }
    setWorking(true);
    try {
      await document.fonts?.ready;
      const labels: PdfLabel[] = printSheet.map((i) => ({ key: i.key, name: i.name, size: i.size, price: showPrice ? money(i.priceMinor) : null, code: i.code! }));
      const family = getComputedStyle(document.body).fontFamily || 'sans-serif';
      const blob = await labelsPdf(p, perSheet, labels, skip, family);
      const name = pdfFileName(p, new Date());
      if (how === 'share') {
        const file = new File([blob], name, { type: 'application/pdf' });
        try {
          await navigator.share({ files: [file], title: name });
          return;
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') return;
          // After making codes the tap is too old to share from: say so, and the next tap shares.
          if (afterCodes) {
            setNotice(t('shareAgain'));
            return;
          }
        }
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setNotice(t('downloaded', { name }));
    } catch {
      setNotice(t('pdfFailed'));
    } finally {
      setWorking(false);
    }
  };
  const chips: Array<{ key: Filter; n: number }> = [...(missing > 0 ? [{ key: 'missing' as const, n: missing }] : []), { key: 'chosen', n: chosen.length }, { key: 'all', n: items.length }];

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
            <button type="button" className="btn btn-ghost lbl-fill-btn" aria-expanded={fillOpen} aria-controls="lbl-fill-menu" disabled={shown.length === 0} onClick={() => setFillOpen((o) => !o)}>
              {t('fillAll')}
              <IconChevronDown />
            </button>
            {fillOpen ? (
              <div id="lbl-fill-menu" className="lbl-fill-menu" role="group" aria-label={t('fillAll')}>
                <button type="button" className="btn btn-ghost" onClick={() => fill('one')}>
                  {t('fillOne')}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => fill('stock')}>
                  {t('fillStock')}
                </button>
                <button type="button" className="btn btn-ghost" disabled={shownChosen.length === 0} onClick={clearAll}>
                  {t('clearAll')}
                </button>
              </div>
            ) : null}
            {filled ? (
              <p className="lbl-meta lbl-filled" role="status">
                {t(filled.key, { n: filled.n })}
              </p>
            ) : null}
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
                    {/* The tick and the name are one label: a tap anywhere on them picks the product with 1 label, or drops it. */}
                    <label className={`lbl-pick ${ok ? '' : 'is-off'}`}>
                      {ok ? <input type="checkbox" checked={n > 0} onChange={(e) => setCount(i.key, e.target.checked ? 1 : 0)} /> : <span className="lbl-pick-gap" aria-hidden="true" />}
                      <span className="lbl-main">
                        <span className="lbl-name">
                          {i.name}
                          {i.size ? <span className="lbl-size"> · {i.size}</span> : null}
                        </span>
                        <span className="lbl-meta">
                          {money(i.priceMinor)} · <span className={i.code && ok ? 'mono' : 'lbl-warn'}>{i.code ? (ok ? i.code : t('cannotDraw')) : t('noCode')}</span>
                        </span>
                      </span>
                    </label>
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
          <div className="lbl-print-step">
            <div className="lbl-setup">
              <fieldset className="lbl-section">
                <legend className="lbl-h">{t('howPrint')}</legend>
                <div className="lbl-kinds">
                  {(Object.keys(KINDS) as Kind[]).map((kind) => (
                    <label key={kind} className={`lbl-kind ${kindOf(preset) === kind ? 'is-on' : ''}`}>
                      <input type="radio" name="lbl-kind" value={kind} checked={kindOf(preset) === kind} onChange={() => chooseKind(kind)} />
                      <span className="lbl-kind-icon" aria-hidden="true">
                        {kind === 'sheet' ? <IconPrint /> : <IconTag />}
                      </span>
                      <span className="lbl-paper-name">{t(`kinds.${kind}.name`)}</span>
                      <span className="lbl-meta">{t(`kinds.${kind}.detail`)}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <fieldset className="lbl-section lbl-papers">
                <legend className="lbl-h">{t('size')}</legend>
                <div className="lbl-sizes">
                  {KINDS[kindOf(preset)].map((k) => (
                    <label key={k} className={`lbl-size-chip ${preset === k ? 'is-on' : ''}`}>
                      <input type="radio" name="lbl-paper" value={k} checked={preset === k} onChange={() => choosePaper(k)} aria-describedby="lbl-paper-detail" />
                      <span className="lbl-paper-name">{t(`papers.${k}.short`)}</span>
                      <span className="lbl-meta">{sizeText(k)}</span>
                    </label>
                  ))}
                </div>
                <p id="lbl-paper-detail" className="lbl-meta lbl-paper-detail">
                  {t(`papers.${preset}.name`)} · {t(`papers.${preset}.detail`)}
                </p>
              </fieldset>
            </div>
            <section className="lbl-section lbl-look" aria-labelledby="lbl-preview-h">
              <h2 id="lbl-preview-h" className="lbl-h">
                {t('yourLabel')}
              </h2>
              {sample ? (
                <div className="lbl-preview">
                  {/* Owner, 2026-12-12 — drawn to the paper's own width and height, one scale for every size, so 38 × 21 looks small and 30 × 55 tall. */}
                  <div
                    className={`lbl-card ${p.cols === 1 ? 'is-roll' : ''} ${p.strip ? 'is-strip' : ''} ${p.cut ? 'is-cut' : ''} ${p.h > p.w ? 'is-tall' : ''}`}
                    role="img"
                    aria-label={t('previewOf', { size: sizeText(preset) })}
                    style={{ '--lw': p.w, '--lh': p.h } as CSSProperties}
                  >
                    <LabelTop item={sample} price={showPrice ? money(sample.priceMinor) : null} />
                    {sample.code && asEan13(sample.code) ? (
                      <Barcode code={sample.code} />
                    ) : (
                      <span className="lbl-sample">
                        <Barcode code={SAMPLE_CODE} />
                      </span>
                    )}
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
            <div className="lbl-extra">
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
              {needCodes > 0 ? <p className="srp-hint lbl-will">{t('willMake', { n: needCodes })}</p> : null}
              {notice ? (
                <p className="srp-hint" role="status">
                  {notice}
                </p>
              ) : null}
            </div>
          </div>
          <div className="ro-bar lbl-bar">
            <div className="lbl-bar-sum">
              <span className="lbl-bar-n">{t('labelsN', { n: total })}</span>
              <span className="lbl-meta">{PER_SHEET[preset] > 1 ? t('sheetsN', { n: sheets }) : t('rollN', { n: total })}</span>
            </div>
            <div className="lbl-bar-actions">
              <button type="button" className="btn btn-ghost lbl-bar-icon" disabled={working || total === 0} aria-label={t('printShort')} title={t('printShort')} onClick={() => void print('print')}>
                <IconPrint />
              </button>
              {canShare ? (
                <button type="button" className="btn btn-ghost lbl-bar-icon" disabled={working || total === 0} aria-label={t('share')} title={t('share')} onClick={() => void print('share')}>
                  <IconShare />
                </button>
              ) : null}
              <button type="button" className="btn btn-primary" disabled={working || total === 0} onClick={() => void print('download')}>
                {working ? (
                  t('making')
                ) : (
                  <>
                    <IconDownload /> {t('download')}
                  </>
                )}
              </button>
            </div>
          </div>
        </>
      )}

      {/* What the printer gets: the page is the label sheet, in millimetres. Hidden on screen. */}
      <style>
        {/* i18n-ok: CSS for the printer, not words */}
        {`@media print { @page { size: ${p.page}; margin: 0; } }`}
      </style>
      {mounted
        ? createPortal(
            <div
              className={`lbl-print ${p.cols === 1 ? 'is-roll' : ''} ${p.strip ? 'is-strip' : ''} ${p.cut ? 'is-cut' : ''} ${p.h > p.w ? 'is-tall' : ''}`}
              aria-hidden="true"
              style={{
                paddingTop: `${p.top}mm`,
                paddingLeft: `${p.left}mm`,
                gridTemplateColumns: `repeat(${p.cols}, ${p.w}mm)`,
                columnGap: `${p.gap}mm`,
                rowGap: `${p.rowGap}mm`,
              }}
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
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
