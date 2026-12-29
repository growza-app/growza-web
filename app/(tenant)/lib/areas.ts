import type { RolePageKey } from './api';

/**
 * Jira GRW-608 — which AREAS of the app a business has: bookings, services, and the shop's own two screens.
 *
 * A shop has no diary and no menu of services, and a salon has no Orders; each is offered the set that is its own, and
 * a screen it does not have is ABSENT from its nav and bounced Home if reached by address — never drawn empty. This is
 * the whole of that decision, in one pure module, asked by the one chokepoint every nav surface and every screen guard
 * already asks (`canSee`). No screen asks "what kind of business is this"; the answer arrives here from `/me`, which got
 * it from the vertical's definition.
 *
 * Absent means the full diary set, as it always was: an API a deploy behind, or a `/me` that could not say, leaves a
 * salon exactly the app it had. The nav errs OPEN — it hides links, `src/api/security/feature-routes.ts` is the boundary.
 */
export interface Areas {
  /** `me.capabilities.bookings` — the business takes bookings (a diary, free times, the walk-in queue). */
  bookings: boolean;
  /** `me.capabilities.services` — the business sells services (a menu, packages, offers). */
  services: boolean;
  /** `me.surface === 'shop'` — it runs the shop's screens: Orders and Stock. */
  shop: boolean;
  /**
   * `me.capabilities.stockCounted` — there is a COUNT behind what it sells. False for a kitchen, which cooks a dish
   * when it is ordered.
   *
   * This is not "has a catalogue": a restaurant has a full menu with prices, categories and photos, and sells from
   * it at the same till. It is the count alone — so the screens that exist only to read or change one (the stock
   * worth report, the reorder list) are absent, and the ones that merely SHOW a count beside a thing (the Menu
   * list, the till) draw the thing without it.
   */
  stock: boolean;
  /**
   * Owner, 2026-10-24 — `me.capabilities.marketplaces`: the business sells on Flipkart and Amazon, so it has their
   * screens (importing orders, the orders held for a size, Settings › Online selling). False for a restaurant, whose
   * online orders come from delivery apps. Optional: absent is true, as every shop had them before.
   */
  marketplaces?: boolean;
  /** Owner, 2026-10-24 — `me.deliveryApps`: the apps whose orders the till rings up (Swiggy, Zomato). Absent: none. */
  deliveryApps?: readonly string[];
  /**
   * Jira GRW-718 — `me.capabilities.tables`: the business may seat its guests (a restaurant), so it has Settings › Tables,
   * where the owner switches tables on per branch. Optional, and only ever said when true: absent is no, which is every
   * business that existed before it.
   */
  tables?: boolean;
  /** Jira GRW-737 — `me.capabilities.recipes`: the business may keep kitchen stock (a restaurant). Only ever said when true. */
  recipes?: boolean;
  /**
   * Jira GRW-775 (epic GRW-773) — `me.capabilities.buying`: the business buys for a shelf it counts (products and a count of them),
   * so a shop has Stock › Suppliers and the buying screens after it. Only ever said when true: an older API says nothing, and nothing opens.
   */
  buying?: boolean;
  /**
   * QA fix pass 2 (GRW-780) — `me.capabilities.payables`: What I owe and a supplier's page stay open (read and pay) where the business
   * keeps products and a shop supplier bill is on record, even with counting switched off. Only ever said when true.
   */
  payables?: boolean;
  /**
   * Owner, 2026-12-29 — `me.capabilities.saleNeedsNoName`: a bill of products, paid at once, needs no customer name here, and
   * a phone number with no name is enough for a customer. A shop by the business's OWN capabilities (stock counted, no diary),
   * as the counter-sale route decides it — not `stock && !bookings`, which is also true of a salon while the platform's
   * booking flag is off. Only ever said when true: an older API says nothing, and the till asks for a name as that API does.
   */
  saleNeedsNoName?: boolean;
  /**
   * Jira GRW-741 QA — `me.capabilities.kitchenStock`: the owner has switched Inventory on (FR-01). Until then only the owner is offered it,
   * because the switch is on its Stock tab. Only ever said when true.
   */
  kitchenStock?: boolean;
  /**
   * Jira GRW-74 — the pages a member's ROLE grants, only for a member who holds one. Absent for the owner and for everyone with no role, who are
   * offered what they always were. It travels here because every nav surface and screen guard already carries this object to `canSee`.
   */
  pages?: PageGrid | null;
}

export type PageLevel = 'none' | 'view' | 'manage';
export type PageGrid = Partial<Record<RolePageKey, PageLevel>>;

/**
 * Jira GRW-723 — a waiter: a role that serves tables and does not run the till (Tables granted, Bookings not at Change). Their whole app is
 * the room at `/pos`; the API narrows them the same way (`api/security/table-service.ts`).
 */
/** Jira GRW-714 — a cook: Kitchen granted, and neither the till nor the tables. Their whole app is `/kitchen`. */
export function cooksOnly(grid: PageGrid | null | undefined): boolean {
  return Boolean(grid) && (grid!.kitchen ?? 'none') !== 'none' && grid!.bookings !== 'manage' && (grid!.tables ?? 'none') === 'none' && noOfficePage(grid!);
}

export function servesTablesOnly(grid: PageGrid | null | undefined): boolean {
  return Boolean(grid) && (grid!.tables ?? 'none') !== 'none' && grid!.bookings !== 'manage' && noOfficePage(grid!);
}

/*
 * Develop QA 2026-11-18 (test:roles) — a waiter or a cook is ALSO a role that opens none of the office's screens. Without this, a role
 * granted every page at See ("Everything view-only") has Tables and no Change on Bookings, so it was taken for a waiter: every address
 * sent it to the till, and its sidebar was POS alone, in a shop that has no tables at all. The API draws the same line
 * (`api/security/table-service.ts`).
 */
const OFFICE_PAGES = ['clients', 'services', 'offers', 'staff', 'reports', 'settings'] as const;
function noOfficePage(grid: PageGrid): boolean {
  return OFFICE_PAGES.every((k) => (grid[k as keyof PageGrid] ?? 'none') === 'none');
}

/** The salon's app: every diary screen, none of the shop's. What an absent answer means. */
export const DIARY_AREAS: Areas = { bookings: true, services: true, shop: false, stock: true };

/** The slice of `/me` this reads — typed loosely, because an older API sends less. */
export interface MeAreas {
  capabilities?: { bookings?: boolean; services?: boolean; stockCounted?: boolean; marketplaces?: boolean; tables?: boolean; recipes?: boolean; kitchenStock?: boolean; buying?: boolean; payables?: boolean; saleNeedsNoName?: boolean } | null;
  surface?: string | null;
  deliveryApps?: readonly string[] | null;
  member?: { role?: string; tenantRoleId?: string | null } | null;
  permissions?: PageGrid | null;
}

/** The areas a `/me` describes. Only an explicit `false` takes an area away, and only `shop` adds the shop's. */
export function areasOf(me: MeAreas | null | undefined): Areas {
  // Only a member who holds a role is offered by the grid; the owner and everyone with no role are not (and carry no `pages` key at all).
  const pages = me?.member && me.member.role !== 'owner' && me.member.tenantRoleId ? me.permissions : undefined;
  return {
    bookings: me?.capabilities?.bookings !== false,
    services: me?.capabilities?.services !== false,
    shop: me?.surface === 'shop',
    stock: me?.capabilities?.stockCounted !== false,
    // Said only when they differ from what every business had before, so the areas of a salon or a shop read as they did.
    ...(me?.capabilities?.marketplaces === false ? { marketplaces: false } : {}),
    ...(me?.deliveryApps && me.deliveryApps.length > 0 ? { deliveryApps: me.deliveryApps } : {}),
    ...(me?.capabilities?.tables === true ? { tables: true } : {}),
    ...(me?.capabilities?.recipes === true ? { recipes: true } : {}),
    ...(me?.capabilities?.recipes === true && me.capabilities.kitchenStock === true ? { kitchenStock: true } : {}),
    ...(me?.capabilities?.buying === true ? { buying: true } : {}),
    ...(me?.capabilities?.payables === true ? { payables: true } : {}),
    ...(me?.capabilities?.saleNeedsNoName === true ? { saleNeedsNoName: true } : {}),
    ...(pages ? { pages } : {}),
  };
}

/**
 * Owner, 10 Nov 2026 — the POS order queue (tokens waiting to be made and handed over, and "Keep payment pending in
 * queue") is a kitchen's: a dish is cooked after it is ordered, so the order waits. A salon or a shop hands over what
 * it sells at the counter, so there is nothing to wait for and the Queue was noise there. It follows the same setting
 * that already marks a kitchen everywhere else (`catalog.stock_counted` off — ShopHome's `isKitchen`), so it is the
 * vertical's config that decides, never its name.
 */
export function hasOrderQueue(areas: Pick<Areas, 'stock'>): boolean {
  return !areas.stock;
}

/** Is `href` this route or one under it? (`/appointments` owns `/appointments/new`; `/servicesX` is nobody's.) */
const under = (href: string, route: string): boolean => href === route || href.startsWith(`${route}/`);

/** Screens that exist only for a business with a diary. */
const BOOKING_ROUTES = ['/appointments', '/availability', '/settings/booking'] as const;
/** Screens that exist only for a business with a menu of services. */
const SERVICE_ROUTES = ['/services', '/packages', '/offers'] as const;
/** The shop's own screens. */
const SHOP_ROUTES = ['/orders', '/stock', '/settings/channels'] as const;
/**
 * Screens that exist only where a count does.
 *
 * `/stock` itself is NOT here, and that is the whole subtlety: it is the shop's CATALOGUE screen (the same
 * `ProductsScreen` the Products link opens), reached at the address a shop's nav uses. A kitchen keeps its menu
 * there. What it does not keep is what the shelf is worth (`/stock/report`) or what to order before it runs out
 * (`/stock/order`) — both of which are a count and nothing else.
 */
// Owner, 2026-11-29 — and its barcode labels: a kitchen's dishes are not scanned off a shelf.
const COUNT_ROUTES = ['/stock/report', '/stock/order', '/stock/labels'] as const;
/**
 * What a shop does NOT have beside the diary and the menu: the sales register (Orders is its register) and the staff roster's wizard (a shop's staff are
 * added from Settings › Roles). Its nav is short on purpose.
 *
 * Jira GRW-76 (owner's decision, 2026-10-21) — Attendance and Settings › Location check-in ARE a shop's now. They were listed here because the register was
 * thought of as a stylist's rota, but a shop's staff are the one role the owner said is "only for attendance": without these screens the Staff role could
 * open nothing but Home. The register, a person's own month, and the branch pin that lets them check themselves in are generic; nothing in them is a diary.
 */
const NOT_IN_A_SHOP = ['/sales', '/providers'] as const;

/**
 * Owner, 2026-10-24 — screens that exist only for a business that sells on Flipkart and Amazon: importing their order
 * files, the orders held for a size they did not name, and their keys and branch (Settings › Online selling). Sales by
 * channel (`/stock/channels`) is NOT here: it is how a restaurant reads its Swiggy and Zomato orders too.
 */
const MARKETPLACE_ROUTES = ['/orders/import', '/orders/held', '/settings/channels'] as const;

/**
 * Owner, 2026-11-14 — Reports tabs read from what a counter BILLED (`sale` rows): profit, discounts and payments. A diary
 * business has none, and the API answers them 404. Not `SHOP_ROUTES`: the role rules read that list as the shop's own work.
 * Owner, 2026-11-28 — and Customers: who came back, read from the same bills (a diary business has Reports › Clients).
 */
const COUNTER_REPORT_ROUTES = ['/reports/profit', '/reports/discounts', '/reports/payments', '/reports/customers'] as const;

/** Jira GRW-718 — screens that exist only where a business may seat guests (a restaurant): its Tables settings and, Jira GRW-714, its kitchen. */
const TABLE_ROUTES = ['/settings/tables', '/settings/kitchen-stations', '/kitchen'] as const;

/**
 * Jira GRW-737 — a kitchen's raw materials: only where the business may keep kitchen stock (a restaurant). Jira GRW-739 — and its food cost.
 * Jira GRW-741 — all of it is Inventory now, its own section; the two old addresses only send you there.
 */
const RECIPE_ROUTES = ['/inventory', '/stock/kitchen', '/reports/food-cost'] as const;

/** Jira GRW-741 FR-01 — is this an Inventory address (or one of the two that send you there)? */
export const isInventoryRoute = (href: string): boolean => RECIPE_ROUTES.some((r) => under(href, r));

/**
 * Jira GRW-775 (epic GRW-773) — a shop's buying screens, under Stock: who it buys from (and, in the stories after this one, what came
 * in, what it ordered and what it owes). Only where the API says the business buys for a counted shelf (`buying`); a kitchen's suppliers
 * stay at `/inventory/suppliers`.
 */
// Jira GRW-776 — and what came in (Stock › Deliveries).
// Jira GRW-778 — and what it ordered (Stock › Orders).
// Jira GRW-788 — and Find a batch: a batch is on a counted shelf, as what was bought is.
const BUYING_ROUTES = ['/stock/suppliers', '/stock/deliveries', '/stock/orders', '/stock/to-pay', '/stock/find-batch'] as const;

/**
 * QA fix pass 2 (GRW-780) — what stays open with `payables` and no `buying`: What I owe and one supplier's page (pay, undo), never the
 * suppliers list, deliveries or orders, which are buying for a shelf no longer counted.
 */
const isPayableRoute = (href: string): boolean => {
  const path = href.split(/[?#]/)[0] ?? '';
  return under(path, '/stock/to-pay') || /^\/stock\/suppliers\/[^/]+$/.test(path);
};

/** Jira GRW-72 — Settings screens that exist only for a shop. (Not `SHOP_ROUTES`: the role rules read that list as "the shop's own work".) */
// Jira GRW-735 — Coupons and offers: for bills of products and dishes, which a shop (and a kitchen) rings up.
const SHOP_SETTINGS = ['/settings/roles', '/settings/offers'] as const;

/** May a business with these areas be offered this address? True for everything a screen's own rules do not close. */
export function areaAllows(href: string, areas: Areas = DIARY_AREAS): boolean {
  if (!areas.bookings && BOOKING_ROUTES.some((r) => under(href, r))) return false;
  if (!areas.services && SERVICE_ROUTES.some((r) => under(href, r))) return false;
  if (areas.shop && NOT_IN_A_SHOP.some((r) => under(href, r))) return false;
  if (!areas.shop && SHOP_ROUTES.some((r) => under(href, r))) return false;
  if (!areas.shop && SHOP_SETTINGS.some((r) => under(href, r))) return false;
  if (!areas.shop && COUNTER_REPORT_ROUTES.some((r) => under(href, r))) return false;
  if (!areas.stock && COUNT_ROUTES.some((r) => under(href, r))) return false;
  if (areas.marketplaces === false && MARKETPLACE_ROUTES.some((r) => under(href, r))) return false;
  if (!areas.tables && TABLE_ROUTES.some((r) => under(href, r))) return false;
  if (!areas.recipes && RECIPE_ROUTES.some((r) => under(href, r))) return false;
  if (!areas.buying && BUYING_ROUTES.some((r) => under(href, r)) && !(areas.payables && isPayableRoute(href))) return false;
  return true;
}

/** Is this one of the shop's own screens? (Used by the role rules, which must say who of the shop's staff may open them.) */
export const isShopRoute = (href: string): boolean => SHOP_ROUTES.some((r) => under(href, r));

/**
 * Where one client's past lives at this business: the diary's bookings, or the shop's orders.
 *
 * Owner, 2026-10-28 — the client card's one link used to be `/appointments?customerId=` for everybody, and a
 * restaurant has no diary, so `areaAllows` bounced the owner Home and a working button read as broken. Asked HERE
 * rather than in the card, for the reason every other such question is: a screen does not ask what kind of business
 * this is, it asks this module.
 *
 * Null where neither area is the business's. That cannot happen today — `areasOf` gives bookings to anyone who does
 * not say otherwise — but a link to nowhere is exactly the bug this answers, so it is not assumed away.
 */
export function clientHistoryOf(areas: Areas = DIARY_AREAS): { kind: 'bookings' | 'orders'; href: string } | null {
  // A shop's own history first: where a business has both, what it RINGS UP is what its desk is looking for.
  if (areas.shop && areaAllows('/orders', areas)) return { kind: 'orders', href: '/orders?customerId=' };
  if (areas.bookings && areaAllows('/appointments', areas)) return { kind: 'bookings', href: '/appointments?customerId=' };
  return null;
}
