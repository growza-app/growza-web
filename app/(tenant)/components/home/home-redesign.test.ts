import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { homeCopy } from '../../lib/home-copy';

const here = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');
const code = (p: string) => here(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

describe('Tenant Home v2 redesign', () => {
  const owner = code('OwnerHome.tsx');
  const reception = code('ReceptionHome.tsx');
  const parts = code('parts.tsx');
  const hero = code('MoneyHero.tsx');
  const homeCss = code('../../styles/83-role-home.css');
  const shopCss = code('../../styles/99-shop-home.css');
  const boardCss = code('../../styles/95-token-board.css');

  it('includes Products in Owner and Reception quick links, gated by canSee', () => {
    // Owner, 10 Nov 2026 — the owner's Home has Record payment where Products was; Products is in the menu's Catalogue.
    expect(owner).not.toContain("{ href: '/products', label: t.nav.products");
    // The front desk sells from the shelf; the catalogue stays the owner's (QA, 2026-10-17 — this asked
    // `canSee('/products', 'receptionist')`, which is always false, so the desk had no tile at all).
    // Jira GRW-709 — asked of the person's own role and grid (`useMayOpen`): a fixed front desk still gets it, a view-only role does not.
    expect(reception).toContain("mayOpen('/products/sell')");
    expect(reception).toContain("href: '/products/sell', label: t.sellProductAction, icon: <IconProducts />");
  });

  it('has no Billing tile in the Owner quick links (owner, 2026-10-19) — the bill is still one tap away in Settings', () => {
    expect(owner).not.toContain("'/settings/billing'");
    expect(owner).not.toContain('IconWallet');
    expect(owner).toContain("{ href: '/settings', label: t.nav.settings, icon: <IconSettings />, tone: 'slate' }");
  });

  it('opens the Owner quick links with Record payment, Services, Packages, Staff — Record payment only for who may record one (owner, 10 Nov 2026)', () => {
    const links = owner.slice(owner.indexOf('const links = ['), owner.indexOf('].filter((l) => canSee(l.href'));
    const order = ['/appointments/new?purpose=payment', "'/services'", "'/packages'", "'/providers'", "'/products/sell'", "'/attendance'", "'/reports'", "'/settings'"].map((h) => links.indexOf(h));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(links).toContain("...(mayRecordPayment ? [{ href: '/appointments/new?purpose=payment', label: t.recordPayment, icon: <IconReceipt />, tone: 'green' }] : [])");
  });

  it('has Sell product in the Owner quick links where Offers was, gated by canSee', () => {
    expect(owner).toContain("{ href: '/products/sell', label: t.sellProductAction, icon: <IconCart />, tone: 'blue' }");
    expect(owner).not.toContain("href: '/offers'");
  });

  it('applies .is-clear to zero-count attention rows and tiles so calm states do not look like alerts', () => {
    expect(parts).toContain('className={`hm-att hm-tone-${a.tone}${a.count === 0 ? \' is-clear\' : \'\'}`}');
    expect(reception).toContain('className={`hm-att-tile hm-tone-${a.tone}${a.count === 0 ? \' is-clear\' : \'\'}`}');
    expect(homeCss).toMatch(/\.hm-att\.is-clear\s*\{/);
    expect(homeCss).toMatch(/\.hm-att-tile\.is-clear\s*\{/);
  });

  it('links Needs your attention to Reports ("What to do") with bilingual copy', () => {
    const en = homeCopy('en');
    const hi = homeCopy('hi');
    expect(en.whatToDoLink).toBe('What to do');
    expect(hi.whatToDoLink).toBe('क्या करें');
    expect(en.allClear).toBe('All clear');
    expect(hi.allClear).toBe('सब ठीक है');
    expect(owner).toContain("canSee('/reports', p.role, p.reportTabs, true, areas)");
    expect(owner).toContain('{t.whatToDoLink} ›');
  });

  it('renders proportional share bars on client retention segment cards via --seg-pct', () => {
    expect(parts).toContain("'--seg-pct': `${share}%`");
    expect(homeCss).toMatch(/\.hm-seg-card::after\s*\{[^}]*width:\s*var\(--seg-pct,\s*0%\)/);
  });

  it('renders a sparkline area polygon beneath the week polyline in MoneyHero', () => {
    expect(hero).toContain('<polygon className="hm-spark-area" points={areaPoints} />');
    expect(homeCss).toMatch(/\.hm-spark-area\s*\{/);
  });

  it('distinguishes Waiting, With stylist, and Paid columns on the desktop TokenBoard with semantic top accents', () => {
    expect(boardCss).toMatch(/\.tb-col\[data-col='waiting'\]\s*\{\s*border-top:\s*3px solid var\(--amber\);/);
    expect(boardCss).toMatch(/\.tb-col\[data-col='with_stylist'\]\s*\{\s*border-top:\s*3px solid var\(--blue\);/);
    expect(boardCss).toMatch(/\.tb-col\[data-col='paid'\]\s*\{\s*border-top:\s*3px solid var\(--accent\);/);
  });

  it('renders the salon desk Home: 3 KPI cards, reception actions, today\'s schedule and staff with what needs attention', () => {
    const bookingsList = code('../../appointments/BookingsList.tsx');
    expect(owner).toContain('className={`rst-desk hm-desktop sln-desk');
    expect(owner).toContain('className="rst-kpis"');
    expect(owner).toContain('className="rst-kpi rst-kpi-sales"');
    // Emerald v3 (2026-11-14) — the chart row replaced the four action tiles.
    expect(owner).toContain('className="rst-charts"');
    expect(owner).toContain('className="rst-bottom-grid"');
    expect(owner).toContain('className="sln-team-list"');
    // The old command center is removed, not hidden by CSS.
    expect(owner).not.toContain('hm-desk-v3');
    expect(homeCss + shopCss).not.toContain('is-sln-hidden');
    expect(bookingsList).toContain('className="hm-v3-table bk-table"');
    // What needs attention is still counted from the day, not invented.
    expect(owner).toContain('const overdueGroups = (todayGroups ?? []).filter((g) => countsAsNotMarked(g, now));');
    expect(owner).toContain('const branchAtt = dataIsForBranch ? data?.attention : null;');
    expect(owner).toContain('const svc = tk.serviceNames.length > 0 ? summarizeServices(tk.serviceNames, t.lang) : w.servicesAtPayment;');
    expect(owner).toContain('deskAttention.rows.map');
    // Who has not marked in is the staff list's job; what needs attention no longer repeats it (2026-10-19).
    expect(owner).not.toContain('deskAttention.staffCount');
    expect(owner).not.toContain('unmarkedStaff');
    const clinicEn = homeCopy('en', { appointments: 'Consultations', appointment: 'Consultation', providers: 'Doctors', services: 'Treatments', resource: 'Room' });
    expect(clinicEn.bookingsAttentionChip).toBe('Consultations & queue');
    // The desk is every booking vertical's Home: no salon nouns in its words.
    expect(clinicEn.walkInOrNewBooking).toBe('Walk-in / New consultation');
    expect(clinicEn.todaysDiarySub).toBe('View all consultations');
    expect(clinicEn.quickBillPosSub).toBe('Bill treatments & products');
    expect(clinicEn.teamOnFloorTitle).toBe('Doctors today');
    expect(JSON.stringify(clinicEn)).not.toMatch(/\bchair\b/i);
  });

  it('routes Sell product on Home and Products to the dedicated /products/sell POS screen with product categories', () => {
    const sellPage = code('../../products/sell/page.tsx');
    const sellClient = code('../../products/sell/SellProductClient.tsx');
    const productsList = code('../../products/ProductsList.tsx');
    const payFlow = code('../../appointments/new/PayFlow.tsx');
    const deskGrid = code('../../appointments/new/DeskServiceGrid.tsx');
    expect(owner).toContain("{ href: '/products/sell', label: t.sellProductAction");
    expect(productsList).toContain('href="/products/sell?from=products"');
    // Jira GRW-616 — the page names its address; the screen it hands to holds the guards, for both of its addresses.
    expect(sellPage).toContain('guard="/products/sell"');
    const sellScreen = code('../../products/sell/SellProductScreen.tsx');
    expect(sellScreen).toContain('await guardScreen(guard);');
    expect(sellScreen).toContain('await guardLive(guard);');
    expect(sellClient).toContain('productsOnly');
    expect(payFlow).toContain('<DeskProductCategories');
    expect(deskGrid).toContain("useState<'services' | 'packages' | 'products'>(productsOnly ? 'products' : (initialTab ?? 'services'))");
    // Every React hook in PayFlow must run before the first early return (`step === 'done'`), so transitioning to `done`, `qr`, or `how` never changes hook count.
    const afterFirstReturn = payFlow.slice(payFlow.indexOf("if (step === 'done' && sale)"));
    expect(afterFirstReturn).not.toMatch(/\buse(State|Effect|Memo|Ref|Callback|Translations|Locale)\b/);
  });
});

describe('Owner, 2026-11-28 — a shop’s sixth Quick link: the Reorder list', () => {
  const shop = readFileSync(new URL('./ShopHome.tsx', import.meta.url), 'utf8');
  it('sits beside Stock, opens /stock/order, and is drawn only where the shelf is counted', () => {
    const tiles = shop.slice(shop.indexOf('const tiles = ['), shop.indexOf('].filter((l) => canSee(l.href, role, reportTabs, true, areas));'));
    expect(tiles.indexOf("href: '/stock'")).toBeLessThan(tiles.indexOf("href: '/stock/order'"));
    expect(tiles.indexOf("href: '/stock/order'")).toBeLessThan(tiles.indexOf("href: '/customers'"));
    expect(tiles).toContain("{ href: '/stock/order', label: s.reorderListLabel, icon: <IconClipboardCheck />, tone: 'blue' },");
    expect(tiles).not.toMatch(/data\?\.running/); // from the first paint: no tile pops in when the figures arrive
  });
  it('a kitchen that does not count its shelf is not offered it', async () => {
    const { canSee } = await import('../../lib/nav-policy');
    expect(canSee('/stock/order', 'owner', [], true, { stock: false } as never)).toBe(false);
  });
});

describe('Owner, 2026-11-28 — a shop’s Stock report is a Quick link, in POS’s place, not a pill on the money card', () => {
  const shop = readFileSync(new URL('./ShopHome.tsx', import.meta.url), 'utf8');
  it('the first tile of a shop is the Stock report; a kitchen keeps Inventory or POS; the money card has no pill', () => {
    const tiles = shop.slice(shop.indexOf('const tiles = ['), shop.indexOf("{ href: '/stock', label: t.nav.stock"));
    expect(tiles).toMatch(/!isKitchen\s*\? \{ href: '\/stock\/report', label: s\.stockReportLink, icon: <IconNavStock \/>, tone: 'green' \}\s*: \{ href: '\/pos'/);
    expect(shop).not.toMatch(/<a className="shp-hero-pill" href="\/stock\/report">/);
  });
});

describe('Owner, 2026-11-28 — a shop’s phone Home: the week of sales under Quick links', () => {
  const shop = readFileSync(new URL('./ShopHome.tsx', import.meta.url), 'utf8');
  it('the restaurant’s week of bars, straight under the Quick links, phone only, for whoever sees the money', () => {
    const at = shop.indexOf('{quickLinks}');
    const after = shop.slice(at, at + 700);
    expect(after).toMatch(/!isKitchen && money && trendChart\.totalMinor > 0 \? \(\s*<div className="hm-mobile shp-week">\s*<WeekBarsCard title=\{s\.salesLast7\} total=\{rupees\(trendChart\.totalMinor\)\} bars=\{phoneWeekBars\} \/>/);
    expect(shop).toMatch(/if \(isKitchen \|\| money\) \{\s*api\s*\.byChannel\(\{ range: 'last_7_days'/);
  });
  it('drawn as the restaurant phone’s own white card', () => {
    const css = readFileSync(new URL('../../styles/99-z-emerald-v2.css', import.meta.url), 'utf8');
    expect(css).toMatch(/:is\(\.shp-mobile-stack, \.shp-week\) \.rst-week-panel \{\s*display: flex;/);
  });
});

describe('Owner, 2026-11-28 — one rule on a shop’s Home, and today’s refunds said out loud', () => {
  const shop = readFileSync(new URL('./ShopHome.tsx', import.meta.url), 'utf8');
  it('the laptop card reads today from the report the chart beside it reads (never the Payments rule beside a Sales chart)', () => {
    expect(shop).toMatch(/\.byChannel\(\{ range: 'today', location: loc \}\)\s*\.then\(\(res\) => \{\s*if \(mine === deskReqId\.current\) setDeskToday\(res\);/);
    expect(shop).toContain("<strong className=\"rst-kpi-value\">{cardDay?.ready ? rupees(cardDay.minor) : '—'}</strong>");
    expect(shop).toContain('if (isKitchen || !canPhoneRange) {'); // a kitchen keeps its takings
  });
  it('the phone’s Yesterday is the report’s own previous day, so it moves with yesterday’s bar', () => {
    expect(shop).toContain('{s.yesterday} <strong>{rupees(Number(phoneChannel.totals.previousBilledMinor))}</strong>');
    expect(shop).not.toContain('{s.yesterday} <strong>{rupees(data.yesterday.takingsMinor ?? 0)}</strong> · {s.orderCount(data.yesterday.orders)}');
  });
  it('money given back today has its own line and door on both widths, for a shop', () => {
    expect(shop.match(/s\.refundedToday\(rupees\(data\.today\.refundedMinor \?\? 0\)\)/g)).toHaveLength(2);
    expect(shop).toContain('className="shp-hero-refund"');
    expect(shop).toContain('className="rst-kpi-refund"');
    // Retail QA 2026-12-29 — it was the dark amber ink on the dark green card, about 1.5:1. White, as the card's other words, is 4.5:1 or
    // more on the card's green (--forest-2 is its lighter end).
    const css = readFileSync(resolve(__dirname, '../../styles/99-shop-home.css'), 'utf8');
    expect(css).toMatch(/\.rst-kpi-refund \{[^}]*color: #fff;/);
    expect(homeCopy('en').shop.refundedToday('₹4,147')).toBe('Refunded today ₹4,147');
    expect(homeCopy('hi').shop.refundedToday('₹4,147')).toMatch(/[ऀ-ॿ]/);
  });
  it('a shop’s shelf is running low on products, never "menu items"', () => {
    expect(shop).toContain('isKitchen ? s.menuItemsLowSub(data.running.total) : s.productsLowSub(data.running.total)');
    expect(homeCopy('en').shop.productsLowSub(43)).toBe('43 products are running low');
  });
});
