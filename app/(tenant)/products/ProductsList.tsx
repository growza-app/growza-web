'use client';

import { useTranslations } from 'next-intl';
import { useNouns } from '../lib/use-nouns';
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from '../../shared/AppLink';
import { useRouter } from 'next/navigation';
import { api, ApiError, formatMoney } from '../lib/api';
import { firstShelfOfLoad, takeSheet } from './shelf-fresh';
import { categoryChanged, categoryDeleteCount, categoryDeleteTakes, categoryDeletedLine, categoryGone, deleteProductLine, deleteShelfLine, lostWent, noAnswer, notIn, productChanged, productGone, productShown, shelfGoing, shelfShown, type Shelf } from './delete-says-shelf';
import { useReadIfOwed } from './use-read-if-owed';
import { useReadFirst } from './use-read-first';
import { useSizesGoing } from './use-sizes-going';
import { notForSale, notForSaleWords, sizesShort, sizeTone, stockTone } from './stock-tone';
import type { ExpiryFilter, MenuImportResult, Product, ProductCategory, ProductImportResult, ProductSizes, ShelfSize } from '../lib/api-types';
import { ExpiringBatches } from './ExpiringBatches';
import { PageHeader } from '../components/PageHeader';
import { WriteOnly } from '../components/WriteOnly';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Pagination, PAGE_SIZE } from '../components/Pagination';
import { useAreas, useBusinessWritable, useMayOpen, useRecipesOn, useSeesCost, useSession, useWritable } from '../components/SessionProvider';
import { canSee, type MemberRole } from '../lib/nav-policy';
import { IconAlert, IconCart, IconCheck, IconChevronDown, IconEdit, IconFilter, IconGrid, IconLayers, IconPackage, IconPlus, IconMenu, IconPos, IconSearch, IconSort, IconTag, IconTrendUp, IconUpload, IconWhatsApp, IconXCircle } from '../components/icons';
import { MenuTable, sectionKey } from './MenuTable';
import { MenuKebab, type KebabItem } from './MenuKebab';
import { MenuRows } from './MenuRows';
import { averagePct, groupedOrder, lacksCost, needsRecipe, recipeStates, type MenuTab, type RecipeInfo } from './menu-manager';
import { ProductPhoto } from '../components/ProductPhoto';
import { ShareOnWhatsAppButton, useShareSession, useShareTextOnWhatsApp } from '../components/ShareOnWhatsApp';
import { menuShareText } from './menu-share';
import { sharePhone } from '@growza-app/shared';
import { DateTime } from 'luxon';
import { productShareItem } from '../lib/share-on-whatsapp';
import { matchItems, type Matchable } from '../lib/service-match';
import { productMatchable } from '../lib/product-match';
import { ProductSheet } from './ProductSheet';
import { ImportProducts } from './ImportProducts';
import { ImportMenu } from './ImportMenu';
import { StockTake } from './StockTake';
import { BulkEditProductsModal } from './BulkEditProductsModal';
import { ALL_CATEGORIES, NO_CATEGORY, ProductCategoriesDropdown } from './DeskProductCategories';
import { SearchClear } from '../components/SearchClear';
import { useKeptSent } from '../lib/use-kept-sent';
import { ScanBarcodeButton } from '../components/ScanBarcode';
import { extraSuggestions } from '../lib/service-suggest';
import { useServiceSuggestions } from '../lib/useServiceSuggestions';

/**
 * Owner, 2026-10-14 — the shelf, the way a stock screen is read.
 *
 * Phone & wide desk: horizontal KPI strip + Top sellers sales graph across the top, then a toolbar with Search,
 * multi-select Categories dropdown, Sort, and status chips. Wide desk (≥1101px) shows the sortable table on the left
 * and the product sheet drawn in place on the right.
 *
 * Nothing here names a kind of business: the same screen sells a clinic's consumables and a gym's protein.
 */
export type ShelfFilter = 'all' | 'inStock' | 'low' | 'out' | 'retired';
export const SHELF_FILTERS: readonly ShelfFilter[] = ['all', 'inStock', 'low', 'out', 'retired'];
export type ShelfSort = 'name' | 'stock' | 'sold' | 'price' | 'cost' | 'status';
export const SHELF_SORTS: readonly ShelfSort[] = ['name', 'stock', 'sold', 'price', 'cost', 'status'];

/**
 * The same screen for a business that keeps no count (a kitchen: `catalog.stock_counted` off).
 *
 * It is the MENU there, not the shelf — every dish with its price, its category and its photo, and nothing that
 * reads or changes a number nobody keeps. So three of the five filters, one of the six sorts, two of the four
 * figures and one of the seven columns are about a count and are left out; everything else is the same screen,
 * drawn by the same code. Left out rather than shown at nought, which is the rule the whole vertical follows.
 */
export const UNCOUNTED_FILTERS: readonly ShelfFilter[] = ['all', 'retired'];
export const UNCOUNTED_SORTS: readonly ShelfSort[] = ['name', 'sold', 'price', 'cost', 'status'];

/**
 * QA 2026-11-14 — whether this viewer is sent what a product cost. The API leaves `costMinor` out altogether for
 * whoever cannot see the sales (the front desk), so the key's absence IS the answer: nothing to compute here, and no
 * second rule to drift from the server's. An owner's product with no cost has the key, as null. An empty shelf shows
 * the field — there is nothing to hide yet, and an owner adding the first product needs it.
 */
export function shelfSeesCost(rows: readonly object[]): boolean {
  return rows.length === 0 || rows.some((r) => 'costMinor' in r);
}
export type ShelfSortDir = 'asc' | 'desc';
export const defaultSortDir = (sort: ShelfSort): ShelfSortDir =>
  sort === 'name' || sort === 'stock' || sort === 'status' ? 'asc' : 'desc';

/**
 * The low pill's words: a style flagged for its sizes says how many sizes — and, since the owner's review of 26 Dec 2026,
 * the total beside it ("39 left · 4 sizes low or out"): the laptop's Stock column showed no total at all for a style.
 */
const lowWords = (p: Product, t: (k: 'lowStock' | 'sizesShort', v: Record<string, number>) => string): string =>
  sizeTone(p.stock - notForSale(p), p.lowStockAt) === 'low' ? t('lowStock', { n: p.stock }) : t('sizesShort', { n: p.stock, count: sizesShort(p) });

export { sizesShort, sizeTone, stockTone } from './stock-tone';

/**
 * What the shelf is worth at the shelf price, counting only what is actually there. A product with sizes is worth its sizes, each at
 * its own price (QA, 29 Dec 2026: Small ₹1,000 x 1 and Large ₹3,000 x 2 said ₹3,000).
 */
export const shelfWorthMinor = (rows: readonly (Pick<Product, 'stock' | 'priceMinor' | 'active'> & Partial<Pick<Product, 'sizesWorthMinor'>>)[]): number =>
  rows.reduce((sum, p) => sum + (p.active ? Number(p.sizesWorthMinor ?? Math.max(0, p.stock) * Number(p.priceMinor)) : 0), 0);

/** Retail QA, 25 Dec 2026 — the shelf's two worth figures in whole rupees: "₹6,15,839.10" beside "₹9,77,815" read as two kinds of number. */
export const wholeRupees = (minor: number | string): number => Math.round(Number(minor) / 100) * 100;

/** A style with sizes (Jira GRW-595): its row opens to show each size's count. */
export const hasSizes = (p: Pick<Product, 'variantCount'>): boolean => (p.variantCount ?? 0) > 0;

/** Jira GRW-770 — a brand picked in the Categories filter rides in the same list, as `brand:<name in lower case>`. */
export const BRAND_PREFIX = 'brand:';
export const brandKey = (brand: string): string => `${BRAND_PREFIX}${brand.trim().toLowerCase()}`;

/** The brands on these products, each with how many carry it, A–Z. */
export function brandCounts(rows: readonly Pick<Product, 'brand'>[]): { key: string; name: string; count: number }[] {
  const out = new Map<string, { key: string; name: string; count: number }>();
  for (const p of rows) {
    const name = p.brand?.trim();
    if (!name) continue;
    const key = brandKey(name);
    const hit = out.get(key);
    if (hit) hit.count += 1;
    else out.set(key, { key, name, count: 1 });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function matchesCategories(
  p: Pick<Product, 'categoryId'> & Partial<Pick<Product, 'brand'>>,
  category: string | readonly string[] = ALL_CATEGORIES,
): boolean {
  if (Array.isArray(category)) {
    if (category.length === 0) return true;
    // A category picked AND a brand picked: the product must be in one of the categories and of one of the brands.
    const brands = category.filter((c) => c.startsWith(BRAND_PREFIX));
    const cats = category.filter((c) => !c.startsWith(BRAND_PREFIX));
    const inBrand = brands.length === 0 || (!!p.brand && brands.includes(brandKey(p.brand)));
    const inCat = cats.length === 0 || cats.some((c) => (c === NO_CATEGORY ? p.categoryId === null : p.categoryId === c));
    return inBrand && inCat;
  }
  if (category === ALL_CATEGORIES) return true;
  if (category === NO_CATEGORY) return p.categoryId === null;
  return p.categoryId === category;
}

/**
 * The category first, the chip second, then the search — the same spelling-tolerant matcher the till uses (GRW-375), from the second letter.
 * Jira GRW-574 — the search also finds a product by its SKU or barcode, whole or from the start.
 */
export function filterShelf(
  rows: readonly Product[],
  filter: ShelfFilter,
  search: string,
  category: string | readonly string[] = ALL_CATEGORIES,
  /**
   * Owner, 2026-12-31 — the codes of each product's sizes (product id → its sizes' barcodes and SKUs). The shelf's own
   * list carries only the product's codes, so a size's label scanned on Stock found nothing ("Nothing on the shelf is
   * called 2900000000056") while the till found it. With these, a size's code finds its product here too.
   */
  sizeCodes?: ReadonlyMap<string, readonly string[]>,
): Product[] {
  const pool = rows.filter((p) => {
    if (!matchesCategories(p, category)) return false;
    if (filter === 'retired') return !p.active;
    if (!p.active) return false;
    const tone = stockTone(p);
    if (filter === 'inStock') return tone === 'ok';
    if (filter === 'low') return tone === 'low';
    if (filter === 'out') return tone === 'out';
    return true;
  });
  const q = search.trim();
  if (q.length < 2) return pool;
  const withSizeCodes = (m: Matchable<Product>): Matchable<Product> => {
    const more = sizeCodes?.get(m.item.id);
    return more && more.length > 0 ? { ...m, codes: [...(m.codes ?? []), ...more] } : m;
  };
  return matchItems(pool.map(productMatchable).map(withSizeCodes), q);
}

/** Each product's live, active sizes' codes, from the branch's size list (`GET /api/v1/products/import/sizes`). */
export function sizeCodesByProduct(sizes: readonly ShelfSize[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const s of sizes) {
    if (!s.active) continue;
    const codes = [s.barcode, s.sku].filter((c): c is string => typeof c === 'string' && c.trim() !== '');
    if (codes.length === 0) continue;
    const list = out.get(s.productId);
    if (list) list.push(...codes);
    else out.set(s.productId, codes);
  }
  return out;
}

const statusRank = (p: Product): number => {
  const tone = stockTone(p);
  return tone === 'out' ? 0 : tone === 'low' ? 1 : 2;
};

/**
 * QA 2026-11-14 (F15) — "QA4 Cricket" listed ten products A–Z with the one asked for eighth: the search ranks best
 * first, and the shelf's default A–Z sort then threw that order away. While a search is typed and nobody has picked
 * a sort, the best match leads; a sort the owner picks still wins.
 */
export function searchKeepsBestFirst(search: string, sort: ShelfSort, dir: ShelfSortDir): boolean {
  return search.trim().length >= 2 && sort === 'name' && dir === defaultSortDir('name');
}

export function sortShelf(rows: readonly Product[], sort: ShelfSort, dir: ShelfSortDir = defaultSortDir(sort)): Product[] {
  const sign = dir === 'asc' ? 1 : -1;
  const byName = (a: Product, b: Product) => a.name.localeCompare(b.name);
  return [...rows].sort((a, b) => {
    if (sort === 'name') return sign * byName(a, b);
    if (sort === 'price') return sign * (Number(a.priceMinor) - Number(b.priceMinor)) || byName(a, b);
    if (sort === 'cost') {
      if (a.costMinor == null && b.costMinor == null) return byName(a, b);
      if (a.costMinor == null) return 1;
      if (b.costMinor == null) return -1;
      return sign * (Number(a.costMinor) - Number(b.costMinor)) || byName(a, b);
    }
    if (sort === 'stock') return sign * (a.stock - b.stock) || byName(a, b);
    if (sort === 'sold') return sign * (a.sold - b.sold) || byName(a, b);
    if (a.active !== b.active) return a.active ? -1 : 1;
    return sign * (statusRank(a) - statusRank(b)) || a.stock - b.stock || byName(a, b);
  });
}

function SortableTh({
  col,
  label,
  sort,
  dir,
  onSort,
  numeric,
  className,
}: {
  col: ShelfSort;
  label: string;
  sort: ShelfSort;
  dir: ShelfSortDir;
  onSort: (col: ShelfSort) => void;
  numeric?: boolean;
  className?: string;
}) {
  const active = sort === col;
  return (
    <th
      className={`${numeric ? 'th-sortable prd-td-num' : 'th-sortable'}${className ? ` ${className}` : ''}`}
      aria-sort={active ? (dir === 'desc' ? 'descending' : 'ascending') : 'none'}
    >
      <button type="button" onClick={() => onSort(col)}>
        {label}
        <span className={`th-arrow ${active ? 'is-on' : ''}`} aria-hidden="true">
          {active ? (dir === 'desc' ? '↓' : '↑') : <IconSort />}
        </span>
      </button>
    </th>
  );
}

export function ProductsList({
  products,
  categories: initialCategories,
  branchId,
  initialFilter = 'all',
  heading,
  shownBranchName,
  initialMenuTab = 'all',
  initialDates = null,
  initialSearch = '',
}: {
  products: Product[];
  categories: ProductCategory[];
  branchId: string;
  initialFilter?: ShelfFilter;
  /** Jira GRW-610 — the screen's own name when it is opened under another address (a shop's Stock); absent is "Products". */
  heading?: string;
  /**
   * QA 2026-10-23 — the shelf is one branch's (a product belongs to ONE branch, Jira GRW-376), so "All branches" cannot be one list. When the
   * header says all, the screen says which branch's shelf it is showing instead of letting "All branches" stand over one branch's stock.
   */
  shownBranchName?: string | null;
  /** Owner, 2026-11-20 — a link can open the Menu on a tab (`/stock?show=noRecipe`: the dishes still needing a recipe). */
  initialMenuTab?: MenuTab;
  /** Jira GRW-786 — Home's "Going off soon" opens the shelf on its dated batches (`/stock?filter=soon`). */
  initialDates?: ExpiryFilter | null;
  /** Jira GRW-798 — "Count the stock" on Needs checking opens the shelf on that product. */
  initialSearch?: string;
}) {
  const t = useTranslations('products');
  const tm = useTranslations('products.menu');
  const tc = useTranslations('common');
  const tShare = useTranslations('share');
  const router = useRouter();
  const session = useSession();
  const writable = useWritable();
  // Jira GRW-775 — Stock › Suppliers, in the shelf's menu, for whoever may open it (a shop's owner and manager).
  const suppliersLink = useMayOpen()('/stock/suppliers');
  // Jira GRW-776 — and Stock came in / Deliveries, for the same people.
  const deliveriesLink = useMayOpen()('/stock/deliveries');
  // Jira GRW-773 fix pass (D9) — "Stock came in" writes what was paid: only for a viewer who is sent the cost (the list still opens).
  const seesCostHere = useSeesCost();
  // Jira GRW-778 — and Orders to suppliers.
  const ordersLink = useMayOpen()('/stock/orders');
  // Jira GRW-780 — and What I owe.
  const toPayLink = useMayOpen()('/stock/to-pay');
  // Jira GRW-788 — and Find a batch, for the owner and a manager (BR-01; a custom role is neither, and the API refuses it).
  const findBatchLink = useMayOpen()('/stock/find-batch');
  // Jira GRW-76 — the till is not this screen's page: it opens for a role that holds Orders and Stock Change, and a business that may write.
  const areas = useAreas();
  // Is there a count behind this catalogue at all? False for a kitchen, whose dishes are cooked when they are ordered.
  const counted = areas.stock;
  // Restaurant QA 2026-10-24 — the column and the sheet name one of what is sold in the business's word: Dish, Product.
  const nouns = useNouns();
  const tillOpen = useBusinessWritable() && canSee('/products/sell', session?.role as MemberRole | null | undefined, undefined, true, areas);
  const canStockTake =
    session?.role === null || session?.role === undefined || session?.role === 'owner' || session?.role === 'manager';
  const [rows, setRows] = useState(products);
  const [categories, setCategories] = useState(initialCategories);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  // Owner, 2026-11-20 — a kitchen's Menu has three tabs (On the menu · Needs a recipe · Taken off); a shop's shelf keeps its chips.
  const recipesOn = useRecipesOn() && !counted;
  const [menuTab, setMenuTab] = useState<MenuTab>(
    counted ? 'all' : (initialMenuTab === 'noRecipe' && !recipesOn) || (initialMenuTab === 'noCost' && !shelfSeesCost(products)) ? 'all' : initialMenuTab,
  );
  const [filter, setFilter] = useState<ShelfFilter>(counted ? initialFilter : menuTab === 'retired' ? 'retired' : 'all');
  /*
   * Jira GRW-786 — Expired · This week · Soon: a second row of chips, beside All · Low · Out, on a counted shelf that keeps dates. While
   * one is on, the list is the server's page of BATCHES (ExpiringBatches) in place of the shelf's products; a shelf chip turns it off.
   */
  const [dates, setDates] = useState<ExpiryFilter | null>(counted ? initialDates : null);
  const [sort, setSort] = useState<ShelfSort>('name');
  const [sortDir, setSortDir] = useState<ShelfSortDir>('asc');
  const [search, setSearch] = useState(initialSearch);
  const [page, setPage] = useState(1);
  // Owner, 2026-11-20 — a laptop opens a menu as a table, read section by section; the cards are one tap away.
  const [menuView, setMenuView] = useState<'cards' | 'table'>('table');
  const [editing, setEditing] = useState<Product | 'new' | null>(null);
  /** Which part of the dish's sheet to open on: its recipe when the Recipe button opened it. */
  const [editingPart, setEditingPart] = useState<'recipe' | 'stock' | undefined>(undefined);
  const openDish = (p: Product | 'new', part?: 'recipe' | 'stock') => {
    setEditingPart(part);
    setEditing(p);
  };
  /** Each dish's recipe state (Jira GRW-741's list), read again whenever a sheet opens or closes — a recipe saves on its own. */
  const [recipes, setRecipes] = useState<ReadonlyMap<string, RecipeInfo> | null>(null);
  const editingKey = editing === null ? null : editing === 'new' ? 'new' : editing.id;
  useEffect(() => {
    if (!recipesOn) return;
    let gone = false;
    api
      .recipeCosts(branchId)
      .then((r) => {
        if (!gone) setRecipes(recipeStates(r.dishes));
      })
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [recipesOn, branchId, editingKey]);
  const [notice, setNotice] = useState<{ text: string; undo?: () => void } | null>(null);
  /*
   * Stock redesign 2026-11-30 — a style's row opens to show each size's count. Read once per style when first opened
   * (the list itself carries only the totals), kept while the screen is open, and read again after a save or a count.
   */
  const [openSizes, setOpenSizes] = useState<ReadonlySet<string>>(() => new Set());
  /** The phone's Category and sort, folded behind one button beside the tabs (stock redesign, phone, 2026-11-30). */
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [sizeCache, setSizeCache] = useState<ReadonlyMap<string, ProductSizes | 'error'>>(() => new Map());
  const loadSizes = (id: string) => {
    setSizeCache((m) => {
      const next = new Map(m);
      next.delete(id);
      return next;
    });
    api
      .productSizes(id)
      .then((r) => setSizeCache((m) => new Map(m).set(id, r)))
      .catch(() => setSizeCache((m) => new Map(m).set(id, 'error')));
  };
  const toggleSizes = (p: Product) => {
    const opening = !openSizes.has(p.id);
    setOpenSizes((prev) => {
      const next = new Set(prev);
      if (next.has(p.id)) next.delete(p.id);
      else next.add(p.id);
      return next;
    });
    if (opening && (!sizeCache.has(p.id) || sizeCache.get(p.id) === 'error')) loadSizes(p.id);
  };
  /** After a save or a count: a style whose sizes were read is read again, so an open row never shows the old counts. */
  const refreshSizes = (ids: readonly string[]) => {
    for (const id of ids) if (sizeCache.has(id)) loadSizes(id);
  };
  const [savedId, setSavedId] = useState<string | null>(null);
  /** A product just added: once the list holds it, the page turns to it. */
  const [jumpTo, setJumpTo] = useState<string | null>(null);
  const [stockTakeOpen, setStockTakeOpen] = useState(false);
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importNote, setImportNote] = useState<string | null>(null);
  // Jira GRW-715 — a kitchen's Import is its whole menu from a file (Petpooja's, or ours); the column-by-column import stays for prices.
  const [menuOpen, setMenuOpen] = useState(false);
  const openImport = () => (counted ? setImportOpen(true) : setMenuOpen(true));
  const [deleting, setDeleting] = useState<Product | null>(null);
  // Goes up when the API says the product has changed since the question was asked: its sizes are read again.
  const [looks, setLooks] = useState(0);
  const deletingSizes = useSizesGoing(deleting, counted, looks);
  const [deletingCategory, setDeletingCategory] = useState<ProductCategory | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /*
   * Owner, 2026-12-26 — Back restores this page from the router's cache with the totals it had when it was last shown ("26
   * left" over sizes that held 27, after a save on the Sizes screen). Any list but the first of a page load reads its rows
   * again. The answer replaces the rows only if nothing on this screen changed them while it was on its way (a stock save
   * in the sheet is newer), and the open sheet's product moves with it. A read that fails says so: the old totals stay on
   * screen, so they must not pass for today's.
   */
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const categoriesRef = useRef(categories);
  categoriesRef.current = categories;
  /*
   * Blind QA, 29 Dec 2026 — `owed`: a delete got no answer, or a read failed, and no good read since: the list must be read again.
   * `reads` numbers the reads as they are sent: one that fails after a newer good one says nothing, and one sent before the last lost
   * delete (`lost`) does not settle it.
   */
  const owed = useRef(false);
  const reads = useRef({ sent: 0, good: 0, lost: 0 });
  /** The last good one, for the size rows of the open sheet. */
  const [shelfReads, setShelfReads] = useState(0);
  /** One that nothing else on the screen waits for is on its way. */
  const [reading, setReading] = useState(false);
  const readFailed = (read: number) => {
    if (read < reads.current.good) return;
    owed.current = true;
    // An open question whose delete got no answer keeps its own words.
    setError((e) => (e === t('deleteNoAnswer') ? e : t('shelfMayBeOld')));
  };
  useEffect(() => {
    // Owner, 26 Dec 2026 — back from the Sizes page, the product it was opened from is open again, on its Stock tab. Before the
    // first-list check: a Sizes page opened by its address and then "Open its stock" makes this the first list (29 Dec 2026).
    const back = takeSheet();
    const from = back ? rowsRef.current.find((p) => p.id === back) : undefined;
    if (from) openDish(from, 'stock');
    if (firstShelfOfLoad()) return;
    const asked = rowsRef.current;
    const read = ++reads.current.sent;
    api.productsAll(branchId).then(
      (next) => {
        if (rowsRef.current !== asked) return;
        setRows(next);
        setEditing((e) => (e && e !== 'new' ? (next.find((p) => p.id === e.id) ?? e) : e));
      },
      () => readFailed(read),
    );
  }, [branchId]); // t is read when a read fails; the list re-reads only when it opens or its branch changes.
  const [desk, setDesk] = useState<boolean | null>(null);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1101px)');
    const read = () => setDesk(mq.matches);
    read();
    mq.addEventListener('change', read);
    return () => mq.removeEventListener('change', read);
  }, []);

  useEffect(() => {
    if (!desk || !editing || editing === 'new') return;
    const activeEl = document.querySelector<HTMLElement>('.prd-menu-card.is-on, .prd-row-on');
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [desk, editing]);

  const live = useMemo(() => rows.filter((p) => p.active), [rows]);
  const seesCost = useMemo(() => shelfSeesCost(rows), [rows]);
  const liveCategories = useMemo(
    () => categories.map((c) => ({ ...c, count: live.filter((p) => p.categoryId === c.id).length })),
    [categories, live],
  );
  const inCategory = useMemo(() => filterShelf(rows, 'all', '', selectedCategories), [rows, selectedCategories]);
  const lowCount = useMemo(() => inCategory.filter((p) => stockTone(p) === 'low').length, [inCategory]);
  const outCount = useMemo(() => inCategory.filter((p) => stockTone(p) === 'out').length, [inCategory]);
  const worth = useMemo(() => shelfWorthMinor(inCategory), [inCategory]);
  // The summary is the whole branch's shelf; the chips below it count what the Categories filter leaves.
  const sumLow = useMemo(() => live.filter((p) => stockTone(p) === 'low').length, [live]);
  const sumOut = useMemo(() => live.filter((p) => stockTone(p) === 'out').length, [live]);
  const sumWorth = useMemo(() => shelfWorthMinor(live), [live]);
  /*
   * Stock value at cost is the Stock report's own total (Jira GRW-631: size by size, each size's cost, a size with no
   * cost left out and counted) — read from it rather than worked out a second way here. Only for whoever is sent costs
   * and may open that report; anyone else sees no such figure.
   */
  const mayValueAtCost = counted && seesCost && canStockTake;
  const [costValue, setCostValue] = useState<{ valueMinor: string | null; withoutCost: number } | null>(null);
  useEffect(() => {
    if (!mayValueAtCost) {
      setCostValue(null);
      return;
    }
    let gone = false;
    api
      .stockReport({ location: branchId, page: 1, pageSize: 1 })
      .then((r) => {
        if (!gone)
          setCostValue({ valueMinor: r.totals.sizesWithCost > 0 ? r.totals.valueMinor : null, withoutCost: r.totals.sizesWithoutCost });
      })
      .catch(() => {
        if (!gone) setCostValue(null);
      });
    return () => {
      gone = true;
    };
  }, [mayValueAtCost, branchId, rows]);
  /*
   * Owner, 2026-12-31 — a size's barcode scanned or typed on Stock: the sizes' codes are read when the screen opens (so
   * the first scan finds its product at once, not after a round trip that shows "Nothing on the shelf"), and again each
   * time a search starts, so codes made on Print labels or by Generate barcode a moment ago are found. The codes already
   * read stay until the new ones come. Only on a shop's Stock that has sizes.
   */
  const [sizeCodes, setSizeCodes] = useState<ReadonlyMap<string, readonly string[]> | undefined>(undefined);
  const searching = search.trim().length >= 2;
  const anySized = useMemo(() => rows.some(hasSizes), [rows]);
  useEffect(() => {
    if (!counted || !anySized) return;
    let live = true;
    api.importSizes(branchId).then(
      (sizes) => {
        // A test double (or an API a deploy behind) may answer something that is not a list: no size codes then.
        if (live && Array.isArray(sizes)) setSizeCodes(sizeCodesByProduct(sizes));
      },
      () => {
        // The product's own codes and names still search; only a size's code is not found.
      },
    );
    return () => {
      live = false;
    };
  }, [counted, searching, anySized, branchId]);
  const shown = useMemo(() => {
    const all = filterShelf(rows, filter, search, selectedCategories, sizeCodes);
    const found =
      !counted && menuTab === 'noRecipe'
        ? all.filter((p) => needsRecipe(p, recipes))
        : !counted && menuTab === 'noCost'
          ? all.filter((p) => lacksCost(p, recipes))
          : all;
    return searchKeepsBestFirst(search, sort, sortDir) ? found : sortShelf(found, sort, sortDir);
  }, [rows, filter, search, selectedCategories, sizeCodes, sort, sortDir, counted, menuTab, recipes]);
  // The Menu's table reads section by section, so its pages are slices of the grouped order (the sort holds inside a section).
  // The laptop's table and the phone's rows (owner, 2026-11-21) both read section by section; the laptop's Cards view does not.
  const groupedTable = !counted && (desk === true ? menuView === 'table' : true);
  const ordered = useMemo(() => (groupedTable ? groupedOrder(shown, categories) : shown), [groupedTable, shown, categories]);
  const sectionCounts = useMemo(() => {
    const known = new Set(categories.map((c) => c.id));
    const m = new Map<string, number>();
    for (const p of shown) m.set(sectionKey(p, known), (m.get(sectionKey(p, known)) ?? 0) + 1);
    return m;
  }, [shown, categories]);
  // Owner, 2026-11-20 — each section's average food cost, and the best seller's count, over every page of what is shown.
  const sectionFoodCost = useMemo(() => {
    const known = new Set(categories.map((c) => c.id));
    const pcts = new Map<string, (number | null)[]>();
    for (const p of shown) {
      const k = sectionKey(p, known);
      const list = pcts.get(k) ?? [];
      list.push(recipes?.get(p.id)?.pct ?? null);
      pcts.set(k, list);
    }
    return new Map([...pcts].map(([k, v]) => [k, averagePct(v)] as const));
  }, [shown, categories, recipes]);
  const maxSold = useMemo(() => shown.reduce((m, p) => Math.max(m, p.sold), 0), [shown]);
  const noCostCount = useMemo(
    () => (seesCost ? live.filter((p) => lacksCost(p, recipes) && matchesCategories(p, selectedCategories)).length : 0),
    [live, seesCost, selectedCategories, recipes],
  );
  const needRecipeCount = useMemo(
    () => (recipes ? rows.filter((p) => needsRecipe(p, recipes) && matchesCategories(p, selectedCategories)).length : 0),
    [rows, recipes, selectedCategories],
  );
  const remote = useServiceSuggestions(search, branchId);
  const inFilterScope = useMemo(
    () => filterShelf(rows, filter, '', selectedCategories),
    [rows, filter, selectedCategories],
  );
  const byIdInScope = useMemo(() => new Map(inFilterScope.map((p) => [p.id, p])), [inFilterScope]);
  const alsoTry = useMemo(
    () => extraSuggestions(shown, remote, search, (id) => byIdInScope.get(id)),
    [shown, remote, search, byIdInScope],
  );
  const counts: Record<ShelfFilter, number> = {
    all: inCategory.length,
    inStock: inCategory.filter((p) => stockTone(p) === 'ok').length,
    low: lowCount,
    out: outCount,
    retired: rows.filter((p) => !p.active && matchesCategories(p, selectedCategories)).length,
  };
  const noneCount = live.filter((p) => p.categoryId === null).length;
  const effectivePageSize = !counted ? 24 : PAGE_SIZE;
  const pageCount = Math.max(1, Math.ceil(shown.length / effectivePageSize));
  useEffect(() => {
    if (!jumpTo) return;
    const at = ordered.findIndex((x) => x.id === jumpTo);
    if (at >= 0) setPage(Math.floor(at / effectivePageSize) + 1);
    setJumpTo(null);
  }, [jumpTo, ordered, effectivePageSize]);
  const pageRows = ordered.slice((Math.min(page, pageCount) - 1) * effectivePageSize, Math.min(page, pageCount) * effectivePageSize);
  // QA of the overnight stack (item 12) — no top seller until something has sold: a new menu said "Top seller: Butter Naan · 0 sold".
  const topSeller = useMemo(() => {
    const selling = live.filter((p) => p.sold > 0);
    return (
      [...selling].filter((p) => !/roti|bread|steam rice/i.test(p.name)).sort((a, b) => b.sold - a.sold)[0] ??
      [...selling].sort((a, b) => b.sold - a.sold)[0] ??
      null
    );
  }, [live]);
  const totalSold = useMemo(
    () => rows.reduce((sum, p) => sum + (p.sold ?? 0), 0),
    [rows],
  );
  const pick = (f: () => void) => {
    f();
    setPage(1);
  };
  /*
   * Retail QA, 25 Dec 2026 — the laptop's side panel follows the list: a search, a chip or a category that leaves the open
   * product out of it closes the panel (it showed a product the list said did not exist). Only the owner's own picks run
   * this — a product that leaves "Low" because stock was just added to it stays open.
   */
  useEffect(() => {
    if (!desk || dates !== null) return;
    setEditing((cur) => (cur && cur !== 'new' && !shown.some((p) => p.id === cur.id) ? null : cur));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, filter, selectedCategories]);
  // Jira GRW-786 — a shelf chip (All · Low · Out) turns the date chips off, and is shown on only while none of them is.
  const pickShelf = (f: ShelfFilter) =>
    pick(() => {
      setFilter(f);
      setDates(null);
    });
  const shelfOn = (f: ShelfFilter) => filter === f && dates === null;
  const toggleCategory = (id: string) =>
    pick(() =>
      setSelectedCategories((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id])),
    );
  const clearCategories = () => pick(() => setSelectedCategories([]));
  const pickColumnSort = (col: ShelfSort) =>
    pick(() => {
      if (sort === col) setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
      else {
        setSort(col);
        setSortDir(defaultSortDir(col));
      }
    });

  useEffect(() => {
    if (savedId && (!editing || editing === 'new' || editing.id !== savedId)) setSavedId(null);
  }, [editing, savedId]);
  const refreshCategories = () =>
    api
      .productCategories(branchId)
      .then(setCategories)
      .catch(() => {});
  const saved = (p: Product, opts?: { next?: boolean }) => {
    setRows((prev) => {
      const at = prev.findIndex((x) => x.id === p.id);
      // A late answer about a product deleted meanwhile does not put it back: only the form of a new one adds a row.
      if (at < 0 && editing !== 'new') return prev;
      const next = at >= 0 ? prev.map((x) => (x.id === p.id ? p : x)) : [...prev, p];
      return [...next].sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
    });
    setSavedId(editing === 'new' ? p.id : null);
    // Retail QA, 25 Dec 2026 — the sheet closes after a new product is saved; say so, and turn to the page it landed on.
    if (editing === 'new') {
      setNotice({ text: t('addedNotice', { name: p.name }) });
      setJumpTo(p.id);
    }
    refreshSizes([p.id]);
    // Save & add next (UX review, 25 Dec 2026): the sheet stays on a new, empty product.
    // A late answer for another product must not take the place of a new form opened meanwhile (`editing` is the sheet that saved).
    if (!opts?.next) setEditing((cur) => (cur && cur !== 'new' && cur.id === p.id ? p : cur === 'new' && editing === 'new' ? p : cur));
    void refreshCategories();
    router.refresh();
  };
  /** Code review, 2026-12-29 — a throw-away on the Expired list: the shelf behind it is read again, so All · Low · Out are right on the way back. */
  const rereadShelf = () => {
    if (!owed.current) return void readShelfAgain(true);
    // A read is owed for a lost delete: that one says "Deleted …". One already on its way is older than the throw-away, and does not settle it.
    reads.current.lost = reads.current.sent;
    readIfOwed.current();
  };
  /**
   * Owner, 2026-10-18 — a file landed: read the shelf again (a hundred products arrived at once) and say what happened.
   * The dialog stays open on its own report; closing it is the owner's.
   */
  const imported = async (result: ProductImportResult) => {
    setImportNote(t('import.done', { created: result.created, updated: result.updated, stockAdded: result.stockAdded }));
    try {
      setRows(await api.productsAll(branchId));
      readIfOwed.current();
    } catch {
      router.refresh();
    }
    void refreshCategories();
  };
  const fail = (err: unknown) => setError(err instanceof ApiError && err.status < 500 ? err.message : tc('actionFailed'));
  const menuImported = async (result: MenuImportResult) => {
    setImportNote(t('menuImport.doneBody', { created: result.created, already: result.alreadyOnMenu }));
    try {
      setRows(await api.productsAll(branchId));
      readIfOwed.current();
    } catch {
      router.refresh();
    }
    void refreshCategories();
  };
  /**
   * Retail QA, 29 Dec 2026 — what a delete takes off the shelf, said in its confirm ("50 on the shelf will be removed from
   * stock"). Only where stock is counted: a menu has no shelf to speak of.
   */
  const shelfLine = (going: readonly Product[]) => (counted ? deleteShelfLine(shelfGoing(going), t, formatMoney) : undefined);
  /*
   * Re-review, 29 Dec 2026 — how many products the category confirm's button deletes: every one filed under it, retired ones too
   * (its `count` is only the ones on sale, so "Delete X & 2 items" was followed by "Deleted X and its 3 items."). "Keep" keeps
   * the same ones. Whether Confirm deletes products at all is still `count > 0`.
   */
  const categoryGoing = deletingCategory ? categoryDeleteCount(deletingCategory, rows) : 0;
  const productLine = deleting && counted ? deleteProductLine(deleting, deletingSizes, t, formatMoney) : undefined;
  const categoryLine = deletingCategory ? shelfLine(categoryDeleteTakes(deletingCategory, rows)) : undefined;
  // Blind QA, 29 Dec 2026 — after "has changed", the new numbers are read before a yes counts.
  const readFirst = useReadFirst(`${categoryGoing} ${productLine ?? categoryLine ?? ''}`, busy);
  /*
   * QA, 29 Dec 2026 — somebody else already deleted what the question is about. It said "Product not found" (or "Category not
   * found") and stayed open; after Cancel the filter and the deleted products stayed until a reload. Now it says so, closes, and
   * the list is read again.
   */
  /*
   * Code review, 29 Dec 2026 — not while "Edit / Delete" is open: a refresh that gets no answer is a full page load, and takes the prices
   * typed there with it. It is done when that closes; with a read still owed, after that read.
   */
  const refreshDue = useRef(false);
  const editOpen = useRef(bulkEditOpen);
  editOpen.current = bulkEditOpen;
  const refreshPage = () => {
    refreshDue.current = editOpen.current;
    if (!editOpen.current) router.refresh();
  };
  const closeBulkEdit = () => {
    setBulkEditOpen(false);
    editOpen.current = false;
    if (refreshDue.current && !owed.current && navigator.onLine !== false) refreshPage();
  };
  const readShelfAgain = async (unlessChanged = false): Promise<Shelf | null> => {
    const asked = rowsRef.current;
    const askedCategories = categoriesRef.current;
    const read = ++reads.current.sent;
    try {
      const [nextRows, nextCategories] = await Promise.all([api.productsAll(branchId), api.productCategories(branchId)]);
      const shelf = { products: nextRows, categories: nextCategories };
      // A newer answer is already on the screen.
      if (read < reads.current.good) return shelf;
      // A stock save, or a category added, while this was on its way is newer than the answer: ask again.
      if (unlessChanged && (rowsRef.current !== asked || categoriesRef.current !== askedCategories)) return readShelfAgain(true);
      setError((e) => (e === t('shelfMayBeOld') ? null : e));
      reads.current.good = read;
      setRows(nextRows);
      setEditing((e) => (e && e !== 'new' ? (nextRows.find((p) => p.id === e.id) ?? e) : e));
      refreshSizes(nextRows.map((p) => p.id));
      setShelfReads(read);
      setCategories(nextCategories);
      const there = new Set(nextCategories.map((c) => c.id));
      setSelectedCategories((prev) => prev.filter((id) => there.has(id) || id === NO_CATEGORY || id.startsWith(BRAND_PREFIX)));
      if (read > reads.current.lost) {
        owed.current = false;
        unsure.current = new Set();
      }
      // Review, 29 Dec 2026 — only now: with no connection a refresh becomes a full page load, and the offline page takes the notice away.
      refreshPage();
      return shelf;
    } catch {
      readFailed(read);
      return null;
    }
  };
  /**
   * Review, 29 Dec 2026 — the products and categories of a delete that got no answer. It may have gone through: then the next try finds
   * them gone, and says they are deleted, not that somebody else did it. "Edit / Delete" shares it.
   */
  const unsure = useRef<ReadonlySet<string>>(new Set());
  const answerLost = (ids: readonly string[]) => {
    unsure.current = new Set([...unsure.current, ...ids]);
    owed.current = true;
    reads.current.lost = reads.current.sent;
    // "Edit / Delete" was closed while its delete was on the way: no question is left to close.
    readIfOwed.current();
  };
  /** The delete was refused, or got no answer: then it may have gone through, and the question says that. */
  const deleteFailed = (err: unknown, ids: readonly string[]) => {
    if (!noAnswer(err)) return fail(err);
    answerLost(ids);
    setError(t('deleteNoAnswer'));
  };
  /** Black-box QA, 29 Dec 2026 — the open question's delete got no answer: it is read for by itself (use-read-if-owed.ts). */
  const lost = error === t('deleteNoAnswer');
  /** The question as it is when that read has answered: it may have been closed meanwhile. */
  const openNow = useRef({ deleting, deletingCategory, lost });
  openNow.current = { deleting, deletingCategory, lost };
  const readIfOwed = useReadIfOwed(deleting === null && deletingCategory === null && !bulkEditOpen, busy || reading, async () => {
    if (!owed.current) return;
    const before = { products: rowsRef.current, categories };
    const maybe = unsure.current;
    setReading(true);
    const now = await readShelfAgain(true);
    setReading(false);
    if (!now) return;
    const went = lostWent(before, now, maybe, t);
    if (went) {
      // Still this person's own delete, for a question that was opened again before the answer came.
      unsure.current = new Set([...unsure.current, ...went.ids]);
      setEditing((e) => (e && e !== 'new' && went.ids.includes(e.id) ? null : e));
      setNotice({ text: went.line });
    }
    const open = openNow.current;
    // `owed` still: the question's delete was lost after this read was sent, and the next one is about it.
    if (!open.lost || owed.current) {
      // A question opened while this read was on its way has new numbers under it: no yes until they can be read.
      if (open.deleting || open.deletingCategory) readFirst.lookAgain();
      return;
    }
    // It is gone: nothing is left to ask. Still there: the same question, with the numbers as they are now.
    const product = now.products.find((p) => p.id === open.deleting?.id) ?? null;
    const category = now.categories.find((c) => c.id === open.deletingCategory?.id) ?? null;
    setDeleting(product);
    setDeletingCategory(category);
    setError(product || category ? tc('actionFailed') : null);
    readFirst.lookAgain();
    setLooks((n) => n + 1);
  }, lost);
  // Jira GRW-797 — the bills this device kept are sent, and took their stock: the list is read once, never under an open question.
  useKeptSent(() => {
    owed.current = true;
    readIfOwed.current();
  });
  /** Not `disabled` while it reads: that would drop the focus out of the dialog. */
  const tryAgain = (
    <button type="button" className="mnu-undo" aria-disabled={reading} onClick={() => (reading ? undefined : readIfOwed.current())}>
      {t('sizesList.retry')}
    </button>
  );
  const refusal = lost ? (
    <>
      {error} {tryAgain}
    </>
  ) : (
    error
  );
  const productIsGone = async (gone: Product) => {
    setRows((prev) => prev.filter((x) => x.id !== gone.id));
    setDeleting(null);
    setEditing(null);
    setNotice({ text: t(unsure.current.has(gone.id) ? 'deletedNotice' : 'goneNotice', { name: gone.name }) });
    await readShelfAgain();
  };
  /*
   * QA judge, 29 Dec 2026 — the product holds another count than the question showed (8 shown, 3 sold meanwhile). Nothing was
   * deleted: the list and the sizes are read again, and the question stays open with the new count and says why.
   */
  const askProductAgain = async (gone: Product, refusal: unknown) => {
    readFirst.lookAgain();
    setLooks((n) => n + 1);
    const maybe = unsure.current;
    const next = await readShelfAgain();
    if (next === null) {
      fail(refusal);
      return;
    }
    // Every product is known again: one that goes from here on is somebody else's delete. A category deleted here stays this person's.
    unsure.current = new Set(categories.filter((c) => maybe.has(c.id)).map((c) => c.id));
    const now = next.products.find((x) => x.id === gone.id);
    if (now) {
      setDeleting(now);
      setError(t('changedLookAgain'));
    } else await productIsGone(gone);
  };
  const remove = async () => {
    if (!deleting) return;
    const gone = deleting;
    setBusy(true);
    setError(null);
    try {
      await api.deleteProduct(deleting.id, counted ? productShown(deleting, deletingSizes) : undefined);
      setRows((prev) => prev.filter((x) => x.id !== deleting.id));
      setDeleting(null);
      setEditing(null);
      // No Undo: a deleted product cannot be brought back (the API has no restore), so the line only says what happened.
      setNotice({ text: t('deletedNotice', { name: gone.name }) });
      void refreshCategories();
      router.refresh();
    } catch (err) {
      if (productGone(err)) await productIsGone(gone);
      else if (productChanged(err)) await askProductAgain(gone, err);
      else {
        deleteFailed(err, [gone.id]);
      }
    } finally {
      setBusy(false);
    }
  };
  /**
   * Owner, 2026-11-20 — take a dish off the menu (or put it back) from its row, without opening it. Not a delete: the
   * dish keeps its bills and its recipe, and the line that says so carries an Undo.
   */
  const toggleActive = async (p: Product, undoing = false) => {
    setNotice(null);
    try {
      const updated = await api.updateProduct(p.id, { active: !p.active });
      saved(updated);
      if (!undoing) {
        setNotice({
          // Develop QA 2026-11-21, finding 7 — "and its recipe" only when it has one.
          text: updated.active
            ? tm('putBackDone', { name: updated.name })
            : (recipes?.get(p.id)?.state ?? 'none') !== 'none'
              ? tm('takenOffDone', { name: updated.name })
              : tm('takenOffNoRecipe', { name: updated.name }),
          undo: () => void toggleActive(updated, true),
        });
      }
    } catch (err) {
      setNotice({ text: err instanceof ApiError && err.status < 500 ? err.message : tc('actionFailed') });
    }
  };
  const pickTab = (tab: MenuTab) =>
    pick(() => {
      setMenuTab(tab);
      setFilter(tab === 'retired' ? 'retired' : 'all');
    });
  const addCategory = async (name: string) => {
    const c = await api.createProductCategory(branchId, name);
    setCategories((prev) => [...prev, c]);
  };
  const renameCategory = async (c: ProductCategory, name: string) => {
    const updated = await api.renameProductCategory(branchId, c.id, name);
    setCategories((prev) => prev.map((x) => (x.id === updated.id ? { ...x, name: updated.name } : x)));
    setRows((prev) => prev.map((p) => (p.categoryId === updated.id ? { ...p, categoryName: updated.name } : p)));
    router.refresh();
  };
  /*
   * Blind QA, 29 Dec 2026 — the category holds other products than the question named (someone filed one under it, or moved one
   * out), or other pieces than it showed. Nothing was deleted. The list and the categories are read again, so the question stays open with the new numbers and
   * says why. If the read fails, the server's own sentence is shown.
   *
   * Code review, 29 Dec 2026 — a category that is gone at that read closes the question with a notice and leaves no error: the
   * refusal stayed set, and the next delete question opened with it.
   */
  const askCategoryAgain = async (gone: ProductCategory, refusal: unknown) => {
    readFirst.lookAgain();
    const next = await readShelfAgain();
    if (next === null) {
      fail(refusal);
      return;
    }
    const now = next.categories.find((c) => c.id === gone.id) ?? null;
    setDeletingCategory(now);
    if (now) setError(t('categories.changedLookAgain'));
    else {
      setError(null);
      setNotice({ text: t('categories.goneNotice', { name: gone.name }) });
    }
  };
  /*
   * Code review, 29 Dec 2026 — a delete question never opens with the last one's refusal on it. The "counts may be out of date"
   * warning of a failed re-read stays: it is about the numbers this question gives.
   */
  const forgetRefusal = () => setError((e) => (e === t('shelfMayBeOld') ? e : null));
  const askDelete = (p: Product) => {
    forgetRefusal();
    readFirst.fresh();
    setDeleting(p);
  };
  const askDeleteCategory = (c: ProductCategory) => {
    forgetRefusal();
    readFirst.fresh();
    setDeletingCategory(c);
  };
  const categoryIsGone = async (gone: ProductCategory) => {
    const mine = unsure.current.has(gone.id);
    const items = rows.filter((p) => p.categoryId === gone.id);
    setDeletingCategory(null);
    setCategories((prev) => prev.filter((c) => c.id !== gone.id));
    setSelectedCategories((prev) => prev.filter((id) => id !== gone.id));
    const now = await readShelfAgain();
    // Its items are named only when the list says they went: the request whose answer was lost may have been "Delete category only".
    setNotice({ text: mine ? categoryDeletedLine(gone.name, now ? notIn(now.products, items) : 0, t) : t('categories.goneNotice', { name: gone.name }) });
  };
  const removeCategory = async (deleteProducts = false) => {
    if (!deletingCategory) return;
    const gone = deletingCategory;
    // Every product filed under it, retired ones too: what the server deletes with it when asked to.
    const inIt = rows.filter((p) => p.categoryId === gone.id).length;
    // Blind QA, 29 Dec 2026 — the products the question named: the server deletes those and no others, or refuses.
    const named = deleteProducts ? categoryDeleteTakes(gone, rows).map((p) => p.id) : undefined;
    // QA judge, 29 Dec 2026 — and the shelf it showed: 4 sold since, or 50 more received, and it asks again.
    const shown = deleteProducts && counted ? shelfShown(categoryDeleteTakes(gone, rows)) : undefined;
    setBusy(true);
    setError(null);
    try {
      await api.deleteProductCategory(branchId, gone.id, { deleteProducts, productIds: named, shown });
      setCategories((prev) => prev.filter((c) => c.id !== deletingCategory.id));
      if (deleteProducts) {
        setRows((prev) => prev.filter((p) => p.categoryId !== deletingCategory.id));
      } else {
        setRows((prev) => prev.map((p) => (p.categoryId === deletingCategory.id ? { ...p, categoryId: null, categoryName: null } : p)));
      }
      setSelectedCategories((prev) => prev.filter((id) => id !== deletingCategory.id));
      setDeletingCategory(null);
      // Code review, 29 Dec 2026 — this delete said nothing afterwards, where "Edit / Delete" said "2 items deleted."
      setNotice({ text: categoryDeletedLine(gone.name, deleteProducts ? inIt : 0, t) });
      router.refresh();
    } catch (err) {
      if (categoryGone(err)) await categoryIsGone(gone);
      else if (deleteProducts && categoryChanged(err)) await askCategoryAgain(gone, err);
      else {
        deleteFailed(err, [gone.id, ...(named ?? [])]);
      }
    } finally {
      setBusy(false);
    }
  };

  const stockTakeSaved = (updated: Product[]) => {
    setRows((prev) => {
      const byId = new Map(updated.map((p) => [p.id, p]));
      const seen = new Set(prev.map((x) => x.id));
      const next = [...prev.map((x) => byId.get(x.id) ?? x), ...updated.filter((p) => !seen.has(p.id))];
      return next.sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
    });
    refreshSizes(updated.map((p) => p.id));
    setEditing((cur) => {
      if (!cur || cur === 'new') return cur;
      return updated.find((p) => p.id === cur.id) ?? cur;
    });
    router.refresh();
  };

  /*
   * QA 2026-11-30 (D3–D7) — the shelf's one job is finding a product and seeing how many are left. Six equal buttons
   * on a phone (and seven in a laptop's header) pushed the first product 46% down the screen, so the jobs done now and
   * then are words in ONE menu: ⋮ beside the search on a phone, "More" in a laptop's header. Count stock stays a button
   * on a laptop, where there is room. "Sell product" is gone from a shop's Stock: the POS button already sells.
   */
  const isStock = heading !== undefined;
  const openCount = () => {
    setEditing((cur) => (cur === 'new' ? null : cur));
    setStockTakeOpen(true);
  };
  const mayCount = counted && live.length > 0 && canStockTake && writable;
  const sellHere = live.length > 0 && tillOpen && !(counted && isStock);
  const go = (href: string) => () => router.push(href);
  const shelfTools: KebabItem[] = counted
    ? [
        ...(isStock && canStockTake
          ? [
              { label: t('labelsLink'), onSelect: go(`/stock/labels?location=${encodeURIComponent(branchId)}`) },
              { label: t('pricesLink'), onSelect: go('/stock/prices') },
              { label: t('stockReport.open'), onSelect: go('/stock/report') },
            ]
          : []),
        ...(isStock && deliveriesLink
          ? [
              ...(seesCostHere ? [{ label: t('stockCameInLink'), onSelect: go('/stock/deliveries?new=1') }] : []),
              { label: t('deliveriesLink'), onSelect: go('/stock/deliveries') },
            ]
          : []),
        ...(isStock && ordersLink ? [{ label: t('ordersLink'), onSelect: go('/stock/orders') }] : []),
        ...(isStock && suppliersLink ? [{ label: t('suppliersLink'), onSelect: go('/stock/suppliers') }] : []),
        ...(isStock && toPayLink ? [{ label: t('toPayLink'), onSelect: go('/stock/to-pay') }] : []),
        ...(isStock && findBatchLink && canStockTake ? [{ label: t('findBatchLink'), onSelect: go('/stock/find-batch') }] : []),
        ...(canStockTake && writable
          ? [
              { label: t('bulkTable.open'), onSelect: () => setBulkEditOpen(true) },
              { label: t('import.open'), onSelect: openImport },
            ]
          : []),
        ...(counts.retired > 0 ? [{ label: t('toolsRetired', { n: counts.retired }), onSelect: () => pick(() => setFilter('retired')) }] : []),
      ]
    : [];
  // A phone's header has no room for Count stock (or a salon's Sell): they lead the same menu there.
  const phoneTools: KebabItem[] = [
    ...(mayCount ? [{ label: t('stockTake.open'), onSelect: openCount }] : []),
    ...(counted && isStock && canStockTake ? [{ label: t('reorderLow'), onSelect: go('/stock/order') }] : []),
    ...(counted && sellHere ? [{ label: t('sell'), onSelect: go('/products/sell?from=products') }] : []),
    ...shelfTools,
  ];
  /* All, Low and Out — the three a shop reaches for. "In stock" is All less Out, and Retired is in the menu; either one
     still shows as a chip while it is the one chosen (a link from Home can open on it), so the screen says what it shows. */
  const shelfChipFilters: ShelfFilter[] = ['all', 'low', 'out', ...(filter === 'inStock' || filter === 'retired' ? [filter] : [])];
  /*
   * Stock redesign 2026-11-30 — a product's own ⋮: Generate barcode (one product, or each of its sizes with none) and
   * Print label (the labels page opened on it). For whoever may change the shelf, on a shop's Stock only.
   */
  const rowMenuOn = counted && isStock && canStockTake && writable;
  const generateFor = async (p: Product) => {
    setNotice(null);
    try {
      const made = await api.makeBarcodes(branchId, p.id);
      const n = made.products + made.sizes;
      setNotice({ text: n > 0 ? t('rowMenu.made', { n, name: p.name }) : t('rowMenu.none', { name: p.name }) });
      if (n > 0) {
        try {
          setRows(await api.productsAll(branchId));
          readIfOwed.current();
        } catch {
          router.refresh();
        }
        refreshSizes([p.id]);
      }
    } catch (err) {
      setNotice({ text: err instanceof ApiError && err.status < 500 ? err.message : tc('actionFailed') });
    }
  };
  const rowTools = (p: Product): KebabItem[] =>
    rowMenuOn && p.active
      ? [
          ...(hasSizes(p) || !p.barcode ? [{ label: t('rowMenu.generate'), onSelect: () => void generateFor(p) }] : []),
          { label: t('rowMenu.print'), onSelect: go(`/stock/labels?location=${encodeURIComponent(branchId)}&product=${encodeURIComponent(p.id)}`) },
        ]
      : [];

  // Jira GRW-737 — a kitchen's Menu has a second half, its raw materials: the two tabs sit under the heading (drawn only where they apply).
  const header = (
    <>
    <PageHeader
      title={heading ?? t('title')}
      subtitle={!counted ? t('uncountedSubtitle') : heading !== undefined ? t('stockSubtitle') : t('subtitle')}
      subtitleAsInfo
      actions={
        <>
          {/*
            Not in the header on a phone: with Sell, Count stock, Add and the avatar it made the header three rows at
            344px. It is a destination, not an action, and the same report is a link on Home's money card and in
            Reports — the call made for Returns on the Orders header (QA 2026-10-28).
          */}
          {counted ? (
            <>
              {mayCount ? (
                <button type="button" className="btn btn-ghost desktop-only" onClick={openCount}>
                  {t('stockTake.open')}
                </button>
              ) : null}
              <MenuKebab className="desktop-only prd-more" text={t('moreButton')} label={tm('moreTools')} items={shelfTools} />
            </>
          ) : heading !== undefined && canStockTake ? (
            <Link className="btn btn-ghost desktop-only" href="/stock/prices">
              {t('pricesLink')}
            </Link>
          ) : null}
          {/* The till is Bookings' and Stock's, not this screen's page: drawn when the role may open it, and the business may write. */}
          {sellHere ? (
            <Link className={`btn btn-ghost ${counted ? 'desktop-only' : ''}`} href="/products/sell?from=products">
              <IconCart /> {t(counted ? 'sell' : 'sellUncounted')}
            </Link>
          ) : null}
        <WriteOnly>
          <button type="button" className="btn" onClick={() => openDish('new')}>
            <IconPlus /> {t(counted ? 'add' : 'addUncounted')}
          </button>
        </WriteOnly>
        </>
      }
    />
    </>
  );
  /*
   * A kitchen's two figures. "Stock value" is a count times a price and "Running low" and "Out of stock" are a
   * count outright, so all three are left out; what is left is what a menu actually tells you — how many dishes
   * are on it and how many have been taken off.
   */
  const uncountedStrip = (
    <div className="prd-strip prd-strip-2 mnu-strip" role="list">
      <div role="listitem" className="prd-stat-cell">
        <button
          type="button"
          className={`prd-stat prd-stat-tap prd-stat-products mnu-stat ${menuTab === 'all' ? 'is-on' : ''}`}
          aria-pressed={menuTab === 'all'}
          onClick={() => pickTab('all')}
        >
          <span className="mnu-stat-icon" aria-hidden="true">
            <IconPos />
          </span>
          <span className="prd-stat-l">{t('strip.onMenu')}</span>
          <span className="prd-stat-n">{live.filter((p) => matchesCategories(p, selectedCategories)).length}</span>
          <span className="prd-stat-sub">{t('activeOnPos')}</span>
        </button>
      </div>
      <div className="prd-stat prd-stat-cats mnu-stat" role="listitem">
        <span className="mnu-stat-icon" aria-hidden="true">
          <IconGrid />
        </span>
        <span className="prd-stat-l">{t('menuSections')}</span>
        <span className="prd-stat-n">{liveCategories.length}</span>
        <span className="prd-stat-sub">
          {liveCategories
            .slice(0, 3)
            .map((c) => c.name)
            .join(' · ') || t('allDishes')}
        </span>
      </div>
      <div className="prd-stat prd-stat-worth mnu-stat" role="listitem">
        <span className="mnu-stat-icon" aria-hidden="true">
          <IconTrendUp />
        </span>
        <span className="prd-stat-l">{topSeller ? t('topSeller') : t('cols.sold')}</span>
        <span className={`prd-stat-n${topSeller ? ' prd-stat-name' : ''}`}>{topSeller ? topSeller.name : totalSold}</span>
        <span className="prd-stat-sub">
          {topSeller ? `${t('sold', { n: topSeller.sold })} · ${formatMoney(topSeller.priceMinor)}` : t('soldAcrossMenu', { sold: t('sold', { n: totalSold }) })}
        </span>
      </div>
    </div>
  );
  /** Owner, 2026-11-20 — the Menu's tabs: what is on it, what still needs a recipe (where recipes are on), what was taken off. */
  const menuTabs = (
    <div className="mnu-tabs" role="tablist" aria-label={tm('tabsAria')}>
      {(['all', ...(recipesOn ? (['noRecipe'] as const) : []), ...(seesCost ? (['noCost'] as const) : []), 'retired'] as const).map((tab) => (
        <button
          key={tab}
          type="button"
          role="tab"
          aria-selected={menuTab === tab}
          className={`mnu-tab ${menuTab === tab ? 'is-on' : ''} ${(tab === 'noRecipe' && needRecipeCount > 0) || (tab === 'noCost' && noCostCount > 0) ? 'is-warn' : ''}`}
          onClick={() => pickTab(tab)}
        >
          <span className="mnu-tab-long">{tm(`tabs.${tab}`)}</span>
          {/* A 344px phone has room for the three tabs only in shorter words. */}
          <span className="mnu-tab-short" aria-hidden="true">
            {tm(`tabsShort.${tab}`)}
          </span>
          <span className="mnu-tab-n">{tab === 'all' ? live.filter((p) => matchesCategories(p, selectedCategories)).length : tab === 'noRecipe' ? needRecipeCount : tab === 'noCost' ? noCostCount : counts.retired}</span>
        </button>
      ))}
    </div>
  );
  const anyFilter = search.trim().length > 0 || selectedCategories.length > 0 || menuTab !== 'all';
  const clearFilters = anyFilter ? (
    <button
      type="button"
      className="mnu-clear"
      onClick={() =>
        pick(() => {
          setSearch('');
          setSelectedCategories([]);
          setMenuTab('all');
          setFilter('all');
        })
      }
    >
      {tm('clearFilters')}
    </button>
  ) : null;
  const noticeLine = notice ? (
    <div className="banner mnu-notice" role="status">
      <span>{notice.text}</span>
      {notice.undo ? (
        <button
          type="button"
          className="mnu-undo"
          onClick={() => {
            const undo = notice.undo;
            setNotice(null);
            undo?.();
          }}
        >
          {tm('undo')}
        </button>
      ) : null}
    </div>
  ) : null;
  /*
   * Owner's review 2026-11-13 — on a phone the four tiles cost 119px and said what the chips say a row below
   * (Running low / Out of stock are the Low / Out chips); the two figures that were only here are one line now.
   */
  /*
   * Stock redesign, phone, 2026-11-30 (owner: "build the layout fixes") — what the shelf is worth, in one card of two
   * figures. The counts are not repeated here: the All · Low · Out tabs under the search already say them.
   */
  const phoneSummary = (
    <div className="prd-psum" role="list" aria-label={t('strip.label')}>
      {costValue?.valueMinor ? (
        <div className="prd-psum-cell" role="listitem">
          <span className="prd-psum-l">{t('strip.atCost')}</span>
          <strong className="prd-psum-n">{formatMoney(wholeRupees(costValue.valueMinor))}</strong>
        </div>
      ) : null}
      <div className="prd-psum-cell" role="listitem">
        <span className="prd-psum-l">{t('strip.worth')}</span>
        <strong className="prd-psum-n">{formatMoney(wholeRupees(sumWorth))}</strong>
      </div>
    </div>
  );
  /** Stock redesign 2026-11-30 — Reorder low stock is a link in the tools, not a word in the menu: it is a daily job. */
  const reorderLink =
    counted && isStock && canStockTake ? (
      <Link className="prd-reorder-link" href="/stock/order">
        <IconCart /> {t('reorderLow')}
      </Link>
    ) : null;
  const sumCell = (key: string, icon: ReactNode, label: string, value: string, tone?: 'low' | 'out', note?: string) => (
    <div key={key} role="listitem" className={`prd-sum-cell${tone ? ` is-${tone}` : ''}`}>
      <span className="prd-sum-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="prd-sum-text">
        <span className="prd-sum-l">{label}</span>
        <span className="prd-sum-n">{value}</span>
        {note ? <span className="prd-sum-note">{note}</span> : null}
      </span>
    </div>
  );
  /** Stock redesign 2026-11-30 — the laptop's one-line summary of the branch's shelf: five figures, each with its word. */
  const summary = (
    <div className="prd-sum" role="list" aria-label={t('strip.label')}>
      {sumCell('products', <IconPackage />, t('strip.products'), String(live.length))}
      {sumCell('low', <IconAlert />, t('strip.low'), String(sumLow), sumLow > 0 ? 'low' : undefined)}
      {sumCell('out', <IconXCircle />, t('strip.out'), String(sumOut), sumOut > 0 ? 'out' : undefined)}
      {costValue
        ? sumCell(
            'cost',
            <IconLayers />,
            t('strip.atCost'),
            costValue.valueMinor ? formatMoney(wholeRupees(costValue.valueMinor)) : '—',
            undefined,
            costValue.withoutCost > 0 ? t('strip.noCostNote', { count: costValue.withoutCost }) : undefined,
          )
        : null}
      {sumCell('worth', <IconTag />, t('strip.worth'), formatMoney(wholeRupees(sumWorth)))}
    </div>
  );
  // A counted shelf has no figure cards (QA 2026-11-30, D5): the one line under its chips says the count and the worth.
  const strip = uncountedStrip;
  const searchBox = (
    <label className="search-wrap prd-search">
      <IconSearch />
      <input
        type="search"
        className="search-input search-input-bare"
        placeholder={t(counted ? 'searchPlaceholder' : 'searchUncounted')}
        value={search}
        onChange={(e) => pick(() => setSearch(e.target.value))}
      />
      <SearchClear value={search} onClear={() => pick(() => setSearch(''))} onVoice={(val) => pick(() => setSearch(val))} />
    </label>
  );
  /**
   * Owner, 2026-11-21 — the whole menu as one WhatsApp message (`menu-share.ts`): what is on the menu now, in the
   * sections the Categories filter shows. Built inside the tap, so WhatsApp's tab is not a blocked pop-up.
   */
  const shareSession = useShareSession();
  const shareText = useShareTextOnWhatsApp();
  const menuText = () => {
    const branch = shareSession.branches.find((b) => b.id === branchId);
    const tz = shareSession.timezone;
    return menuShareText(
      live.filter((p) => matchesCategories(p, selectedCategories)),
      categories,
      {
        businessName: shareSession.businessName,
        branchName: shareSession.branches.length > 1 ? (branch?.name ?? null) : null,
        phone: branch?.phone ?? shareSession.businessPhone,
        dateText: DateTime.now().setZone(tz).setLocale(shareSession.lang === 'hi' ? 'hi' : 'en-IN').toFormat('d LLL yyyy'),
      },
      {
        title: (business) => tm('share.title', { business }),
        order: (phone) => tm('share.order', { phone }),
        asOf: (date) => tm('share.asOf', { date }),
        half: tm('share.half'),
        full: tm('share.full'),
        other: t('categories.none'),
      },
    );
  };
  const shareMenu = () => {
    const text = menuText();
    const branch = shareSession.branches.find((b) => b.id === branchId);
    // Develop QA 2026-11-21, L3 — a menu with no number to order on asks first.
    if (text) void shareText.share(text, { reachable: sharePhone(branch?.phone ?? shareSession.businessPhone) != null });
  };
  const hasMenuToShare = !counted && live.some((p) => matchesCategories(p, selectedCategories));
  const alsoTryRow =
    alsoTry.length > 0 ? (
      <div className="also-try">
        <span className="also-try-label">{tc('alsoTry')}</span>
        <div className="also-try-chips">
          {alsoTry.map((p) => (
            <button key={p.id} type="button" className="also-try-chip" onClick={() => pick(() => setSearch(p.name))}>
              {p.name}
            </button>
          ))}
        </div>
      </div>
    ) : null;
  // Jira GRW-770 (BR-04) — the brands in use at this branch, for the filter beside Categories.
  const brands = brandCounts(live);
  const categoriesDropdown =
    liveCategories.length > 0 || noneCount > 0 || writable ? (
      <ProductCategoriesDropdown
        fixedMenu={desk === false && counted}
        selected={selectedCategories}
        categories={liveCategories}
        brands={counted ? brands : undefined}
        noneCount={noneCount}
        onToggle={toggleCategory}
        onClear={clearCategories}
        onAdd={writable ? addCategory : undefined}
        onRename={writable ? renameCategory : undefined}
        onDelete={writable ? askDeleteCategory : undefined}
      />
    ) : null;
  const chips = (
    <div className="prd-chips" role="group" aria-label={t('filters.label')}>
      {(counted ? shelfChipFilters : UNCOUNTED_FILTERS).map((f) => (
        <button
          key={f}
          type="button"
          className={`prd-chip ${shelfOn(f) ? 'prd-chip-on' : ''} ${f === 'low' && counts.low > 0 ? 'prd-chip-warn' : ''}`}
          aria-pressed={shelfOn(f)}
          onClick={() => pickShelf(f)}
        >
          {t(`filters.${f}`)} <span className="prd-chip-n">{counts[f]}</span>
        </button>
      ))}
    </div>
  );
  const datesOn = counted && (dates !== null || rows.some((p) => p.hasExpiry));
  const dateChips = datesOn ? (
    <div className="prd-chips exs-chips" role="group" aria-label={t('filters.datesLabel')}>
      {(['expired', 'week', 'soon'] as const).map((f) => (
        <button
          key={f}
          type="button"
          className={`prd-chip ${dates === f ? 'prd-chip-on' : ''}`}
          aria-pressed={dates === f}
          onClick={() => pick(() => setDates((d) => (d === f ? null : f)))}
        >
          {t(`filters.${f}`)}
        </button>
      ))}
    </div>
  ) : null;
  const expiring = dates ? (
    <ExpiringBatches
      branchId={branchId}
      when={dates}
      search={search}
      isOwner={session?.role === null || session?.role === undefined || session?.role === 'owner'}
      writable={writable}
      onOpen={
        writable
          ? (id) => {
              const p = rows.find((r) => r.id === id);
              if (p) openDish(p);
            }
          : undefined
      }
      onShelfChanged={rereadShelf}
    />
  ) : null;
  const sortReversed = sortDir !== defaultSortDir(sort);
  const sortBox = (
    <label className="prd-sort">
      <span className="prd-sort-l">{t('sort.label')}</span>
      <select
        value={sortReversed ? `${sort}:${sortDir}` : sort}
        onChange={(e) => {
          const next = e.target.value as ShelfSort;
          pick(() => {
            setSort(next);
            setSortDir(defaultSortDir(next));
          });
        }}
      >
        {sortReversed ? (
          <option value={`${sort}:${sortDir}`} disabled>
            {sort === 'sold' ? t('sort.sold') : t(`cols.${sort === 'name' ? 'product' : sort}`, { product: nouns.Product })} ({sortDir === 'desc' ? '↓' : '↑'})
          </option>
        ) : null}
        {(counted ? SHELF_SORTS : UNCOUNTED_SORTS).filter((s) => seesCost || s !== 'cost').map((s) => (
          <option key={s} value={s}>
            {t(`sort.${s}`)}
          </option>
        ))}
      </select>
    </label>
  );
  const isOn = (p: Product) => Boolean(editing && editing !== 'new' && editing.id === p.id);
  const pill = (p: Product) => {
    const tone = stockTone(p);
    // A kitchen's dish is either on the menu or off it; "out of stock" and "running low" are a count.
    if (!counted) return <span className={`prd-pill prd-pill-${p.active ? 'ok' : 'off'}`}>{p.active ? t('strip.onMenu') : t('strip.offMenu')}</span>;
    return p.active ? (
      <span className={`prd-pill prd-pill-${tone}`}>{tone === 'out' ? t('outOfStock') : tone === 'low' ? lowWords(p, t) : t('inStock')}</span>
    ) : (
      <span className="prd-pill prd-pill-off">{t('retired')}</span>
    );
  };
  const nothing = (
    <div className="empty">
      {search.trim().length >= 2 ? t('noMatch', { q: search.trim() }) : !counted && menuTab === 'noRecipe' ? tm('noneNeedRecipe') : !counted && menuTab === 'noCost' ? tm('noneNeedCost') : !counted && filter === 'all' ? t('filters.none.uncounted') : t(`filters.none.${filter}`)}
      {/* Retail QA, 25 Dec 2026 — the way out of an empty search is one tap, not finding the small × in the box. */}
      {search.trim().length > 0 ? (
        <button type="button" className="btn btn-ghost prd-clear-search" onClick={() => pick(() => setSearch(''))}>
          {tc('clearSearch')}
        </button>
      ) : null}
    </div>
  );
  /** The stock cell: the count and its state in words, with a mark beside low and out — never the colour alone. */
  const stockPill = (p: Product, retired: ReactNode) => {
    if (!p.active) return <span className="prd-pill prd-pill-off">{retired}</span>;
    const tone = stockTone(p);
    return (
      <span className={`prd-pill prd-pill-${tone}`}>
        {tone === 'low' ? <IconAlert /> : tone === 'out' ? <IconXCircle /> : null}
        {tone === 'out' ? t('outOfStock') : tone === 'low' ? lowWords(p, t) : t('stock', { n: p.stock })}
      </span>
    );
  };
  const sizesPanel = (p: Product) => {
    const got = sizeCache.get(p.id);
    if (got === undefined) {
      return (
        <p className="prd-sizes-msg" role="status">
          {t('sizesList.loading')}
        </p>
      );
    }
    if (got === 'error') {
      return (
        <p className="prd-sizes-msg" role="alert">
          {t('sizesList.failed')}{' '}
          <button type="button" className="prd-sizes-retry" onClick={() => loadSizes(p.id)}>
            {t('sizesList.retry')}
          </button>
        </p>
      );
    }
    const onSale = got.variants.filter((v) => v.active);
    if (onSale.length === 0) return <p className="prd-sizes-msg">{t('sizesList.none')}</p>;
    return (
      <div className="prd-sizes">
        <span className="prd-sizes-h">{got.axes.map((a) => a.name).join(' / ') || t('sizesList.title')}</span>
        <ul className="prd-sizes-list">
          {onSale.map((v) => {
            const tone = sizeTone(v.stock - notForSale(v), p.lowStockAt);
            const why = tone === 'ok' ? '' : notForSaleWords(v, t);
            return (
              <li key={v.id} className={`prd-size is-${tone}`}>
                {tone === 'low' ? <IconAlert /> : tone === 'out' ? <IconXCircle /> : null}
                <span className="prd-size-l">{v.option2 ? `${v.option1} / ${v.option2}:` : `${v.option1}:`}</span>
                <strong className="prd-size-n">{v.stock}</strong>
                {tone !== 'ok' ? <span className="prd-size-w">{tone === 'out' ? t('outOfStock') : t('filters.low')}</span> : null}
                {why ? <span className="prd-size-w">{why}</span> : null}
              </li>
            );
          })}
        </ul>
      </div>
    );
  };
  /*
   * Stock redesign, phone, 2026-11-30 — one row a product: the name, its category and SKU, the price and what it cost
   * with the margin, and on the right how many are left with the state in words. Its ⋮ sits in the corner, clear of
   * the figures; a product with sizes has a bar under it that opens them in place.
   */
  const statusWord = (p: Product, tone: 'ok' | 'low' | 'out') =>
    !p.active ? t('retired') : tone === 'out' ? t('outOfStock') : tone === 'low' ? t('lowStockWord') : t('inStock');
  const list =
    shown.length === 0 ? (
      nothing
    ) : (
      <ul className="prd-list">
        {pageRows.map((p) => {
          const sized = counted && hasSizes(p);
          const open = sized && openSizes.has(p.id);
          const tone = stockTone(p);
          const tools = rowTools(p);
          const priceNum = Number(p.priceMinor);
          const costNum = p.costMinor != null ? Number(p.costMinor) : null;
          const pct = costNum != null && priceNum > 0 ? Math.round(((priceNum - costNum) / priceNum) * 100) : null;
          // Jira GRW-770 — the brand leads: it is what a shop says first ("a Yonex racket").
          const sub = [p.brand, p.categoryName, p.sku].filter(Boolean).join(' • ');
          const short = sizesShort(p);
          const why = p.active && counted && tone !== 'ok' ? notForSaleWords(p, t) : '';
          return (
            <li key={p.id} className={`prd-row prd-row2 ${p.active ? '' : 'prd-row-retired'} ${sized ? 'has-sizes' : ''} ${open ? 'is-open' : ''} ${tools.length ? 'has-menu' : ''}`}>
              <button
                type="button"
                className={`prd-row-tap prd-row2-tap ${isOn(p) ? 'is-on' : ''}`}
                aria-current={isOn(p) ? 'true' : undefined}
                onClick={() => (writable ? openDish(p) : undefined)}
                disabled={!writable}
              >
                <ProductPhoto className="prd-photo" product={p} />
                <span className="prd-row2-main">
                  <span className="prd-row2-name">{p.name}</span>
                  {sub ? <span className="prd-row2-sub">{sub}</span> : null}
                  <span className="prd-row2-money">
                    <span className="prd-row2-price">{formatMoney(p.priceMinor)}</span>
                    {seesCost && p.costMinor != null ? (
                      <span className="prd-row2-cost">
                        {pct != null && pct >= 0 ? t('rowCost', { cost: formatMoney(p.costMinor), pct }) : t('rowCostOnly', { cost: formatMoney(p.costMinor) })}
                      </span>
                    ) : null}
                  </span>
                  {why ? <span className="prd-row2-sub">{why}</span> : null}
                </span>
                {/* One pill: the count in the state's colour, and the state in words only when it needs acting on
                    (Low, Out, Retired) — a healthy "16 left" says enough, so a list of them stays quiet. */}
                <span className={`prd-row2-stock is-${p.active ? tone : 'off'}`}>
                  {p.active && tone === 'out' ? null : <span className="prd-row2-qty">{t('stock', { n: p.active ? p.stock : Math.max(0, p.stock) })}</span>}
                  {p.active && tone === 'ok' ? null : (
                    <span className="prd-row2-status">
                      {!p.active ? null : tone === 'low' ? <IconAlert /> : <IconXCircle />}
                      {statusWord(p, tone)}
                    </span>
                  )}
                </span>
              </button>
              {tools.length ? <MenuKebab className="prd-row-kebab" label={t('rowMenu.label', { name: p.name })} items={tools} /> : null}
              {/* Owner's review 2026-11-13 — the WhatsApp share (Jira GRW-671) moved into the product's sheet. */}
              {sized ? (
                <>
                  <button
                    type="button"
                    className="prd-row-sizes"
                    aria-expanded={open}
                    aria-controls={`prd-sizes-${p.id}`}
                    aria-label={t(open ? 'sizesList.hide' : 'sizesList.show', { name: p.name })}
                    onClick={() => toggleSizes(p)}
                  >
                    <span>
                      {t('sizesList.count', { count: p.variantCount ?? 0 })}
                      {short > 0 ? <span className="prd-row-sizes-short"> · {t('sizesList.shortN', { count: short })}</span> : null}
                    </span>
                    <IconChevronDown />
                  </button>
                  {open ? (
                    <div className="prd-row-sizes-panel" id={`prd-sizes-${p.id}`}>
                      {sizesPanel(p)}
                    </div>
                  ) : null}
                </>
              ) : null}
            </li>
          );
        })}
      </ul>
    );
  /*
   * Stock redesign 2026-11-30 — Product (with its category), SKU, sell price, bought for and margin, stock in words, and
   * sold. A style with sizes opens in place to show each size's count, low and out ones marked in words.
   */
  // A column of dashes says nothing: the SKU column is drawn when something on this page of the list has one.
  const skuCol = pageRows.some((p) => p.sku);
  const tableCols = 4 + (skuCol ? 1 : 0) + (seesCost ? 1 : 0) + (rowMenuOn ? 1 : 0);
  const table =
    shown.length === 0 ? (
      nothing
    ) : (
      <div className="table-scroll">
        <table className="prd-table prd-shelf-table">
          <thead>
            <tr>
              <SortableTh col="name" label={t('cols.product', { product: nouns.Product })} sort={sort} dir={sortDir} onSort={pickColumnSort} />
              {skuCol ? <th className="prd-col-sku">{t('cols.sku')}</th> : null}
              {/* Retail QA, 25 Dec 2026 — `prd-col-money`: the two money columns read down their right edge. */}
              <SortableTh col="price" label={t('cols.price')} sort={sort} dir={sortDir} onSort={pickColumnSort} numeric className="prd-col-money" />
              {seesCost ? <SortableTh col="cost" label={t('cols.costMargin')} sort={sort} dir={sortDir} onSort={pickColumnSort} numeric className="prd-col-cost prd-col-money" /> : null}
              <SortableTh col="stock" label={t('cols.stock')} sort={sort} dir={sortDir} onSort={pickColumnSort} />
              <SortableTh col="sold" label={t('cols.sold')} sort={sort} dir={sortDir} onSort={pickColumnSort} numeric />
              {rowMenuOn ? <th className="prd-col-act" aria-label={tm('actionsCol')} /> : null}
            </tr>
          </thead>
          <tbody>
            {pageRows.map((p) => {
              const priceNum = Number(p.priceMinor);
              const costNum = p.costMinor != null ? Number(p.costMinor) : null;
              const why = p.active && counted && stockTone(p) !== 'ok' ? notForSaleWords(p, t) : '';
              const marginPct =
                costNum != null && priceNum > 0 ? Math.round(((priceNum - costNum) / priceNum) * 100) : null;
              const sized = hasSizes(p);
              const open = sized && openSizes.has(p.id);
              return (
                <Fragment key={p.id}>
                  <tr
                    className={`prd-tr ${isOn(p) ? 'is-on' : ''} ${p.active ? '' : 'prd-row-retired'} ${open ? 'is-open' : ''}`}
                    aria-current={isOn(p) ? 'true' : undefined}
                    onClick={() => (writable ? openDish(p) : undefined)}
                  >
                    <td>
                      <div className="prd-cell-lead">
                        {sized ? (
                          <button
                            type="button"
                            className="prd-sizes-toggle"
                            aria-expanded={open}
                            aria-controls={`prd-sizes-${p.id}`}
                            aria-label={t(open ? 'sizesList.hide' : 'sizesList.show', { name: p.name })}
                            title={t(open ? 'sizesList.hide' : 'sizesList.show', { name: p.name })}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleSizes(p);
                            }}
                          >
                            <IconChevronDown />
                          </button>
                        ) : (
                          <span className="prd-sizes-toggle-gap" aria-hidden="true" />
                        )}
                        {/* The row opens on a click anywhere; the name is a real button so a keyboard or a screen reader reaches it. */}
                        <button
                          type="button"
                          className="prd-cell-name prd-cell-tap"
                          disabled={!writable}
                          aria-current={isOn(p) ? 'true' : undefined}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (writable) openDish(p);
                          }}
                        >
                          <ProductPhoto className="prd-photo" product={p} />
                          <span className="prd-name">
                            {p.name}
                            <span className="prd-name-cat">{[p.brand, p.categoryName ?? t('categories.none')].filter(Boolean).join(' • ')}</span>
                          </span>
                        </button>
                      </div>
                    </td>
                    {skuCol ? <td className="prd-col-sku prd-td-muted">{p.sku ?? '—'}</td> : null}
                    <td className="prd-td-num prd-col-money">{formatMoney(p.priceMinor)}</td>
                    {seesCost ? (
                      <td className="prd-td-num prd-td-muted prd-col-cost prd-col-money">
                        {p.costMinor != null ? formatMoney(p.costMinor) : '—'}
                        {/* Blind QA, 25 Dec 2026 — a product sold below cost showed no margin at all: the one row the owner most needs to see. */}
                        {marginPct != null ? (
                          <span className={`prd-td-sold${marginPct < 0 ? ' prd-margin-neg' : ''}`}>{t('form.margin', { pct: marginPct })}</span>
                        ) : null}
                      </td>
                    ) : null}
                    <td>
                      {stockPill(p, t('retired'))}
                      {why ? <span className="prd-td-sold">{why}</span> : null}
                    </td>
                    <td className="prd-td-num">{p.sold}</td>
                    {rowMenuOn ? (
                      <td className="prd-col-act">
                        <MenuKebab className="prd-row-kebab" label={t('rowMenu.label', { name: p.name })} items={rowTools(p)} />
                      </td>
                    ) : null}
                  </tr>
                  {open ? (
                    <tr className="prd-sizes-tr" id={`prd-sizes-${p.id}`}>
                      <td colSpan={tableCols}>{sizesPanel(p)}</td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  // A column of dashes says nothing: a kitchen's dish is made, not bought, so its cost is the recipe's (the % beside it); the
  // typed-in cost column shows only when some dish here has one.
  const menuCostCol = seesCost && shown.some((p) => p.costMinor != null);
  const menuTable =
    shown.length === 0 ? (
      nothing
    ) : (
      <MenuTable
        rows={pageRows}
        categories={categories}
        sectionCounts={sectionCounts}
        sectionFoodCost={sectionFoodCost}
        maxSold={maxSold}
        recipes={recipesOn ? (recipes ?? new Map()) : null}
        seesCost={menuCostCol}
        writable={writable}
        isOn={isOn}
        onOpen={(p, part) => openDish(p, part)}
        onToggleActive={(p) => void toggleActive(p)}
        onDelete={askDelete}
        head={
          <tr>
            <SortableTh col="name" label={t('cols.product', { product: nouns.Product })} sort={sort} dir={sortDir} onSort={pickColumnSort} />
            <SortableTh col="price" label={t('cols.price')} sort={sort} dir={sortDir} onSort={pickColumnSort} numeric />
            {menuCostCol ? <SortableTh col="cost" label={t('cols.cost')} sort={sort} dir={sortDir} onSort={pickColumnSort} numeric /> : null}
            <SortableTh col="sold" label={t('cols.sold')} sort={sort} dir={sortDir} onSort={pickColumnSort} numeric className="mnu-c-narrow" />
            {recipesOn ? <th className="prd-td-num mnu-fc-th">{tm('foodCostCol')}</th> : null}
            <th className="mnu-act" aria-label={tm('actionsCol')} />
          </tr>
        }
      />
    );
  /*
   * Owner, 2026-10-18 — under the list, not in the header: Sell, Count stock and Add already fill a 344px header
   * (a fourth button pushed the avatar and the Add button off the screen), and loading a file is a set-up job, not a
   * daily one. An empty shelf puts the same button where the owner is looking.
   */
  // A counted shelf has Import from file in its menu (QA 2026-11-30); a kitchen's phone keeps this row.
  const importRow =
    !counted && canStockTake && writable ? (
      <div className="prd-import-row">
        <p>{t(counted ? 'import.footer' : 'import.footerUncounted')}</p>
        <button type="button" className="btn btn-ghost" onClick={openImport}>
          <IconUpload /> {t('import.open')}
        </button>
      </div>
    ) : null;
  const pages = shown.length > effectivePageSize ? <Pagination page={Math.min(page, pageCount)} total={shown.length} pageSize={effectivePageSize} noun={t(counted ? 'noun' : 'nounUncounted')} onChange={setPage} /> : null;
  const menuRows =
    shown.length === 0 ? (
      nothing
    ) : (
      <MenuRows
        rows={pageRows}
        categories={categories}
        sectionCounts={sectionCounts}
        sectionFoodCost={sectionFoodCost}
        recipes={recipesOn ? (recipes ?? new Map()) : null}
        writable={writable}
        isOn={isOn}
        onOpen={(p, part) => openDish(p, part)}
      />
    );
  const menuCards =
    shown.length === 0 ? (
      nothing
    ) : (
      <div className="prd-menu-grid">
        {pageRows.map((p) => {
          const isBestSeller = topSeller !== null && topSeller.id === p.id && p.sold > 0;
          const shareItem = productShareItem(p, { counted });
          return (
            // Jira GRW-671 — the card is a button, and a button cannot hold one: the share sits over it, in a wrapper.
            <div key={p.id} className="prd-menu-card-wrap">
            <button
              type="button"
              className={`prd-menu-card ${isOn(p) ? 'is-on' : ''} ${p.active ? '' : 'is-retired'}`}
              aria-current={isOn(p) ? 'true' : undefined}
              disabled={!writable}
              onClick={() => (writable ? openDish(p) : undefined)}
            >
              <div className="prd-menu-card-media">
                <ProductPhoto className="prd-menu-card-photo" product={p} />
                {p.categoryName ? <span className="prd-menu-card-cat">{p.categoryName}</span> : null}
                <span className={`prd-menu-card-status ${p.active ? 'is-ok' : 'is-off'}`}>
                  {p.active ? t('strip.onMenu') : t('strip.offMenu')}
                </span>
              </div>
              <div className="prd-menu-card-body">
                <div className="prd-menu-card-title-row">
                  <span className="prd-menu-card-name">{p.name}</span>
                  {isBestSeller ? <span className="prd-menu-card-bestseller">{t('bestseller')}</span> : null}
                </div>
                <div className="prd-menu-card-foot">
                  <span className="prd-menu-card-price">{formatMoney(p.priceMinor)}</span>
                  <span className="prd-menu-card-sold">{t('sold', { n: p.sold })}</span>
                </div>
                {recipesOn && recipes && p.active ? (
                  <span className={`mnu-card-recipe is-${recipes.get(p.id)?.state ?? 'none'}`}>
                    {(recipes.get(p.id)?.state ?? 'none') === 'done' ? <IconCheck /> : null}
                    {tm(`recipe.${recipes.get(p.id)?.state ?? 'none'}`)}
                  </span>
                ) : null}
              </div>
            </button>
            {shareItem ? <ShareOnWhatsAppButton item={shareItem} branchId={p.locationId} bookable={false} photoUrl={p.imageUrl} /> : null}
            </div>
          );
        })}
      </div>
    );
  /**
   * Code review, 25 Dec 2026 — a new product opened on an empty shelf is the modal. Save & add next fills the shelf, which
   * would swap the layout to the desk's side panel and mount the sheet afresh, losing what it was keeping for the next one.
   * The modal stays until the sheet closes.
   */
  const newOnEmptyShelf = useRef(false);
  useEffect(() => {
    if (editing !== 'new') newOnEmptyShelf.current = false;
    else if (rows.length === 0) newOnEmptyShelf.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the sheet opens or closes
  }, [editing]);
  const sheet = (inline: boolean) =>
    editing ? (
      <ProductSheet
        key={`${editing === 'new' ? 'new' : editing.id}:${editingPart ?? ''}`}
        product={editing === 'new' ? null : editing}
        initialPart={editingPart}
        reread={shelfReads}
        branchId={branchId}
        categories={liveCategories}
        onSaved={saved}
        onDelete={askDelete}
        onClose={() => setEditing(null)}
        inline={inline}
        initialSaved={editing !== 'new' && savedId === editing.id}
        seesCost={seesCost}
      />
    ) : null;
  const note = (
    <>
      {/* Owner's review 2026-11-13 — on a counted shelf the header names the branch (branch-routes), so no banner. */}
      {shownBranchName && !counted ? <div className="banner banner-info prd-branch-note">{t('shownBranch', { branch: shownBranchName })}</div> : null}
      {/* QA fix pass 2 (#3) — counting switched off does not wipe what is owed: What I owe stays one tap away while a supplier bill is on record. */}
      {!counted && toPayLink ? (
        <Link className="ks-quiet-link prd-owe-link" href="/stock/to-pay">
          {t('toPayLink')}
        </Link>
      ) : null}
      {noticeLine}
      {/* Said here when no question, and no "Edit / Delete", is open to say it. */}
      {error === t('shelfMayBeOld') && !deleting && !deletingCategory && !bulkEditOpen ? (
        <div className="banner banner-danger mnu-notice" role="alert">
          <span>{error}</span>
          {tryAgain}
        </div>
      ) : null}
      {importNote ? (
        <div className="banner" role="status">
          {importNote}
        </div>
      ) : null}
    </>
  );
  const dialogs = (
    <>
      {shareText.dialog}
      {bulkEditOpen && canStockTake && writable ? (
        <BulkEditProductsModal
          branchId={branchId}
          counted={counted}
          products={rows}
          categories={liveCategories}
          unsure={unsure}
          owed={owed}
          onAnswerLost={answerLost}
          readShelf={readShelfAgain}
          onProductsChange={(next, refresh = true) => {
            setRows(next);
            if (!refresh) return;
            void refreshCategories();
            refreshPage();
          }}
          onCategoriesChange={(next, refresh = true) => {
            // Code review, 29 Dec 2026 — a category deleted in there leaves this list's filter too.
            const left = new Set(categories.filter((c) => !next.some((n) => n.id === c.id)).map((c) => c.id));
            if (left.size > 0) setSelectedCategories((prev) => prev.filter((id) => !left.has(id)));
            setCategories(next);
            if (refresh) refreshPage();
          }}
          onClose={closeBulkEdit}
        />
      ) : null}
      {menuOpen ? (
        <ImportMenu
          branchId={branchId}
          branchName={session?.branches?.find((b) => b.id === branchId)?.name ?? shownBranchName ?? null}
          onClose={() => setMenuOpen(false)}
          onImported={(r) => void menuImported(r)}
          onPricesFromFile={() => {
            setMenuOpen(false);
            setImportOpen(true);
          }}
        />
      ) : null}
      {importOpen ? <ImportProducts shelf={rows} categories={categories} branchId={branchId} onClose={() => setImportOpen(false)} onImported={(r) => void imported(r)} /> : null}
      {deleting ? (
        <ConfirmDialog
          title={t('deleteTitle', { product: nouns.product })}
          body={t('deleteAsk', { name: deleting.name })}
          detail={productLine}
          confirmLabel={t('deletePermanently', { action: t('delete') })}
          tone="danger"
          busy={busy}
          held={readFirst.held || (lost && reading)}
          error={refusal}
          onConfirm={() => void remove()}
          onCancel={() => {
            setDeleting(null);
            forgetRefusal();
          }}
        >
          <div className="prd-delete-preview">
            <ProductPhoto className="prd-delete-preview-photo" product={deleting} />
            <div className="prd-delete-preview-info">
              <strong>{deleting.name}</strong>
              <span>
                {[deleting.categoryName, formatMoney(deleting.priceMinor), t('sold', { n: deleting.sold })]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </div>
          </div>
          {deleting.active ? (
            <div className="prd-delete-alt">
              <span>{t('hideInsteadHint')}</span>
              <button
                type="button"
                className="btn btn-ghost prd-delete-alt-btn"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setError(null);
                  try {
                    const updated = await api.updateProduct(deleting.id, { active: false });
                    saved(updated);
                    setDeleting(null);
                  } catch (err) {
                    if (productGone(err)) await productIsGone(deleting);
                    else fail(err);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {t('retireInstead', { action: t('retire') })}
              </button>
            </div>
          ) : null}
        </ConfirmDialog>
      ) : null}
      {deletingCategory ? (
        <ConfirmDialog
          title={t('categories.delete')}
          body={
            deletingCategory.count > 0
              ? t('categories.deleteWithProductsAsk', { name: deletingCategory.name, n: categoryGoing })
              : t('categories.deleteAsk', { name: deletingCategory.name, n: 0 })
          }
          detail={categoryLine}
          confirmLabel={
            deletingCategory.count > 0
              ? t('categories.deleteWithProducts', { name: deletingCategory.name, n: categoryGoing })
              : t('categories.delete')
          }
          tone="danger"
          busy={busy}
          held={readFirst.held || (lost && reading)}
          error={refusal}
          onConfirm={() => void removeCategory(deletingCategory.count > 0)}
          onCancel={() => {
            setDeletingCategory(null);
            forgetRefusal();
          }}
        >
          {deletingCategory.count > 0 ? (
            <div className="prd-delete-alt">
              <button
                type="button"
                className="btn btn-ghost prd-delete-alt-btn"
                disabled={busy}
                onClick={() => void removeCategory(false)}
              >
                {t('categories.keepProductsUnassigned', { n: categoryGoing })}
              </button>
            </div>
          ) : null}
        </ConfirmDialog>
      ) : null}
    </>
  );

  if (stockTakeOpen) {
    return (
      <StockTake
        key={branchId}
        branchId={branchId}
        initialProducts={rows}
        categories={liveCategories}
        // Code review 2026-12-01 #10 — a count takes categories only: its own picker has no brands to un-tick.
        initialCategories={selectedCategories.filter((c) => !c.startsWith(BRAND_PREFIX))}
        initialSearch={search}
        onSaved={stockTakeSaved}
        onCancel={() => setStockTakeOpen(false)}
      />
    );
  }

  if (desk === null) {
    return (
      <>
        {header}
        <div className="page-body" aria-busy="true" />
      </>
    );
  }

  if (desk && rows.length > 0 && !newOnEmptyShelf.current) {
    return (
      <>
        {header}
        <div className="page-body prd-desk">
          {note}
          {/* QA 2026-11-30 (D5) — a shelf's four figure cards said what the chips say (Products 42 = All 42, Running low
              12 = Low 12); the worth is the one line under the chips. A kitchen's Menu keeps its strip. */}
          {!counted ? strip : summary}
          <div className={`pf-wide-grid prd-desk-grid ${editing ? 'has-sheet' : 'is-full'}`}>
            <section className="pf-wide-mid prd-desk-mid" aria-label={t('title')}>
              {!counted ? (
                /* Owner, 2026-11-20 — the Menu in one card: its tabs, one row of tools, the dishes, the pages. */
                <div className="mnu-work">
                  {/* Owner, 2026-11-20 ("they are wasting a lot of space") — the count and Clear filters share the tabs' row. */}
                  <div className="mnu-head">
                    {menuTabs}
                    <div className="mnu-result-row">
                      {/* The count is the tab's and the pages' to say; it shows here only for a search, which the tab's count does not follow. */}
                      {search.trim().length > 0 ? <span className="mnu-result">{tm('result', { count: shown.length })}</span> : null}
                      {clearFilters}
                    </div>
                  </div>
                  <div className="prd-desk-tools mnu-tools">
                    {searchBox}
                    {categoriesDropdown}
                    {sortBox}
                    <div className="prd-view-seg" role="group" aria-label={t('menuViewAria')}>
                      <button
                        type="button"
                        className={`prd-view-btn ${menuView === 'table' ? 'is-on' : ''}`}
                        aria-pressed={menuView === 'table'}
                        aria-label={t('viewTable')}
                        title={t('viewTable')}
                        onClick={() => pick(() => setMenuView('table'))}
                      >
                        <IconMenu />
                      </button>
                      <button
                        type="button"
                        className={`prd-view-btn ${menuView === 'cards' ? 'is-on' : ''}`}
                        aria-pressed={menuView === 'cards'}
                        aria-label={t('viewCards')}
                        title={t('viewCards')}
                        onClick={() => pick(() => setMenuView('cards'))}
                      >
                        <IconGrid />
                      </button>
                    </div>
                    {/* Set-up jobs, not daily ones: in one ⋮ as words, where two unlabelled icons (a pencil and an upload arrow) said nothing. */}
                    <MenuKebab
                      className="mnu-tool-kebab"
                      label={tm('moreTools')}
                      items={[
                        ...(hasMenuToShare ? [{ label: tm('share.button'), onSelect: shareMenu }] : []),
                        ...(canStockTake && writable
                          ? [
                              { label: t('bulkTable.open'), onSelect: () => setBulkEditOpen(true) },
                              { label: t('import.open'), onSelect: openImport },
                            ]
                          : []),
                      ]}
                    />
                  </div>
                  {alsoTryRow}
                  {menuView === 'cards' ? (
                    <div className="prd-menu-cards-wrap mnu-cards">{menuCards}</div>
                  ) : (
                    menuTable
                  )}
                  {pages}
                </div>
              ) : (
                <>
                  <div className="prd-desk-tools prd-toolbar">
                    {searchBox}
                    {chips}
                    {dateChips}
                    {categoriesDropdown}
                    {sortBox}
                    {reorderLink}
                  </div>
                  {alsoTryRow}
                  <div className="card prd-desk-card">
                    {expiring ?? (
                      <>
                        {table}
                        {pages}
                      </>
                    )}
                  </div>
                </>
              )}
            </section>
            {editing ? (
              <aside className="pf-wide-right prd-desk-right" aria-label={editing === 'new' ? t('form.titleAdd', { product: nouns.product }) : t('form.titleEdit', { product: nouns.product })}>
                {sheet(true)}
              </aside>
            ) : null}
          </div>
        </div>
        {/*
          QA 2026-11-17 — the dialogs sit at the SAME place in both layouts (fourth child, after the phone's sheet slot):
          inside the desk's page-body they were a different element from the phone's, so crossing 1101px (an iPad turned)
          rebuilt every open dialog and threw away a menu file's review, or the fixes typed into a product import's.
        */}
        {null}
        {dialogs}
      </>
    );
  }

  return (
    <>
      {header}
      {/* `prd-shelf` on a counted shelf: 96-products.css hides the header's ⓘ beside it on a phone (review 2026-11-13: a client flag flashed it). */}
      <div className={`page-body prd-page ${counted ? 'prd-shelf' : ''}`}>
        {note}
        {rows.length === 0 ? (
          <div className="empty prd-empty">
            <p>{t('empty')}</p>
            <p className="prd-empty-hint">{t('emptyHint')}</p>
            {canStockTake && writable ? (
              <button type="button" className="btn btn-ghost" onClick={openImport}>
                {t('import.open')}
              </button>
            ) : null}
          </div>
        ) : (
          <>
            {!counted ? strip : null}
            {!counted ? menuTabs : null}
            {counted ? phoneSummary : null}
            <div className="prd-tools">
              {counted ? (
                /*
                 * Stock redesign, phone, 2026-11-30 — the search across the whole width; under it All · Low · Out as tabs,
                 * and at their end one button for Category and sort and the ⋮ that holds the shelf's other jobs.
                 */
                <>
                  {/* Owner, 2026-11-30 — the phone's camera finds a product by its barcode (the search matches codes). */}
                  <div className="prd-search-scan">
                    {searchBox}
                    <ScanBarcodeButton className="prd-scan" onScan={(code) => pick(() => setSearch(code))} />
                  </div>
                  <div className="prd-tabs-row">
                    <div className="prd-tabs" role="group" aria-label={t('filters.label')}>
                      {shelfChipFilters.map((f) => (
                        <button
                          key={f}
                          type="button"
                          className={`prd-tab ${shelfOn(f) ? 'is-on' : ''}`}
                          aria-pressed={shelfOn(f)}
                          onClick={() => pickShelf(f)}
                        >
                          {t(`filters.${f}`)} <span className="prd-tab-n">{counts[f]}</span>
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      className={`prd-filter-btn ${filtersOpen ? 'is-open' : ''} ${selectedCategories.length > 0 || sort !== 'name' || sortDir !== 'asc' ? 'is-set' : ''}`}
                      aria-expanded={filtersOpen}
                      aria-controls="prd-filter-panel"
                      aria-label={t('filtersButton')}
                      title={t('filtersButton')}
                      onClick={() => setFiltersOpen((v) => !v)}
                    >
                      <IconFilter />
                    </button>
                    <MenuKebab className="prd-tools-kebab" label={tm('moreTools')} items={phoneTools} />
                  </div>
                  {dateChips}
                  {filtersOpen ? (
                    <div className="prd-filter-panel prd-filter-row prd-filter-wrap" id="prd-filter-panel">
                      {categoriesDropdown}
                      {sortBox}
                    </div>
                  ) : null}
                </>
              ) : hasMenuToShare ? (
                <div className="mnu-search-row">
                  {searchBox}
                  <button type="button" className="mnu-share-menu" aria-label={tm('share.button')} title={tm('share.button')} onClick={shareMenu}>
                    <IconWhatsApp />
                  </button>
                </div>
              ) : (
                searchBox
              )}
              {counted ? null : categoriesDropdown ? (
                <div className="prd-selects">
                  {categoriesDropdown}
                  {sortBox}
                  {canStockTake && writable ? (
                    <button type="button" className="btn btn-ghost prd-bulk-edit-btn" onClick={() => setBulkEditOpen(true)} aria-label={t('bulkTable.open')}>
                      <span className="prd-bulk-edit-icon" aria-hidden="true">
                        <IconEdit />
                      </span>
                      <span className="prd-bulk-edit-word">{t('bulkTable.open')}</span>
                    </button>
                  ) : null}
                </div>
              ) : (
                <div className="prd-selects">
                  {sortBox}
                  {canStockTake && writable ? (
                    <button type="button" className="btn btn-ghost prd-bulk-edit-btn" onClick={() => setBulkEditOpen(true)} aria-label={t('bulkTable.open')}>
                      <span className="prd-bulk-edit-icon" aria-hidden="true">
                        <IconEdit />
                      </span>
                      <span className="prd-bulk-edit-word">{t('bulkTable.open')}</span>
                    </button>
                  ) : null}
                </div>
              )}
            </div>
            {alsoTryRow}
            {!counted ? menuRows : (expiring ?? list)}
            {expiring ? null : pages}
            {importRow}
          </>
        )}
      </div>
      {sheet(false)}
      {dialogs}
    </>
  );
}

