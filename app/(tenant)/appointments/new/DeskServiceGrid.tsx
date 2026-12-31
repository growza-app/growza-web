'use client';

import { hasSizes } from '../../lib/till-sizes';
import { useTranslations } from 'next-intl';
import { useNewVisitCopy } from '../../lib/use-copy';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { applySeed, type SearchSeed } from './scan-seed';
import type { Offer, Product, Service, TillSize } from '../../lib/api-types';
import { asMinor, matchItems } from '../../lib/service-match';
import { productByCode, productMatchable } from '../../lib/product-match';
import { sizeByCode } from '../../lib/till-sizes';
import { ServicePhoto } from '../../components/ServicePhoto';
import { ProductPhoto } from '../../components/ProductPhoto';
import { IconInfo, IconMinus, IconPlus, IconSearch } from '../../components/icons';
import { PackageSheet } from '../../components/PackageSheet';
import { MENU_SORTS, sortMenu, type MenuSort } from '../../lib/menu-sort';
import { NO_CATEGORY } from '../../products/DeskProductCategories';
import { SearchClear } from '../../components/SearchClear';
import { ScanBarcodeButton } from '../../components/ScanBarcode';
import { useAreas } from '../../components/SessionProvider';
import { useBranch } from '../../components/BranchProvider';
import { extraSuggestions } from '../../lib/service-suggest';
import { useServiceSuggestions } from '../../lib/useServiceSuggestions';
import { leftToSell } from '../../lib/till-expiry';

/**
 * Jira GRW-572 — the middle panel of the wide till: the whole menu as tiles, with a search box above it.
 *
 * The phone's ① shows eight tiles and a search bar that opens a sheet, because a phone has room for eight. A
 * laptop has room for the menu, so every service is a tile here, in the same order the phone ranks them
 * (most sold first), and the box filters them as the desk types. The tiles are the phone's `.pf-tile`: the
 * same photo, name, price and − n +, so what the owner learnt on the phone is what the receptionist sees.
 *
 * This file has a text field on purpose. `PayFlow` has none, so a phone's keyboard never comes up by itself;
 * a desk has a keyboard already, and typing three letters beats scrolling fifty tiles.
 */
/** Retail QA, 25 Dec 2026 — the last scan seed applied to the search box (its `n`), across the grid being drawn again. */
let seedApplied = 0;

const NO_PRODUCTS: Product[] = [];

export function DeskServiceGrid({
  services,
  countOf,
  onMore,
  onLess,
  full,
  money,
  packages = [],
  packageCountOf = () => 0,
  onLessPackage,
  onPickPackage,
  products: shelf,
  productCountOf = () => 0,
  onMoreProduct,
  onLessProduct,
  initialTab,
  productsOnly = false,
  productCategory = '',
  searchSeed,
  categoryBar,
  onCameraScan,
  cameraStatus = null,
  onCameraOpen,
  cameraCloseN = 0,
  asOf = null,
}: {
  /** In display order: most sold first. */
  services: Service[];
  countOf: (serviceId: string) => number;
  onMore: (s: Service) => void;
  onLess: (serviceId: string) => void;
  /** The bill is at its twelve-line limit: tiles not yet on it cannot be added. */
  full: boolean;
  money: (minor: number) => string;
  /** Jira GRW-572 — the branch's priced combos whose services are all on this menu; a second tab when there are any. */
  packages?: Offer[];
  /** Owner, 2026-10-15 — how many times a package is on the bill, and one fewer; absent on the one-page form. */
  packageCountOf?: (offerId: string) => number;
  onLessPackage?: (offerId: string) => void;
  onPickPackage?: (o: Offer) => void;
  /** Owner, 2026-10-14 — the branch's shelf (migration 0115): the third tab, the same tiles with a stock line. */
  products?: Product[];
  productCountOf?: (productId: string) => number;
  /** Owner, 2026-12-31 — with `size` when a size's own code was typed: that size goes on, not the size picker. */
  onMoreProduct?: (p: Product, size?: TillSize) => void;
  onLessProduct?: (productId: string) => void;
  initialTab?: 'services' | 'packages' | 'products';
  /** Retail / Sell product screen: hides the Services/Packages/Products tabs and filters by the left panel's category. */
  productsOnly?: boolean;
  productCategory?: string;
  /** A scanned code that matched nothing, put in the box so the cashier can edit it into a name. `n` makes a repeat count. */
  searchSeed?: SearchSeed | null;
  /** Horizontal category filter pills on the desktop product-only POS terminal. */
  categoryBar?: ReactNode;
  /** Owner, 2026-11-30 — a code read by the device's camera; it goes on the bill the way a scanner's does. */
  /** Returns 'close' when the camera has to give way (a product with sizes: its size sheet has to be seen). */
  onCameraScan?: (code: string) => 'close' | undefined;
  /** Owner, 2026-12-27 — the camera stays open at the till; what the last scan did, shown in its sheet. */
  cameraStatus?: string | null;
  onCameraOpen?: () => void;
  /** Bumped to close the camera from outside (a queued scan opened a size sheet). */
  cameraCloseN?: number;
  /**
   * Jira GRW-804 (FR-2) — set while a shop's till has no internet: when its counts were read ("9:10 am"). A tile at 0 then stays, says
   * "0 left (as of 9:10 am)" and can still be tapped: the till asks whether the piece is in the cashier's hand.
   */
  asOf?: string | null;
}) {
  const t = useTranslations('payFlow');
  const tc = useTranslations('common');
  const nv = useNewVisitCopy();
  const branchId = useBranch().one;
  const [term, setTerm] = useState('');
  const termNow = useRef(term);
  termNow.current = term;
  const remote = useServiceSuggestions(term, branchId);
  const searchBox = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // Once per seed: the grid is drawn afresh when a tablet turns, and a cleared search must not come back then.
    const next = applySeed(searchSeed ?? null, seedApplied, termNow.current);
    seedApplied = next.applied;
    if (next.term !== null) setTerm(next.term);
    // Retail QA, 25 Dec 2026 — the code goes in the box, the cursor does not. With the box focused the next scan was typed
    // onto the end of the bad code ("99999999999942900000000018") and the good product never reached the bill.
    // A tap on the box is all it takes to edit the code into a name.
  }, [searchSeed]);
  useEffect(() => {
    if (!productsOnly) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        searchBox.current?.focus({ preventScroll: true });
        searchBox.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [productsOnly]);
  /** QA 2026-12-29 — absent where products are not sold (a booking, a package): the tab said the shelf was empty. */
  const products = shelf ?? NO_PRODUCTS;
  const [tab, setTab] = useState<'services' | 'packages' | 'products'>(productsOnly ? 'products' : (initialTab ?? 'services'));
  /** Owner, 2026-10-14 — a category chip row under the search, as the phone's sheet has: '' is All. */
  const [kind, setKind] = useState('');
  // A kitchen keeps no count, so a dish is its name and its price (`catalog.stock_counted` off).
  const counted = useAreas().stock;
  /** Owner, 2026-10-15 — sort beside the search, and the shelf hides what is out of stock unless asked. */
  const [sort, setSort] = useState<MenuSort>('menu');
  /*
   * Jira GRW-643 — OFF where nothing is counted, as the phone's sheet is. On by default it filtered a
   * restaurant's whole menu away: every dish reads as 0 left, so the wide till showed an empty grid and
   * "No product by that name." under category chips counting 72 of them. Nothing could be sold at all.
   */
  const [inStockOnly, setInStockOnly] = useState(counted);
  const [viewing, setViewing] = useState<Offer | null>(null);
  const kindRow = useRef<HTMLDivElement>(null);
  // The chosen chip stays in view, and a wheel over the row moves it sideways (a laptop has no sideways wheel).
  useEffect(() => {
    kindRow.current?.querySelector('.pf-chip-on')?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
  }, [kind]);
  // A native listener, not React's: React's wheel is passive, so the page would scroll along with the row.
  useEffect(() => {
    const row = kindRow.current;
    if (!row) return;
    const wheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || row.scrollWidth <= row.clientWidth) return;
      e.preventDefault();
      row.scrollLeft += e.deltaY;
    };
    row.addEventListener('wheel', wheel, { passive: false });
    return () => row.removeEventListener('wheel', wheel);
  // `tab` too: the chip row is not drawn on Packages or Products, so coming back mounts a new row that needs its handler.
  }, [services.length, tab]);
  const kinds = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of services) if (s.categoryName) counts.set(s.categoryName, (counts.get(s.categoryName) ?? 0) + 1);
    // Catalogue order: the first service of each category decides where its chip sits.
    return [...counts.entries()].map(([name, n]) => ({ name, n }));
  }, [services]);
  const byId = useMemo(() => new Map(services.map((s) => [s.id, s])), [services]);
  /*
   * The same matcher every other search in the app uses (lib/service-match.ts): spelling tolerance, words in any
   * order, and a typed number finds what SELLS at that price — "300" is Haircut, "6000" is the Pre-Bridal Package.
   * A plain substring test on the name was what shipped first, and the owner's first try was an amount.
   */
  const shownPackages = useMemo(() => {
    const q = term.trim();
    if (!q)
      return sortMenu(
        packages,
        sort,
        (o) => o.title,
        (o) => asMinor(o.comboPriceMinor),
      );
    return matchItems(
      packages.map((o) => ({ item: o, text: [o.title, ...o.serviceIds.map((id) => byId.get(id)?.name ?? '')], priceMinor: asMinor(o.comboPriceMinor) })),
      q,
    );
  }, [packages, term, byId, sort]);

  const shownProducts = useMemo(() => {
    const byCat = productCategory
      ? products.filter((p) => (productCategory === NO_CATEGORY ? p.categoryId === null : p.categoryId === productCategory))
      : products;
    const pool = inStockOnly && counted && asOf === null ? byCat.filter((p) => p.stock > 0 || productCountOf(p.id) > 0) : byCat;
    const q = term.trim();
    if (!q)
      return sortMenu(
        pool,
        sort,
        (p) => p.name,
        (p) => asMinor(p.priceMinor),
      );
    return matchItems(pool.map(productMatchable), q);
  }, [products, productCategory, term, sort, inStockOnly, counted, productCountOf, asOf]);

  /**
   * Jira GRW-574 (AC-07) — a barcode scanned, or a code typed, then Enter on the Products tab: that product goes on
   * the bill once and the box clears for the next scan. A scanner is a keyboard that types fast and presses Enter.
   * Anything that is not exactly one product's code is left alone, so Enter after a name does what it did before.
   */
  const onSearchKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing || tab !== 'products' || !onMoreProduct) return;
    // Owner, 2026-12-31 — a size's barcode typed and Enter put the product's size picker up; a scan of the same label put
    // the size straight on. Typed or scanned, a size's own code now lands on that size.
    // A size with none left goes the old way, to the size picker, which shows why it cannot go on (code review).
    const found = sizeByCode(products, e.currentTarget.value);
    const bySize = found && found.size.stock > 0 ? found : null;
    const hit = bySize ? bySize.product : found ? found.product : productByCode(products, e.currentTarget.value);
    if (!hit) return;
    e.preventDefault();
    if (full) return;
    if (bySize) onMoreProduct(bySize.product, bySize.size);
    else onMoreProduct(hit);
    setTerm('');
  };

  const shown = useMemo(() => {
    const pool = kind ? services.filter((s) => s.categoryName === kind) : services;
    const q = term.trim();
    if (!q)
      return sortMenu(
        pool,
        sort,
        (s) => s.name,
        (s) => asMinor(s.priceMinor),
      );
    return matchItems(
      pool.map((s) => ({ item: s, text: [s.name, s.categoryName ?? ''], priceMinor: asMinor(s.priceMinor) })),
      q,
    );
  }, [services, term, kind, sort]);

  const productPool = useMemo(() => {
    const byCat = productCategory
      ? products.filter((p) => (productCategory === NO_CATEGORY ? p.categoryId === null : p.categoryId === productCategory))
      : products;
    return inStockOnly && counted && asOf === null ? byCat.filter((p) => p.stock > 0 || productCountOf(p.id) > 0) : byCat;
  }, [products, productCategory, inStockOnly, counted, productCountOf, asOf]);

  const productById = useMemo(() => new Map(productPool.map((p) => [p.id, p])), [productPool]);
  const servicePool = useMemo(() => (kind ? services.filter((s) => s.categoryName === kind) : services), [services, kind]);
  const serviceById = useMemo(() => new Map(servicePool.map((s) => [s.id, s])), [servicePool]);

  const alsoTryProducts = useMemo(
    () => (tab === 'products' ? extraSuggestions(shownProducts, remote, term, (id) => productById.get(id)) : []),
    [tab, shownProducts, remote, term, productById],
  );
  const alsoTryServices = useMemo(
    () => (tab === 'services' ? extraSuggestions(shown, remote, term, (id) => serviceById.get(id)) : []),
    [tab, shown, remote, term, serviceById],
  );

  return (
    <section className="pf-wide-mid" aria-label={productsOnly ? t(counted ? 'desk.products' : 'desk.menu') : t('services')}>
      {/*
        Owner, 2026-10-14 — three tabs, always: what a till sells. Products is the one that is not here yet; it is
        shown greyed so the shape the owner will learn is the shape that is there now, and so nobody looks for it
        in a menu. A bill holds services, a package and (later) products together: the tabs only change the grid.
      */}
      {!productsOnly ? (
        <div className="pf-chips pf-wide-menu-tabs" role="tablist" aria-label={t('services')}>
          <button type="button" role="tab" aria-selected={tab === 'services'} className={`pf-chip ${tab === 'services' ? 'pf-chip-on' : ''}`} onClick={() => setTab('services')}>
            {t('services')}
          </button>
          <button type="button" role="tab" aria-selected={tab === 'packages'} className={`pf-chip ${tab === 'packages' ? 'pf-chip-on' : ''}`} onClick={() => setTab('packages')}>
            {t('desk.packages', { n: packages.length })}
          </button>
          {shelf ? (
            <button type="button" role="tab" aria-selected={tab === 'products'} className={`pf-chip ${tab === 'products' ? 'pf-chip-on' : ''}`} onClick={() => setTab('products')}>
              {t(counted ? 'desk.products' : 'desk.menu')}
              <span className="pf-wide-kind-n">{products.length}</span>
            </button>
          ) : null}
        </div>
      ) : null}
      <div className={`pf-wide-tools${productsOnly ? ' pos-wide-tools' : ''}`}>
        {/* QA 2026-11-30 (F2) — the search and Scan share one row; Scan wrapped onto a line of its own under the box. */}
        <div className="pos-search-row">
        <label className="pf-wide-search">
          <IconSearch />
          <input
            ref={searchBox}
            type="search"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            onKeyDown={onSearchKey}
            placeholder={productsOnly ? t(counted ? 'desk.searchProducts' : 'desk.searchDishes', { count: products.length }) : t('desk.search', { count: services.length })}
            aria-label={productsOnly ? t(counted ? 'desk.searchProducts' : 'desk.searchDishes', { count: products.length }) : t('desk.search', { count: services.length })}
            autoComplete="off"
          />
          {productsOnly && !term ? (
            <kbd className="pos-search-kbd" aria-hidden="true">
              F2
            </kbd>
          ) : null}
          <SearchClear value={term} onClear={() => { setTerm(''); }} onVoice={setTerm} />
        </label>
        {productsOnly && onCameraScan ? <ScanBarcodeButton className="pos-scan" keepOpen status={cameraStatus} onOpen={onCameraOpen} closeN={cameraCloseN} onScan={onCameraScan} /> : null}
        </div>
        <div className="pos-filter-bar">
          {productsOnly && categoryBar ? <div className="pos-cat-pills-wrap">{categoryBar}</div> : null}
          <div className="pos-filter-controls">
            {tab === 'products' && counted ? (
              <button type="button" className={`pf-chip pf-filter-chip ${inStockOnly ? 'pf-chip-on' : ''}`} aria-pressed={inStockOnly} onClick={() => setInStockOnly((v) => !v)}>
                {t('inStockOnly')}
              </button>
            ) : null}
            <label className="pf-sort">
              <span className="pf-sort-l">{t('sort.label')}</span>
              <select value={sort} onChange={(e) => setSort(e.target.value as MenuSort)} aria-label={t('sort.label')}>
                {MENU_SORTS.map((k) => (
                  <option key={k} value={k}>
                    {t(`sort.${k}`)}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
      </div>
      {tab === 'products' && alsoTryProducts.length > 0 ? (
        <div className="also-try">
          <span className="also-try-label">{tc('alsoTry')}</span>
          <div className="also-try-chips">
            {alsoTryProducts.map((p) => (
              <button key={p.id} type="button" className="also-try-chip" onClick={() => setTerm(p.name)}>
                {p.name}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {tab === 'services' && alsoTryServices.length > 0 ? (
        <div className="also-try">
          <span className="also-try-label">{tc('alsoTry')}</span>
          <div className="also-try-chips">
            {alsoTryServices.map((s) => (
              <button key={s.id} type="button" className="also-try-chip" onClick={() => setTerm(s.name)}>
                {s.name}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {tab === 'services' && kinds.length > 1 ? (
        <div className="pf-chips pf-wide-kinds" role="group" aria-label={nv.serviceKinds} ref={kindRow}>
          <button type="button" className={`pf-chip ${kind === '' ? 'pf-chip-on' : ''}`} aria-pressed={kind === ''} onClick={() => setKind('')}>
            {nv.allServices}
            <span className="pf-wide-kind-n">{services.length}</span>
          </button>
          {kinds.map((k) => (
            <button key={k.name} type="button" className={`pf-chip ${kind === k.name ? 'pf-chip-on' : ''}`} aria-pressed={kind === k.name} onClick={() => setKind(k.name)}>
              {k.name}
              <span className="pf-wide-kind-n">{k.n}</span>
            </button>
          ))}
        </div>
      ) : null}
      {tab === 'products' ? (
        shownProducts.length === 0 ? (
          <p className="pf-wide-empty">{products.length === 0 ? t(counted ? 'desk.noProducts' : 'desk.noDishes') : t(counted ? 'desk.noProductMatch' : 'desk.noDishMatch')}</p>
        ) : (
          /* A product reads like a service: its picture, its name, its price — and how many are left instead of minutes. */
          <div className="pf-tiles pf-wide-tiles">
            {shownProducts.map((p) => {
              const count = productCountOf(p.id);
              const price = Number(p.priceMinor ?? 0);
              const metaText = productsOnly
                ? [hasSizes(p) ? t('desk.sizesCount', { count: p.sizes!.length }) : p.sku ? `SKU: ${p.sku}` : null, p.categoryName].filter(Boolean).join(' · ')
                : '';
              return (
                <div key={p.id} className={`pf-tile ${count > 0 ? 'pf-tile-on' : ''}`}>
                  <button
                    type="button"
                    className="pf-tile-tap"
                    aria-label={t('tileA11y', { name: p.name, price: money(price) })}
                    aria-pressed={count > 0}
                    onClick={() => onMoreProduct?.(p)}
                    disabled={(full && count === 0) || (counted && asOf === null && (p.stock <= 0 || count >= p.stock))}
                  >
                    <ProductPhoto className="pf-tile-photo" product={p} />
                    {productsOnly && count > 0 && hasSizes(p) ? (
                      <span className="pf-tile-inbill" aria-hidden="true">
                        {t('desk.inBillBadge', { count })}
                      </span>
                    ) : null}
                    <span className="pf-tile-name" title={p.name}>{p.name}</span>
                    {metaText ? <span className="pf-tile-meta">{metaText}</span> : null}
                    <span className="pf-tile-price">
                      {money(price)}
                      {counted ? (
                        <span className={`pf-tile-mins ${p.stock <= 0 ? 'pf-tile-out' : ''}`}>
                          {p.stock <= 0 && asOf === null ? t('outOfStock') : t('left', { n: leftToSell(p) })}
                          {asOf !== null && p.stock <= 0 ? <span className="pf-tile-asof">{t('asOf', { time: asOf })}</span> : null}
                        </span>
                      ) : null}
                    </span>
                  </button>
                  {count > 0 && hasSizes(p) ? (
                    // Jira GRW-599 — which size to take off is chosen in the size sheet; the tile only says how many are on the bill.
                    <span className="pf-tile-qty" role="group" aria-label={t('onBill', { count })}>
                      <span className="pf-qty-n">{count}</span>
                    </span>
                  ) : count > 0 ? (
                    <span className="pf-tile-qty" role="group" aria-label={t('onBill', { count })}>
                      <button type="button" className="pf-qty-btn" aria-label={t('oneLess', { name: p.name })} onClick={() => onLessProduct?.(p.id)}>
                        <IconMinus />
                      </button>
                      <span className="pf-qty-n" aria-live="polite">
                        {count}
                      </span>
                      <button type="button" className="pf-qty-btn" aria-label={t('oneMore', { name: p.name })} onClick={() => onMoreProduct?.(p)} aria-disabled={full || (counted && asOf === null && count >= p.stock) || undefined}>
                        <IconPlus />
                      </button>
                    </span>
                  ) : null}
                </div>
              );
            })}
          </div>
        )
      ) : tab === 'packages' ? (
        shownPackages.length === 0 ? (
          <p className="pf-wide-empty">{packages.length === 0 ? t('desk.noPackages') : t('desk.noMatch')}</p>
        ) : (
          /* A package reads like a service: the first leg's picture, the name, the package price, and what is in it. */
          <div className="pf-tiles pf-wide-tiles">
            {shownPackages.map((o) => {
              const pkgCount = packageCountOf(o.id);
              const on = pkgCount > 0;
              const first = byId.get(o.serviceIds[0] ?? '');
              const names = o.serviceIds
                .map((id) => byId.get(id)?.name)
                .filter(Boolean)
                .join(', ');
              return (
                <div key={o.id} className={`pf-tile ${on ? 'pf-tile-on' : ''}`}>
                  <button
                    type="button"
                    className="pf-tile-tap"
                    aria-label={t('tileA11y', { name: o.title, price: money(Number(o.comboPriceMinor ?? 0)) })}
                    aria-pressed={on}
                    onClick={() => onPickPackage?.(o)}
                  >
                    {first ? <ServicePhoto className="pf-tile-photo" service={first} /> : <span className="pf-tile-photo" aria-hidden="true" />}
                    <span className="pf-tile-name" title={o.title}>{o.title}</span>
                    <span className="pf-tile-price">
                      {money(Number(o.comboPriceMinor ?? 0))}
                      <span className="pf-tile-mins">{names}</span>
                    </span>
                  </button>
                  <button type="button" className="pf-tile-info" aria-label={t('pkg.view', { name: o.title })} onClick={() => setViewing(o)}>
                    <IconInfo />
                  </button>
                  {pkgCount > 0 && onLessPackage ? (
                    <span className="pf-tile-qty" role="group" aria-label={t('onBill', { count: pkgCount })}>
                      <button type="button" className="pf-qty-btn" aria-label={t('oneLess', { name: o.title })} onClick={() => onLessPackage(o.id)}>
                        <IconMinus />
                      </button>
                      <span className="pf-qty-n" aria-live="polite">
                        {pkgCount}
                      </span>
                      <button type="button" className="pf-qty-btn" aria-label={t('oneMore', { name: o.title })} onClick={() => onPickPackage?.(o)}>
                        <IconPlus />
                      </button>
                    </span>
                  ) : null}
                </div>
              );
            })}
          </div>
        )
      ) : shown.length === 0 ? (
        <p className="pf-wide-empty">{t('desk.noMatch')}</p>
      ) : (
        <div className="pf-tiles pf-wide-tiles">
          {shown.map((s) => {
            const count = countOf(s.id);
            const price = Number(s.priceMinor ?? 0);
            return (
              <div key={s.id} className={`pf-tile ${count > 0 ? 'pf-tile-on' : ''}`}>
                <button
                  type="button"
                  className="pf-tile-tap"
                  aria-label={t('tileA11y', { name: s.name, price: money(price) })}
                  aria-pressed={count > 0}
                  onClick={() => onMore(s)}
                  disabled={full && count === 0}
                >
                  <ServicePhoto className="pf-tile-photo" service={s} />
                  <span className="pf-tile-name" title={s.name}>{s.name}</span>
                  <span className="pf-tile-price">
                    {money(price)}
                    {s.durationMin ? <span className="pf-tile-mins">{t('desk.mins', { n: s.durationMin })}</span> : null}
                  </span>
                </button>
                {count > 0 ? (
                  <span className="pf-tile-qty" role="group" aria-label={t('onBill', { count })}>
                    <button type="button" className="pf-qty-btn" aria-label={t('oneLess', { name: s.name })} onClick={() => onLess(s.id)}>
                      <IconMinus />
                    </button>
                    <span className="pf-qty-n" aria-live="polite">
                      {count}
                    </span>
                    <button type="button" className="pf-qty-btn" aria-label={t('oneMore', { name: s.name })} onClick={() => onMore(s)} aria-disabled={full || undefined}>
                      <IconPlus />
                    </button>
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
      {viewing ? <PackageSheet offer={viewing} services={services} countOf={packageCountOf} onPick={(o) => onPickPackage?.(o)} onLess={onLessPackage} onClose={() => setViewing(null)} /> : null}
    </section>
  );
}
