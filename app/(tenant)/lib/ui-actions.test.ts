import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { fromDashboard } from './dashboard-root';
// The DASHBOARD's `canSee`, which knows about areas; shared's (below) does not, and cannot answer for a shop.
import { canSee as navCanSee } from './nav-policy';
import {
  canSee,
  mayUse,
  RECEPTIONIST_ALLOWED,
  roleMayReach,
  splitRouteKey,
  STAFF_ALLOWED,
  UI_ACTIONS,
  type MemberRole,
  type UiAction,
} from '@growza-app/shared';

/**
 * Jira GRW-409 · GRW-319 — a control is drawn for a role exactly when the API
 * serves it to that role.
 *
 * QA, 2026-09-25, as a branch receptionist: the header's Search on every
 * screen, answering 403; the Services screen's whole editor, every button
 * answering 403. The API was right both times. The dashboard decided what to
 * draw in a dozen places, and a control nobody thought to gate was drawn for
 * everyone.
 *
 * Four things are checked here, and one more against the running policy in
 * `test/integration/ui-actions-agree.integration.test.ts`:
 *
 * 1. **The matrix, typed out.** What each role may use, written by hand — so a
 *    change to an allowlist that changes what a receptionist is SHOWN fails
 *    here by name, and somebody has to decide it.
 * 2. **Every action is asked.** An action in the table that no component asks
 *    about is a control that was never gated.
 * 3. **Every write the dashboard can make is classified** — a gated control
 *    (an action) or a gated screen (`guardScreen`), and on a screen a role IS
 *    offered, the API serves every write on it to that role.
 * 4. **Every screen a limited role is not offered is guarded**, so the next
 *    owner-only screen cannot ship reachable by its address.
 */
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const tenantDir = fromDashboard('app/(tenant)');
const read = (rel: string) => readFileSync(path.join(tenantDir, rel), 'utf8');

const ACTIONS = Object.keys(UI_ACTIONS) as UiAction[];
const LIMITED: MemberRole[] = ['receptionist', 'staff'];

/** `:userId`, `:id`, `${entryId}` — a parameter is a parameter. */
const normalise = (key: string) => {
  const [method, pattern] = splitRouteKey(key);
  return `${method} ${pattern.replace(/\/:[^/]+/g, '/:id')}`;
};

describe('1 — the matrix, typed out', () => {
  /**
   * Every row is written out. A snapshot would let a change pass by being
   * re-recorded; this makes somebody type the new answer.
   */
  const RECEPTIONIST: Record<UiAction, boolean> = {
    search: false, // owner-only (13-permission-matrix); the desk finds people on the Clients list
    'visit.new': true,
    'visit.recordPayment': true,
    'queue.give': true,
    'token.arrive': true, // the desk marks a booked client in
    'booking.checkout': true,
    'booking.setStatus': true,
    'booking.reschedule': true,
    'booking.correct': false, // the owner fixes a finished booking; the desk does not
    'clients.list': true,
    'client.profile': true,
    'client.edit': true,
    'client.delete': false, // GRW-477 — the desk may correct a client, not delete one (the owner's rule)
    'attendance.mark': true,
    'attendance.self': false, // GRW-563 — a stylist's own phone; the desk marks from the register
    'attendance.approve': true, // GRW-563 — the route is open; the API refuses unless the owner switched the branch on
    'billing.payNow': false, // the account's bill is the owner's
    'expense.add': true, // GRW-789 — the counter's small cash spends, today only, under the owner's limit
    'expense.manage': false, // GRW-789 — change, delete, bring back: owner and manager
    'expense.limit': false, // GRW-789 — the desk limit is the owner's
  };
  const STAFF: Record<UiAction, boolean> = {
    search: false,
    'visit.new': false,
    'visit.recordPayment': false,
    'queue.give': false,
    'token.arrive': false, // GRW-403 — the board names every client at the counter, so it is not a stylist's
    'booking.checkout': false, // GRW-195 — checkout completes the booking
    'booking.setStatus': false,
    'booking.reschedule': false,
    'booking.correct': false,
    'clients.list': false,
    'client.profile': false, // GRW-199 — never grantable, even with the Clients report tab
    'client.edit': false,
    'client.delete': false,
    'attendance.mark': false, // GRW-200 — their own record, read-only
    'attendance.self': true, // GRW-563 — their own day, from their own phone, against their own branch's fence
    'attendance.approve': false,
    'billing.payNow': false,
    'expense.add': false,
    'expense.manage': false,
    'expense.limit': false,
  };

  for (const action of ACTIONS) {
    it(`${action}`, () => {
      expect(mayUse('receptionist', action), 'receptionist').toBe(RECEPTIONIST[action]);
      expect(mayUse('staff', action), 'staff').toBe(STAFF[action]);
      expect(mayUse('owner', action), 'owner').toBe(true);
      // Headroom, treated as owner (BR-04).
      expect(mayUse('manager', action), 'manager').toBe(true);
    });
  }

  it('an ABSENT role is the owner — a degraded /me must not hide the product (BR-03)', () => {
    for (const action of ACTIONS) {
      expect(mayUse(null, action)).toBe(true);
      expect(mayUse(undefined, action)).toBe(true);
    }
  });

  it('a role the table does not know is offered nothing — the API would refuse it every route', () => {
    for (const action of ACTIONS) expect(mayUse('accountant', action)).toBe(false);
  });

  it('mayUse is the API’s own answer, route by route', () => {
    for (const role of ['owner', 'manager', ...LIMITED] as MemberRole[]) {
      for (const action of ACTIONS) {
        const every = UI_ACTIONS[action].every((key) => roleMayReach(role, ...splitRouteKey(key)));
        expect(mayUse(role, action), `${role} · ${action}`).toBe(every);
      }
    }
  });

  it('every action names at least one route, in the shape the allowlists use', () => {
    for (const action of ACTIONS) {
      expect(UI_ACTIONS[action].length, action).toBeGreaterThan(0);
      for (const key of UI_ACTIONS[action]) expect(key, action).toMatch(/^(GET|POST|PATCH|PUT|DELETE) \/api\/v1\/\S+$/);
    }
  });
});

/** Every .ts/.tsx file under (tenant), tests excluded. */
function sources(dir = tenantDir): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sources(full);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

describe('2 — every action is asked by a control', () => {
  it('each one appears in a mayUse(…) or useMayUse(…) call', () => {
    const asked = new Set<string>();
    for (const file of sources()) {
      const src = readFileSync(file, 'utf8');
      for (const m of src.matchAll(/(?:\bmayUse\([^,()]*(?:\([^()]*\))?[^,()]*,\s*|\buseMayUse\()'([a-zA-Z.]+)'/g)) asked.add(m[1]!);
    }
    expect(ACTIONS.filter((a) => !asked.has(a)), 'actions no component asks about').toEqual([]);
    expect([...asked].filter((a) => !(a in UI_ACTIONS)), 'asked about, but not in UI_ACTIONS').toEqual([]);
  });
});

describe('2b — the controls, each behind its own action', () => {
  /**
   * Section 2 proves each action is asked somewhere; this pins WHERE, for the
   * controls a limited role meets. The search is the case QA found: two links
   * to /search, one in the shared header and one in Home's, drawn for everyone.
   */
  it('there is ONE link to /search, and it asks the search action first', () => {
    const linking = sources().filter((f) => /href="\/search"/.test(readFileSync(f, 'utf8')));
    expect(linking.map((f) => path.relative(tenantDir, f))).toEqual([path.join('components', 'HeaderSearch.tsx')]);
    // Jira GRW-556 — and the business being live: it finds clients and bookings, which a business being set up has none of.
    expect(read('components/HeaderSearch.tsx')).toMatch(/const mayUseSearch = useMayUse\('search'\) && [^;]*;[\s\S]*if \(!mayUseSearch \|\| !live\) return null;/);
  });

  const GATES: Array<[file: string, gate: RegExp]> = [
    ['components/home/parts.tsx', /<HeaderSearch \/>/],
    // Jira GRW-74 — both of these also ask the role GRID, which `mayUse` cannot see (review, 2026-10-22): the fixed
    // word a role works like is not what the owner filled in. MobileChrome asks it directly (it is chrome, not a
    // screen, so it has no `useWritable`); OwnerHome goes through `useMayUse`, which asks for every control.
    ['components/MobileChrome.tsx', /const mayBook = mayUse\(role, 'visit\.new', writable\) && \(!areas\.pages \|\| gridMayUse\('visit\.new', areas\.pages\)\);/],
    ['components/home/OwnerHome.tsx', /const mayBook = useMayUse\('visit\.new'\);[\s\S]*const mayRecordPayment = useMayUse\('visit\.recordPayment'\);/],
    // Jira GRW-404 moved the desk's rows onto the token board, so the give and pay buttons are gated there.
    ['components/home/TokenBoard.tsx', /const mayGive = useMayUse\('queue\.give'\);[\s\S]*\{mayGive \? \(\s*<button type="button" className="hm-give"/],
    ['components/home/BookedToday.tsx', /const mayArrive = useMayUse\('token\.arrive'\);[\s\S]*\{mayArrive \? \(/],
    ['components/ClientProfileCard.tsx', /\{profile && !editing && mayEdit && \(\s*<button type="button" className="cpc-edit-open"/],
    ['layout.tsx', /canPayOnline = \(me\.payments\?\.online \?\? false\) && mayUse\(role, 'billing\.payNow'\);/],
    ['reports/ReportsClient.tsx', /const onClient = useMayUse\('client\.profile'\) \? setOpenClientId : undefined;/],
    ['reports/ReportsClient.tsx', /onSegment=\{mayListClients \? goToSegment : undefined\}/],
    ['attendance/[providerId]/page.tsx', /const isOwnRecord = !mayUse\(me\.member\?\.role, 'attendance\.mark'\);/],
    ['appointments/new/page.tsx', /if \(!mayUse\(me\.member\?\.role, 'visit\.new', isWritable\(me\.tenant\?\.status\)\)\) \{\s*redirect\('\/appointments'\);/],
  ];
  for (const [file, gate] of GATES) {
    it(`${file} — ${gate.source.slice(0, 60)}…`, () => {
      expect(read(file)).toMatch(gate);
    });
  }
});

/**
 * Writes that live only on a screen the nav hides from a limited role. The
 * screen is closed whole by `guardScreen` (section 4), so its buttons are not
 * gated one by one; on a screen a role IS offered, every write must be theirs.
 */
/** A shop's app, for the screens that exist only there (`/orders`, `/stock`). See `lib/areas.ts`. */
const SHOP_AREAS = { bookings: false, services: false, shop: true, stock: true } as const;

const SCREEN_WRITES: Record<string, readonly string[]> = {
  // Jira GRW-721 — taking a dish off a table's bill, from the till's table sheet: drawn only for the owner and a manager
  // (the sheet's `canManage`), and the API's handler says the same.
  // Jira GRW-722 — Move table, on the same table's sheet.
  // Jira GRW-735 — the payment screens ask what the coupon and the buy-get offers take off (writes nothing).
  // Jira GRW-809 — the queue's "Handed over", which every counter login has.
  '/pos': ['POST /api/v1/orders/:id/handed-over', 'POST /api/v1/bill-offers/quote', 'POST /api/v1/counter-sales/:id/cancel-items', 'POST /api/v1/tables/:id/move', 'POST /api/v1/tables/:id/join', 'POST /api/v1/counter-sales/:id/service-charge',
    // Jira GRW-716 — the till asks for its letter so it can keep billing offline.
    'POST /api/v1/till-devices',
    // Jira GRW-803 — the person's own key on this till (`till-people.ts`), and their own till PIN from the account menu: their own, every role that bills.
    'POST /api/v1/me/till-key', 'PUT /api/v1/me/till-pin',
    // Jira GRW-799 — and says what it holds (`api.tillReport`), by itself: no control, and the scan below does not see `send`.
    // Jira GRW-798 — and gives the server a kept bill that can never be saved.
    'POST /api/v1/offline/not-saved',
    // Jira GRW-732 — Seat guests on the till's table strip, and Free again on a Seated table's sheet.
    'POST /api/v1/tables/:id/seat', 'DELETE /api/v1/tables/:id/seat',
    // Jira GRW-807 — the till that runs the room with no internet says so, and sends the tables' changes when it is back (`room-store.ts`):
    // drawn for the counter, a manager and the owner, never a waiter (the API's handler and role grid say the same).
    'POST /api/v1/tables/room-keeper', 'POST /api/v1/tables/offline-actions'],
  /*
   * Jira GRW-647 — a switch and a device registration, both the signed-in person's own.
   *
   * Gated by the screen, not by a `UI_ACTIONS` control: there is nothing here one role may do and another may
   * not WITHIN the screen. The screen itself is the owner's — the nav row carries `ownerOnly`, the page
   * redirects, and all five routes are `owner` in shared's route table.
   */
  '/settings/alerts': ['PUT /api/v1/alerts/prefs', 'POST /api/v1/alerts/subscriptions', 'DELETE /api/v1/alerts/subscriptions'],
  /*
   * Jira GRW-648 — whether this business gives reward points, and how generous it is.
   *
   * Gated by the screen for the same reason as the alerts above: nothing on it is one role's and not
   * another's. The nav row carries `ownerOnly`, the page redirects a role that types the address, and both
   * routes are `owner` in shared's route table.
   */
  '/settings/rewards': ['PATCH /api/v1/settings/rewards'],
  // Jira GRW-718 — the Table orders switches. Gated by the screen like the two above: the row is `ownerOnly`, the page
  // redirects a role that types the address, and both routes are `owner` in shared's route table.
  // Jira GRW-714 — Ready, Undo and a dish ticked, on the kitchen screen.
  '/kitchen': ['POST /api/v1/kitchen/:saleId/ready', 'POST /api/v1/kitchen/lines/:lineId/done'],
  /*
   * Jira GRW-794 — Import payout file (was "Check a payout file" until 2026-12-17), on Reports › Delivery apps. Gated by the screen: the tab is Reports', and the API refuses the
   * desk, a stylist and the kitchen even on that screen (owner, manager, or a role with Reports to manage). Needs shared ≥ 1.0.74,
   * where the route is in the Reports page's list.
   */
  '/reports': ['POST /api/v1/delivery-apps/:app/payout-files'],
  // Jira GRW-712 — an item's add-on groups, and the groups themselves, on its Choices screen (the menu's).
  '/products/[id]/choices': ['POST /api/v1/addon-groups', 'PATCH /api/v1/addon-groups/:id', 'DELETE /api/v1/addon-groups/:id', 'PUT /api/v1/products/:id/addon-groups'],
  // Jira GRW-724 — and the service charge it offers, on the same owner-only screen.
  '/settings/tables': ['PUT /api/v1/settings/table-orders/:id', 'PUT /api/v1/settings/service-charge/:id', 'PUT /api/v1/settings/kitchen/:id'],
  // Jira GRW-735 — Settings › Coupons and offers: the owner's and a manager's (the page redirects anyone else; the API says the same).
  '/settings/offers': ['POST /api/v1/bill-offers', 'DELETE /api/v1/bill-offers/:id'],
  // Jira GRW-733 — Settings › Kitchen stations: the owner's and a manager's (the page redirects anyone else; the API says the same).
  '/settings/kitchen-stations': ['POST /api/v1/kitchen/stations', 'PATCH /api/v1/kitchen/stations/:id', 'DELETE /api/v1/kitchen/stations/:id', 'PUT /api/v1/kitchen/stations/categories'],
  // Jira GRW-719 — setting out a branch's room. Gated by the screen: the page sends anyone but the owner and a manager back
  // to Settings, and the API's handler says owner or manager besides.
  '/settings/tables/[branchId]': [
    'POST /api/v1/tables/areas', 'PATCH /api/v1/tables/areas/:id', 'DELETE /api/v1/tables/areas/:id', 'POST /api/v1/tables/areas/:id/tables',
    'PATCH /api/v1/tables/:id', 'DELETE /api/v1/tables/:id', 'PUT /api/v1/tables/order',
    // Jira GRW-734 — an area's prices, from the same room screen.
    'PUT /api/v1/tables/areas/:id/prices',
  ],
  // Jira GRW-615 — an order's own screen moves it along: the one next move, and the rarer ones behind More. Same screen,
  // same gate: a role the nav does not offer /orders is bounced Home by the page, so it never reaches the button.
  // Jira GRW-617 — and swaps a size. The desk is offered this screen but takes no returns, so it takes no swaps: the control is
  // drawn from `order.canSwap`, which the API computes with the very function that would refuse the swap.
  // Jira GRW-625 — asks again to tell the marketplace what the shop decided about an order (owner and manager; the desk is not offered it).
  // Jira GRW-613 — and attaches a client the shop already has to a marketplace buyer (`AttachClientSheet`). The route
  // had been the desk's since GRW-613 with no control anywhere; this test is what said so (review, 2026-10-22).
  // Jira GRW-720 — Dine-in to Takeaway and back, on an order's screen: drawn only when the server's `typeChangeable` says this viewer may.
  '/orders': ['PUT /api/v1/counter-sales/:id/order-type', 'PATCH /api/v1/orders/:id/status', 'POST /api/v1/orders/:id/client', 'POST /api/v1/orders/:id/tell-marketplace', 'POST /api/v1/orders/:id/exchange', 'POST /api/v1/orders/:id/exchange/quote', 'POST /api/v1/sales/:visitKey/edit', 'POST /api/v1/marketplace-imports', 'POST /api/v1/marketplace-imports/held/release', 'POST /api/v1/marketplace-imports/held/dismiss', 'PUT /api/v1/delivery-apps/:app/commission'],
  // Jira GRW-563 (shared 1.0.5) — `assign-client` moved into `visit.recordPayment`, where it belonged.
  '/services': [
    'POST /api/v1/services',
    'PATCH /api/v1/services/:id',
    'POST /api/v1/services/:id/photo',
    'DELETE /api/v1/services/:id/photo',
    'POST /api/v1/services/copy-from-branch',
    'POST /api/v1/services/import/parse',
    'POST /api/v1/services/import',
    'POST /api/v1/services/retire',
    // Jira GRW-431 — delete, beside retire. Same screen, same gate.
    'DELETE /api/v1/services/:id',
    'POST /api/v1/services/delete',
    // Jira GRW-428 — the category sheet. Same screen, same gate: a role the nav does not offer /services
    // never reaches these, and a role that is offered it manages the menu it is responsible for.
    'POST /api/v1/service-categories',
    'PATCH /api/v1/service-categories/:id',
    'DELETE /api/v1/service-categories/:id',
    'POST /api/v1/service-categories/reorder',
  ],
  '/offers': ['POST /api/v1/offers', 'PATCH /api/v1/offers/:id', 'DELETE /api/v1/offers/:id'],
  // Jira GRW-72 — a shop's roles: owner-only, closed whole by `guardScreen` and again by the handler.
  '/settings/roles': ['POST /api/v1/roles', 'PATCH /api/v1/roles/:id', 'DELETE /api/v1/roles/:id'],
  /*
   * Jira GRW-438 — the same three writes, now reachable from two owner-only screens. Both are closed whole by
   * `guardScreen`, so listing them twice is the honest answer rather than a sign one of them is ungated.
   */
  '/packages': ['POST /api/v1/offers', 'PATCH /api/v1/offers/:id', 'DELETE /api/v1/offers/:id'],
  // Owner, 2026-10-14 — the shelf: owner-only, closed whole by `guardScreen`.
  '/products': [
    // Jira GRW-737 — the dish sheet's Recipe tab.
    'PUT /api/v1/products/:id/recipe',
    'POST /api/v1/products',
    'POST /api/v1/products/import',
    'POST /api/v1/products/import/parse',
    // Jira GRW-770 — the column match kept for the business's next file, read and written inside the same import.
    'POST /api/v1/products/import/column-map/find',
    'PUT /api/v1/products/import/column-map',
    // Jira GRW-715 — a kitchen's whole menu from a file, on the same owner-only screen.
    'POST /api/v1/products/menu-import',
    'POST /api/v1/products/menu-import/parse',
    'PATCH /api/v1/products/:id',
    'DELETE /api/v1/products/:id',
    'POST /api/v1/products/:id/photo',
    'DELETE /api/v1/products/:id/photo',
    'POST /api/v1/products/:id/movements',
    'POST /api/v1/products/:id/transfer',
    // Jira GRW-782 — "Split by date" on the Stock tab.
    'PUT /api/v1/products/:id/batches',
    // Jira GRW-786 — "Warns 30 days before expiry · Change", over the shelf's Expired · This week · Soon list.
    'PUT /api/v1/stock/batches/warn-days',
    // Jira GRW-787 — "Throw away" on the Expired list and on the product sheet's expired batches, and the owner's same-day Undo.
    'POST /api/v1/stock/batches/throw-away',
    'POST /api/v1/stock/batches/throw-away/undo',
    'POST /api/v1/products/stock-take',
    // Jira GRW-602 — the numbers typed into a stock take are kept as the owner walks the shelf.
    'PUT /api/v1/products/stock-take/draft',
    'DELETE /api/v1/products/stock-take/draft',
    // Jira GRW-598 — the sizes grid, one save, from a page of its own under Products.
    'PUT /api/v1/products/:id/variants',
    // Owner, 26 Dec 2026 — "Price by size" under Sell price on the product sheet: one size's own price or cost.
    'PATCH /api/v1/products/:id/variants/:id',
    // Jira GRW-618 — the marketplace codes that point at those sizes, on a page of their own under Products.
    'PUT /api/v1/marketplace-codes',
    'DELETE /api/v1/marketplace-codes/:id',
    'POST /api/v1/product-categories',
    'PATCH /api/v1/product-categories/:id',
    'DELETE /api/v1/product-categories/:id',
  ],
  // Jira GRW-633 — the reorder worklist: the owner's own numbers and each category's lead time, on a page of its own under Stock. Owner and manager only, closed whole by `guardScreen`.
  // Jira GRW-778 — and Make orders: one draft per supplier from the ticked rows.
  '/stock/order': ['PUT /api/v1/reports/reorder/override', 'PUT /api/v1/reports/reorder/rules', 'POST /api/v1/buying/orders'],
  // Owner, 2026-11-29 — barcodes made and prices changed many at a time, each on a page of its own under Stock, closed whole by `guardScreen`.
  '/stock/labels': ['POST /api/v1/products/barcodes'],
  '/stock/prices': ['POST /api/v1/products/prices', 'POST /api/v1/products/prices/undo'],
  // Jira GRW-775 — a shop's suppliers: the kitchen's routes, on a page of their own under Stock, closed whole by `guardScreen`.
  // Jira GRW-780 — and a supplier's own page under it: Pay, and the owner's Undo.
  '/stock/suppliers': [
    'POST /api/v1/stock/suppliers',
    'PATCH /api/v1/stock/suppliers/:id',
    'POST /api/v1/buying/suppliers/:id/payments',
    'DELETE /api/v1/buying/suppliers/:id/payments/:paymentId',
  ],
  // Jira GRW-776 — a shop's deliveries (Stock came in): the list and a delivery's own page, closed whole by `guardScreen`.
  // Jira GRW-778 — a shop's orders to its suppliers: the list and an order's own page, closed whole by `guardScreen`.
  // Jira GRW-779 — and receiving against one: close it short, or (the owner, once) open a done one again.
  '/stock/orders': [
    'PATCH /api/v1/buying/orders/:id',
    'POST /api/v1/buying/orders/:id/sent',
    'POST /api/v1/buying/orders/:id/cancel',
    'POST /api/v1/buying/orders/:id/close',
    'POST /api/v1/buying/orders/:id/reopen',
  ],
  // Jira GRW-788 — Find a batch: Hold and Release, closed whole by `guardScreen`.
  '/stock/find-batch': ['POST /api/v1/stock/batches/:id/hold', 'POST /api/v1/stock/batches/:id/release'],
  '/stock/deliveries': [
    'POST /api/v1/buying/deliveries',
    'PATCH /api/v1/buying/deliveries/:id',
    'DELETE /api/v1/buying/deliveries/:id',
    'POST /api/v1/buying/deliveries/:id/photo',
    // Jira GRW-781 — Send back from a delivery's page, and the owner's same-day Undo.
    'POST /api/v1/buying/deliveries/:id/send-back',
    'DELETE /api/v1/buying/deliveries/:id/send-back/:sendBackId',
  ],
  // Jira GRW-737 — kitchen stock: items, the opening count and the owner's switch; the recipe is written from the dish sheet (`/stock`).
  // Jira GRW-741 — all of it is Inventory now, one screen per tab: Stock (items, opening, import, the switch, wastage and counts),
  // Buy (stock in and its bill's photo), Suppliers, and Recipes (the dish sheet's own recipe editor, opened from the list).
  '/inventory': [
    'POST /api/v1/stock/materials',
    'PATCH /api/v1/stock/materials/:id',
    'POST /api/v1/stock/materials/:id/archive',
    'POST /api/v1/stock/materials/opening',
    'POST /api/v1/stock/materials/import/parse',
    'POST /api/v1/stock/materials/import',
    'PUT /api/v1/settings/kitchen-stock',
    // Jira GRW-738 — wastage and counts.
    'POST /api/v1/stock/wastage',
    'POST /api/v1/stock/counts',
    'PATCH /api/v1/stock/counts/:id',
    'POST /api/v1/stock/counts/:id/finish',
    // QA 2026-11-19 — one item's amount, set from the item itself.
    'POST /api/v1/stock/materials/:id/count',
    // Jira GRW-744 — Stock in is on Stock's action bar now (Buy is Stock's "To buy" filter, and its address only sends you there).
    'POST /api/v1/stock/purchases',
    'PATCH /api/v1/stock/purchases/:id',
    'DELETE /api/v1/stock/purchases/:id',
    'POST /api/v1/stock/purchases/:id/photo',
  ],
  '/inventory/suppliers': ['POST /api/v1/stock/suppliers', 'PATCH /api/v1/stock/suppliers/:id'],
  '/inventory/recipes': ['PUT /api/v1/products/:id/recipe'],
  '/providers': [
    'POST /api/v1/providers',
    'PATCH /api/v1/providers/:id',
    'PATCH /api/v1/providers/:id/working-hours',
    'PATCH /api/v1/providers/:id/services',
    'PATCH /api/v1/providers/:id/availability-today',
    // Jira GRW-559 — a stylist's photo, from the staff edit screen. Same screen, same gate as
    // the rest of their record; the API narrows it further to owner/manager or the person themself.
    'POST /api/v1/providers/:id/photo',
    'DELETE /api/v1/providers/:id/photo',
  ],
  '/settings': [
    // Jira GRW-641 — which branch a marketplace sells from, on Settings › Online selling (a shop's, owner and manager's).
    'PUT /api/v1/channels/:id/branch',
    // Jira GRW-621 — a marketplace's seller keys, on the same screen and under the same gate (owner and manager).
    'PUT /api/v1/channels/:id/credentials',
    'POST /api/v1/channels/:id/check',
    // Jira GRW-624 — how many of each size to keep back from online orders, on the same screen and under the same gate.
    'PUT /api/v1/channels/:id/stock-buffer',
    // Jira GRW-626 — try again, once, for everything that stopped or is waiting on a backoff (owner and manager).
    'POST /api/v1/channels/:id/retry',
    'POST /api/v1/billing/autopay',
    'POST /api/v1/team/invites',
    'PATCH /api/v1/team/members/:userId',
    // Jira GRW-470 — take a login away, from the Team panel.
    'DELETE /api/v1/team/members/:userId',
    'DELETE /api/v1/team/invites/:id',
    'POST /api/v1/settings/branch-reset',
    'POST /api/v1/settings/apply-to-all',
    'PATCH /api/v1/settings/profile',
    // Jira GRW-582 — Settings › GST and invoices. Owner-only like the rest of Settings, which is the gate.
    'PATCH /api/v1/settings/gst',
    'POST /api/v1/settings/branches/:id/close',
    'POST /api/v1/settings/branches/:id/make-main',
    'PATCH /api/v1/settings/branches/:id',
    'POST /api/v1/settings/logo',
    // Jira GRW-728 — the owner takes the logo off again (the screen draws the button for the owner alone, BR-01).
    'DELETE /api/v1/settings/logo',
    /*
     * Settings › Payments — the QR the till shows. Owner-only like the rest of
     * this screen: `canSee('/settings', role)` is false for both limited roles,
     * so the four of them are gated by the screen rather than by a control.
     */
    'POST /api/v1/settings/payment-qr',
    'DELETE /api/v1/settings/payment-qr',
    // Jira GRW-729 — the UPI ID a printed bill's QR pays (drawn for the owner alone).
    'PUT /api/v1/settings/payment-qr/upi',
    'POST /api/v1/settings/branches/:id/payment-qr',
    'DELETE /api/v1/settings/branches/:id/payment-qr',
    'PATCH /api/v1/settings/booking',
    'PATCH /api/v1/settings/reminders',
    'PATCH /api/v1/settings/working-hours',
  ],
  '/try-whatsapp': ['POST /api/v1/chat/start', 'POST /api/v1/chat/tap'],
  // Free times — the slot grid's hold and confirm.
  '/availability': ['POST /api/v1/holds', 'POST /api/v1/appointments'],
  // The Clients screen's "Add client" (the desk's Home links to it with ?add=1).
  '/customers': ['POST /api/v1/customers'],
  /*
   * Jira GRW-582 — the customer's receipt or GST invoice, offered on the Done screen at the end of taking a
   * payment. Classified by its SCREEN rather than as a control of its own: whoever may settle the bill may hand
   * over the document for it, which is the same gate `visit.recordPayment` already applies to the screen it sits
   * on. (It belongs in that action in shared too; the pin here is what this repo can check today, since the
   * installed @growza-app/shared is behind the API's source.)
   */
  '/appointments/new': ['POST /api/v1/bills/:visitKey/document', 'POST /api/v1/documents/:id/share'],
  /*
   * Jira GRW-674 (SEC-12) — taking a shared link back, from the document's own screen. Gated by that screen
   * (`guardScreen('/documents')`). The API lets whoever may settle the bill make the link and take it back
   * (owner, 2026-11-05): it was the owner's alone, and the desk was refused the Send button the till showed it.
   */
  '/documents': ['DELETE /api/v1/documents/:id/share'],
  // 0127 — returning a product against a settled bill on the Sales register (/sales is gated by guardScreen('/sales')).
  // Jira GRW-798 — the mark on a bill taken offline: the screen is the owner's and the manager's, closed whole by its guard.
  // Jira GRW-806 — and the owner's choice of a booking's second payment (the API answers 403 to anybody else).
  '/reports/needs-checking': ['POST /api/v1/offline/needs-checking/:id/checked', 'POST /api/v1/offline/not-saved/:id/remove', 'POST /api/v1/offline/paid-twice/:id'],
  // Jira GRW-799 — a till's name, and lost or found (the button is drawn for the owner alone).
  '/settings/tills': ['PATCH /api/v1/till-devices/:id'],
  '/sales': ['POST /api/v1/sales/:visitKey/returns', 'POST /api/v1/sales/:visitKey/returns/quote'],
};

/** Every signed-in person's own: the session says whose, and no role can widen it. */
const EVERY_ROLE = [
  'POST /api/v1/auth/change-password',
  'PUT /api/v1/me/language',
  // The account menu's "Add your name", offered to every role — a person's name is theirs (shared 1.0.6).
  'PUT /api/v1/me/name',
  // The account menu's picture choice (owner, 2026-11-26), offered to every role like the name.
  'PUT /api/v1/me/avatar',
];

/** The writes the dashboard's API client can make, read from the client itself. */
function clientWrites(): Set<string> {
  const src = read('lib/api.ts');
  // Jira GRW-647 — `delWith` is a DELETE that carries a body (a push endpoint is too long for a query string).
  // It is listed BEFORE `del` in the alternation below: regex alternation is first-match, so `del` would
  // otherwise match the first three letters of `delWith`, fail on the `(` that is not there, and the call
  // would be invisible to this parser — a write with no gate that this very test exists to catch.
  const verb: Record<string, string> = { post: 'POST', patch: 'PATCH', put: 'PUT', delWith: 'DELETE', del: 'DELETE', uploadFile: 'POST' };
  const found = new Set<string>();
  // `[^()]` in the generic: a match cannot run from `function post<T>(path…` on into some later call's URL.
  for (const m of src.matchAll(/\b(post|patch|put|delWith|del|uploadFile)(?:<[^()]*?>)?\(\s*[`'](\/api\/v1\/[^`'?]*)/g)) {
    const pattern = m[2]!
      .split('/')
      // `${id}` is a parameter; `profile${atBranch(location)}` is a path with a query appended.
      .map((seg) => (seg.startsWith('${') ? ':id' : seg.replace(/\$\{.*$/, '')))
      .join('/');
    found.add(`${verb[m[1]!]} ${pattern}`);
  }
  // The three writes made outside the client (lib/lang.ts), so they are read here too.
  expect(read('lib/lang.ts')).toMatch(/fetch\('\/api\/v1\/me\/language', \{\s*method: 'PUT'/);
  found.add('PUT /api/v1/me/language');
  expect(read('lib/lang.ts')).toMatch(/fetch\('\/api\/v1\/me\/name', \{\s*method: 'PUT'/);
  found.add('PUT /api/v1/me/name');
  expect(read('lib/lang.ts')).toMatch(/fetch\('\/api\/v1\/me\/avatar', \{\s*method: 'PUT'/);
  found.add('PUT /api/v1/me/avatar');
  return found;
}

describe('3 — every write the dashboard can make is classified', () => {
  const writes = clientWrites();
  const byAction = new Set(ACTIONS.flatMap((a) => UI_ACTIONS[a].filter((k) => !k.startsWith('GET ')).map(normalise)));
  const byScreen = new Set(Object.values(SCREEN_WRITES).flat().map(normalise));
  const everyRole = new Set(EVERY_ROLE.map(normalise));

  it('the client was actually read', () => {
    expect(writes.size, 'no writes parsed out of lib/api.ts').toBeGreaterThan(30);
  });

  it('each is a gated control or on a gated screen — none is neither', () => {
    const loose = [...writes].filter((w) => !byAction.has(w) && !byScreen.has(w) && !everyRole.has(w));
    expect(loose, 'writes with no gate: add the control to UI_ACTIONS, or its screen to SCREEN_WRITES').toEqual([]);
  });

  it('and the tables name nothing the client no longer calls', () => {
    const stale = [...byScreen, ...everyRole].filter((w) => !writes.has(w));
    expect(stale, 'rows for writes the dashboard no longer makes').toEqual([]);
  });

  it('on a screen a limited role IS offered, the API serves every write on it to them', () => {
    for (const role of LIMITED) {
      for (const [screen, keys] of Object.entries(SCREEN_WRITES)) {
        if (!canSee(screen, role)) continue;
        for (const key of keys) expect(roleMayReach(role, ...splitRouteKey(key)), `${role} is offered ${screen}, which calls ${key}`).toBe(true);
      }
    }
  });

  it('what belongs to everybody is served to everybody', () => {
    for (const key of EVERY_ROLE) {
      for (const role of LIMITED) expect(roleMayReach(role, ...splitRouteKey(key)), `${role} · ${key}`).toBe(true);
    }
  });
});

describe('4 — a screen a limited role is not offered is closed at the page', () => {
  /**
   * Screens gated by something other than the nav, each for a stated reason.
   * Anything else a limited role is not offered must call `guardScreen` with
   * its own address, in its page or its segment's layout.
   */
  const OWN_GATE: Record<string, RegExp> = {
    // The header's control and this page ask the same action.
    '/search': /if \(!mayUse\(role, 'search'\)\) redirect\(/,
    // Its own tab gate (GRW-197): a tab they cannot open lands on one they can, none says so plainly.
    '/reports': /const firstAllowed = ALL_REPORT_TABS\.find\(canOpen\)/,
    // Owner, 2026-11-14 — a counter business's money reports ask the screen guard by their own address (the role's Reports, and a shop's only).
    '/reports/profit': /await guardScreen\('\/reports\/profit'\);/,
    // Jira GRW-789 — Expenses is a Reports tab; its own address guards as Expenses, then opens that tab.
    '/reports/expenses': /await guardScreen\('\/reports\/expenses'\);\s*redirect\('\/reports\?view=expenses'\);/,
    '/reports/payments': /await guardScreen\('\/reports\/payments'\);/,
    '/reports/discounts': /await guardScreen\('\/reports\/discounts'\);/,
    // Owner, 2026-11-28 — and a shop's Customers.
    '/reports/customers': /await guardScreen\('\/reports\/customers'\);/,
    // Jira GRW-739 — and Food cost, a restaurant's.
    // Jira GRW-741 — it moved to Inventory › Reports; the old address sends you there, and that screen guards.
    '/reports/food-cost': /redirect\(query \? `\/inventory\/reports\?\$\{query\}` : '\/inventory\/reports'\)/,
    // The centre button and this page ask the same action.
    '/appointments/new': /if \(!mayUse\(me\.member\?\.role, 'visit\.new', isWritable\(me\.tenant\?\.status\)\)\)/,
    // Jira GRW-556 — where a closed screen's address lands until the business is live: open to every role, and it
    // sends a live business Home, since the address means nothing then.
    '/not-live-yet': /const me = await api\.me\(\);[\s\S]{0,80}if \(isLive\(me\.tenant\?\.status\)\) redirect\('\/'\)/,
    /*
     * Jira GRW-564 — open to every role, like `/not-live-yet` above, and the
     * only screen in the product that reaches a human.
     *
     * It is NOT in `@growza-app/shared`'s role lists, deliberately. Those exist
     * so the API's own tests can check this nav against the API's allowlist,
     * and `/help` is not an API route: the page reads `/me` — which every role
     * may already call — and nothing else. Declaring it there would also put
     * the way out behind the problem, since a role list is the thing that
     * closes when a business is suspended.
     *
     * The regex pins the two things that make it safe to leave out of that
     * list: it asks `/me` and it renders contacts. A future edit that turns
     * this into a screen reading anything role-scoped fails here, which is
     * the moment it would owe shared a proper entry.
     */
    /*
     * QA, 2026-10-17 — the retail till is open to the FRONT DESK; the catalogue it sits under is not (cost prices,
     * delete, moving stock between branches are the owner's). So it guards its own address rather than its segment's,
     * and `canSee('/products/sell', …)` is what answers for it.
     */
    // Jira GRW-616 — the till has two addresses over one screen, as the shelf does: the page names the address it is guarded
    // under, and `SellProductScreen` calls `guardScreen(guard)` (pinned below).
    '/products/sell': /<SellProductScreen[^>]*guard="\/products\/sell"/,
    '/orders/new': /<SellProductScreen[^>]*guard="\/orders\/new"/,
    // The POS tab is that same till under a tab's name: same answer, same guard.
    '/pos': /await guardScreen\('\/pos'\);/,
    // Jira GRW-608 — the shelf and the register each have two addresses over one implementation: the page names the
    // address it is guarded under, and the screen (`*Screen.tsx`) is what calls `guardScreen(guard)` (pinned in areas.test.ts).
    // …and a page UNDER it that is not the shelf (the sizes grid, Jira GRW-598) guards itself under the same address.
    '/products': /<ProductsScreen[^>]*guard="\/products"|await guardScreen\('\/products'\);/,
    // QA, 29 Dec 2026 — these change the product, so they guard under their own address: a role that may only look at the shelf goes Home.
    '/products/[id]/sizes': /await guardScreen\(`\/products\/\$\{encodeURIComponent\(id\)\}\/sizes`\);/,
    '/products/[id]/codes': /await guardScreen\(`\/products\/\$\{encodeURIComponent\(id\)\}\/codes`\);/,
    '/products/[id]/choices': /await guardScreen\(`\/products\/\$\{encodeURIComponent\(id\)\}\/choices`\);/,
    // Jira GRW-631 — the stock report is its own page under the shelf's address. The two that are a COUNT guard
    // themselves under their OWN address, because a business that keeps none has the shelf screen (its menu) and not
    // them; the two that read what was BILLED are every shop's, and guard under the shelf's.
    '/stock/report': /await guardScreen\('\/stock\/report'\);/,
    '/stock/order': /await guardScreen\('\/stock\/order'\);/,
    '/stock/labels': /await guardScreen\('\/stock\/labels'\);/,
    '/stock/prices': /await guardScreen\('\/stock\/prices'\);/,
    '/stock/suppliers': /await guardScreen\('\/stock\/suppliers'\);/,
    // Jira GRW-776 — the list and a delivery's own page guard under the list's address.
    '/stock/deliveries': /await guardScreen\('\/stock\/deliveries'\);/,
    // Jira GRW-778 — the list and an order's own page guard under the list's address.
    '/stock/orders': /await guardScreen\('\/stock\/orders'\);/,
    // Jira GRW-780 — What I owe guards under its own address.
    '/stock/to-pay': /await guardScreen\('\/stock\/to-pay'\);/,
    // Fix pass (D9) — a supplier's account (bills and payments) guards under its OWN address, which needs the cost to open.
    '/stock/suppliers/[id]': /await guardScreen\(`\/stock\/suppliers\/\$\{encodeURIComponent\(id\)\}`\);/,
    // Jira GRW-788 — Find a batch guards under its own address.
    '/stock/find-batch': /await guardScreen\('\/stock\/find-batch'\);/,
    // Jira GRW-737 — the kitchen's raw materials guard under their own address (a restaurant's, and the cook's too).
    // Jira GRW-741 — that address only sends you on to Inventory, whose screen is the one that guards.
    // Jira GRW-744 — it keeps `?show=to-buy` (Stock's To buy filter) as well as the branch.
    '/stock/kitchen': /redirect\(query \? `\$\{tab\}\?\$\{query\}` : tab\)/,
    // Jira GRW-741 — Inventory, and each of its tabs, guard under their OWN address: who may open a tab differs (the cook has Stock and Buy,
    // the counter not Suppliers or Reports).
    // Jira GRW-744 — Buy is Stock's "To buy" filter: the address guards as Stock (whoever may open Stock) and sends you there.
    '/inventory/buy': /await guardScreen\('\/inventory'\);\s*const params = await searchParams;\s*redirect\(`\/inventory\?show=to-buy/,
    '/inventory/suppliers': /await guardScreen\('\/inventory\/suppliers'\);/,
    '/inventory/reports': /await guardScreen\('\/inventory\/reports'\);/,
    '/inventory': /await guardScreen\('\/inventory'\);/,
    // Owner, 2026-11-20 — Recipes moved to the Menu; the old address only sends you there, gated as the Menu is.
    '/inventory/recipes': /await guardScreen\('\/stock'\);/,
    // Jira GRW-754 — each report screen asks about its own address: Reports in the grid, owner and manager for a fixed role.
    '/stock/channels': /await guardScreen\('\/stock\/channels'\);/,
    '/stock/sellers': /await guardScreen\('\/stock\/sellers'\);/,
    '/reports/needs-checking': /await guardScreen\('\/reports\/needs-checking'\);/,
    '/settings/tills': /await guardScreen\('\/settings\/tills'\);/,
    '/orders/returns': /await guardScreen\('\/orders\/returns'\);/,
    '/orders/refunds': /await guardScreen\('\/orders\/refunds'\);/,
    '/stock': /<ProductsScreen[^>]*guard="\/stock"/,
    '/sales': /<SalesScreen[^>]*guard="\/sales"/,
    // Jira GRW-614 — Orders is its own screen, guarded at the page like the rest.
    '/orders': /await guardScreen\('\/orders'\);/,
    // `me.support` as a whole since the page lists options (each its own number): it reads the contacts
    // off /me, which every role may call, and nothing role-scoped.
    '/help': /const me = await api\.me\(\);[\s\S]*support = me\.support;/,
  };
  const offeredToBoth = (href: string) => LIMITED.every((role) => canSee(href, role));

  const pages = sources().filter((f) => f.endsWith(`${path.sep}page.tsx`));
  for (const file of pages) {
    const rel = path.relative(tenantDir, path.dirname(file)).split(path.sep).join('/');
    const href = rel === '' ? '/' : `/${rel}`;
    it(href, () => {
      // The most specific entry wins: `/reports/profit` has its own gate, not the Reports page's tab gate.
      const own = Object.keys(OWN_GATE).sort((a, b) => b.length - a.length).find((k) => href === k || href.startsWith(`${k}/`));
      if (own) {
        expect(readFileSync(file, 'utf8'), `${href} lost its own gate`).toMatch(OWN_GATE[own]!);
        return;
      }
      const segment = `/${rel.split('/')[0]}`;
      if (href === '/' || offeredToBoth(segment)) return;
      const layout = path.join(tenantDir, rel.split('/')[0]!, 'layout.tsx');
      const guarded = [file, layout].some((f) => {
        try {
          return readFileSync(f, 'utf8').includes(`await guardScreen('${segment}');`);
        } catch {
          return false;
        }
      });
      expect(guarded, `${href} is not offered to every limited role and does not call guardScreen('${segment}')`).toBe(true);
    });
  }
});

describe('the reverse — nothing a limited role may do is left without a control on purpose', () => {
  /**
   * A write the API serves a role, reachable from nothing that role is offered,
   * is dead permission: either the screen is missing or the grant should go.
   * Listed here so each one is a decision, not an accident. Found by this
   * story's audit and left open for the owner (Jira GRW-409):
   */
  const GRANTED_NOT_OFFERED: Record<string, string> = {
    // GRW-169 opened the diary's writes to the desk; Free times (/availability) is the only screen that makes
    // these two calls, and the desk is not offered it — they book through New booking (/bookings, /walk-ins).
    'POST /api/v1/holds': 'Free times is not in the receptionist’s nav',
    'POST /api/v1/appointments': 'Free times is not in the receptionist’s nav',
    // GRW-197 gave the desk the roster and the "not available today" toggle; the Staff screen is the owner's.
    'PATCH /api/v1/providers/:id/availability-today': 'the Staff screen is not in the receptionist’s nav',
    // GRW-293 — assigning a stylist to a counter sale afterwards; no screen calls it yet.
    'POST /api/v1/counter-sales/:id/assign-stylist': 'no dashboard control calls it yet',
    // QA 2026-10-26 — taking a wrongly attached client back off an order. Granted in shared since 1.0.24; this repo
    // only saw it when Jira GRW-671 moved the pin to 1.0.29. The growza repo's copy records the same decision.
    'DELETE /api/v1/orders/:id/client': 'nothing calls it yet, in either copy of web — the API route is all there is',
    // Owner, 2026-11-05 — the desk sends the customer its bill link. Granted in shared 1.0.31; this repo saw it when
    // Jira GRW-671 moved the pin to 1.0.32. The Send button is on the payment-done screen of New visit, which the
    // desk is not offered here yet — the same decision the growza repo's copy records.
    'POST /api/v1/documents/:id/share': 'the payment-done Send is on New visit, not in the receptionist’s nav yet',
    // Jira GRW-714 — granted to the desk in shared; this repo saw it when the expenses work moved the pin to 1.0.73. The kitchen
    // screen opens only for a role whose grid has Kitchen, so the fixed desk role is not offered it.
    'POST /api/v1/kitchen/:saleId/ready': 'the kitchen screen opens only for a role whose grid has Kitchen',
    'POST /api/v1/kitchen/lines/:lineId/done': 'the kitchen screen opens only for a role whose grid has Kitchen',
  };

  for (const [role, allowed] of [['receptionist', RECEPTIONIST_ALLOWED], ['staff', STAFF_ALLOWED]] as const) {
    it(`${role}: every write they are granted has a control they are offered, or is listed`, () => {
      /*
       * Asked about a SHOP as well as a diary. `canSee` defaults to the diary's areas, under which `/orders` and
       * `/stock` do not exist for anybody — so every write that lives only on a shop screen read as "granted and
       * offered nowhere", however well the control was built. A role's grant is the same in both shapes; which
       * screens exist is not (review, 2026-10-22).
       */
      const offeredScreens = Object.keys(SCREEN_WRITES).filter((s) => canSee(s, role) || navCanSee(s, role, undefined, true, SHOP_AREAS));
      const covered = new Set([
        ...ACTIONS.filter((a) => mayUse(role, a)).flatMap((a) => UI_ACTIONS[a]),
        ...offeredScreens.flatMap((s) => SCREEN_WRITES[s]!),
        ...EVERY_ROLE,
      ]);
      const uncovered = [...allowed].filter((k) => !k.startsWith('GET ') && !covered.has(k) && !(k in GRANTED_NOT_OFFERED));
      expect(uncovered, `${role} may make these writes and nothing offers them`).toEqual([]);
    });
  }

  it('and every listed gap is still a real grant', () => {
    for (const key of Object.keys(GRANTED_NOT_OFFERED)) expect(RECEPTIONIST_ALLOWED.has(key) || STAFF_ALLOWED.has(key), key).toBe(true);
  });
});
