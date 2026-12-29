/**
 * Jira GRW-370 — moved to @growza-app/shared (`shared/src/nav-policy.ts`) so the
 * API's tests can check the dashboard's nav against the API's own allowlist
 * without importing web code. Kept as a re-export so every screen's import
 * stays the same.
 *
 * Jira GRW-556 — except `canSee` and `visibleItems`, which take a fourth argument: whether the business is live.
 * They stay the one chokepoint every nav SURFACE asks (the sidebar, the tab bar, the More menu, Home's tiles), so
 * "a business being set up offers four destinations" is decided here and not four times.
 *
 * The screen guards are deliberately not in that list. `guardScreen` asks this WITHOUT the flag and tests the
 * status itself, because its two refusals land somewhere different: a role that may never see a screen goes Home,
 * and a screen that merely opens later goes to the page that says so. Folding them together would tell an owner
 * their own Offers screen does not exist.
 */
import { canSee as roleCanSee, visibleItems as roleVisibleItems, type MemberRole, type UiAction } from '@growza-app/shared';
import { isSetupDestination } from './go-live';
import { areaAllows, cooksOnly, isInventoryRoute, isShopRoute, servesTablesOnly, type Areas, type PageGrid } from './areas';

export {
  canSeeReports,
  canSeeRevenue,
  homeHref,
  homeKind,
  mayUse,
  type HomeKind,
  type MemberRole,
  type UiAction,
} from '@growza-app/shared';

/**
 * Jira GRW-564 — addresses open to everyone, whatever their role and whatever
 * state the business is in.
 *
 * `/help` is the only one, and it is deliberately ABOVE both gates rather than
 * added to the role lists in `@growza-app/shared`:
 *
 *  - It is not an API route. Shared's lists exist so the API's tests can check
 *    this nav against the API's own allowlist; there is nothing there to check,
 *    because the page reads `/me` and nothing else, and every role may call it.
 *  - The moments somebody needs support most are the ones the gates close:
 *    a business still being set up, or one suspended for non-payment. Putting
 *    help behind either of those is putting the way out behind the problem.
 *
 * Kept as a set rather than a comparison so the next one is a line, not a
 * second mechanism.
 */
const ALWAYS_OPEN: ReadonlySet<string> = new Set(['/help']);


/**
 * Jira GRW-74 — which page of the role grid each destination belongs to. A destination not listed (Home, the menu, notifications, help) is open to
 * every member. The same mapping the API's route table makes, written out for addresses; `@growza-app/shared` carries the routes (1.0.19, not yet in the
 * pin), so this is local until the pin moves.
 */
/**
 * Jira GRW-754 — the shop's report screens kept at Stock and Orders addresses. They are money: the owner's and manager's, and a
 * custom role's when its grid opens Reports — never the fixed front desk's, whom the Orders list itself is open to.
 */
export const SHOP_REPORT_SCREENS: readonly string[] = ['/stock/channels', '/stock/sellers', '/orders/returns', '/orders/refunds'];
/** Jira GRW-798 — bills taken offline that need checking, in every kind of business: the owner's and the manager's, or a role's that may change Reports. */
const NEEDS_CHECKING = '/reports/needs-checking';
/** Jira GRW-799 — the tills and what each still holds: whoever may change Reports, as the API has it, and may open Settings, where it is. */
const TILLS = '/settings/tills';
const isShopReportScreen = (href: string) => SHOP_REPORT_SCREENS.some((p) => href === p || href.startsWith(`${p}/`));

export const PAGE_OF_HREF: ReadonlyArray<readonly [string, keyof PageGrid]> = [
  // Jira GRW-754 — the shop's report screens that live under Stock and Orders are Reports': they read the money, as their API
  // routes do (route-pages.ts lists them under `reports`). Most specific first, so `/stock` and `/orders` do not claim them.
  ...SHOP_REPORT_SCREENS.map((href) => [href, 'reports'] as const),
  ['/appointments', 'bookings'],
  ['/availability', 'bookings'],
  ['/orders', 'bookings'],
  ['/sales', 'bookings'],
  ['/documents', 'bookings'],
  ['/products/sell', 'bookings'],
  ['/pos', 'bookings'],
  // Jira GRW-714 — the kitchen screen is its own page.
  ['/kitchen', 'kitchen'],
  ['/try-whatsapp', 'bookings'],
  ['/customers', 'clients'],
  // The one-box search finds bookings as well as clients, so it follows the page it reveals more of.
  ['/search', 'bookings'],
  /*
   * NOT `/notifications`. It was here, under `bookings`, which took it away from every role without the diary — a
   * shop's stock keeper, and the Staff role whose whole job is attendance, neither of whom would ever see the
   * low-stock warning or the approval addressed to them. It is not a diary screen, and it is not gated anywhere
   * else either: `GET /api/v1/notifications` answers every role on purpose (Jira GRW-301), which is why the page
   * carries no role check of its own. (Review, 2026-10-22 — the line above this table always said notifications
   * were open to every member, and the test that said so never asserted it.)
   */
  ['/services', 'services'],
  ['/products', 'services'],
  ['/stock', 'services'],
  // Jira GRW-741 — Inventory is the menu's (what dishes are made of), and its Reports tab is the money, so Reports'. Most specific first.
  ['/inventory/reports', 'reports'],
  ['/inventory', 'services'],
  ['/packages', 'offers'],
  ['/offers', 'offers'],
  ['/providers', 'staff'],
  ['/attendance', 'attendance'],
  ['/reports', 'reports'],
  [TILLS, 'reports'],
  ['/settings', 'settings'],
];

/**
 * Destinations that need MORE than their own page, because the screen reads from two (the API refuses each read on its own page):
 * - Orders and the register read the sales, and the money in them is Reports' (`maySeeSales`) — the same rule the fixed receptionist had, where Orders
 *   opened only once the owner had granted the `sales` tab;
 * - the till sells from the shelf (Stock) as well as taking the order (Orders).
 */
const ALSO_NEEDS: ReadonlyArray<readonly [string, keyof PageGrid]> = [
  // A shop's till is `/products/sell` under another address (Jira GRW-616): the same two pages. Listed BEFORE `/orders`, which would otherwise claim it.
  ['/orders/new', 'services'],
  ['/pos', 'services'],
  ['/orders', 'reports'],
  ['/sales', 'reports'],
  ['/products/sell', 'services'],
  [TILLS, 'settings'],
];

/** Jira GRW-723 — everything a waiter is offered. Home sends them to the room (`app/(tenant)/page.tsx`). */
const WAITER_HREF: readonly string[] = ['/pos', '/notifications', '/help'];
/** Jira GRW-714 — everything a cook is offered. Home sends them to the kitchen screen. */
const COOK_HREF: readonly string[] = ['/kitchen', '/notifications', '/help'];
/**
 * Jira GRW-737 — and what the kitchen has left (no prices). Jira GRW-741 — Inventory's Stock and Buy tabs, exactly: Suppliers, Recipes and
 * Reports are what the kitchen pays and earns, and the API refuses a cook each of them.
 */
const COOK_EXACT: readonly string[] = ['/inventory', '/inventory/buy'];

/** Destinations the grid can never open: the API makes these the owner's alone (billing, branches, team, roles). */
const OWNER_ONLY_HREF: readonly string[] = ['/settings/billing', '/settings/branches', '/settings/team', '/settings/roles'];

/**
 * Screens whose whole job is a write: opened at See they would draw a form every control of which the API refuses, so they need Change to be
 * offered at all (Jira GRW-76). The till and a new booking take an order or a visit; there is no read-only version of either.
 */
// Jira GRW-741 — Inventory › Suppliers: who the kitchen buys from and what they charged is the menu's to CHANGE (the API refuses even the read at See).
// Jira GRW-775 — and a shop's Stock › Suppliers, for the same reason (the API's grid asks Change on Stock for the read).
// Jira GRW-776 — and its Deliveries: what was paid for what came in.
// Jira GRW-778 — and its Orders to suppliers (the API's grid asks Change on Stock for the read).
const NEEDS_CHANGE_TO_OPEN: readonly string[] = ['/products/sell', '/orders/new', '/pos', '/appointments/new', '/try-whatsapp', '/inventory/suppliers', '/stock/suppliers', '/stock/deliveries', '/stock/orders', '/stock/to-pay', NEEDS_CHECKING, TILLS];

/**
 * QA, 29 Dec 2026 — a product's Set up sizes, Marketplace codes and Choices are forms too: a front desk that may only look at the shelf opened them
 * by address, with every box grey and "Change order" still moving the sizes on the screen.
 */
const PRODUCT_FORMS = /^\/products\/.+\/(sizes|codes|choices)$/;

/**
 * Jira GRW-773 fix pass (D9) — screens that are nothing but what the shop paid: What I owe and one supplier's account (its bills and
 * payments). The API refuses each read to a viewer who is not sent the cost (`viewerSeesCost`), so the dashboard does not offer them
 * to that viewer: a link that opens on "Couldn't load" and a Try again that is refused every time is worse than no link. The
 * suppliers LIST (`/stock/suppliers` itself) stays: it is names and phone numbers.
 */
const NEEDS_COST_TO_OPEN: readonly string[] = ['/stock/to-pay', '/stock/suppliers/'];
const needsCost = (href: string) => NEEDS_COST_TO_OPEN.some((p) => (p.endsWith('/') ? href.startsWith(p) : href === p || href.startsWith(`${p}/`)));

/**
 * Jira GRW-788 fix pass — screens the API answers to the owner and a manager alone (by the role they work like), a role grid or not:
 * Find a batch reads every bill and customer that got a batch.
 */
const OWNER_OR_MANAGER_HREF: readonly string[] = ['/stock/find-batch'];

/**
 * Jira GRW-773 fix pass (D9) — is this viewer sent what things cost? The API's `viewerSeesCost`, said from the session: the owner;
 * a member who holds a role when the role opens Reports; a manager; anyone else only with the owner's `sales` tab.
 */
export function seesCost(role?: MemberRole | null, reportTabs?: readonly string[], areas?: Areas): boolean {
  if (role == null || role === 'owner') return true;
  if (areas?.pages) return (areas.pages.reports ?? 'none') !== 'none';
  if (role === 'manager') return true;
  return Boolean(reportTabs?.includes('sales'));
}

/**
 * Retail QA, 29 Dec 2026 — may this person take the whole customer list as a file? The API's own answer
 * (`mayExportCustomers`, `GET /api/v1/customers/export`), said from the session so Export is not drawn for a login it would
 * refuse: the owner; a member who holds a role when the role opens Clients AND Reports ("Who sees what"), never a role that
 * works like a stylist; with no role, a manager and nobody else. A desk saw the button, pressed it, and left with every
 * customer's name, phone and total spent.
 *
 * Not `seesCost`: that one also says yes to a salon's receptionist given the `sales` tab, which opens the register, bill by
 * bill, and not this file.
 */
export function mayExportCustomers(role?: MemberRole | null, areas?: Areas): boolean {
  if (role == null || role === 'owner') return true;
  if (areas?.pages) return role !== 'staff' && (areas.pages.clients ?? 'none') !== 'none' && (areas.pages.reports ?? 'none') !== 'none';
  return role === 'manager';
}

/** The page a destination belongs to, or undefined when it is open to every member. */
export function pageOfHref(href: string): keyof PageGrid | undefined {
  return PAGE_OF_HREF.find(([prefix]) => href === prefix || href.startsWith(`${prefix}/`))?.[1];
}

/**
 * May the role CHANGE things on the screen at this address? A screen of a page held at See is read-only: the controls that write are left undrawn,
 * the way a business suspended for non-payment is (`useWritable`). A screen belonging to no page (Home, the menu) is not the grid's to limit.
 */
export function gridCanChange(href: string, grid: PageGrid): boolean {
  const page = pageOfHref(href);
  return page === undefined || grid[page] === 'manage';
}

/**
 * Jira GRW-74 — the grid page each CONTROL belongs to, and whether using it is a change or a read.
 *
 * `gridCanChange` above answers for a SCREEN, from its address, and Home has no address in the table — Home is
 * every page at once. That left Home's controls ungoverned: a role holding Bookings at See got `/appointments`
 * read-only, as intended, and then New booking, Record payment and the token board's give and arrive on Home,
 * every one of which the API refuses (review, 2026-10-22). A control is asked about by what it DOES, so it is
 * answered the same way wherever it is drawn.
 *
 * `null` is a control the grid has no opinion on: marking yourself in is your own record (the API offers it from
 * the branch fence, not from a grant), and Pay now belongs to a route that is the owner's alone whatever the grid
 * says. Both are left to the gate that already decides them.
 */
const PAGE_OF_ACTION: Readonly<Record<UiAction, readonly [keyof PageGrid, 'view' | 'manage'] | null>> = {
  search: ['bookings', 'view'],
  'visit.new': ['bookings', 'manage'],
  'visit.recordPayment': ['bookings', 'manage'],
  'queue.give': ['bookings', 'manage'],
  'booking.checkout': ['bookings', 'manage'],
  'booking.setStatus': ['bookings', 'manage'],
  'token.arrive': ['bookings', 'manage'],
  'booking.correct': ['bookings', 'manage'],
  'booking.reschedule': ['bookings', 'manage'],
  'clients.list': ['clients', 'view'],
  'client.profile': ['clients', 'view'],
  'client.edit': ['clients', 'manage'],
  'client.delete': ['clients', 'manage'],
  'attendance.mark': ['attendance', 'manage'],
  'attendance.self': null,
  'attendance.approve': ['attendance', 'manage'],
  'billing.payNow': null,
  // Jira GRW-789 — the API lets the counter (Bookings › Change) OR a manager (Reports › Change) add one; one page here
  // cannot say "either", so the grid stays out of it and the API's own answer decides.
  'expense.add': null,
  'expense.manage': ['reports', 'manage'],
  // The desk limit is the owner's alone, whatever the grid says.
  'expense.limit': null,
};

/** May a role with this grid use this control? A control the grid has no opinion on is left to the gates that do. */
export function gridMayUse(action: UiAction, grid: PageGrid): boolean {
  const need = PAGE_OF_ACTION[action];
  if (!need) return true;
  const [page, level] = need;
  const held = grid[page] ?? 'none';
  return level === 'manage' ? held === 'manage' : held !== 'none';
}

/** Does the member's role open this destination? `none` hides it; a page it does not belong to is open. */
export function gridCanSee(rawHref: string, grid: PageGrid): boolean {
  // A query string is not part of the address the grid is asked about.
  const href = rawHref.split('?')[0]!;
  // Jira GRW-723 — a waiter's app is the room and nothing else (BR-01): the till's map, the bell, Help.
  if (servesTablesOnly(grid)) return WAITER_HREF.some((p) => href === p || href.startsWith(`${p}/`));
  // Jira GRW-714 — a cook's app is the kitchen screen and nothing else.
  if (cooksOnly(grid)) return COOK_EXACT.includes(href) || COOK_HREF.some((p) => href === p || href.startsWith(`${p}/`));
  if (href === '/kitchen' || href.startsWith('/kitchen/')) return (grid.kitchen ?? 'none') !== 'none';
  if ((PRODUCT_FORMS.test(href) || NEEDS_CHANGE_TO_OPEN.some((p) => href === p || href.startsWith(`${p}/`))) && !gridCanChange(href, grid)) return false;
  if (OWNER_ONLY_HREF.some((p) => href === p || href.startsWith(`${p}/`))) return false;
  const extra = ALSO_NEEDS.find(([prefix]) => href === prefix || href.startsWith(`${prefix}/`));
  if (extra && (grid[extra[1]] ?? 'none') === 'none') return false;
  const page = pageOfHref(href);
  return page ? (grid[page] ?? 'none') !== 'none' : true;
}

/**
 * May this role see this destination — and, until the business is live, is it one of the setup ones?
 *
 * Jira GRW-608 — and has this business that AREA? `areas` is the fifth question and the only new one: a business with
 * no diary is not offered the diary's screens, one with no menu is not offered the menu, and a shop is offered Orders
 * and Stock. Absent means the salon's full set, so every existing caller is unchanged until it passes one.
 */
export function canSee(href: string, role?: MemberRole | null, reportTabs?: readonly string[], live = true, areas?: Areas): boolean {
  if (ALWAYS_OPEN.has(href)) return true;
  if (!areaAllows(href, areas)) return false;
  const bare = href.split('?')[0]!;
  if (needsCost(bare) && !seesCost(role, reportTabs, areas)) return false;
  // QA round 3 (#1) — the built-in owner or manager only: a member holding a custom role (one that works like Manager included) is not.
  if (OWNER_OR_MANAGER_HREF.some((p) => bare === p || bare.startsWith(`${p}/`)) && (!(role == null || role === 'owner' || role === 'manager') || areas?.pages)) return false;
  // Jira GRW-741 FR-01 — Inventory is the staff's only once the owner has switched it on; the owner is offered it either way (the switch is there).
  if (!areas?.kitchenStock && role !== 'owner' && isInventoryRoute(href.split('?')[0]!)) return false;
  // Jira GRW-74 — a member who holds a role is offered what the role grants, and nothing is asked of the fixed role they work like.
  if (areas?.pages) return (live || isSetupDestination(href)) && gridCanSee(href, areas.pages);
  // Jira GRW-754 — a fixed role: the report screens are the owner's and manager's (the API refuses anyone else).
  if (bare === NEEDS_CHECKING || isShopReportScreen(bare)) return (live || isSetupDestination(href)) && (role == null || role === 'owner' || role === 'manager');
  /*
   * The shop's own screens (Jira GRW-608). Neither is a route @growza-app/shared lists for any role, so the answer is
   * given here: the owner and manager open both, and no one else opens Stock. `areaAllows` above already refused a
   * business that is not a shop.
   *
   * ORDERS is the front desk's too (Jira GRW-614). It is where the parcel it is packing is found, and the list the API
   * serves it carries no amounts unless the owner has opened the `sales` tab — so the screen always works for that role,
   * and shows the shop's money only to one allowed to see it. (Until this story `/orders` was the Sales register under
   * another name, whose only read the API refuses a desk without that tab, so the desk was offered it only WITH the tab:
   * Jira GRW-611's review. A list that works for the desk is what removed the reason for that rule.)
   */
  if (isShopRoute(href)) {
    if (!(live || isSetupDestination(href))) return false;
    if (role === 'receptionist') return href.startsWith('/orders');
    return roleCanSee('/products', role, reportTabs?.filter((t) => t !== 'sales'));
  }
  // The `sales` entry of `reportTabs` is the owner opening the Sales register to a receptionist; it is not a Reports
  // tab, so it must not make Reports itself appear (and, for everything else, is simply left out of the list).
  const tabs = reportTabs?.filter((t) => t !== 'sales');
  /*
   * The retail till. @growza-app/shared 1.0.11 names '/products/sell' for a receptionist; the pin here is behind it,
   * so the answer is given locally. Delete this block when the pin reaches 1.0.11 — `roleCanSee` then answers it.
   * It is NOT '/products': the catalogue (cost prices, delete, transfer between branches) stays the owner's.
   */
  // The POS tab IS the till (`/products/sell` now lands on it), so it takes the till's answer exactly.
  if (href === '/pos' || href.startsWith('/pos?') || href.startsWith('/products/sell')) {
    if (!(live || isSetupDestination(href))) return false;
    if (role === 'receptionist') return true;
    return roleCanSee('/products', role, tabs);
  }
  // Jira GRW-582 — a customer's receipt or invoice: open in both a salon and a shop (`areaAllows` above is true for
  // both, whereas `/sales` is closed in a shop), to the owner, manager and front desk (who settles the bill and hands
  // the customer their receipt from the Done screen).
  if (href.startsWith('/documents')) {
    if (!(live || isSetupDestination(href))) return false;
    if (role === 'receptionist') return true;
    return roleCanSee('/customers', role, tabs);
  }
  if (href.startsWith('/sales')) {
    if (!(live || isSetupDestination(href))) return false;
    // A receptionist sees the register only when the salon has opened it; the others follow Clients' answer as before.
    if (role === 'receptionist') return Boolean(reportTabs?.includes('sales'));
    // Until the pin moves to @growza-app/shared 1.0.10 (which no longer lists '/sales' for a receptionist) the register
    // borrows Clients' answer for owner, manager and stylist. Delete this alias when the pin moves.
    return roleCanSee('/customers', role, tabs);
  }
  return (live || isSetupDestination(href)) && roleCanSee(href, role, tabs);
}

export function visibleItems<T extends { href: string }>(items: readonly T[], role?: MemberRole | null, reportTabs?: readonly string[], live = true, areas?: Areas): T[] {
  return items.filter((item) => canSee(item.href, role, reportTabs, live, areas));
}
