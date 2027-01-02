/**
 * Jira GRW-160 · GRW-171 — the shapes every tenant screen reads.
 *
 * Split out of a 1,061-line `api.ts` that was 63% type declarations. Types and
 * transport had no reason to share a file; the method table itself is thin and
 * stayed put.
 *
 * These are HAND-WRITTEN mirrors of the server's shapes. There is no shared
 * types package and no generated client — the backend lives outside this
 * Next workspace and nothing bridges them. That is a real gap, filed
 * separately as the shared-row-types work; this commit only stops the mirror
 * being buried in the transport layer.
 */

import type { PaymentModeSlice } from './home-types';
import type { ReportRangeKey } from './report-types';
import type { ReturnLine } from './return-line';

/** One open branch as `/me` sends it. */
export interface MeBranch {
  id: string;
  name: string;
  paymentQrUrl?: string | null;
  googleReviewUrl?: string | null;
  /** Owner, 2026-12-26 — added to the WhatsApp bill: the branch's own, else the business's. Absent on an older API. */
  instagramUrl?: string | null;
  facebookUrl?: string | null;
  thankYouNote?: string | null;
  /** Owner, 2026-12-01 — the business's return and exchange line for the foot of every bill; the same on every branch. */
  returnLine?: ReturnLine | null;
  /** Jira GRW-671 — its phone (its own, else the business's) and a maps link to its pin. Absent on an older API. */
  phone?: string | null;
  mapsUrl?: string | null;
  /**
   * Jira GRW-718 — this branch takes table orders: its owner switched them on, at a business whose vertical has tables.
   * Absent on an older API, and absent reads as no — today's till, which is what every branch had.
   */
  tableOrders?: boolean;
  /** Jira GRW-724 — the service charge this branch offers, in basis points (500 = 5%); null or absent: none. Offered, never added by itself. */
  serviceChargeBp?: number | null;
  /** Jira GRW-797 — GST is added on top of its prices. Absent on an older API: the till knows it from its first quote. */
  taxOnTop?: boolean;
}

/** Jira GRW-719 · GRW-721 — a table in a branch's room, and its running bill if it has one. */
export interface DiningTable {
  id: string;
  name: string;
  seats: number | null;
  openBill: {
    saleId: string;
    tokenNo: number | null;
    /** GRW-721 — when it was opened, what it comes to, how many sat, whether its bill is printed. Absent from an older API. */
    seatedAt: string;
    totalMinor: number;
    guests: number | null;
    billPrinted: boolean;
    /** Jira GRW-731 — the kitchen has a dish for this table and has not marked it Ready. Absent from an older API. */
    foodCooking?: boolean;
  } | null;
  /** Jira GRW-732 — guests seated, no order yet (null once the first order opens the bill). Absent from an older API. */
  seated?: { at: string; guests: number | null } | null;
}

/** Jira GRW-719 — an area of a branch's room (AC Hall, Garden) and its tables, in the order the owner set. */
export interface DiningArea {
  id: string;
  name: string;
  tables: DiningTable[];
  /** Jira GRW-734 — the area's own prices (+10% = 1000; fixed prices by dish, in paise). Absent from an older API: menu prices. */
  pricing?: { changeBp: number | null; fixed: Record<string, number> };
}

/** Jira GRW-718 — one branch's Table orders switch, as Settings › Tables reads it. */
export interface BranchTableOrders {
  id: string;
  name: string;
  on: boolean;
  /** Jira GRW-724 — the service charge this branch offers (never adds), and its rate in basis points (500 = 5%). Absent from an older API. */
  serviceChargeOn?: boolean;
  serviceChargeBp?: number;
  /** Jira GRW-714 — a kitchen card turns late after this many minutes. */
  kitchenLateMinutes?: number;
}

export interface Me {
  /** Jira GRW-556 — `status` is the business's lifecycle: while `provisioning` only the setup screens are offered. Absent from an older API. */
  tenant: { id: string; name: string; timezone: string; locationName: string | null; /** The main branch (Jira GRW-582 perf) — the API has always sent it. */ locationId?: string | null; branchCount?: number; status?: string; productReturnWindowDays?: number; /** Jira GRW-671 — the business's own phone, which its WhatsApp booking link opens a chat with. */ phone?: string | null } | null;
  /**
   * Jira GRW-235 — open branches, main first.
   *
   * `paymentQrUrl` is the EFFECTIVE QR for that branch — its own, else the
   * business's, resolved by the API. Absent for a stylist (who does not hold
   * the salon's QR up to a customer) and from an API a deploy behind, which is
   * why the till treats it as "no QR" rather than as an error.
   */
  branches?: Array<MeBranch>;
  /**
   * Jira GRW-671 — how a message the owner shares on WhatsApp is worded: the vertical's tone. Absent on an API a
   * deploy behind, which reads as neutral (no ✨), right for every vertical.
   */
  share?: { tone: 'casual' | 'neutral' };
  /**
   * The owner's own billing state, or null when there is nothing to say
   * (GRW-122). Null is the healthy case AND the case where the state could
   * not be resolved — the dashboard shows no banner rather than a false
   * reassurance or a false warning.
   */
  billing: {
    status: string;
    message: string | null;
    /**
     * Jira GRW-413 — AutoPay has halted, and the two things that recover it are
     * the owner's to do: re-approve it, or pay the open bill. The warning names
     * them, because nothing Growza does will collect this money on its own.
     * False when this deployment cannot take money online at all.
     */
    autopayHalted?: boolean;
  } | null;
  /**
   * Jira GRW-516 — what a business still being set up is waiting on, one row per thing, met or not. Null once it is live
   * (and when the API could not say).
   */
  /**
   * `setup` = not switched on yet, the whole checklist. `attention` = live, and ONLY what has since gone
   * missing (owner, 2026-10-26). An older API that sends no `mode` is read as `setup`, which is what it was.
   */
  setup?: { mode?: 'setup' | 'attention'; items: Array<{ key: string; met: boolean; branchName?: string }> } | null;
  /**
   * Jira GRW-242 — owner only: the next bill has outgrown the AutoPay amount
   * they approved, and they are asked to approve the new one before the
   * billing date. Null for every other role, and when nothing is asked.
   */
  autopayRenewal?: AutopayRenewal | null;
  /** Jira GRW-556 (follow-up) — a payment the provider recorded in the last two hours; Home says it arrived. Owner only. */
  paymentReceived?: { amountMinor: number; currency: string; paidOn: string } | null;
  labels: Record<string, string>;
  /** Jira GRW-608 — which set of screens this business runs, from its vertical: `diary` (a salon's) or `shop`. Absent reads as the diary. */
  surface?: 'diary' | 'shop';
  /** Owner, 2026-10-24 — the delivery apps the till takes orders from (`swiggy`, `zomato` for a restaurant). Absent: none. */
  deliveryApps?: string[];
  /**
   * Jira GRW-66 · GRW-157 — who is signed in.
   *
   * Null when there is no member: the dev fallback with no token, or an API
   * that could not resolve one. The dashboard treats that as OWNER (BR-03),
   * because a degraded session must not silently hide the product from the
   * person who owns it.
   */
  member: {
    role: 'owner' | 'manager' | 'staff' | 'receptionist';
    providerId: string | null;
    /** GRW-202 — the number they signed in with, shown in the account menu. */
    phone?: string | null;
    /** The name they go by — their own, else their stylist profile's. Null until set (or from an older API). */
    name?: string | null;
    /** Security review 2026-12-29 — the person's id. Absent from an API that does not send it yet. */
    userId?: string | null;
    /** Owner, 2026-11-26 — the picture they picked beside their name (`AVATAR_KEYS`); null: never chosen. */
    avatar?: string | null;
    /** Jira GRW-74 — the role they hold, if any; the grid below applies only to a member who has one. */
    tenantRoleId?: string | null;
    /** Owner, 2026-11-14 — the one branch this member may take returns at; null for the owner or a member with none. Absent from an older API. */
    returnBranchId?: string | null;
    /** Jira GRW-237 — a receptionist's own branch; null means every branch. */
    locationId?: string | null;
    locationName?: string | null;
    /** Jira GRW-251 — their branch has been closed and they have not been moved. */
    locationClosed?: boolean;
    /** Jira GRW-251 — "HH:mm" their branch closes today; null when closed today or one branch. */
    locationClosesAt?: string | null;
    /** Jira GRW-251 — false: closed today; null: not known. */
    locationOpenToday?: boolean | null;
    /** Jira GRW-329 — the language on this person's account. Null means never chosen, which reads as English. */
    lang?: string | null;
  } | null;
  /**
   * Jira GRW-63 · GRW-197 — the Reports tabs THIS caller may open.
   *
   * Already resolved for the viewer's own role, so the screen never sees what
   * another role was granted. Empty means Reports is not theirs at all.
   *
   * Optional on the wire so an older API does not make the layout throw;
   * absent reads as "every tab", which is the pre-GRW-197 behaviour for the
   * only roles that could reach the screen back then.
   */
  /** Jira GRW-74 — the pages the signed-in member's role grants, by level. Meaningful for a member who holds a role (`member.tenantRoleId`). */
  permissions?: Record<string, 'none' | 'view' | 'manage'>;
  /** Jira GRW-800 — a short mark of what this person may do now; only compared. Absent from an older API. */
  rights?: string;
  reportTabs?: string[];
  /**
   * Jira GRW-90 · GRW-137 — a platform admin is looking at this account.
   *
   * Null on every ordinary session, which is what keeps the banner off an
   * owner's own dashboard entirely.
   */
  impersonation: { businessName: string; role: string } | null;
  /**
   * Jira GRW-564 — how this person reaches a human, for the help screen.
   *
   * Every role gets it. The number used to arrive only on `OwnerBilling`, so
   * a receptionist or a stylist had none anywhere in the product. Optional
   * because an API a deploy behind sends nothing, and the screen must render
   * without it rather than crash.
   */
  /**
   * Jira GRW-564 — how to reach support. `options` (added later) is the list the help screen shows, each with
   * its own number to ring and its own number to message; `phone` / `whatsapp` are kept for what predates it.
   * Absent from an older API, which the help screen reads as one option made of `phone` and `whatsapp`.
   */
  support?: { phone?: string; whatsapp?: string; options?: { phone?: string; whatsapp?: string }[] };

  /**
   * Jira GRW-87 · GRW-163 — whether this business can be asked to pay online.
   *
   * Separate from `capabilities` because it is a release decision, not a
   * commercial one: the first salons pay offline and this stays false for them.
   * GRW-145's "Pay now" reads it.
   */
  payments: { online: boolean };
  /**
   * Jira GRW-158 · GRW-165 — whether WhatsApp is live for this business.
   *
   * False for every business until its number is approved and the flag is
   * switched on. The dashboard's job while it is false is to be HONEST: say
   * "coming soon" where a feature depends on messages, and never render a
   * control that implies one will be sent.
   *
   * Optional on the wire so an older API (or a degraded response) does not
   * make the whole layout throw; absent reads as off, which is the safe
   * direction — it says "not yet" about something that already does not work.
   */
  /** `demo` — Jira GRW-266 · GRW-271: whether this server has the Try WhatsApp simulator at all (off in production). */
  whatsapp?: { booking: boolean; demo?: boolean };
  /**
   * Jira GRW-563 — `pending`: marks waiting for a Yes / No at the branches this person sees (0 for a stylist).
   * `selfCheckIn`: whether a stylist's own branch offers phone check-in. Optional: the API may be a deploy behind.
   */
  attendance?: { pending: number; selfCheckIn: boolean };
  capabilities: {
    walkIn: boolean;
    /** GRW-219 — may a booking be moved to another time. Read by `BookingSheet`. */
    reschedule: boolean;
    richAnalytics: boolean;
    staffLeaderboard: boolean;
    /** Owner, 2026-10-14 — `catalog.products`: whether this business sells things over the counter. Absent reads as yes. */
    products?: boolean;
    /** Jira GRW-607 — whether the business takes bookings, and whether it sells services. Absent reads as yes: only an explicit false takes a diary area away. */
    bookings?: boolean;
    services?: boolean;
    /**
     * `catalog.stock_counted` — whether there is a count behind the catalogue. False for a kitchen, whose dishes are
     * cooked when they are ordered. Absent reads as yes, the same way the two above do: an API a deploy behind must
     * leave a shop the shelf it has.
     */
    stockCounted?: boolean;
    /** Owner, 2026-10-24 — whether the Flipkart/Amazon screens exist. False for a restaurant; absent reads as true. */
    marketplaces?: boolean;
    /** Jira GRW-718 — whether this business may seat guests at all (a restaurant). Which BRANCH does is `branches[].tableOrders`. Absent reads as no. */
    tables?: boolean;
    /** Jira GRW-598 — whether sizes are switched on for this business (the `sizes` flag). Absent reads as no: it ships off. */
    sizes?: boolean;
    /** Jira GRW-712 — items carry add-ons (Extras, Spice) and portions. Absent reads as no. */
    addons?: boolean;
    /** Jira GRW-737 — kitchen stock and recipes may exist here (a restaurant). Absent reads as no. */
    recipes?: boolean;
    /** Owner, 2026-12-29 — a shop: a bill of products needs no customer name, and a number alone is a customer. Absent from an older API. */
    saleNeedsNoName?: boolean;
    providerSelection: boolean;
    maxProviders: number;
  };
}

export interface Service {
  id: string;
  name: string;
  categoryName: string | null;
  durationMin: number;
  bufferBeforeMin: number;
  bufferAfterMin: number;
  priceMinor: string | null;
  currency: string;
  /**
   * Jira GRW-560 — which pack concept this service is, decided by the API at write
   * time and kept through a rename. The dashboard turns it into a picture only when
   * the pack has that one; see `servicePhotoUrl`.
   */
  catalogKey?: string | null;
  /** Null until a real photo is uploaded — see servicePhotoUrl() for the pack and placeholder fallback. */
  imageUrl: string | null;
  /** Jira GRW-378 · GRW-379 — the one branch this service is sold at. */
  locationId: string;
}

/**
 * Owner, 2026-10-14 — something the till sells that nobody performs: a shampoo, a serum. At one branch, with a
 * stock count the till takes from (it may go below zero — the bottle in the hand is the truth; the owner puts
 * the number right). `sold` is how many have gone over the counter, ever.
 */
export interface Product {
  id: string;
  name: string;
  priceMinor: string;
  currency: string;
  stock: number;
  imageUrl: string | null;
  active: boolean;
  locationId: string;
  sold: number;
  /** 0116 — what the business pays for one, for the margin. Null until the owner says. */
  costMinor: string | null;
  /** The screen flags the product once the count is at or below this; 0 = never. */
  lowStockAt: number;
  /** 0117 — the shelf's own category. Null for none. */
  categoryId: string | null;
  categoryName: string | null;
  /** Jira GRW-574 (0119) — the business's own code and what a scanner reads off the product. Null until said. */
  sku: string | null;
  barcode: string | null;
  /** Jira GRW-574 (0120) — optional GST rate in basis points (0..2800; 0 is 0%, null is not set) and HSN code. */
  gstRateBp: number | null;
  hsn: string | null;
  /** Jira GRW-770 (0223) — who makes it ("Yonex"). Null until said; absent on an API a deploy behind. */
  brand?: string | null;
  /**
   * Jira GRW-775 (0224) — who it usually comes from (a supplier of its branch). `archived`: no longer used, still named.
   * Null until picked; absent on an API a deploy behind, and for a viewer who may not see what things cost.
   */
  usualSupplier?: { id: string; name: string; archived: boolean } | null;
  /** Jira GRW-595 — the options this product is sold in, in the owner's order ("Size", "Colour"). Empty for a product with no sizes. Absent on an API a deploy behind. */
  optionAxes?: SizeAxis[];
  /** How many sizes it has. For a product with sizes, `stock` is their total. */
  variantCount?: number;
  /**
   * Code review, 29 Dec 2026 — the pieces a delete would take off the shelf: every live size, on sale or not (`stock` adds up
   * only the ones on sale); its own count for a product with no sizes. Absent on an API a deploy behind: read `stock` then.
   */
  stockAllSizes?: number;
  /**
   * Blind QA, 29 Dec 2026 — what those pieces were bought for, by the Stock value's rule (each size at its own cost, else the
   * product's), and how many of them have no cost. Absent for whoever may not see costs, and on an API a deploy behind.
   */
  costAllSizesMinor?: string | null;
  piecesNoCost?: number;
  /** Which sizes hold how many, as 12 hex digits: a delete question sends it back (`ShelfShown`). Absent on an API a deploy behind. */
  shelfKey?: string;
  /** QA 2026-10-23 — sizes at or under the warn line, and sizes with none left (0 for no sizes; absent on an API a deploy behind). */
  sizesLow?: number;
  sizesOut?: number;
  /** Code review, 2026-12-29 — how many of `stock` are past their date, and on hold: the till refuses them. Absent on an older API. */
  expiredUnits?: number;
  heldUnits?: number;
  /** Jira GRW-671 — the lowest and highest price among its active sizes; null for no sizes, absent on an older API. */
  sizePriceMinMinor?: string | null;
  sizePriceMaxMinor?: string | null;
  /** QA, 29 Dec 2026 — what its active sizes on the shelf sell for in all, each at its own price; null for no sizes, absent on an older API. */
  sizesWorthMinor?: string | null;
  /**
   * Jira GRW-599 — on the till's list only, and only for a product with sizes: every live, active size in the owner's
   * order with its count, price and codes, so tapping a product never costs a request to learn its sizes.
   */
  sizes?: TillSize[];
  /** Jira GRW-782 (0231) — "Has an expiry date": its stock is kept in dated batches. Absent on an API a deploy behind. */
  hasExpiry?: boolean;
  /** Jira GRW-786 (0235) — its own "Warn me before expiry" in days; null = the business's window. Absent on an older API. */
  expiryWarnDays?: number | null;
  /**
   * Jira GRW-785 — on the till's list: how many of `stock` are past their date (a product without sizes; a size carries its own).
   * Absent when none is. The till sells the rest; the owner or a manager may "Sell anyway".
   */
  expired?: ExpiredOnShelf;
  /**
   * Jira GRW-804 (FR-3) — the till's copy only (`GET /till-pack`): the dated batches with pieces, of a product with no sizes that keeps
   * dates. A till with no internet judges "expired" from them by the day of the sale (`expiredOnDay`). A size carries its own.
   */
  batches?: TillBatch[];
}

/** Jira GRW-804 (FR-3) — a dated batch on a till's copy: its day (YYYY-MM-DD), its pieces, and whether the owner holds it. */
export interface TillBatch {
  on: string;
  qty: number;
  held?: true;
}

/**
 * Jira GRW-785 — units past their date: how many, the newest such date (`on`) and the oldest (`since`), YYYY-MM-DD.
 * Jira GRW-788 — `qty` also counts units on hold (`held`, absent when none); the dates are the expired units' alone, so both are
 * null when every unit refused is on hold.
 */
export interface ExpiredOnShelf {
  qty: number;
  on: string | null;
  since: string | null;
  held?: number;
}

/** Jira GRW-788 — a delivery a batch came on: the supplier, their bill number, the day, how many of the batch. */
export interface TraceSource {
  deliveryId: string;
  supplier: string | null;
  billNo: string | null;
  /** YYYY-MM-DD. */
  boughtOn: string;
  qty: number;
}

/** Jira GRW-788 — one batch with the searched number, at one branch: what is on the shelf, where it came from, whether it is held. */
export interface TraceBatch {
  id: string;
  productId: string;
  variantId: string | null;
  locationId: string;
  branch: string;
  name: string;
  size: string | null;
  batchNo: string;
  expiresOn: string | null;
  onShelf: number;
  /** ISO time it was put on hold; null = not held. */
  heldAt: string | null;
  heldBy: string | null;
  /** The product was deleted since: shown, never held. */
  productGone: boolean;
  sources: TraceSource[];
}

/** Jira GRW-788 — one bill line that took units of the batch. `customer` null = a walk-in; the phone only for a role that sees clients. */
export interface TraceSale {
  id: string;
  saleId: string;
  batchId: string | null;
  productId: string;
  variantId: string | null;
  name: string;
  batchNo: string;
  expiresOn: string | null;
  qty: number;
  /** Of `qty`, how many came back. */
  back: number;
  soldAt: string;
  billNo: string | null;
  tokenNo: number | null;
  channel: string | null;
  externalRef: string | null;
  status: string | null;
  expired: boolean;
  held: boolean;
  customer: { name: string | null; phone?: string | null } | null;
  /** BR-03 — erased: "Customer removed". */
  customerRemoved: boolean;
}

/** Jira GRW-788 — `GET /api/v1/stock/batches/trace`: the batches (all), and one page of the bills that took them. */
export interface TraceResult {
  q: string;
  batches: TraceBatch[];
  moreBatches: boolean;
  sold: TraceSale[];
  total: number;
  page: number;
  pageSize: number;
  /** Pieces still out with customers (sold less what came back). */
  outWithCustomers: number;
}

/** Jira GRW-788 — a hold or a release, as the API answers it. `changed` false = it was already so. */
export interface BatchHold {
  id: string;
  productId: string;
  variantId: string | null;
  locationId: string;
  name: string;
  size: string | null;
  batchNo: string | null;
  expiresOn: string | null;
  onShelf: number;
  heldAt: string | null;
  changed: boolean;
}

/** Jira GRW-782 — one dated batch on the shelf. `expiresOn` YYYY-MM-DD, null = "Date not known". */
export interface StockBatch {
  id: string;
  batchNo: string | null;
  expiresOn: string | null;
  qty: number;
}

/** Jira GRW-782 — the batches of one size, or of the product itself when it has no sizes (`variantId` null). */
export interface BatchGroup {
  variantId: string | null;
  label: string | null;
  stock: number;
  active: boolean;
  batches: StockBatch[];
}

/** Jira GRW-782 — `GET /api/v1/products/:id/batches`: by date, "Date not known" last. */
export interface ProductBatches {
  productId: string;
  name: string;
  locationId: string;
  hasExpiry: boolean;
  stock: number;
  groups: BatchGroup[];
  /** Jira GRW-786 — the branch's today (YYYY-MM-DD, the server's day): what "Expires in 12 days" counts from. Absent on an older API. */
  today?: string;
  /** Jira GRW-786 (D5) — the window this product warns by, its own (null = the business's), and the business's. */
  warnDays?: number;
  ownWarnDays?: number | null;
  businessWarnDays?: number;
}

/** Jira GRW-786 — the Stock list's date filters: past the date, within 7 days, within the product's window. */
export type ExpiryFilter = 'expired' | 'week' | 'soon';

/** Jira GRW-786 — one dated batch on the expiring list. `costMinor` absent for a role that cannot see cost. */
export interface ExpiringBatch {
  id: string;
  productId: string;
  variantId: string | null;
  locationId: string;
  name: string;
  size: string | null;
  batchNo: string | null;
  expiresOn: string;
  qty: number;
  /** From the branch's today: 12 = in 12 days, 0 = today, −2 = 2 days ago. */
  daysLeft: number;
  warnDays: number;
  costMinor?: number | null;
  /** Jira GRW-787 — Expired list only: the supplier's delivery that brought this batch, so it may go back instead (GRW-781). */
  sendBack?: { deliveryId: string; lineId: string } | null;
}

export interface ExpiringList {
  batches: ExpiringBatch[];
  total: number;
  page: number;
  pageSize: number;
  today: string;
  /** The business's "Warn me before expiry" (D5). */
  warnDays: number;
  /** Jira GRW-787 — units on every page of the list ("Throw away all expired (12 items)"). Absent from an older API. */
  units?: number;
}

/** Jira GRW-787 — one batch a throw-away emptied (or part-emptied), or an undo put back. */
export interface ThrownBatch {
  batchId: string;
  productId: string;
  variantId: string | null;
  locationId: string;
  name: string;
  size: string | null;
  batchNo: string | null;
  expiresOn: string;
  qty: number;
  /** Absent for a viewer who is not sent the cost. */
  unitCostMinor?: number | null;
}

/** Jira GRW-787 — what a throw-away did. `units` 0 = nothing to do (nothing was written). Value keys absent for a no-cost viewer. */
export interface ThrownAway {
  throwAways: Array<{ id: string; locationId: string }>;
  units: number;
  valueMinor?: number;
  unpricedUnits?: number;
  batches: ThrownBatch[];
}

export type ThrownAwayReason = 'expired' | 'damaged' | 'returned';

/** Jira GRW-787 (FR-04) — the Stock report's "Thrown away" for the chosen days, by reason. */
export interface ThrownAwayReport {
  from: string;
  to: string;
  units: number;
  valueMinor?: number;
  unpricedUnits?: number;
  reasons: Array<{ reason: ThrownAwayReason; units: number; valueMinor?: number; unpricedUnits?: number }>;
  /** Blind QA, 29 Dec 2026 — the pieces that left with a deleted product: in none of the figures above. An older API does not send it. */
  deleted?: { units: number; valueMinor?: number; unpricedUnits?: number };
}

/** Jira GRW-786 — Home's expiry counts: batches going off soon and expired, and (to whoever sees cost) what they cost. */
export interface ExpiryShort {
  soon: number;
  expired: number;
  soonCostMinor?: number;
  expiredCostMinor?: number;
}

/** Jira GRW-599 — one size as the till holds it. `priceMinor` null = the product's own price. */
export interface TillSize {
  id: string;
  option1: string;
  option2: string | null;
  priceMinor: string | null;
  /** 0222 — this size's own cost; null = the product's. Absent for whoever may not see costs. */
  costMinor?: string | null;
  sku: string | null;
  barcode: string | null;
  stock: number;
  /** Jira GRW-785 — how many of this size's `stock` are past their date. Absent when none is. */
  expired?: ExpiredOnShelf;
  /** Jira GRW-804 (FR-3) — the till's copy only: this size's dated batches with pieces (`Product.batches`). */
  batches?: TillBatch[];
}

/** Jira GRW-595 — one option of a product and its values, in the owner's order. */
export interface SizeAxis {
  name: string;
  values: string[];
}

/** Jira GRW-595–597 — one size of a product: a combination of its options, with its own count, price and codes. */
export interface Size {
  id: string;
  productId: string;
  option1: string;
  option2: string | null;
  /** Null = the product's own price. */
  priceMinor: string | null;
  /** 0222 — null = the product's own cost. Absent for whoever may not see costs. */
  costMinor?: string | null;
  sku: string | null;
  barcode: string | null;
  active: boolean;
  stock: number;
  /** As on the product; absent when none is. */
  expiredUnits?: number;
  heldUnits?: number;
}

/** Jira GRW-598 — a product's options and every size on it, with the token the next save sends back. */
export interface ProductSizes {
  /** Whose sizes these are. */
  /** `costMinor` (0222) is there only for whoever may see costs — its absence is how the grid knows to draw no cost column. */
  /** `stock` is there only while the product has no sizes: its own count, which must be 0 before sizes can be saved. */
  product: { id: string; name: string; priceMinor: string; costMinor?: string | null; stock?: number };
  axes: SizeAxis[];
  variants: Size[];
  version: string;
  /** The product's `shelfKey`, read with these sizes. Absent on an API a deploy behind. */
  shelfKey?: string;
}

/**
 * What a delete question showed, sent with its delete: the pieces, and which sizes and products hold them (`shelfKey`, blind QA,
 * 29 Dec 2026: S 5 and M 4 shown, S 6 and M 3 now is a change too). An API from before the key goes by the pieces alone.
 * `worthMinor` (black-box QA, the same day): what they were bought for, 0 where no cost is known; not there where the line has no word of cost.
 */
export interface ShelfShown {
  pieces: number;
  worthMinor?: number;
  shelfKey?: string;
}

/** Jira GRW-598 — one cell of the grid as the server takes it. What a cell leaves out is left alone; what it sends as null is cleared. */
export interface SizeGridCell {
  option1: string;
  option2?: string | null;
  stock?: number;
  priceMinor?: number | null;
  costMinor?: number | null;
  sku?: string | null;
  barcode?: string | null;
  active?: boolean;
}

/** QA, 29 Dec 2026 — the count the screen showed for a size a save counts, takes off sale or puts back: refused when it is no longer true. */
export interface SizeSeen {
  variantId: string;
  stock: number;
}

/** Owner, 2026-10-18 — one row of a product list on its way onto the shelf. An update carries only the fields the file filled, and never the count. */
export interface ProductImportItem {
  mode: 'create' | 'update';
  /** Its number in the owner's file — what a refusal names. */
  row?: number;
  existingId?: string;
  /** An update only: units that arrived. Added to the count and written to its history as received. */
  addStock?: number;
  /** Retail hardening 2026-11-28 — an update only: the size the units arrived in, for a product with sizes. */
  size?: string;
  name?: string;
  priceMinor?: number;
  stock?: number;
  costMinor?: number;
  lowStockAt?: number;
  categoryName?: string;
  sku?: string;
  barcode?: string;
  gstRateBp?: number;
  hsn?: string;
  /** Jira GRW-770 — who makes it. */
  brand?: string;
  /** Jira GRW-775 — the Supplier column, by name: matched at the branch, or added to its supplier list. */
  supplierName?: string;
  /** Jira GRW-770 — a NEW product with sizes: its options' names ("Size", "Colour"). */
  axes?: string[];
  /** Jira GRW-770 — the product's sizes from the file, a row each. A product with sizes sends no codes or count of its own. */
  sizes?: ProductImportSize[];
  /**
   * Jira GRW-783 — with `addStock`, on a product kept by date: the date on the pack (YYYY-MM-DD) and its batch number.
   * Retail QA 2026-12-29 — on `create` (no sizes): the product is made with "Has an expiry date" on, its opening stock in this batch.
   */
  expiresOn?: string;
  batchNo?: string;
}

/** Jira GRW-770 — one row of the file that is a size of a product. */
export interface ProductImportSize {
  row: number;
  option1: string;
  option2?: string;
  priceMinor?: number;
  costMinor?: number;
  sku?: string;
  barcode?: string;
  /** The file's count: a NEW size opens with it; a size already on the shelf is left alone. */
  stock?: number;
  /** Units that arrived, when the owner chose to add the file's counts. */
  addStock?: number;
  /** Jira GRW-783 — with `addStock`, on a product kept by date: the date on the pack (YYYY-MM-DD) and its batch number. */
  expiresOn?: string;
  batchNo?: string;
}

/** Jira GRW-715 — one dish read from a menu file: its portions (sizes) and extras ride with it. */
export interface MenuDish {
  row: number;
  category: string | null;
  name: string;
  priceMinor: number;
  sizes: Array<{ label: string; priceMinor: number }>;
  gstRateBp: number | null;
  hsn: string | null;
  extras: Array<{ name: string; options: Array<{ name: string; priceMinor: number }> }>;
}

export type MenuSkipReason = 'no_name' | 'no_price' | 'bad_price' | 'bad_gst' | 'twice_in_file' | 'size_twice' | 'too_many_sizes' | 'name_too_long';

/** What adding the file would do. Nothing is saved until it is confirmed. */
export interface MenuReview {
  format: 'growza' | 'petpooja';
  /** L6 — a dish already on the menu carries its menu price. */
  dishes: Array<MenuDish & { onMenu: boolean; menuPriceMinor?: number }>;
  skipped: Array<{ row: number; name: string | null; reason: MenuSkipReason }>;
  newCategories: string[];
  newExtrasGroups: string[];
  sizesDropped: boolean;
  extrasDropped: boolean;
  /** L5 — what the file carried that a dish cannot hold yet. */
  notKept: Array<'veg' | 'description'>;
  /** Retail QA 2026-12-29 — the file's columns that nothing is read from (Cost, Stock, Barcode…), by their own headings. */
  notUsed?: string[];
}

export interface MenuImportResult {
  created: number;
  alreadyOnMenu: number;
  categoriesCreated: number;
  extrasGroupsCreated: number;
  sizesCreated: number;
}

/**
 * QA 2026-12-01 bug 1 — one live size at a branch with its codes, retired ones too: what the import's review checks a
 * file's barcodes and SKUs against (`GET /products/import/sizes`).
 */
export interface ShelfSize {
  id: string;
  productId: string;
  option1: string;
  option2: string | null;
  active: boolean;
  sku: string | null;
  barcode: string | null;
  /**
   * Retail QA 2026-12-29 (blind QA, point 3) — what the size sells for and what it cost, in paise: its own, else the product's.
   * The review says a size is "on your shelf at" THIS price. An API a deploy behind sends neither; the cost is not sent to one
   * who is not sent what things cost.
   */
  priceMinor?: string;
  costMinor?: string | null;
  /** Black-box QA 2026-12-29 — how many of this size the shelf holds, so the review can say it. Absent on an API a deploy behind. */
  stock?: number;
}

export interface ProductImportResult {
  created: number;
  updated: number;
  /** Products whose count went up, and the units added in all. */
  stockAdded: number;
  unitsAdded: number;
  categoriesCreated: number;
  /** The categories the file made, so the owner sees what appeared on their shelf. */
  categoryNames: string[];
  /** Jira GRW-775 — the suppliers the file added to the branch's list. Absent when it added none. */
  suppliersCreated?: string[];
  /** Jira GRW-770 — sizes made and corrected. Absent on an API a deploy behind. */
  sizesCreated?: number;
  sizesUpdated?: number;
  /** Jira GRW-770 — every product the import made or changed: what "Make barcodes" on the Done screen acts on. */
  productIds?: string[];
  /** Code review 2026-12-01 #4 — of those, the ones a row of the file left without a barcode: the ones to code. */
  uncodedIds?: string[];
  /**
   * Black-box QA 2026-12-29 — this file was saved the first time it was sent under this request id, and this is that answer again:
   * nothing was written now. Absent on a file saved now, and on an API from before it said so.
   */
  savedBefore?: true;
  /**
   * Code review 2026-12-29 #3 — how many rows of the file had their Expiry date saved. Sent whenever the file had a date to save,
   * 0 included (sixth pass #3). Absent for a file with no date, and on an API from before a new product kept its date: that one
   * dropped a new product's date, and the Done screen says so.
   */
  datesSaved?: number;
  /**
   * Code review 2026-12-29, ninth pass — the sizes that came with a count and were already on the shelf: that count was not
   * used. Absent when there is none, and on an API from before it said so.
   */
  sizesAlreadyThere?: { row: number; productId: string; option1: string; option2: string | null; onShelf: number; inFile: number }[];
}

/** 0117 — a shelf of the shelf: the owner's own grouping at one branch, with how many live products it holds. */
export interface ProductCategory {
  id: string;
  name: string;
  sortOrder: number;
  locationId: string;
  count: number;
}

/** The Sales part of the product sheet: the last `days` days from the bills' own lines. */
export interface ProductSales {
  days: number;
  qty: number;
  moneyMinor: number;
  byDay: { day: string; qty: number; moneyMinor: number }[];
}

export interface ProductInput {
  name: string;
  priceMinor: number;
  categoryId?: string | null;
  /** On create, the opening count. On an edit the API turns it into an `adjusted` ledger line. */
  stock?: number;
  active?: boolean;
  costMinor?: number | null;
  lowStockAt?: number;
  /** 0119 — null clears it; one live, active product per branch may hold each. */
  sku?: string | null;
  barcode?: string | null;
  /** 0120 — null clears it; 0 is 0% GST (kept apart from null). */
  gstRateBp?: number | null;
  hsn?: string | null;
  /** Jira GRW-770 — null or blank clears it. */
  brand?: string | null;
  /** Jira GRW-775 — an open supplier of the product's branch; null clears it. */
  usualSupplierId?: string | null;
  /** Jira GRW-782 — "Has an expiry date"; `forgetDates` confirms switching off a product whose batches have dates. */
  hasExpiry?: boolean;
  forgetDates?: boolean;
  /** Jira GRW-786 — "Warn me before expiry" for this product, 1 to 365 days; null = the business's window. */
  expiryWarnDays?: number | null;
}

/** 0116 · 0122 — why a product's count changed. */
/** Jira GRW-781 — `sent_back`: pieces sent back to the supplier from a delivery (its same-day undo is a `sent_back` the other way). */
export type MovementKind = 'received' | 'sold' | 'adjusted' | 'damaged' | 'used' | 'returned' | 'transfer_out' | 'transfer_in' | 'exchange' | 'sent_back';
export type ManualMovementKind = Exclude<MovementKind, 'sold' | 'transfer_out' | 'transfer_in' | 'exchange' | 'sent_back'>;

export interface StockMovement {
  id: string;
  kind: MovementKind;
  /** Signed: what was added to the count. */
  qty: number;
  /** Jira GRW-798 — sold offline, this many more than there were: `qty` is what was taken, 0 when none was there. */
  shortQty?: number | null;
  stockAfter: number;
  note: string | null;
  byName: string | null;
  visitKey: string | null;
  /** The size that moved, and what a person calls it ("30 / Navy"); null for a product without sizes. */
  variantId?: string | null;
  variantLabel?: string | null;
  /** 0122 — pairs `transfer_out` at the sending branch with `transfer_in` at the receiving branch. */
  transferId?: string | null;
  /** 0123 — ties the `adjusted` lines written by one stock take pass. */
  stockTakeId?: string | null;
  /**
   * Jira GRW-787 (0236) — why a `damaged` row was written: 'expired', or (fix pass, 0239) 'recalled' / 'damaged' for a held batch. Absent from an older API.
   * Jira GRW-804 — or why a `sold` row of an offline bill took less: 'offline_short' (short by N), 'offline_counted' (a count after the sale saw it gone).
   */
  reason?: string | null;
  /** Jira GRW-804 — when the stock really moved: the sale's time of an offline bill. `createdAt` is when it came. Absent or null: the same. */
  happenedAt?: string | null;
  createdAt: string;
}

/** Jira GRW-602 (0134) — what an owner typed into a stock take and has not committed: typed text by product and by size. `updatedAt` is null when no walk has been started. */
export interface StockTakeDraft {
  products: Record<string, string>;
  sizes: Record<string, string>;
  updatedAt: string | null;
}

/** 0123 — what saving a stock take pass hands back. */
export interface StockTakeResult {
  stockTakeId: string;
  adjusted: number;
  products: Product[];
}

/** A catalogue row as the Services screen edits it — Service plus the fields booking flows never need. */
export interface ServiceAdmin extends Service {
  categoryId: string | null;
  active: boolean;
  /** Owner, 2026-10-15 — a sentence or two about the service; null when never written. */
  description?: string | null;
  /**
   * Jira GRW-482 — how many of this branch's stylists can perform it.
   *
   * Zero means it is on the menu and bookable by nobody. Optional because an older
   * API will not send it, and a missing count must not be read as a warning.
   */
  providerCount?: number;
  /** Jira GRW-582 — GST rate in basis points (1800 = 18%); null is "not set", which is not 0%. Optional for an older API. */
  gstRateBp?: number | null;
  /** Jira GRW-582 — the service's SAC, 4 to 8 digits; null until entered. */
  sac?: string | null;
}

export interface ServiceCategory {
  id: string;
  name: string;
  serviceCount: number;
}

/**
 * Jira GRW-428 — a category as the Services screen manages it, which is not quite as a picker sees it.
 *
 * `serviceCount` counts retired services too, because it is what a delete would set loose and so what the
 * confirmation has to say out loud; `activeCount` is what is on the menu today. A category with both at zero is
 * normal here and impossible in `ServiceCategory` — that list leaves empty categories out on purpose.
 */
export interface ServiceCategoryAdmin extends ServiceCategory {
  sortOrder: number | null;
  activeCount: number;
}

/** The ready-made catalogue for the tenant's pinned vertical (boards 3a/3b). */
export interface SeedCatalogService {
  name: string;
  /** Jira GRW-560 — travels with the pick, so the row it creates is keyed exactly rather than matched by name. */
  catalogKey: string | null;
  category: string | null;
  durationMin: number;
  bufferAfterMin: number;
  priceMinor: number | null;
  alreadyHave: boolean;
}

export interface SeedCatalogCategory {
  name: string;
  count: number;
  sample: string[];
  minPriceMinor: number | null;
  maxPriceMinor: number | null;
}

export interface SeedCatalog {
  label: string;
  total: number;
  categories: SeedCatalogCategory[];
  services: SeedCatalogService[];
}

export interface ServiceImportItem {
  mode: 'create' | 'updatePrice';
  existingId?: string;
  name: string;
  /** Jira GRW-560 — only the ready-made catalogue knows this; a spreadsheet has none and the API matches on the name. */
  catalogKey?: string | null;
  categoryName?: string | null;
  durationMin: number;
  bufferAfterMin?: number;
  priceMinor?: number | null;
}

export interface ServiceInput {
  name: string;
  categoryId?: string | null;
  durationMin: number;
  bufferBeforeMin?: number;
  bufferAfterMin?: number;
  priceMinor?: number | null;
  active?: boolean;
  description?: string | null;
  /** A picture picked from the pack, or null to go back to matching on the name. Update only. */
  catalogKey?: string | null;
  /** Jira GRW-582 — tax details, both optional; null clears. */
  gstRateBp?: number | null;
  sac?: string | null;
}

export interface Provider {
  id: string;
  displayName: string;
  /**
   * Jira GRW-559 — their photo, or null/absent for the lettered tile.
   *
   * Optional, unlike the staff screen's copy: the booking sheet and Record payment read this
   * all day and the API can be a deploy behind the dashboard. An absent field draws initials.
   */
  photoUrl?: string | null;
  /** Jira GRW-235 — which branch they work at (the booking sheet narrows by it). */
  locationId?: string;
  title: string | null;
  sortOrder: number | null;
}

export interface ProviderOverviewRow {
  id: string;
  displayName: string;
  /** Jira GRW-559 — this person's photo, already a URL by the time it leaves the API. Null draws their initials. */
  photoUrl: string | null;
  /** Jira GRW-234 — the branch this person works at. `branchLabel` is set by the Staff screen only for a multi-branch business. */
  locationId?: string;
  locationName?: string;
  branchLabel?: string;
  title: string | null;
  phone: string | null;
  active: boolean;
  sortOrder: number | null;
  todayBookings: number;
  workingHoursTodayStart: string | null;
  workingHoursTodayEnd: string | null;
  /** Manual "called in sick" override for today only — takes precedence over the working-hours schedule above. */
  /** GRW-183 — false means nobody can book them on any day, which is different from a day off or a sick day. */
  hasWorkingHours: boolean;
  unavailableToday: boolean;
  /** Today's booked spans as minutes since local midnight — drives the roster shift bar. */
  todayBookedSegments: { startMin: number; endMin: number }[];
  /** Next scheduled day after today, for the "Back Wednesday, 9:00 AM" line on off-today rows. */
  nextWorkingDay: { dayOffset: number; weekday: number; startTime: string } | null;
}

export interface ProvidersOverview {
  providers: ProviderOverviewRow[];
  topPerformer: { id: string; displayName: string; bookingsCount: number } | null;
  /** Jira GRW-395 — each branch's own top performer, by branch id; a branch with no bookings is absent. */
  topByBranch?: Record<string, { id: string; displayName: string; bookingsCount: number }>;
  /** Jira GRW-557 — each open branch's places for people (its own number, else the plan's). Absent from an older API. */
  placesByBranch?: Record<string, number>;
}

export interface ProviderWorkingHourRow {
  weekday: number;
  startTime: string;
  endTime: string;
}

export interface ProviderDetail {
  id: string;
  displayName: string;
  /** Jira GRW-559 — this person's photo, already a URL by the time it leaves the API. Null draws their initials. */
  photoUrl: string | null;
  /** Jira GRW-234 — the branch this person works at. */
  locationId?: string;
  locationName?: string;
  title: string | null;
  phone: string | null;
  bio: string | null;
  languages: string | null;
  hiredAt: string | null;
  active: boolean;
  /** True when workingHours below is a synced copy of the organization's default hours rather than this provider's own — the drawer shows it read-only. */
  usesOrgHours: boolean;
  /** Jira GRW-216 — is this stylist shown the takings from their own bookings. */
  seesOwnRevenue: boolean;
  /** Manual "off today" override — the same switch the roster row carries. */
  unavailableToday: boolean;
  workingHours: ProviderWorkingHourRow[];
  serviceIds: string[];
}

/** Last-30-days scorecard shown in the edit screen's context column. */
export interface ProviderStats {
  bookings: number;
  /** 0–100; null when this provider had no clients in the window. */
  repeatPct: number | null;
  noShows: number;
  bookedMinutes: number;
  scheduledMinutes: number;
}

export interface Appointment {
  /** Jira GRW-721 — the table a dine-in bill is running at; absent from an older API and for anything not at a table. */
  tableName?: string | null;
  /** Owner, 2026-10-24 — a product-only bill's channel (`counter`, `swiggy`, `zomato`, …); absent on a booking and from an older API. */
  channel?: string;
  id: string;
  startAt: string;
  endAt: string;
  status: 'confirmed' | 'completed' | 'cancelled' | 'no_show';
  createdVia: 'whatsapp' | 'dashboard';
  customerName: string | null;
  /**
   * GRW-199 — NULL for a walk-in who gave no number.
   *
   * Was `string` until walk-ins were allowed without a phone. Every call
   * button, `wa.me` link and `dialable()` call site has to decide what it shows
   * when there is nothing to dial; typing it honestly is what makes the
   * compiler point at each one.
   */
  customerPhone: string | null;
  /**
   * QA, 2026-12-29 — the number to show where there is no name, sent only to a login that may open Customers. The name's
   * place is this one's, never `customerPhone`'s: that is sent to every login that sees the booking.
   */
  customerNumber?: string;
  /** QA, 2026-12-29 — an order or a booking with a customer whose number this login is not sent: there is a guest, and it is not a walk-in. */
  guestOnFile?: boolean;
  /** Review, 2026-12-29 — with `guestOnFile`, on an unpaid order: this login added that guest, and may change them. */
  guestMayChange?: boolean;
  /**
   * Jira GRW-648 — WHICH client, so the till can ask what they have in reward points before settling the bill.
   *
   * Absent — not null — for a staff session a salon withholds client identity from, exactly as the name and
   * the number above are: the key is deleted rather than emptied, because "you may not see this" and "there
   * is nobody on this visit" are different facts. Null is the second one.
   */
  customerId?: string | null;
  /** GRW-219 — what the move sheet asks the availability endpoint about. NULL once the service has been deleted: the booking keeps its own name and price. */
  serviceId: string | null;
  serviceName: string;
  priceMinor: string | null;
  /** What was actually charged at checkout — null until completed; fall back to priceMinor for display. */
  paidAmountMinor: string | null;
  /** How the visit was paid — 'cash' | 'card' | 'upi' | 'other'; null until checkout. */
  paymentMode: string | null;
  /** Jira GRW-725 — why the owner gave this bill free (every leg carries it). Withheld with the prices; null on every other bill. */
  discountReason?: string | null;
  /** QA, 2026-12-29 — what reward points took off the visit (every leg says it), so it is not called a discount. Absent from an older API. */
  pointsOffMinor?: string | null;
  /** QA, 2026-12-29 — the coupon and the buy-get offers a counter order took, by name. Empty for a viewer not shown money; absent on a visit and from an older API. */
  offers?: Array<{ kind: 'bogo' | 'coupon'; name: string; code: string | null; offMinor: number }>;
  /** True while a counter product order is in the POS queue waiting for payment at handover. */
  paymentPending?: boolean;
  /**
   * Owner, 4 Nov 2026 — when this counter order was handed over the counter; null while it still waits.
   *
   * This was a flag in one browser's `localStorage`, so the desk that tapped "Mark completed" cleared the token
   * from its own screen and no other device ever learned. It belongs to the shop, so it comes from the server.
   */
  handedOverAt?: string | null;
  /** Jira GRW-714 — the kitchen marked the order ready; null while it is cooking. */
  kitchenReadyAt?: string | null;
  /** Jira GRW-809 — the server keeps this order's handover: no device's own mark counts. Absent from an older API. */
  handoverKept?: boolean;
  /** Jira GRW-809 — when it was last handed over or brought back. */
  handoverActionAt?: string | null;
  /** Jira GRW-809 — the till an unpaid order stays on. */
  heldByLetter?: string | null;
  /**
   * Owner, 9 Nov 2026 — the token this visit or order was given (#01, #02 …), stored when it was issued (API 0174).
   * Absent from an older API, and null for a visit that never had one; then the screens number it as before.
   */
  tokenNo?: number | null;
  /** Owner, 2026-12-02 — the bill's own number ("SSH/2026-27/0042"), the issued customer document's; null when none. A shop's
   * customer brings this to a return, so a shop's screens name and find the bill by it. Absent from an older API. */
  billNo?: string | null;
  /** Jira GRW-716 — an order taken while the till was offline: "A12". Never numbered as a plain token (it would clash). */
  offlineToken?: string | null;
  /** Jira GRW-805 — a salon's walk-in billed with no internet: when it was paid. Null for any other visit; absent from an older API. */
  takenOfflineAt?: string | null;
  /** Jira GRW-805 (round 4, Q3 — FR-5) — put on a stylist at a time they already had someone: the diary shows both, this one marked. Absent from an older API. */
  overlapsAnother?: boolean;
  /**
   * Jira GRW-806 (review F2) — a leg moved to a later day while a till took its visit's money offline: what was paid for it ahead, and when.
   * It is not charged again (₹0 on its bill). Null on every other leg; absent from an older API.
   */
  prepaidMinor?: string | null;
  prepaidAt?: string | null;
  /** Review F5 — what a booking was before a payment taken offline reopened it. Null on every other; absent from an older API. */
  reopenedFrom?: { status: string; by: string | null; byGuest?: boolean; reason: string | null; at: string | null } | null;
  /** QA Q4 — when this booking's money was taken (the till's time, kept offline); the bill's time. Null before it was kept; absent from an older API. */
  paidAt?: string | null;
  providerId: string | null;
  providerName: string | null;
  reminderSent: boolean;
  /**
   * Owner-app audit, 2026-10-10 — set on a booking a move retired: where it is NOW (the last move's new start).
   * The row itself reads `cancelled`; this is what makes it "Moved" on the list instead.
   */
  movedTo?: string | null;
  /** True when this customer had no booking before this day — a first-time (new) customer. */
  customerIsNew: boolean;
  /**
   * QA 2026-11-06 — another booking this client has that overlaps this one. The API puts it on BOTH rows, so the
   * desk that booked first sees it too; absent or null when there is none (and from an API that predates it).
   */
  clientAlsoBooked?: { startAt: string; staffName: string | null } | null;
  /** Ties the legs of one combo/multi-service booking together — null for a plain single-service booking. */
  bookingGroupId: string | null;
  /** That package's id; null once it is deleted (its booked price stays). Optional for an older API. */
  offerId?: string | null;
  /** The offer/combo package this booking came from, if any — present means it's a real combo, not just several services. */
  offerTitle: string | null;
  /** The combo package's special price — shown against the combo services' list prices to reveal the discount. */
  comboPriceMinor: string | null;
  /** Jira GRW-222 — the branch this visit is at. Optional so an older API does not break the list. */
  locationId?: string;
  /** Jira GRW-405 — booked ahead, not a walk-in recorded as it happened. Optional for an older API. */
  bookedAhead?: boolean;
  /** Jira GRW-581 — products sold on this visit (`visit_product`). */
  products?: VisitProductLine[];
  /** Jira GRW-581 — split payment lines for this visit (`visit_payment`). */
  payments?: VisitPaymentLine[];
  /** Product returns on this visit and how each was paid out (`product_return`); absent from an API that predates it. */
  refunds?: VisitPaymentLine[];
}

export interface VisitProductLine {
  id?: string;
  productId: string | null;
  /** Jira GRW-603 — the size this line sold; absent or null for a product with no sizes. */
  variantId?: string | null;
  name: string;
  priceMinor: string;
  qty: number;
  returnedQty?: number;
  paidMinor: string;
  returnedMinor?: string;
  /** Owner, 2026-12-29 — what the till drew the line at, before the bill's discount; null or absent when it did not say. */
  drawnMinor?: string | null;
  /** QA, 2026-12-29 — `tax` is the GST added on top. Absent from an older API. */
  kind?: 'item' | 'service_charge' | 'tax';
  sku?: string | null;
  barcode?: string | null;
  /** The product was deleted since the sale: a return of this line puts nothing back on the shelf. Absent from an older API. */
  productGone?: boolean;
  /** Jira GRW-798 — of the units not returned yet, how many a return can put on the count. Absent from an older API: all of them. */
  goesBackQty?: number;
  /** Jira GRW-747 — chosen with add-ons ("+ Hot, Raita"): one more of it needs its choices, so Pickup's Edit sends it to Add items. */
  hasAddons?: boolean;
}

/**
 * QA, 2026-12-29 — what a return would give back, from the return's own arithmetic (`POST /sales/:id/returns/quote`). `refundMinor` of an
 * item is before the GST added on top of it (`taxMinor`); what the items do not come to is the service charge's share.
 */
export interface ReturnQuote {
  refundMinor: number;
  taxRefundMinor: number;
  items: Array<{
    productId: string;
    /** The bill's line, when it was named by its own id. Absent from an older API. */
    lineId?: string;
    name: string;
    qty: number;
    refundMinor: number;
    taxMinor: number;
    /** Less than its share comes back: the pieces kept no longer make up this buy-get offer. */
    offerKept?: { buy: number; get: number };
  }>;
}

export interface ReturnSaleProductsResponse {
  visitKey: string;
  refundMinor: number;
  /** How the money went back — cash out of the drawer, or UPI/card sent back. */
  refundMode: 'cash' | 'card' | 'upi' | 'other';
  /** The issued document this return leaves uncorrected, when the desk went ahead past the warning. */
  documentNumber: string | null;
  /** True when this answers a request already made (a retry): nothing new was returned. */
  replayed: boolean;
  restocked: boolean;
  items: Array<{
    productId: string;
    /** The bill's line, when it was named by its own id. Absent from an older API. */
    lineId?: string;
    name: string;
    qty: number;
    refundMinor: number;
    /** The GST added on top that went back with it. Absent from an older API. */
    taxMinor?: number;
    restocked: boolean;
    stockAfter: number | null;
    /** Jira GRW-636 — the size was removed since the sale: the unit was counted on its own (retired) row, and the owner is told. */
    sizeRemoved?: boolean;
  }>;
}

export interface VisitPaymentLine {
  mode: string;
  amountMinor: string;
}

export interface SettingsSummary {
  /** Jira GRW-230 — the business defaults (`locationId` null) or one branch, and the keys that branch has its own value for. */
  scope: { locationId: string | null; ownKeys: string[] };
  tenant: {
    id: string;
    name: string;
    timezone: string;
    phone: string;
    description: string;
    logoUrl: string | null;
    googleReviewUrl?: string;
    instagramUrl?: string;
    facebookUrl?: string;
    thankYouNote?: string;
    /** Jira GRW-713 — the FSSAI number bills print. With a branch picked, that branch's own over the business's. */
    fssaiLicense?: string;
  };
  location: { id: string; name: string; timezone: string | null; addressLine1: string; addressCity: string } | null;
  /** Jira GRW-227 — active branches; more than one shows Settings › Branches. */
  branchCount: number;
  booking: {
    slotGranularityMin: number;
    slotPolicy: 'fixed_grid' | 'gap_packed';
    minNoticeMin: number;
    bookingHorizonDays: number;
    cancellationCutoffMin: number;
    /** GRW-166 — whether staff see a client's name and phone. True unless the owner turned it off. */
    staffSeesClientContact: boolean;
    /** GRW-170 — grace minutes before an arrival reads as "came late". */
    attendanceLateGraceMin: number;
    /** 0127 — days after a sale during which a product may be returned (0 = day of sale only). */
    productReturnWindowDays?: number;
    /** The hour the closing summary arrives, in this business's timezone. Null: whatever the platform sends at. */
    daySummaryHour?: number | null;
    /** Jira GRW-248 — closed days at this scope (a branch: its own). */
    closedDates?: string[];
    /** Jira GRW-248 — the business's closed days, which close every branch. */
    businessClosedDates?: string[];
  };
  /**
   * Jira GRW-582 — what a business needs on file to give a customer a GST document.
   *
   * `status` is `unregistered` until an owner says otherwise, which is most businesses. The three `branch*` fields
   * belong to the branch this Settings is scoped to, because a business registered in two states holds one
   * registration per state.
   */
  gst: {
    status: 'regular' | 'composition' | 'unregistered';
    gstin: string;
    legalName: string;
    registeredAddress: string;
    invoicePrefix: string;
    invoiceFooter: string;
    /** Owner, 2026-12-01 — the return and exchange line at the foot of every bill; `{ kind: 'off' }` when never set. Absent from an older API. */
    returnLine?: ReturnLine;
    pricesIncludeTax: boolean;
    /** Jira GRW-736 — a GST rate per order type, in basis points (500 = 5%); null = each dish's own rate. Absent from an older API. */
    orderTypeRates?: { dine_in: number | null; takeaway: number | null; delivery: number | null };
    branchState: string;
    branchStateCode: string;
    branchGstin: string;
  };
  /** GRW-197 — report tabs granted per limited role; `{}` means none. */
  reportAccess: Record<string, string[]>;
  reminderRules: Array<{ ruleKey: string; offsetMin: number; template: string }>;
  workingHours: Array<{ weekday: number; startTime: string; endTime: string }>;
}

export type ActivityTopic =
  | 'appointment.confirmed'
  | 'appointment.cancelled'
  | 'appointment.rescheduled'
  | 'appointment.walk_in'
  | 'appointment.completed'
  | 'appointment.no_show'
  | 'billing.change_pending'
  | 'billing.invoice'
  | 'billing.payment'
  | 'billing.status'
  | 'billing.discount'
  | 'billing.autopay_halted'
  | 'conversation.handoff'
  // A stylist marked themselves in from their phone — verified, or waiting for a yes or no.
  | 'attendance.in'
  | 'attendance.out'
  | 'attendance.pending'
  | 'attendance.out_pending';

/** Jira GRW-562 — the billing half of a feed row, by topic; `change_pending` keeps GRW-301's shape. */
export type ActivityBilling =
  | { currency: string; currentMonthlyMinor: number; nextMonthlyMinor: number; effectiveFrom: string; openBranches: number }
  | { invoiceNumber: string; totalMinor: number; currency: string; periodStart: string; periodEnd: string }
  | { amountMinor: number; currency: string }
  | { status: string }
  | { discountAmountMinor: number; currency: string }
  | { mandateStatus: string };

export interface ActivityEvent {
  /** Jira GRW-562 — the row's creation time in epoch ms: monotonic across every source, which the read cursor needs. */
  id: string;
  topic: ActivityTopic;
  createdAt: string;
  /** Booking topics only — null for a billing row. */
  customerName: string | null;
  /** Jira GRW-477 — where the booking is; shown on "All branches". Null for billing rows. */
  branchName: string | null;
  startAt: string | null;
  serviceNames: string[] | null;
  /**
   * Jira GRW-562 — the booking behind the row, so tapping it opens that booking rather than the day it
   * falls on. The earliest leg, the one `startAt` reports, so the id and the time name the same visit.
   * Null for billing and handoff rows — and absent from an API older than this field, which is why the
   * dashboard falls back to the day (NotificationBell's `notifHref`) instead of refusing to link.
   */
  appointmentId?: string | null;
  billing: ActivityBilling | null;
  /** Jira GRW-562 — who at the salon did it (a stylist's name), for a dashboard action; null for WhatsApp and billing. */
  actorName: string | null;
  actorRole: 'owner' | 'manager' | 'staff' | 'receptionist' | null;
}

export interface ProviderDay {
  provider: { id: string; displayName: string };
  date: string;
  timezone: string;
  entries: Array<{
    startAt: string;
    endAt: string;
    kind: 'booking' | 'block';
    label: string;
    status: string | null;
  }>;
}

export interface AvailabilityResponse {
  /** The chain's first service, with the WHOLE chain's duration (GRW-199). */
  service: { id: string; name: string; durationMin: number };
  /** Every service in the chain, in running order. Absent on older callers. */
  services?: Array<{ id: string; name: string; durationMin: number }>;
  date: string;
  timezone: string;
  slotCount: number;
  sections: Array<{
    section: string;
    slots: Array<{ utc: string; local: string; assignedProviderId: string | null }>;
  }>;
}

export interface ChatOption {
  id: string;
  label: string;
  sublabel?: string;
}

export interface ChatState {
  conversationId: string;
  customerId: string;
  status: 'active' | 'awaiting_input' | 'handoff' | 'completed' | 'abandoned';
  stepKey: string | null;
  type: 'list' | 'buttons' | 'form' | 'end' | 'handoff';
  body: string;
  options: ChatOption[];
  nonce: string | null;
}

export interface Offer {
  id: string;
  /** Jira GRW-381 — the one branch this offer runs at. */
  locationId?: string;
  title: string;
  description: string | null;
  active: boolean;
  sortOrder: number | null;
  updatedAt: string;
  /** In display order — the combo builder's chosen order, not insertion order. */
  serviceIds: string[];
  /** Set when this offer is a priced combo (not just a discount announcement). */
  comboPriceMinor: string | null;
  /**
   * QA 10 Nov 2026 (GRW-671) — what its services cost one by one when its set of services was chosen (API 0175). A
   * share quotes the lower of this and today's prices as "was". Absent from an older API; null with no services.
   */
  partsWhenMadeMinor?: string | null;
  /** Rules step — all null means always visible. 0=Sun..6=Sat. */
  visibleWeekdays: number[] | null;
  visibleFrom: string | null;
  visibleUntil: string | null;
  bookingsCount: number;
  revenueMinor: string;
}

export interface OfferInput {
  /** Jira GRW-381 — the branch it runs at (create only); absent is the branch of its services, else the main one. */
  locationId?: string;
  /** Jira GRW-381 — also publish a copy at every other branch whose menu has its services (create only). */
  allBranches?: boolean;
  title: string;
  description?: string | null;
  active?: boolean;
  serviceIds?: string[];
  comboPriceMinor?: number | null;
  visibleWeekdays?: number[] | null;
  visibleFrom?: string | null;
  visibleUntil?: string | null;
  /**
   * QA 2026-11-06 — "yes, it costs more than its services, save it". The API answers 409
   * `package_above_its_services` to a package priced above its parts until the same save is sent with this.
   */
  confirmAboveServices?: boolean;
}

/** Jira GRW-381 — a created offer, and with "all branches", where its copies went and which branches were skipped. */
export interface CreatedOffer extends Offer {
  published?: Array<{ locationId: string; name: string; offerId: string }>;
  skipped?: Array<{ locationId: string; name: string; missing: string[] }>;
}

export interface Customer {
  id: string;
  name: string | null;
  /** GRW-199 — NULL for a client recorded at the desk who gave no number. */
  waPhone: string | null;
  /** Jira GRW-392 — the branch this client belongs to. Optional so an older API does not break the list. */
  locationId?: string;
  optIn: boolean;
  firstSeenAt: string | null;
  totalBookings: number;
  /** Owner, 29 Dec 2026 — absent for a login not sent the sales (a desk): left out by the API, never 0. */
  totalSpentMinor?: string;
  lastBookingAt: string | null;
  lastServiceName: string | null;
  /** The band this client is in, from the backend's own rule. Never re-derived here. */
  segment: 'active' | 'due' | 'at_risk' | 'inactive' | 'never';
}

export interface CustomerPage {
  rows: Customer[];
  total: number;
}

export interface CustomerSegmentCount {
  key: 'active' | 'due' | 'at_risk' | 'inactive';
  count: number;
  /**
   * Jira GRW-591 — optional, because it has never been sent. Nothing server-side computes a `pct` for a
   * band (`getSegmentCounts` returns key, count and the range), and nothing on any screen reads one; it
   * was typed as required and has been `undefined` at runtime since the day it was written. Reusing this
   * type for the diary report's bands is what turned it up — a required field no response carries is a
   * trap for the next reader, not a contract.
   */
  pct?: number;
  /**
   * QA 2026-10-26 — this band's boundaries in days, from the vertical's own thresholds.
   *
   * Numbers, not a finished string: the server does not know the reader's language, and a first draft that
   * sent "0–14 days" broke Hindi within the hour. Optional because a response cached before it existed has
   * none, and `segmentRangeWords` then falls back to the salon's 0–30 / 31–45 / 46–90 / 90+.
   */
  range?: { from: number; to: number | null };
}

export interface CustomerStats {
  total: number;
  newThisMonth: number;
  returning: number;
  repeatRatePct: number;
  /** Clients with no completed visit — in the total, in none of the bands. */
  neverVisited: number;
  segments: CustomerSegmentCount[];
  /**
   * Every reward point these clients hold now. ABSENT, not zero, for a business that runs no rewards — the
   * Clients page draws its card on the field being there (owner, 12 Nov 2026).
   */
  rewardPoints?: number;
}

/** `new` and `returning` are the Clients cards' own lists (owner, 13 Nov 2026): the API counts and lists them by one rule. */
export type CustomerStatusFilter = 'all' | 'active' | 'due' | 'at_risk' | 'inactive' | 'lapsed' | 'never' | 'new' | 'returning';
export type CustomerSort = 'recent' | 'spent' | 'visits' | 'name';
export type SortDirection = 'asc' | 'desc';

export type AppointmentStatus = 'confirmed' | 'completed' | 'cancelled' | 'no_show';

export interface SearchResult {
  // GRW-199 — a client may have no number; both shapes below carry that.
  // Jira GRW-393 — `branchName`: the same person can be a client of two branches.
  customers: Array<{ id: string; name: string | null; phone: string | null; visitCount: number; locationId: string; branchName: string }>;
  bookings: Array<{
    id: string;
    startAt: string;
    status: AppointmentStatus;
    locationId: string;
    branchName: string;
    customerName: string | null;
    customerPhone: string | null;
    /** The number to show where there is no name, as on `Appointment`. */
    customerNumber?: string;
    /** There is a customer, whose number this login is not sent, as on `Appointment`. */
    guestOnFile?: boolean;
    serviceName: string;
    providerName: string | null;
    createdVia: 'whatsapp' | 'dashboard';
    reminderSent: boolean;
    /** QA 2026-11-14 — booked for later, not a walk-in. Absent from an older API. */
    bookedAhead?: boolean;
  }>;
}

export interface HoldResponse {
  holdKey: string;
  expiresAt: string;
  providerId: string;
}

export interface ConfirmResponse {
  appointmentId: string;
  remindersScheduled: number;
}

export type PaymentMode = 'cash' | 'card' | 'upi' | 'other';

export interface CheckoutExtraServiceInput {
  serviceId: string;
  paidAmountMinor: number;
  /** Who actually performed it — defaults to the original appointment's provider if omitted. */
  schedulableId?: string;
  /** Jira GRW-314 — set on every service of a combo added at the till: saved as that combo's legs. */
  offerId?: string;
}

/** An existing sibling leg of a combo booking, completed alongside the primary one. */
export interface CheckoutGroupMemberInput {
  appointmentId: string;
  paidAmountMinor: number;
  schedulableId?: string;
}

/**
 * Jira GRW-648 — what a settled bill did to the client's reward balance.
 *
 * Absent when the business has rewards off, which is most of them. `balanceAfter` is null when nothing was
 * spent — the bill earned points without ever needing to read what they already had.
 */
export interface VisitRewards {
  redeemedPoints: number;
  discountMinor: number;
  earnedPoints: number;
  balanceAfter: number | null;
  /**
   * The next tranche of those points to die, and when — QA 2026-10-27 (loophole L4).
   *
   * The receipt told the customer "you now have 420 points" and never that points die at all. A number with
   * no date on it is a promise the business has not made. Null when nothing of theirs is due to die.
   */
  expiring: { points: number; atISO: string } | null;
  /** What one point takes off a bill, in paise — so the receipt can say what the balance is worth. */
  pointValueMinor?: number;
  /** What they could actually spend next time: the balance less whatever is still held. */
  spendableAfter?: number;
  /** The fewest points this business accepts in one go. Below it nothing can be spent at all. */
  minRedeemPoints?: number;
}

export interface CheckoutResponse {
  appointmentId: string;
  originalCancelled: boolean;
  bookingGroupId: string;
  extraAppointmentIds: string[];
  rewards?: VisitRewards;
}

/**
 * Jira GRW-63 · GRW-168 — how many minutes the caller's roster is rostered for.
 *
 * `minutes` is 0 when the range is wider than the API will compute (a client's
 * whole history, say) — `days` still reports the range that was asked for, so
 * the screen can tell "nobody works these days" apart from "too wide to say"
 * and show no percentage rather than a wrong one.
 */
export interface Capacity {
  minutes: number;
  days: number;
  schedulables: number;
}

/**
 * Jira GRW-63 · GRW-170 — one line of the attendance register.
 *
 * Every active person appears for every day in range, marked or not: `status`
 * is null when nobody recorded them, which is a different fact from `absent`.
 * `rostered` says whether they were meant to be in at all — an unmarked day
 * off is not an omission.
 */
export interface AttendanceRow {
  providerId: string;
  displayName: string;
  /**
   * Jira GRW-559 — their photo, or null for the lettered tile.
   *
   * OPTIONAL on purpose, unlike the staff screen's copy. These two shapes are read by
   * screens the desk uses all day, and the API may be a deploy behind the dashboard —
   * an absent field has to draw initials, not crash a till.
   */
  photoUrl?: string | null;
  title: string | null;
  onDate: string;
  status: 'present' | 'late' | 'half_day' | 'absent' | 'leave' | null;
  inAt: string | null;
  outAt: string | null;
  note: string | null;
  markedAt: string | null;
  markedByName: string | null;
  rostered: boolean;
  /** Their own shift start that day as "HH:mm", or null on a day off — what "came late" is measured against. */
  shiftStart: string | null;
  /*
   * Jira GRW-563 — phone check-in. All OPTIONAL for the same reason `photoUrl` is: the API may be a deploy behind.
   * `approval`: auto (verified, or from the register), pending (self-marked, the phone could not place her),
   * approved, rejected. `id` is the row's, for the Yes / No route.
   */
  id?: string | null;
  approval?: 'auto' | 'pending' | 'approved' | 'rejected' | null;
  source?: 'register' | 'self' | 'self_unverified' | null;
  inDistanceM?: number | null;
  inAccuracyM?: number | null;
  outDistanceM?: number | null;
  rejectReason?: 'not_at_branch' | 'wrong_time' | 'other' | null;
}

/** Jira GRW-563 — one mark waiting for the owner's Yes or No. */
export interface PendingAttendanceRow {
  id: string;
  providerId: string;
  displayName: string;
  photoUrl: string | null;
  locationId: string;
  onDate: string;
  inAt: string | null;
  outAt: string | null;
  inDistanceM: number | null;
  inAccuracyM: number | null;
  outDistanceM: number | null;
  markedAt: string;
}

export interface AttendanceRegister {
  date: string;
  to: string;
  timezone: string;
  today: string;
  /** Minutes past a person's own shift start before an arrival reads as "came late" (GRW-170). */
  lateGraceMin: number;
  /** Jira GRW-230 — staff whose branch has its own grace; anyone absent uses `lateGraceMin`. */
  lateGraceByProvider?: Record<string, number>;
  /**
   * Jira GRW-563 — a row this viewer writes will be measured against the branch's fence, so the register has
   * to send the phone's fix with it or the row lands in the owner's queue. True only for a branch's own desk
   * at a branch with the pin set and the switch on; an owner is never fenced. Absent from an older API, which
   * reads as false — the same rows, approved as they always were.
   */
  fenceApplies?: boolean;
  rows: AttendanceRow[];
}


/** GRW-198 — one chair as the receptionist sees it right now. */
export interface ChairNow {
  schedulableId: string;
  displayName: string;
  free: boolean;
  occupant: {
    appointmentId: string;
    customerName: string | null;
    serviceName: string;
    startedMinAgo: number;
    freesAt: string;
    /** Started, still confirmed, past the grace period — so "they never turned up" is sayable. */
    couldBeANoShow: boolean;
  } | null;
}

export interface ChairsNow {
  chairs: ChairNow[];
  /** Minutes after a booking starts before it may be called a no-show. */
  graceMin: number;
}

/** Jira GRW-216 — one stylist's own takings, when the owner has chosen to show them. */
export interface EarningsSlice {
  bookings: number;
  /** Minor units as a string: this is somebody's pay and must not round through a float. */
  revenueMinor: string;
}

export interface MyEarnings {
  today: EarningsSlice;
  thisMonth: EarningsSlice;
}


/** Jira GRW-246 — what closing a branch does to the bill (GRW-240's preview). Amounts include tax (Jira GRW-255). */
export type BranchClosePreview =
  | { subscription: false }
  | {
      subscription: true;
      currency: string;
      openBranchesBefore: number;
      openBranchesAfter: number;
      monthlyBeforeMinor: number;
      monthlyAfterMinor: number;
      differenceMinor: number;
      effectiveFrom: string;
      mandateReapprovalNeeded: boolean;
    };

/** Jira GRW-243 — Settings › Billing (owner only). Money in minor units, plan amounts — no GST on owner screens (2026-09-14). */
export interface OwnerBilling {
  subscription: null | {
    planName: string;
    status: string;
    currency: string;
    planPriceMinor: number;
    branches: Array<{ id: string; name: string; included: boolean; amountMinor: number }>;
    discount: null | { amountMinor: number; reason: string | null; endsAt: string | null };
    /** What this period costs — the plan price and branches less today's discount. The plan card's own total. */
    monthlyMinor?: number;
    nextBill: { date: string; amountMinor: number };
    /**
     * Jira GRW-241 — `autopay` outranks `online_link`: a live mandate is not asked to pay a link.
     * Jira GRW-413 — `autopay_halted`: AutoPay exists and has stopped collecting, so the screen
     * asks for a re-approval or a payment rather than saying the bill is collected on its own.
     */
    paidBy: 'autopay' | 'autopay_halted' | 'online_link' | 'offline';
    /** The standing permission, or null when there has never been one — which is not the same as `cancelled`. */
    autopay: null | {
      status: 'pending' | 'active' | 'paused' | 'cancelled' | 'failed';
      amountMinor: number | null;
      approvedAt: string | null;
      /** Present only while `pending`: the page where the owner finishes approving. */
      approvalUrl: string | null;
    };
    /** Jira GRW-242 — the next bill is not what AutoPay takes: `up` is asked (with a date), `down` only offered. */
    autopayRenewal: AutopayRenewal | null;
    pendingChange: null | { currency: string; currentMonthlyMinor: number; nextMonthlyMinor: number; effectiveFrom: string; openBranches: number };
  };
  invoices: Array<{ id: string; invoiceNumber: string; periodStart: string; periodEnd: string; amountMinor: number; paymentStatus: string; unpaid: boolean }>;
  due: null | {
    invoiceNumber: string;
    /** Still owed on the oldest unpaid bill, the one Pay now settles (Jira GRW-556 follow-up). */
    amountMinor: number;
    currency: string;
    periodStart: string;
    billsOwed: number;
    totalOwedMinor: number;
  };
  /** Who to ring when there is no Pay now button — paying is online, and this is what a business not switched on for it is given. */
  payHow?: { supportPhone?: string };
  /** The newest payment received in the last week, so the owner is told it arrived. Null when none. */
  lastPayment?: { amountMinor: number; currency: string; paidOn: string } | null;
  /** Jira GRW-407 — money received that no bill has taken yet; taken off the next one. */
  onAccountMinor?: number;
}

/** Jira GRW-241 — what starting UPI AutoPay hands back: a page to approve on, never a permission already given. */
export interface AutopayStart {
  approvalUrl: string;
  amountMinor: number;
  currency: string;
  /** True when this is the page from an earlier, unfinished attempt rather than a new mandate. */
  resumed: boolean;
  /** Jira GRW-242 — true when this approves a NEW amount for AutoPay that is already on. */
  renewal?: boolean;
}

/**
 * Jira GRW-242 — the next bill is not what AutoPay takes. Money in minor units.
 * `stage` is how close the billing date is: `early` (more than a week), `week`,
 * `soon` (3 days or fewer), `last` (the last day).
 */
export interface AutopayRenewal {
  direction: 'up' | 'down';
  fromAmountMinor: number;
  toAmountMinor: number;
  currency: string;
  dueDate: string;
  daysLeft: number;
  stage: 'early' | 'week' | 'soon' | 'last';
  /** The bill just raised was only part-paid by AutoPay, because the new amount was not approved in time. */
  missedLastBill: boolean;
  /** The page to finish approving on, once they have started; otherwise null. */
  approvalUrl: string | null;
}

/** Jira GRW-254 — the owner's bills: plan amounts only, no tax fields. */
export interface OwnerBillRow {
  id: string;
  invoiceNumber: string;
  periodStart: string;
  periodEnd: string;
  amountMinor: number;
  currency: string;
  paymentStatus: string;
  unpaid: boolean;
}
export interface OwnerBillPage {
  bills: OwnerBillRow[];
  page: number;
  pageSize: number;
  total: number;
}
export interface OwnerBill extends Omit<OwnerBillRow, never> {
  issuedAt: string;
  planCode: string;
  planName: string | null;
  planPriceMinor: number;
  extraBranches: number;
  branchAddonMinor: number;
  branchAmountMinor: number;
  discountAmountMinor: number;
  /** Jira GRW-407 — the payments put against this bill. */
  payments?: Array<{ amountMinor: number; refundedMinor: number; via: 'autopay' | 'pay_now' | 'recorded'; paidOn: string | null; fromAccount: boolean }>;
}

/** One correction the owner made to a finished booking — what a service was, and what it is now. */
export interface BookingCorrection {
  at: string;
  reason: string | null;
  /**
   * Jira GRW-648 — reward points this correction moved: negative where the bill turned out smaller than the
   * one the client earned on, positive where it was bigger. 0 for a correction that moved none, and for
   * every one made before corrections touched the ledger at all.
   */
  pointsMoved: number;
  changes: Array<{
    appointmentId: string;
    beforeService: string | null;
    afterService: string | null;
    beforeMinor: number | null;
    afterMinor: number;
  }>;
}

/**
 * Jira GRW-609 — a shop's Home, from one read. The money keys (`takingsMinor`) are ABSENT for the front desk: the API
 * omits them, the screen does not hide them.
 */
export interface ShopHome {
  /** Jira GRW-799 — bills these figures lack. */
  waitingOnTills?: import('./tills').WaitingOnTills;
  timezone: string;
  today: { orders: number; takingsMinor?: number; byPaymentMode?: PaymentModeSlice[]; fromAppsMinor?: number; cashDrawer?: { takenMinor: number; refundedMinor: number; inDrawerMinor: number }; refundedMinor?: number; refunds?: number };
  yesterday: { orders: number; takingsMinor?: number };
  /** Retail hardening 2026-11-28 — yesterday up to this time of day, what "vs. yesterday" compares with. Absent on an older API. */
  yesterdaySoFar?: { orders: number; takingsMinor?: number };
  /** Has the shop ever sold anything. False: Home invites the first order. */
  anyOrders: boolean;
  /** Jira GRW-614 — orders still to send (new or packed). Home's count of what is waiting, linking into the filtered list. */
  toSend: number;
  /** QA 13 Nov 2026, bug 2 — today's orders that came back, live (not the period picked). Absent from an older API. */
  cameBackToday?: number;
  /**
   * Jira GRW-785 (FR-04) — online orders are never refused, so expired units they had to take in the last 7 days are said here:
   * how many, on how many orders, and the latest order. Owner and manager only; absent when there were none.
   */
  expiredOnline?: { units: number; orders: number; latestSaleId: string };
  /**
   * Jira GRW-786 (FR-02) — dated batches going off soon and expired, summed (BR-02), with one row per branch that has any so each Home
   * row opens that branch's Stock list. Owner and manager only; absent when nothing is near, and on an older API.
   */
  expiry?: ExpiryShort & { branches: Array<ExpiryShort & { locationId: string; branch?: string }> };
  /** QA 13 Nov 2026, bug 4 — who came in today, counted by the API for every role. Absent from an older API. */
  customersToday?: number;
  running: {
    /** Has the shelf ever been counted. False: Home says so instead of listing zeros. */
    counted: boolean;
    /** Everything at or under its line — the "View all (n)" beside the few listed. */
    total: number;
    /** How many of `total` have none left. Absent from an API older than 13 Nov 2026. */
    out?: number;
    items: Array<{
      productId: string;
      name: string;
      /** "30" or "30 / White"; null for a product with no sizes. */
      size: string | null;
      left: number;
      /** Which branch's shelf — sent only on the "All branches" read of a shop with more than one branch. */
      branch?: string;
    }>;
    /**
     * QA 13 Nov 2026, bug 1 — the Stock screen's own counts (products, by `stockTone`), one row per branch with any.
     * `total`/`out` above count SIZES, so they are not what `/stock?filter=out|low` lists. Absent from an older API.
     */
    shelf?: Array<{ locationId: string; /** Sent only on the "All branches" read of a shop with more than one branch. */ branch?: string; out: number; low: number }>;
  };
}

/**
 * Jira GRW-614 — one row of the Orders list. Money (`amountMinor`) is ABSENT, not zero, for a front desk the owner has
 * not opened the sales tab to: the API omits the key, so this screen has nothing to hide.
 */
export interface OrderListRow {
  id: string;
  /** Jira GRW-720 · GRW-719 — how it was eaten and its table. Absent from an older API; null before order types. */
  orderType?: OrderType | null;
  tableName?: string | null;
  /** The short code the row shows and the search finds. */
  code: string;
  soldAt: string;
  channel: string;
  status: string;
  /** False for a state this build has never heard of: shown as the data spells it, never crashing the list. */
  known: boolean;
  externalRef: string | null;
  locationId: string;
  /** The client if it has one, else the buyer. */
  /** `phone` — owner, 2026-12-29: sent only for a client with no name, who is shown by the number. Absent from an older API. */
  who: { kind: 'client' | 'buyer'; name: string | null; phone?: string } | null;
  items: number;
  /** QA 2026-11-14, F14 — units rung up before anything came back; absent from an older API. */
  itemsSold?: number;
  amountMinor?: number;
  /** Jira GRW-625 — the marketplace has not yet accepted what the shop told it (sent, cancelled): a glance finds these. */
  marketplaceUnconfirmed?: boolean;
  /**
   * QA 4 Nov 2026 — still waiting for payment in the queue. A counter order's `status` is `done` from the moment it
   * is rung up (there is no parcel to pack or send), so the state alone said `Done` about money that had not come in.
   */
  paymentPending?: boolean;
  /** Owner, 9 Nov 2026 — the order's stored token (API 0174); absent from an older API. */
  tokenNo?: number | null;
  /** Owner, 2026-12-02 — the bill's own number ("SSH/2026-27/0042"), the issued customer document's; null when none. A shop's
   * customer brings this to a return, so a shop's screens name and find the bill by it. Absent from an older API. */
  billNo?: string | null;
  /** Jira GRW-716 — an order taken while the till was offline: its till's token ("A12"); `tokenNo` is then null. */
  offlineToken?: string | null;
  /** Jira GRW-802 (FR-8) — the token the till printed, when the bill was saved under another. Absent: it was not. */
  givenAs?: string;
  /** Jira GRW-716 BR-04 — sent more than a day after it was taken, or with a time that could not be believed. */
  sentLate?: boolean;
  /** Jira GRW-798 — why its time was not believed; null when it was. Absent from an older API. */
  timeDoubt?: 'ahead' | 'before_till' | null;
  /** QA 2026-11-14 — when it was handed over the counter; null while it waits. Absent from an older API. */
  handedOverAt?: string | null;
  /** Jira GRW-809 — the server keeps this order's handover. Absent from an older API. */
  handoverKept?: boolean;
}

export interface OrdersPage {
  rows: OrderListRow[];
  total: number;
  page: number;
  pageSize: number;
  /** Who the list was narrowed to, when it was — so the banner can name them on a page with no rows. */
  client?: { id: string; name: string | null };
}

/** Jira GRW-615 — one thing that happened to an order after it was placed. Says THAT, never what (no buyer value). */
export interface OrderHistoryEntry {
  /** Jira GRW-809 (FR-3) — dishes added, paid and handed over, each with its time. */
  kind: 'status_change' | 'client_attached' | 'buyer_erased' | 'exchange' | 'items_added' | 'paid' | 'handed_over';
  at: string;
  /** `items_added`: the dishes, as words. */
  items?: string;
  /** A cancel after its kitchen slip printed: when it printed, and what was said to "was it cooked". */
  slipAt?: string | null;
  cooked?: boolean | null;
  from: string | null;
  to: string | null;
  by: string | null;
}

/**
 * Jira GRW-615 — an order's own screen, from ONE read. Every price, payment and total is ABSENT (not zero) for a front
 * desk the owner has not opened the sales tab to: the API omits the keys, so this screen has nothing to hide.
 *
 * `moves` is what the screen may offer, computed by the API from the state machine and sent with the order — the screen
 * never decides what can follow what (BR-01), and an older `@growza-app/shared` cannot make it offer a move the API
 * would refuse.
 */
/**
 * Jira GRW-625 — what the shop told the marketplace about an order, and whether it was taken. `pending` is "not told yet" (waiting, or
 * trying again); `stuck` is "tried and could not, needs a person"; `refused` is the marketplace's own answer, with a reason from a closed set.
 */
export interface OrderMarketplaceMessage {
  kind: 'dispatch' | 'cancel';
  state: 'pending' | 'accepted' | 'refused';
  stuck: boolean;
  /** When it was accepted; null until then. */
  at: string | null;
  reason: 'order_cancelled' | 'order_unknown' | 'not_allowed' | 'other' | null;
}

export interface OrderDetail {
  id: string;
  locationId: string;
  /** Jira GRW-720 · GRW-719 — how it is eaten, its table, and whether THIS viewer may still switch it between Dine-in and Takeaway. Absent from an older API. */
  orderType?: OrderType | null;
  tableName?: string | null;
  typeChangeable?: boolean;
  /** QA 10 Nov 2026 — the token the guest holds (API 0174); absent from an older API, null for an order without one. */
  tokenNo?: number | null;
  /** Owner, 2026-12-02 — the bill's own number ("SSH/2026-27/0042"), the issued customer document's; null when none. A shop's
   * customer brings this to a return, so a shop's screens name and find the bill by it. Absent from an older API. */
  billNo?: string | null;
  /** Jira GRW-716 — an order taken while the till was offline: its till's token ("A12"); `tokenNo` is then null. */
  offlineToken?: string | null;
  /** Jira GRW-716 BR-04 — sent more than a day after it was taken, or with a time that could not be believed. */
  sentLate?: boolean;
  /** Jira GRW-798 — why its time was not believed; null when it was. Absent from an older API. */
  timeDoubt?: 'ahead' | 'before_till' | null;
  /** Jira GRW-641 — the branch the order is booked against, by name. */
  branchName: string | null;
  status: string;
  known: boolean;
  /** QA, 2026-12-29 — still to be paid, by the list's rule (`status` is `done` from the moment it is rung up). Absent from an older API. */
  paymentPending?: boolean;
  channel: string;
  externalRef: string | null;
  soldAt: string;
  buyer: { name: string | null; contact: string | null; address: string | null } | null;
  buyerRedactedAt: string | null;
  /** `anonymous` — Jira GRW-747: the branch's shared Walk-in row. Absent from an older API, read as a named client. */
  /** `phone` — owner, 2026-12-29: sent only where the client has no name, who is then shown by the number. */
  client: { id: string; name: string | null; anonymous?: boolean; phone?: string; /** As `Appointment.guestMayChange`. */ mayChange?: true } | null;
  lines: Array<{
    id: string;
    productId: string | null;
    variantId: string | null;
    name: string;
    qty: number;
    returnedQty: number;
    /** Jira GRW-617 — the line this one replaced in a size swap, or null. */
    swappedFromId: string | null;
    /** How many of this line's units were swapped for another size (counted in `returnedQty`, but nothing was refunded for them). */
    swappedQty: number;
    /** Can a swap start from this line? Decided by the server. */
    swappable: boolean;
    /** Jira GRW-721 — taken off an unpaid table bill, and why; charged nothing. Absent from an older API. */
    cancelReason?: string | null;
    /**
     * Jira GRW-808 (FR-3) — the line's kitchen slip when the till printed it with no internet (and when, and its number "A-K12"), when the
     * till said the kitchen did not get it (and who said so), or when it reached us too late to cook from the screen. Absent otherwise.
     */
    kitchenSlip?: { printedOfflineAt: string | null; tillSlip: string | null; notGotSaidBy: string | null; checkWithCounter: boolean };
    /** Jira GRW-723 — who put the line on the bill ("Ravi"). */
    addedBy?: string | null;
    /** Jira GRW-724 — `service_charge`: the bill's service charge line, never a dish to return or take off. */
    kind?: 'item' | 'service_charge' | 'tax';
    sku: string | null;
    barcode: string | null;
    /** The product was deleted since the sale: a return of this line puts nothing back on the shelf. Absent from an older API. */
    productGone?: boolean;
    /** Jira GRW-798 — of the units not returned yet, how many a return can put on the count. Absent from an older API: all of them. */
    goesBackQty?: number;
    /**
     * Jira GRW-784 — the batches this line took, in the order taken ("Batch B-221 × 6"), from the bill's own copy. Only for the
     * owner and a manager, and only on a line of a product with "Has an expiry date"; absent otherwise (and from an older API).
     */
    batches?: Array<{ batchNo: string | null; expiresOn: string | null; qty: number; back: number }>;
    priceMinor?: string;
    paidMinor?: string;
    returnedMinor?: string;
    /** Owner, 2026-12-29 — what the till drew the line at (its typed price), before the bill's discount. Absent when it did not say. */
    drawnMinor?: string;
  }>;
  /** Jira GRW-617 — may this viewer swap a size? Decided by the server with the function that would refuse the swap. */
  canSwap: boolean;
  /** QA 13 Nov 2026, bug 6 — whether THIS viewer may take a return (owner, or a role that changes Reports). Absent from an older API. */
  canReturn?: boolean;
  /** Owner, 2026-12-26 — whether THIS viewer may change the paid bill (owner or manager, own branch, within the window). Absent from an older API. */
  canEditBill?: boolean;
  /** Owner, 2026-12-26 — every change made to the bill after it was paid, oldest first. Money, so absent for a viewer who may not see it. */
  billEdits?: Array<{
    at: string;
    by: string | null;
    byRole: string | null;
    reason: string | null;
    beforeMinor: number;
    afterMinor: number;
    discountMinor: number | null;
    refundMode: string | null;
    paidByBefore: string | null;
    paidByAfter: string | null;
    /** The invoice already handed over that this discount is a credit against. */
    creditAgainstInvoice?: string | null;
  }>;
  /** Jira GRW-625 — what the marketplace was told about this order. Empty for a counter sale. */
  marketplace?: OrderMarketplaceMessage[];
  /** May this viewer ask for a message to be sent again? Decided by the server with the route's own role check. */
  canRetryMarketplace?: boolean;
  history: OrderHistoryEntry[];
  /** Jira GRW-635 — the returns recorded against the order, each with its reason; a parcel that came back undelivered is its own kind. */
  returns?: OrderReturn[];
  /** Jira GRW-637 — the refunds recorded against it (money: empty for a viewer who may not see money). */
  refunds?: OrderRefund[];
  moves: { primary: string | null; more: string[] };
  payments?: Array<{ mode: string; amountMinor: number }>;
  totalMinor?: number;
  refundedMinor?: number;
  /** The reward points that paid part of this counter order (net of any given back), with what they came to. Null when none did. */
  rewardPoints?: { points: number; discountMinor: string } | null;
  /** Review, 2026-12-29 — all the points it was paid with at the sale, whatever a return gave back since. Null when none; absent from an older API. */
  pointsRedeemed?: { points: number; discountMinor: string } | null;
  /** QA, 2026-12-29 — the coupon and the buy-get offers the order took, by name. Money: absent for a viewer not shown it, without any, and from an older API. */
  offers?: Array<{ kind: 'bogo' | 'coupon'; name: string; code: string | null; offMinor: number }>;
  /** Jira GRW-725 — why the owner gave the whole bill free. Money, so absent with it; null on every other bill. */
  discountReason?: string | null;
}

/** The answer to a move that was refused because the order is no longer where the screen thought. */
export interface OrderMoveRefusal {
  error: string;
  detail: string;
  status?: string;
  allowed?: string[];
}

/** Jira GRW-617 — what a size swap sends. The quote takes the same body and writes nothing. */
export interface ExchangeBody {
  lineId: string;
  toVariantId: string;
  qty?: number;
  /** How a non-zero difference was paid, or given back. */
  settlementMode?: 'cash' | 'card' | 'upi' | 'other';
  /** The difference the screen showed; the server refuses the swap, with the amount it is now, if that is no longer true. */
  expectedDifferenceMinor?: number;
  idempotencyKey?: string;
  acknowledgeIssuedDocument?: boolean;
  overrideReturnWindow?: boolean;
}

/** Jira GRW-617 — a swap, or the quote of one. `differenceMinor` is new less old: positive is taken, negative is given back. */
export interface ExchangeResult {
  exchangeId: string;
  fromLineId: string;
  toLineId: string;
  fromName: string;
  toName: string;
  qty: number;
  newUnitMinor: number;
  oldPaidMinor: number;
  differenceMinor: number;
  settlementMode: string | null;
  replayed: boolean;
}

/** Jira GRW-618 — a marketplace's own code, and the one size (or product with no sizes) it points at. */
export interface MarketplaceCode {
  id: string;
  channel: 'flipkart' | 'amazon';
  code: string;
  productId: string;
  variantId: string | null;
  /** "School Shirt (30 / White)" — what it points at, by the names the owner gave. */
  label: string;
  productName: string;
  size: string | null;
  /** The size was retired after the code was mapped: the listing points at something that is not on sale. */
  retired: boolean;
}

export interface MarketplaceCodesPage {
  rows: MarketplaceCode[];
  total: number;
  page: number;
  pageSize: number;
}

export interface SaveCodesBody {
  channel: 'flipkart' | 'amazon';
  productId?: string;
  rows: Array<{ code: string; size?: string; variantId?: string; productId?: string }>;
  /** True to repoint a code that is already mapped elsewhere instead of being refused. */
  replace?: boolean;
}

export interface SaveCodesResult {
  created: number;
  updated: number;
  unchanged: number;
  /** Jira GRW-620 — the orders that were waiting on these codes and became real orders. */
  released?: ReleaseResult;
}

/** Jira GRW-619 — what importing an order report did, in plain counts. */
export interface ImportSummary {
  importId: string;
  channel: 'flipkart' | 'amazon';
  /** Orders that became real orders. */
  created: number;
  /** Orders already in Growza from an earlier import: nothing changed for them. */
  alreadyThere: number;
  /** Orders waiting for a size: a line's code is not mapped yet. */
  held: number;
  /** Units the shelf did not have (the count was taken to zero). */
  shortUnits: number;
  lines: { created: number; alreadyThere: number; held: number };
  heldCodes: Array<{ code: string; lines: number; reason: 'unmapped' | 'retired' }>;
  /** Rows that could not be read, by their row in the file (the heading is row 1). */
  problems: Array<{ row: number; why: string }>;
  replayed: boolean;
}

/** Jira GRW-620 — one code holding marketplace orders back: what is waiting on it, and why. */
export interface HeldCode {
  channel: 'flipkart' | 'amazon';
  code: string;
  lines: number;
  orders: number;
  units: number;
  nameInReport: string | null;
  since: string;
  fileName: string | null;
  /** 'unmapped': no size yet. 'retired': mapped to a size no longer sold. 'ready': mapped to a size on sale — the release has just not run. */
  reason: 'unmapped' | 'retired' | 'ready';
  mappedTo: string | null;
}
export interface HeldPage {
  rows: HeldCode[];
  total: number;
  /** Orders waiting in all, for the headline. */
  orders: number;
  page: number;
  pageSize: number;
}
export interface ReleaseResult {
  orders: number;
  lines: number;
  shortUnits: number;
  stillHeld: number;
}
/** A size (or a product with no sizes) a code could be mapped to. */
export interface SizeToMap {
  productId: string;
  variantId: string | null;
  productName: string;
  size: string | null;
  label: string;
}

/** Jira GRW-641 — which branch a marketplace sells from. */
export interface ChannelBranch {
  channel: 'flipkart' | 'amazon';
  /** The branch it sells from now; null when the one chosen has been closed. */
  locationId: string | null;
  branchName: string | null;
  /** 'chosen' by the owner, or the 'default' main open branch. */
  source: 'chosen' | 'default';
  gone: boolean;
  /** More than one branch to choose between: a one-branch shop sees its branch and cannot change it. */
  changeable: boolean;
}
export interface ChannelBranches {
  channels: ChannelBranch[];
  branches: Array<{ id: string; name: string }>;
}
export interface SetChannelBranchResult {
  channel: 'flipkart' | 'amazon';
  locationId: string;
  branchName: string;
  previous: { locationId: string | null; branchName: string | null };
  /** Online orders from this channel not yet dispatched that stay at the old branch. */
  inFlightAtOld: number;
  changed: boolean;
}

/**
 * Jira GRW-621 — a marketplace's seller keys, as the screen may know them: which fields are SET and what the last Check said. Never a
 * value — the API cannot read them back, so neither can this.
 */
export interface ChannelConnection {
  channel: 'flipkart' | 'amazon';
  /** False until the server has an encryption key: then keys cannot be kept at all, and the form is not offered. */
  keysSetUp: boolean;
  saved: boolean;
  savedAt: string | null;
  fields: Array<{ key: string; label: string; secret: boolean; set: boolean }>;
  /** What the marketplace said at the last Check; null = never checked, or the keys were replaced since. */
  lastCheck: { at: string; ok: boolean; reason: 'rejected' | 'unreachable' | null } | null;
  lastUsedAt: string | null;
  /** Whether tapping Check would ask the marketplace anything. False until that marketplace's adapter exists. */
  canCheck: boolean;
  /** Jira GRW-641 — the shop it sells from. */
  branch: { locationId: string | null; name: string | null; source: 'chosen' | 'default'; gone: boolean };
  /** Jira GRW-624 — the buffer kept back, and how stock going out is doing. */
  stock: ChannelStock;
}
/** Jira GRW-624 — stock going out to a marketplace. Counts and times only: never a number per size. */
export interface ChannelStock {
  channel: 'flipkart' | 'amazon';
  /** How many to keep back from online orders. */
  buffer: number;
  lastPushedAt: string | null;
  /** Why the last run could not finish; null = it finished, or none ran. */
  lastRunReason: 'rate_limited' | 'unreachable' | 'refused' | 'keys_unreadable' | 'failed' | null;
  waiting: number;
  stuck: number;
}
/** Jira GRW-623 — one marketplace's orders coming in: when they last did, why not if they could not, what waits. */
export interface ChannelOrdersLine {
  channel: 'flipkart' | 'amazon';
  /** Anything is asked of the marketplace at all: false until its adapter exists, and the screen then says nothing. */
  canPull: boolean;
  /** The marketplace turned the keys down at the last Check: nothing is brought in until they are replaced. */
  keysRejected: boolean;
  lastBroughtInAt: string | null;
  lastRunReason: 'rate_limited' | 'unreachable' | 'refused' | 'keys_unreadable' | 'failed' | null;
  /** Orders the last run could not read or store. */
  lastMalformed: number;
  /** Orders waiting for a code to be matched to a size. */
  held: number;
  /** Orders brought in that the marketplace has not yet been told we have. */
  unacknowledged: number;
}
/** Jira GRW-626 — what is waiting for a marketplace, what failed, and what the owner can do about it. */
export interface ChannelQueueSummary {
  channel: 'flipkart' | 'amazon';
  sizes: { waiting: number; stuck: number };
  messages: { waiting: number; refused: number; stuck: number };
  ordersIn: { lastBroughtInAt: string | null; reason: string | null; unreadable: number };
  keysRejected: boolean;
  /** Sizes and messages waiting on their own backoff after a failure: what Try again can send now. */
  backingOff: number;
  /** Until when the marketplace has asked us to wait, if it has. */
  holdUntil: string | null;
  needsAttention: number;
}
export interface ChannelQueueItem {
  key: string;
  area: 'stock' | 'order';
  kind: 'dispatch' | 'cancel' | null;
  label: string;
  state: 'waiting' | 'stuck' | 'refused';
  /** A short code from a closed set, never the marketplace's own words; the screen puts it in plain language. */
  reason: string | null;
  since: string;
}
export interface ChannelQueuePage {
  summary: ChannelQueueSummary;
  items: ChannelQueueItem[];
  total: number;
  page: number;
  pageSize: number;
}
export interface SetStockBufferResult {
  channel: 'flipkart' | 'amazon';
  buffer: number;
  changed: boolean;
}
export type ChannelCheckResult = { result: 'working' | 'rejected' | 'unreachable' | 'unavailable'; detail: string };
export interface SaveChannelKeysResult {
  saved: true;
  replaced: boolean;
  connection: Omit<ChannelConnection, 'canCheck' | 'branch' | 'stock'>;
}

/** Jira GRW-631 — what is on the shelf, size by size, and what it is worth at cost. */
export interface StockReportSize {
  id: string;
  label: string;
  stock: number;
  costMinor: string | null;
  valueMinor: string | null;
}
export interface StockReportStyle {
  id: string;
  name: string;
  categoryId: string | null;
  branchId: string;
  branchName: string;
  units: number;
  valueMinor: string | null;
  sizesWithoutCost: number;
  sizes: StockReportSize[];
}
export interface StockReportTotals {
  styles: number;
  sizes: number;
  units: number;
  valueMinor: string;
  sizesWithoutCost: number;
  sizesWithCost: number;
  negativeSizes: number;
  /** Owner, 2026-12-27 — styles the "Missing cost" chip holds, over every style. Absent from an older API: the chip shows no number then. */
  stylesMissingCost?: number;
  /**
   * Owner, 2026-12-27 — styles holding a size on the shelf with no cost price: the products of the cost card's "11 sizes in 6
   * products". Not the chip's count, which also holds a style with no cost and nothing on the shelf. Absent from an older API.
   */
  stylesWithUncostedSizes?: number;
  /** Styles the "Zero / Below zero" chip holds, over every style. Absent from an older API. */
  stylesZeroOrBelow?: number;
}
export interface StockReportPage {
  styles: StockReportStyle[];
  totals: StockReportTotals;
  neverCounted: boolean;
  page: number;
  pageSize: number;
}
/** The screen's two chips, as the API's `filter`. */
export type StockReportFilter = 'missing_cost' | 'zero_or_neg';
export interface StockReportQuery {
  location?: string;
  categoryId?: string;
  q?: string;
  page?: number;
  pageSize?: number;
  /** Only the styles one chip holds, filtered by the API before its paging. */
  filter?: StockReportFilter;
  /** For the file only: the days of the "Thrown away" card, whose deleted pieces it then says too. */
  from?: string;
  to?: string;
}

/** Jira GRW-632 — what sells and what sits. */
export type SellersRange = 'last_7_days' | 'this_month' | 'last_month' | 'last_3_months' | 'this_year';

export interface SellersWindow {
  key: string;
  label: string;
  startISO: string;
  endExclusiveISO: string;
}
export interface BestSellerRow {
  id: string;
  productId: string;
  /** Which branch's shelf (Jira GRW-376: a product belongs to one). Absent from an older API. */
  locationId?: string;
  name: string;
  sizeLabel: string | null;
  units: number;
  valueMinor: string;
  lastYearUnits: number | null;
  lastYearValueMinor: string | null;
}
export interface BestSellersPage {
  window: SellersWindow;
  lastYear: { startISO: string; endExclusiveISO: string; hasData: boolean };
  rows: BestSellerRow[];
  totals: { sizes: number; units: number; valueMinor: string };
  page: number;
  pageSize: number;
}
export interface DeadStockRow {
  id: string;
  productId: string;
  /** Which branch's shelf (Jira GRW-376: a product belongs to one). Absent from an older API. */
  locationId?: string;
  name: string;
  sizeLabel: string | null;
  stock: number;
  lastSoldAt: string | null;
  valueMinor: string | null;
}
export interface DeadStockPage {
  window: SellersWindow;
  rows: DeadStockRow[];
  totals: { sizes: number; units: number; valueMinor: string; sizesWithoutCost: number };
  page: number;
  pageSize: number;
}
/**
 * Jira GRW-643 — `range` is `ReportRangeKey`, not `SellersRange`: the report routes have always taken the whole of
 * `RANGE_KEYS` (`src/modules/analytics/range.ts`), and `SellersRange` is only the subset the sellers SCREEN offers.
 * A Home period filter asking for "Today" or a named week is asking for keys the API already answers.
 */
export interface SellersQuery {
  range: ReportRangeKey;
  location?: string;
  categoryId?: string;
  page?: number;
  pageSize?: number;
  /** Only with `range: 'custom'` — inclusive ISO dates in the business's zone. */
  from?: string;
  to?: string;
}

/** Jira GRW-633 — what to order before the season. */
export interface ReorderRow {
  id: string;
  productId: string;
  name: string;
  sizeLabel: string | null;
  branchName: string;
  stock: number;
  soldLastYear: number | null;
  /** Owner, 2026-11-28 — sold in the last 30 days, and which the suggestion came from. Absent from an older API. */
  soldRecent?: number;
  basis?: 'last_year' | 'recent' | 'none';
  suggested: number | null;
  override: number | null;
  order: number | null;
  soldOutLastYear: boolean;
  /**
   * Jira GRW-778 — pieces already on this branch's open orders (drafts too); the suggestion is already lowered by it. The branch the row
   * is at, and who the product usually comes from (null = ask "Who do you buy this from?"). Absent from an older API.
   */
  onOrder?: number;
  locationId?: string;
  supplierId?: string | null;
  supplierName?: string | null;
  /**
   * Owner, 2026-12-29 — the product's "Warn me at" line, when this row is at or under it (null: the line is off or not reached).
   * Such a row is listed even with no sales history, and has no suggestion unless the history gives one. Absent from an older API.
   */
  lowAt?: number | null;
  /** The days this order has to cover: what the owner's number is kept against. */
  from: string;
  to: string;
  lastYearFrom: string;
  lastYearTo: string;
}
export interface ReorderPage {
  rows: ReorderRow[];
  /**
   * `low` (owner, 2026-12-29): how many products on the list are running low, as the Stock list and Home count it. `sized` (blind
   * QA, 2026-12-29): how many of the list's rows (`sizes`) are a size of a style; 0 in a shop without sizes. Both absent from an older API.
   */
  totals: { sizes: number; toOrder: number; withoutBasis: number; edited: number; fromRecent?: number; low?: number; sized?: number };
  page: number;
  pageSize: number;
}
export interface ReorderRule {
  categoryId: string;
  name: string;
  leadDays: number | null;
  coverDays: number | null;
  effectiveLeadDays: number;
  effectiveCoverDays: number;
}
export interface ReorderRules {
  defaults: { leadDays: number; coverDays: number };
  rules: ReorderRule[];
}
export interface ReorderQuery {
  location?: string;
  categoryId?: string;
  /** Only these rows of the list (2026-12-29); an older API gives the page as it is. */
  ids?: string[];
  page?: number;
  pageSize?: number;
}

/** Jira GRW-634 — where the money came from, by channel. */
export interface ChannelRow {
  channel: string;
  billedMinor: string;
  orders: number;
  averageMinor: number | null;
  returnedOrders: number;
  cancelledOrders: number;
  /** Jira GRW-637 — what was refunded on this channel's orders in these days, as recorded; NOT taken off the billed amount again. */
  refundedMinor?: string;
  refundedCount?: number;
  previous: { billedMinor: string; orders: number } | null;
  changePct: number | null;
}
/**
 * Jira GRW-658 — what Swiggy and Zomato should pay: the orders rung up at the till, less the commission each app takes.
 *
 * Money is minor units in strings (bigint-safe). `commissionBp` is the percentage NOW set (2200 is 22%), null when the owner has not set
 * one. `shouldPayMinor` is null unless every order in the range carries a commission: an order entered before one was set has none, and
 * `ordersWithoutCommission` counts those rather than treating them as 0%.
 */
export interface DeliveryAppTallyRow {
  app: 'swiggy' | 'zomato';
  commissionBp: number | null;
  orders: number;
  billedMinor: string;
  commissionMinor: string | null;
  shouldPayMinor: string | null;
  ordersWithoutCommission: number;
}
export interface DeliveryAppTally {
  window: { key: string; label: string; startISO: string; endExclusiveISO: string };
  apps: DeliveryAppTallyRow[];
  anyOrders: boolean;
  caveat: string;
}
export type DeliveryTallyRange = 'today' | 'this_week' | 'last_week' | 'this_month';

export interface ByChannelPage {
  window: { key: string; label: string; startISO: string; endExclusiveISO: string };
  /** `toSameTime` (retail hardening 2026-11-28) — the window is still running, so `changePct` is against the period before up to the same point. */
  previous: { startISO: string; endExclusiveISO: string; hasData: boolean; toSameTime?: boolean };
  channels: ChannelRow[];
  totals: { billedMinor: string; orders: number; returnedOrders: number; previousBilledMinor: string | null; previousSoFarMinor?: string | null; changePct: number | null };
  byPaymentMode?: PaymentModeSlice[];
  /** Jira GRW-799 (BR-2) — the cash of these days that came with bills after closing. */
  lateCashMinor?: number;
  trend: Array<{ label: string; startISO: string; endExclusiveISO: string; billedMinor: Record<string, string> }>;
  anyOrders: boolean;
  caveat: string;
  /** Jira GRW-720 — the same bills by how they were eaten; `counter` is an order from before order types. Absent from an older API. */
  byOrderType?: Array<{ type: 'dine_in' | 'takeaway' | 'delivery' | 'counter'; orders: number; billedMinor: string }>;
  /** Jira GRW-734 — dine-in by the area each dish was sent from; `area` null = no area (the service charge, older dishes). Absent from an older API. */
  byArea?: Array<{ area: string | null; billedMinor: string }>;
}

/**
 * Jira GRW-591 — the counter report: four questions, each with one number and one line to act on.
 *
 * Nothing here is a sentence. The API sends figures and keys — `dow`, `fromHour`, `sharePct` — and the
 * screen words them from `messages/*.json`, because an English string in a payload is a screen Hindi
 * cannot render (the lesson `reports-i18n.test.ts` exists to keep).
 */
export interface CounterDay {
  dateISO: string;
  /** 1 = Monday … 7 = Sunday. */
  dow: number;
  valueMinor: string;
}
export interface CounterItem {
  id: string;
  name: string;
  qty: number;
  valueMinor: string;
  sharePct: number;
}
export interface CounterMover {
  id: string;
  name: string;
  qty: number;
  previousQty: number;
  deltaQty: number;
}
export interface CounterChannelSlice {
  channel: string;
  bills: number;
  valueMinor: string;
  sharePct: number;
  averageBillMinor: number | null;
}
export interface CounterPaymentSlice {
  mode: 'upi' | 'cash' | 'card' | 'other' | 'not_recorded';
  valueMinor: string;
  /** Its part of the money that came in; null for a way below zero. */
  sharePct: number | null;
}
export interface CounterStrategy {
  byChannel: CounterChannelSlice[];
  byPaymentMode: CounterPaymentSlice[];
  basket: {
    totalUnits: number;
    avgItemsPerBill: number;
    singleItemBills: number;
    singleItemSharePct: number;
    topPair: { itemA: string; itemB: string; bills: number } | null;
  };
  customers: {
    billsWithCustomer: number;
    customerCapturePct: number;
    repeatBills: number;
    repeatSharePct: number;
  };
  bestDay: { dow: number; valueMinor: string } | null;
}
export interface CounterReportPage {
  window: { key: string; label: string; startISO: string; endExclusiveISO: string };
  previous: { startISO: string; endExclusiveISO: string; hasData: boolean };
  anySales: boolean;
  takings: {
    totalMinor: string;
    previousMinor: string | null;
    changePct: number | null;
    differenceMinor: string | null;
    bills: number;
    averageBillMinor: number | null;
    previousAverageBillMinor: number | null;
    byDay: CounterDay[];
    /**
     * Jira GRW-752 — `totalMinor` is Sales: dishes only, before GST, no service charge. This is what reached the drawer,
     * UPI or card for counter bills (GST and service charge included, refunds taken off). Absent from an API older than
     * the dashboard during a release.
     */
    moneyInMinor?: string;
    /** Dishes that left the kitchen and stayed gone. */
    dishesSold?: number;
  };
  earners: {
    rows: CounterItem[];
    distinct: number;
    leader: { name: string; sharePct: number } | null;
    slow: Array<{ id: string; name: string; qty: number }>;
    slowTotal: number;
    /** How many things are on the menu at all — see the screen for why naming five of fifty is noise. */
    menuTotal: number;
  };
  busy: {
    byHour: Array<{ hour: number; valueMinor: string }>;
    peak: { fromHour: number; toHour: number; valueMinor: string } | null;
    quietestDay: { dow: number; valueMinor: string } | null;
    /** Jira GRW-755 — some bill in the period was paid before payment times were kept: its hour is when it was rung up. Absent from an older API. */
    estimatedTimes?: boolean;
  };
  changed: { up: CounterMover[]; down: CounterMover[] };
  strategy?: CounterStrategy;
}

/** Jira GRW-635 — a return's reason, from the small set returns are grouped by. */
export type ReturnReason = 'size' | 'not_as_described' | 'faulty' | 'wrong_item' | 'changed_mind' | 'other';
export interface OrderReturn {
  at: string;
  kind: 'customer' | 'undelivered';
  reasonCode: string | null;
  reasonText: string | null;
  /** The words typed in the return's "Reason" box, with or without a reason picked. Absent from an older API. */
  note?: string | null;
  units: number;
  restocked: boolean;
  saleableDefaulted: boolean;
  /** Owner, 2026-11-14 (returns QA, loophole 2) — who took it back, and their role for when no name was set. Absent from an older API. */
  by?: string | null;
  byRole?: string | null;
}
export interface ReturnsReportPage {
  window: { key: string; label: string; startISO: string; endExclusiveISO: string };
  byReason: Array<{ reason: string; returns: number; units: number }>;
  customer: { returns: number; units: number };
  undelivered: { returns: number; units: number };
  /** Owner, 2026-11-14 — who gave money back in the window, the most money first. Absent from an older API. */
  byPerson?: Array<{ name: string | null; role: string | null; returns: number; refundMinor: string }>;
  /** Owner, 2026-11-28 — the money given back, how, and the returns themselves (newest first). Absent from an older API. */
  refundMinor?: string;
  byMode?: Array<{ mode: string; returns: number; refundMinor: string }>;
  recent?: Array<{
    id: string; returnedAt: string; saleId: string | null; code: string | null; soldAt: string | null; customerName: string | null;
    /** The number on the paper the customer was given; null when none was issued. Absent from an older API. */
    billNo?: string | null;
    /** Only where there is no name, for a login that may see it (owner, 2026-12-29). */
    customerPhone?: string;
    kind: string; refundMinor: string; refundMode: string | null; by: string | null; items: Array<{ name: string; qty: number; refundMinor: string }>;
    /** Why this one came back: the picked reason, its own text, and the words the desk typed. Absent from an older API. */
    reasonCode?: string | null; reasonText?: string | null; note?: string | null;
  }>;
  anyReturns: boolean;
}

/** Jira GRW-637 — what the marketplace (or the shop) refunded on an online order, as recorded. */
export interface OrderRefund {
  id: string;
  lineId: string;
  channel: string;
  refundedBy: 'marketplace' | 'shop';
  amountMinor: string;
  refundedAt: string;
  externalRef: string;
}
export interface RefundRow {
  id: string;
  saleId: string;
  orderRef: string | null;
  channel: string;
  lineName: string;
  amountMinor: string;
  refundedBy: 'marketplace' | 'shop';
  refundedAt: string;
  externalRef: string;
}
export interface RefundsReportPage {
  window: { key: string; label: string; startISO: string; endExclusiveISO: string };
  rows: RefundRow[];
  totals: { count: number; amountMinor: string; byChannel: Array<{ channel: string; count: number; amountMinor: string }> };
  page: number;
  pageSize: number;
}

/** Owner, 2026-11-14 — the window a money report was read over (`reports.money.ts` in the API). */
export interface MoneyWindow {
  key: string;
  label: string;
  startISO: string;
  endExclusiveISO: string;
}

/** `GET /api/v1/reports/profit` — takings less cost price and the delivery apps' cut, by item. */
export interface ProfitReportPage {
  window: MoneyWindow;
  anySales: boolean;
  totals: {
    salesMinor: number;
    costedSalesMinor: number;
    costMinor: number;
    commissionMinor: number;
    profitMinor: number;
    marginPct: number | null;
    uncostedSalesMinor: number;
    uncostedItems: number;
    /** Jira GRW-724 — service charge guests paid, apart from the food. Absent from an older API. */
    serviceChargeMinor?: number;
    /** Jira GRW-753 — what dishes cooked and then taken off the bill cost: food thrown away, already in the cost. Absent from an older API. */
    thrownAwayCostMinor?: number;
  };
  rows: Array<{
    id: string;
    name: string;
    qty: number;
    salesMinor: number;
    costMinor: number | null;
    commissionMinor: number;
    profitMinor: number | null;
    marginPct: number | null;
    partlyCosted: boolean;
  }>;
  moreRows: number;
}

/** `GET /api/v1/reports/discounts` — what the counter's bills were charged below their price, and what went out free. */
export interface DiscountReportPage {
  window: MoneyWindow;
  totals: { belowMinor: number; bills: number; freeBills: number; allBills: number; listMinor: number };
  byDay: Array<{ dateISO: string; belowMinor: number; bills: number }>;
  /** `reason` — Jira GRW-725: why the owner gave it free; null for a bill that was not, and one given before the rule. */
  bills: Array<{ id: string; soldAtISO: string; tokenNo: number | null; listMinor: number; chargedMinor: number; belowMinor: number; free: boolean; reason?: string | null }>;
  freeItems: Array<{ name: string; qty: number; listMinor: number }>;
  /** Jira GRW-721 — dishes taken off a bill after the kitchen had them: waste. Absent from an older API. */
  takenOff?: { totalMinor: number; qty: number; items: Array<{ name: string; qty: number; listMinor: number }> };
}

export type MoneyPaymentMode = 'cash' | 'upi' | 'card' | 'other' | 'not_recorded';

/** `GET /api/v1/reports/payments` — the counter's money in by way and by day, less refunds, and the orders still unpaid. */
export interface PaymentsReportPage {
  window: MoneyWindow;
  totals: { receivedMinor: number; refundedMinor: number; netMinor: number };
  modes: Array<{ mode: MoneyPaymentMode; receivedMinor: number; refundedMinor: number; netMinor: number }>;
  byDay: Array<{ dateISO: string; received: Partial<Record<MoneyPaymentMode, number>>; refundedMinor: number; netMinor: number; /** Jira GRW-799 (BR-2) — cash of bills that arrived after the day was over. */ lateCashMinor?: number }>;
  /** Jira GRW-723 — who took the money; a name null when nobody was recorded. Absent from an older API. */
  byPerson?: Array<{ name: string | null; receivedMinor: number; modes: Partial<Record<MoneyPaymentMode, number>> }>;
  /** Jira GRW-724 — of the money in, what was service charge. Absent from an older API. */
  serviceChargeMinor?: number;
  pending: { count: number; valueMinor: number; rows: Array<{ id: string; soldAtISO: string; tokenNo: number | null; valueMinor: number }> };
  /** Jira GRW-780 FR-05 — money OUT: paid to suppliers on the period's days, by how. Never part of the money in. Absent from an older API. */
  paidToSuppliers?: { totalMinor: number; modes: Array<{ mode: SupplierPayMode; amountMinor: number }>; byDay: Array<{ dateISO: string; amountMinor: number }> };
}

/** Jira GRW-713 — one KOT: what the kitchen was told, as it was told. `createdAt` is an ISO instant. */
export interface KitchenTicketDto {
  id: string;
  number: number;
  /** Jira GRW-720 — `pack`: a dine-in order turned into takeaway after the kitchen had it. */
  kind: 'new' | 'add' | 'cancel' | 'pack';
  createdAt: string;
  items: { name: string; qty: number }[];
  /**
   * Jira GRW-723 · GRW-730 — who sent it ("Ravi"), as named the day the slip was made, or the delivery app the order
   * came from ("Swiggy"): printed "By Ravi" under the slip number. Absent from an older API.
   */
  takenBy?: string | null;
  /**
   * Jira GRW-733 — the kitchen station this slip is for ("Tandoor", "Bar", or "Kitchen" for a dish whose category has
   * none), as named when the slip was made; printed under its heading. Null where the branch has set no stations: one
   * slip, exactly as before. `stationId` is null for the default Kitchen station. Absent from an older API.
   */
  station?: string | null;
  stationId?: string | null;
}

/** Jira GRW-733 — an order's slips: one per kitchen station it went to, or the one slip of a branch without stations. */
export type KitchenSlips = KitchenTicketDto | readonly KitchenTicketDto[];

/** Jira GRW-733 — a branch's kitchen stations, and which station each menu category's dishes go to (null: the default Kitchen). */
export interface KitchenStations {
  stations: Array<{ id: string; name: string }>;
  categories: Array<{ id: string; name: string; stationId: string | null }>;
}

/** Jira GRW-720 — how an order is eaten. Null: taken before order types existed (reports call it Counter). */
export type OrderType = 'dine_in' | 'takeaway' | 'delivery';

/** Jira GRW-713 — every KOT an order has had, for a reprint. `channel` is 'counter' or the delivery app. */
export interface OrderKitchenTickets {
  saleId: string;
  tokenNo: number | null;
  /** Jira GRW-716 — an order taken while the till was offline: its till's token ("A12"); `tokenNo` is then null. */
  offlineToken?: string | null;
  channel: string;
  /** Jira GRW-720 · GRW-719 — printed on the slip: "TAKEAWAY", "DINE-IN · T4". Absent from an older API. */
  orderType?: OrderType | null;
  tableName?: string | null;
  tickets: KitchenTicketDto[];
}

/** Jira GRW-713 — an issued document's figures, for the thermal roll. Every figure is the stored document's own. */
export interface DocumentTicket {
  id: string;
  docType: 'tax_invoice' | 'bill_of_supply' | 'receipt';
  number: string;
  issuedAt: string;
  status: 'issued' | 'cancelled';
  supplier: {
    legalName: string;
    tradeName: string | null;
    address: string | null;
    gstin: string | null;
    phone: string | null;
    fssai: string | null;
    footer: string | null;
    /** Owner, 2026-12-01 — the return and exchange line as the bill was issued with it; null when off or older. */
    returnLine?: ReturnLine | null;
    /** Jira GRW-728 — the logo the bill was first issued with, as a data URI; null with none. Absent from an older API. */
    logo?: string | null;
  };
  /** The name on the document; "Walk-in" for an unnamed guest, which the bill leaves off. */
  customerName: string;
  /** Owner, 2026-12-29 — sent only where the bill has a number and no name: it is printed on the Name line. Absent from an older API. */
  customerPhone?: string;
  /** Who issued it — printed as the bill's Cashier. Null when the member has no name. */
  cashierName: string | null;
  /** `amountMinor`: the line's own amount before the bill's discount — the lines add up to `subTotalMinor` exactly. */
  lines: { description: string; hsnOrSac?: string | null; qty: number; unitPriceMinor: number; amountMinor: number; discountMinor: number; totalMinor: number; rateBps: number | null }[];
  subTotalMinor: number;
  discountMinor: number;
  /** What tax was charged on. Equal to sub total less discount less tax when the menu's prices include tax. */
  taxableMinor: number;
  cgstMinor: number;
  sgstMinor: number;
  igstMinor: number;
  roundOffMinor: number;
  grandTotalMinor: number;
  /** "Rupees Four Hundred Sixty Two Only". Absent from an API a release behind. */
  amountInWords?: string;
  rewardPointsUsed: number;
  /** Review, 2026-12-29 — on a bill that used points, the counter's discount, not in `discountMinor`. Absent without points (it is in `discountMinor` then), on a tax invoice and from an older API. */
  billDiscountMinor?: number;
  /** QA, 2026-12-29 — what a total typed up added to the lines. Absent when nothing was, on a tax invoice and from an older API. */
  addedMinor?: number;
  /** Jira GRW-735 — each coupon and buy-get offer the bill took, on its own line. Absent from an older API. */
  offers?: Array<{ name: string; code: string | null; amountMinor: number }>;
  paymentModes: string[];
  /** What came in each way, from the bill's payment rows; empty when one way paid it all. */
  payments?: { mode: string; amountMinor: number }[];
  tokenNo: number | null;
  /** Jira GRW-716 — an order taken while the till was offline: its till's token ("A12"); `tokenNo` is then null. */
  offlineToken?: string | null;
  /** Jira GRW-802 (FR-8) — the token the till printed, when the bill was saved under another one. Absent: it was not. */
  givenAs?: string | null;
  channel: string | null;
  /** Jira GRW-720 · GRW-719 — printed on the bill beside the date. Absent from an older API. */
  orderType?: OrderType | null;
  tableName?: string | null;
  /** Jira GRW-729 — the bill has been paid: it prints "Paid" where the QR would be (only when `qrReady`). */
  paid?: boolean;
  /** Jira GRW-729 — this bill's branch has a QR to print (a UPI ID, or the uploaded picture). */
  qrReady?: boolean;
  /**
   * Jira GRW-729 — the QR for what is still due: a UPI link for the exact amount, or the uploaded picture (a data URI);
   * null when nothing is due or none is set up. Absent from an older API.
   */
  payQr?: { kind: 'upi'; uri: string; amountMinor: number } | { kind: 'image'; image: string; amountMinor: number } | null;
  /** QA of the overnight stack (item 7) — this paper no longer says what is owed (no QR is sent with it): print the bill again. */
  outOfDate?: boolean;
}

/** Jira GRW-712 — an add-on group (Extras, Spice) and its priced choices. */
export interface AddonOption {
  id: string;
  name: string;
  priceMinor: number;
}
export interface AddonGroup {
  id: string;
  name: string;
  pick: 'one' | 'many';
  required: boolean;
  minPicks: number;
  maxPicks: number;
  options: AddonOption[];
}
export interface AddonGroupInput {
  name: string;
  pick: 'one' | 'many';
  required: boolean;
  minPicks?: number;
  maxPicks?: number;
  options: Array<{ name: string; priceMinor: number }>;
}

/** Jira GRW-714 — one order on the kitchen screen. No money, no phone (BR-01). */
export interface KitchenCard {
  /** Jira GRW-809 (J2) — sent only for an order paid later: its guest's name, null when there is none. */
  guestName?: string | null;
  saleId: string;
  tokenNo: number | null;
  /** Jira GRW-716 — an order taken while the till was offline: its till's token ("A12"); `tokenNo` is then null. */
  offlineToken?: string | null;
  tableName: string | null;
  orderType: 'dine_in' | 'takeaway' | 'delivery' | null;
  channel: string;
  placedAt: string;
  late: boolean;
  /** Jira GRW-730 — who sent the order's rounds, each once, first sender first ("Ravi", "Amit"); a delivery app's order names the app. Absent from an older API. */
  takenBy?: string[];
  /** `size` (owner, 2026-11-17): the portion it was sold in, set in bold on the card; null with no sizes or on an older API. */
  /** Jira GRW-733 — `station`: the station the dish's slip went to, where the branch has stations (null otherwise, or on an older API). */
  /** Jira GRW-808 (review #3) — `onPaper`: the till printed its slip with no internet (`tillSlip`: its number there, "A-K12"). */
  dishes: Array<{
    id: string; name: string; qty: number; done: boolean; isNew: boolean; cancelled: boolean; size?: string | null; station?: string | null;
    onPaper?: boolean; tillSlip?: string | null;
    /** Jira GRW-808 — `station` is the default one: said in the screen's language. */
    defaultStation?: boolean;
  }>;
  /** Jira GRW-808 (FR-5) — reached us over an hour late, or on a later day, with no slip: the kitchen may have cooked it from paper. No chime. */
  checkWithCounter?: boolean;
  /** Jira GRW-808 (review #3) — every dish is on a slip the till printed: shown muted, no chime; Ready once it goes out. */
  onPaper?: boolean;
  /** Code review R3 — when this order's newest slip reached the server: a press on the card sends it as what it had seen. */
  at?: string;
}

/** Jira GRW-737 — kitchen stock. Every quantity is a whole number of THOUSANDTHS of the item's unit (0.25 kg arrives as 250). */
export type MaterialUnit = 'kg' | 'l' | 'pcs';
export interface StockMaterial {
  id: string;
  locationId: string;
  name: string;
  unit: MaterialUnit;
  category: string | null;
  lowStockAt: number;
  stock: number;
  /** Paise per whole unit; absent for a viewer who cannot see the money. */
  avgCost?: number | null;
  openedAt: string | null;
  usedIn: number;
  /** Develop QA 2026-11-21, L2 — taken-off dishes whose recipe names it. Absent on an older API. */
  usedInOff?: number;
  low: boolean;
  /** Stock has moved: the unit is locked (the server's answer, not a guess). */
  moved: boolean;
  /** Jira GRW-743 — someone stated its amount (a stock in, waste, count or correction): no opening count is asked for. */
  known: boolean;
}
export interface KitchenStockList {
  on: boolean;
  materials: StockMaterial[];
  noRecipe: Array<{ productId: string; name: string; sizes: string[] }>;
}
export interface RecipeLineDto {
  materialId: string;
  name: string;
  unit: MaterialUnit;
  qty: number;
  archived: boolean;
  /** Absent for a viewer who cannot see the money. */
  costMinor?: number | null;
}
export interface DishRecipe {
  productId: string;
  name: string;
  locationId: string;
  priceMinor: number;
  sizes: Array<{ variantId: string | null; label: string | null; priceMinor: number; lines: RecipeLineDto[]; needsFixing: boolean }>;
}

/** Jira GRW-776 — one line of a shop's delivery: a product (and its size) that came in, how many, and the price a piece before GST. */
export interface DeliveryLine {
  id: string;
  productId: string;
  variantId: string | null;
  name: string;
  /** "30 / White"; null for a product with no sizes. */
  sizeLabel: string | null;
  qty: number;
  /** Paise a piece, before GST. Absent for a viewer who may not see what things cost. */
  priceMinor?: number | null;
  totalMinor?: number | null;
  /**
   * Owner, 2026-12-27 — what ONE piece really cost: its price plus its share of the bill's GST (when counted) and transport.
   * Equal to `priceMinor` on a delivery saved before landed cost; absent from an older API and for a viewer without cost.
   */
  unitCostMinor?: number | null;
  /** The count on the shelf now (the size's, or the product's). */
  stock: number;
  /**
   * Jira GRW-777 — the cost just before this line came in, and the average just after ("₹400 → ₹430"). Null before = no cost then;
   * both null on a line saved before the API's migration 0226. Absent for a viewer who may not see what things cost.
   */
  costBeforeMinor?: number | null;
  costAfterMinor?: number | null;
  /** Jira GRW-781 — pieces of this line sent back to the supplier; up to `qty − sentBack` may still go back. Absent from an older API. */
  sentBack?: number;
  /** Jira GRW-783 — the dates on the packs this line brought (YYYY-MM-DD). Null = none said; absent from an older API. */
  batches?: ReceivedDate[] | null;
}

/** Jira GRW-783 — one date of stock that came in: how many, the date on the pack, the batch number (or none). */
export interface ReceivedDate {
  qty: number;
  expiresOn: string;
  batchNo?: string | null;
}

/** Jira GRW-776 — a delivery in the list: who from, the bill, the day, and what it came to. Money is absent for a viewer who may not see it. */
export interface DeliverySummary {
  id: string;
  locationId: string;
  supplierId: string | null;
  supplierName: string | null;
  boughtOn: string;
  billNo: string | null;
  gstMinor?: number | null;
  /** Owner, 2026-12-27 — transport and other charges (null = none); absent from an older API and for a viewer without cost. */
  transportMinor?: number | null;
  /** True = on the supplier's bill (in `totalMinor`, owed to them); false = paid to someone else. Absent from an older API. */
  transportOnBill?: boolean;
  /** The cost rule it was saved under: its GST in each piece's cost, or only owed. Absent from an older API. */
  gstInCost?: boolean;
  /** The lines before GST. */
  goodsMinor?: number;
  /** The bill: the lines, its GST and the transport the supplier charged on it. */
  totalMinor?: number;
  lineCount: number;
  units: number;
  hasPhoto: boolean;
  createdAt: string;
  createdBy: string | null;
  /** Jira GRW-779 — the order it was received against ("From Order 3"); absent from an older API. */
  orderId?: string | null;
  orderNumber?: number | null;
  /** Jira GRW-780 — when the bill is due; null with no supplier (the market). Absent from an older API. */
  dueOn?: string | null;
  /** Jira GRW-781 — what send-backs took off this bill (pieces at its price, plus their GST). Absent for a viewer sent no money. */
  sentBackMinor?: number;
}

/** Jira GRW-781 — why goods went back to the supplier. */
export type SendBackReason = 'damaged' | 'wrong_item' | 'expired' | 'other';

/** Jira GRW-781 FR-05 — one send-back from a delivery: what went back, when, why, by whom, and what it took off the bill. */
export interface SendBack {
  id: string;
  reason: SendBackReason;
  note: string | null;
  createdAt: string;
  createdBy: string | null;
  /** Sent back today: the owner may undo it (BR-04). */
  today: boolean;
  creditMinor?: number;
  lines: Array<{ lineId: string; productId: string; variantId: string | null; name: string; sizeLabel: string | null; qty: number }>;
}

/** Jira GRW-776 — a delivery opened: its lines and its bill's photo. */
export interface DeliveryDetail extends DeliverySummary {
  photoUrl: string | null;
  /** Jira GRW-780 — paid with this delivery ("Paid now?"). Absent for a viewer sent no money, and from an older API. */
  paidWithMinor?: number;
  lines: DeliveryLine[];
  /** Jira GRW-781 FR-05 — its send-backs, newest first (at most 50; `sendBackCount` says how many). Absent from an older API. */
  sendBacks?: SendBack[];
  sendBackCount?: number;
}

/** Jira GRW-777 — one of a product's last deliveries, as its sheet's cost line shows it. */
export interface CostHistoryLine {
  deliveryId: string;
  boughtOn: string;
  supplierName: string | null;
  sizeLabel: string | null;
  qty: number;
  priceMinor: number | null;
  costBeforeMinor: number | null;
  costAfterMinor: number | null;
}

/**
 * Jira GRW-777 — "Cost ₹430 — average of what you paid": the product's cost, whether it is still what the last delivery left
 * (`averaged`; false = none yet or typed by hand since), and its last three deliveries, newest first. A product with sizes
 * (`sized`) keeps an average per size, so its own cost is not the headline.
 */
export interface CostHistory {
  productId: string;
  sized: boolean;
  costMinor: number | null;
  averaged: boolean;
  lines: CostHistoryLine[];
}

/** Jira GRW-778 — an order to a supplier: draft → sent → (GRW-779: part → done) · cancelled. */
export type SupplierOrderState = 'draft' | 'sent' | 'part' | 'done' | 'cancelled';
export interface SupplierOrderSummary {
  id: string;
  locationId: string;
  branchName: string;
  /** "Order 3", per branch. */
  number: number;
  state: SupplierOrderState;
  supplierId: string;
  supplierName: string;
  /** Ten digits, or null: Copy text and Print instead of Send. */
  supplierPhone: string | null;
  lineCount: number;
  units: number;
  createdAt: string;
  createdBy: string | null;
  sentAt: string | null;
  changedAt: string;
  /** Sent, then changed: "Send again so the supplier sees the change". */
  changedSinceSent: boolean;
  /** Jira GRW-779 — pieces still to come: each line's ordered less what came of it, never below 0. "Part came — 8 still to come". */
  stillToCome: number;
}
export interface SupplierOrderLine {
  id: string;
  productId: string | null;
  variantId: string | null;
  name: string;
  sizeLabel: string | null;
  qty: number;
  /** The price expected a piece; absent for a viewer who may not see the cost. Never in the supplier's message. */
  priceMinor?: number | null;
  /** False: off sale or the size no longer sold — "No longer sold", can be taken off. */
  stillSold: boolean;
  /** Jira GRW-779 — pieces of it that came on the order's deliveries (more than `qty` = extra, "+2"). Absent from an older API. */
  came?: number;
}
/** Jira GRW-779 — what came on an order that was never asked for: "Not on the order". */
export interface SupplierOrderExtra {
  productId: string;
  variantId: string | null;
  name: string;
  sizeLabel: string | null;
  came: number;
}
/** Jira GRW-779 — a delivery made from the order. */
export interface SupplierOrderDelivery {
  id: string;
  boughtOn: string;
  billNo: string | null;
  units: number;
}
export interface SupplierOrderDetail extends SupplierOrderSummary {
  note: string | null;
  supplierArchived: boolean;
  cancelledAt: string | null;
  hasDelivery: boolean;
  lines: SupplierOrderLine[];
  /** Jira GRW-779 — absent from an older API. */
  extras?: SupplierOrderExtra[];
  deliveries?: SupplierOrderDelivery[];
  /** "Close — the rest won't come": when. Null = not closed by hand. */
  closedAt?: string | null;
  /** Opened again once already (BR-01): it cannot be opened again. */
  reopenedAt?: string | null;
  /** How many times what came changed: a delivery sends the count it saw (`orderSeen`). */
  receipts?: number;
}
export interface SupplierOrderPage {
  orders: SupplierOrderSummary[];
  total: number;
  page: number;
}
/** Jira GRW-778 — what an edit sends. A kept line carries its `id`; a line left off is taken off. */
export interface SupplierOrderEdit {
  note: string | null;
  lines: Array<{ id?: string; productId: string; variantId: string | null; qty: number; priceMinor?: number | null }>;
  idempotencyKey?: string;
}

/** Jira GRW-776 — one page of a branch's deliveries, newest first. */
export interface DeliveryPage {
  deliveries: DeliverySummary[];
  total: number;
  page: number;
}

/** Jira GRW-776 — what a save sends. A line kept from before carries its `id`; a line left off is taken off. */
export interface DeliveryInput {
  locationId?: string;
  supplierId: string | null;
  boughtOn: string;
  billNo: string | null;
  gstMinor: number | null;
  /** Owner, 2026-12-27 — landed cost: transport and other charges on the delivery (null = none). Absent on a correction = kept. */
  transportMinor?: number | null;
  /** True = the supplier charged the transport on this bill (owed to them); false = paid to someone else. */
  transportOnBill?: boolean;
  /** True = the bill's GST is part of each piece's cost (the shop does not claim it back). */
  gstInCost?: boolean;
  /** `batches` — Jira GRW-783: the dates on the packs of a product kept by date, adding up to `qty`. */
  lines: Array<{ id?: string; productId: string; variantId: string | null; qty: number; priceMinor: number; batches?: ReceivedDate[] }>;
  /** "Save anyway" after the same bill was warned about. */
  anyway?: boolean;
  /** One per opened form: a double tap, or a resend, saves once. */
  idempotencyKey?: string;
  /** Jira GRW-779 — received against this order (a new delivery only). Lines at 0 = "didn't come". */
  orderId?: string;
  /** Jira GRW-779 — the order's `receipts` the lines were filled from: another phone received it since = 409 `order_moved` + `order`. */
  orderSeen?: number;
  /** Jira GRW-780 — when the bill is due (null = the supplier's "pays in N days" after the date). */
  dueOn?: string | null;
  /** Jira GRW-780 — "Paid now?" on a new delivery from a supplier; `paidMinor` with Part paid. */
  paid?: 'full' | 'part' | 'none';
  paidMinor?: number;
  payMode?: SupplierPayMode;
  /** QA round 3 (#3) — cash paid now came out of the till's cash (the drawer counts it). Cash only; absent = the API's default. */
  payFromTill?: boolean;
}

/** Jira GRW-780 — how a supplier was paid. */
export type SupplierPayMode = 'cash' | 'upi' | 'bank' | 'cheque';

/** Jira GRW-780 — one of a supplier's bills on its page: Paid · Part paid · Due, and overdue after its due date. */
export interface SupplierBill {
  id: string;
  boughtOn: string;
  dueOn: string;
  billNo: string | null;
  /** The bill less what was sent back (Jira GRW-781). */
  totalMinor: number;
  /** Jira GRW-781 — what went back to the supplier from this bill. Absent from an older API. */
  sentBackMinor?: number;
  owedMinor: number;
  state: 'paid' | 'part' | 'due';
  overdue: boolean;
  orderNumber: number | null;
}

/** Jira GRW-780 — a payment out to a supplier. `today`: recorded today, so the owner may undo it with no reason. */
export interface SupplierPaymentRow {
  id: string;
  amountMinor: number;
  mode: SupplierPayMode;
  paidOn: string;
  note: string | null;
  createdAt: string;
  createdBy: string | null;
  purchaseId: string | null;
  purchaseBillNo: string | null;
  today: boolean;
  /** QA fix pass 2 — cash that left the till (counted in the day's cash drawer); false = paid from elsewhere. Absent on old APIs. */
  fromTill?: boolean;
}

/** Jira GRW-780 — a supplier's page: You owe (or credit, below 0), its bills and its payments, a page of each. */
export interface SupplierAccount {
  supplier: { id: string; locationId: string; name: string; phone: string | null; archived: boolean; paysInDays: number | null };
  balanceMinor: number;
  overdueMinor: number;
  bills: SupplierBill[];
  billCount: number;
  payments: SupplierPaymentRow[];
  paymentCount: number;
}

/** Jira GRW-780 — To pay: suppliers owed anything, most owed first. */
export interface ToPayPage {
  suppliers: Array<{ supplierId: string; name: string; phone: string | null; locationId: string; archived: boolean; owedMinor: number; overdueMinor: number; nextDueOn: string | null; openBills: number }>;
  total: number;
  owedMinor: number;
  overdueMinor: number;
  page: number;
}

/** Jira GRW-780 FR-02 — a bill a payment reached, and what it still owes after. */
export interface ClearedBill {
  id: string;
  billNo: string | null;
  boughtOn: string;
  appliedMinor: number;
  owedMinor: number;
}

/** Jira GRW-775 — one page of a branch's suppliers, searched on the server. */
export interface SupplierPage {
  suppliers: StockSupplier[];
  total: number;
  page: number;
}

/** Jira GRW-738 — who a branch buys from, and the pack an item last came in from them. */
export interface StockSupplier {
  id: string;
  locationId: string;
  name: string;
  phone: string | null;
  gstin: string | null;
  notes: string | null;
  archived: boolean;
  lastUsedAt: string | null;
  /** Jira GRW-780 — "Pays in N days"; null = on delivery. Absent from an older API. */
  paysInDays?: number | null;
}
export interface RememberedPack {
  supplierId: string | null;
  materialId: string;
  /** Thousandths of the item's unit in one pack. */
  packSize: number;
  packLabel: string | null;
}
/** Jira GRW-738 — a stock in. Money is paise before GST; quantities are thousandths. Money fields are absent for a viewer who cannot see it. */
export interface PurchaseLineDto {
  id: string;
  materialId: string;
  name: string;
  unit: MaterialUnit;
  packSize: number;
  packLabel: string | null;
  packs: number;
  qty: number;
  priceMinor?: number | null;
  unitCost?: number | null;
  totalMinor?: number | null;
}
export interface PurchaseSummary {
  id: string;
  locationId: string;
  supplierId: string | null;
  supplierName: string | null;
  boughtOn: string;
  billNo: string | null;
  gstMinor?: number | null;
  totalMinor?: number;
  lineCount: number;
  noPrice: boolean;
  createdAt: string;
  createdBy: string | null;
}
export interface PurchaseDetail extends PurchaseSummary {
  photoUrl: string | null;
  lines: PurchaseLineDto[];
}
export interface PurchaseLineInput {
  id?: string;
  materialId: string;
  packSize?: number;
  packLabel?: string | null;
  packs: number;
  priceMinor: number | null;
}
export interface PurchaseInput {
  locationId?: string;
  supplierId: string | null;
  boughtOn: string;
  billNo: string | null;
  gstMinor: number | null;
  lines: PurchaseLineInput[];
  anyway?: boolean;
}
export type WasteReason = 'spoiled' | 'dropped' | 'expired' | 'other';
/** Jira GRW-738 — one line of a raw material's history, newest first. `unitCost` is absent for a viewer who cannot see the money. */
export interface MaterialMovement {
  kind: 'opening' | 'used' | 'returned' | 'received' | 'wasted' | 'counted' | 'corrected';
  qty: number;
  stockAfter: number;
  unitCost?: number | null;
  note: string | null;
  reason: WasteReason | null;
  visitKey: string | null;
  dish: string | null;
  by: string | null;
  purchaseId: string | null;
  supplier: string | null;
  billNo: string | null;
  createdAt: string;
}
/** Jira GRW-738 — an open count: what each item says, what was typed, and what Finish would set (BR-06 adds what moved since). */
export interface StockCountLine {
  materialId: string;
  name: string;
  unit: MaterialUnit;
  stock: number;
  counted: number | null;
  countedAt: string | null;
  since: number;
  after: number | null;
  difference: number | null;
  differenceMinor?: number | null;
}
export interface StockCount {
  id: string;
  locationId: string;
  startedAt: string;
  startedBy: string | null;
  lines: StockCountLine[];
  skipped: string[];
}
export interface FinishedCount {
  id: string;
  locationId: string;
  changed: Array<{ materialId: string; name: string; unit: MaterialUnit; before: number; after: number; difference: number }>;
  unchanged: number;
  skipped: string[];
}

/** Jira GRW-737 — one row of a raw-material file, as read (amounts in thousandths; `amount` null = not counted yet). */
export interface MaterialImportRow {
  name: string;
  unit: MaterialUnit;
  category: string | null;
  lowStockAt: number;
  amount: number | null;
}
export interface MaterialImportReview {
  rows: Array<MaterialImportRow & { status: 'new' | 'exists' }>;
  skipped: Array<{ row: number; name: string | null; reason: 'no_name' | 'bad_unit' | 'bad_number' | 'name_too_long' | 'twice_in_file' }>;
  adding: number;
  already: number;
}

/**
 * Jira GRW-739 — kitchen stock, part 3. Quantities are thousandths of the item's unit; money is paise. Every price field is ABSENT (not
 * null) for a viewer who cannot see the money (the cook, the counter).
 */
export interface BuyItem {
  materialId: string;
  name: string;
  unit: MaterialUnit;
  category: string | null;
  stock: number;
  lowStockAt: number;
  /** The starting figure on the shared list: twice the low level or three days of use, rounded to what can be ordered (QA 2026-11-19). */
  suggestQty: number;
  /** What it used a day this past week. Absent from an older API. */
  usedPerDay?: number;
  supplierId: string | null;
  supplierName: string | null;
  supplierPhone: string | null;
  /** The pack it last came in (null = loose). */
  packSize: number | null;
  packLabel: string | null;
  lastPriceMinor?: number | null;
  lastPricePackSize?: number | null;
  lastBoughtOn?: string | null;
}
/** `GET /api/v1/stock/reorder` */
export interface BuyList {
  business: string;
  branch: string | null;
  date: string;
  items: BuyItem[];
}
/** `GET /api/v1/stock/materials/:id/prices` — the last five priced stock ins, newest first. */
export interface PriceTrend {
  unit: MaterialUnit;
  points: Array<{ boughtOn: string; supplierName: string | null; billNo: string | null; priceMinor: number; packSize: number; packLabel: string | null; unitCost: number }>;
}
/** `GET /api/v1/products/:id/cost` — per size, at today's average cost. */
export interface DishCost {
  productId: string;
  name: string;
  sizes: Array<{ variantId: string | null; label: string | null; priceMinor: number; netPriceMinor: number; costMinor: number | null; foodCostPct: number | null; noRecipe: boolean }>;
}
/**
 * Jira GRW-741 — `GET /api/v1/stock/recipes`: Inventory › Recipes, every dish at a branch with no-recipe dishes first. The cost, the price
 * before GST and the % are present only for a viewer who may see the money; the counter is sent the price and `noRecipe` alone.
 */
export interface RecipeCostDish {
  productId: string;
  name: string;
  category: string | null;
  noRecipe: boolean;
  sizes: Array<{ variantId: string | null; label: string | null; priceMinor: number; netPriceMinor?: number; costMinor?: number | null; foodCostPct?: number | null; noRecipe: boolean }>;
}
/** `GET /api/v1/reports/food-cost` */
export interface FoodCostReportPage {
  window: MoneyWindow;
  tracking: boolean;
  anySales: boolean;
  totals: {
    salesMinor: number;
    costedSalesMinor: number;
    foodMinor: number;
    foodCostPct: number | null;
    /** QA 2026-11-19 — the share of all sales the % is worked out over. Absent from an older API. */
    coveredPct?: number | null;
    givenFreeMinor: number;
    freeBills: number;
    wastedMinor: number;
    lostMinor: number;
    foundMinor: number;
  };
  /** `noPriceSalesMinor` and `noRecipeSalesMinor`: what of `salesMinor` is not counted, by why (absent from an older API). */
  days: Array<{ dateISO: string; salesMinor: number; costedSalesMinor: number; noPriceSalesMinor?: number; noRecipeSalesMinor?: number; stockOffSalesMinor?: number; foodMinor: number; foodCostPct: number | null; givenFreeMinor: number }>;
  costliest: Array<{ name: string; qty: number; salesMinor: number; foodMinor: number; foodCostPct: number }>;
  /** `stillMissing` (Jira GRW-743) — of `names`, the dishes that have no recipe now either. Absent from an older API. */
  noRecipe: { dishes: number; salesMinor: number; pctOfSales: number | null; names: string[]; stillMissing?: string[] };
  /** `items` (QA 2026-11-19) — the items that still have no price, to open and give one. Absent from an older API. */
  /** `fixableDishes` come back in when `items` are priced; `stuckDishes` were sold before `soldUnpriced` had a price, and never will. */
  noPrice: {
    dishes: number; salesMinor: number; names: string[]; items?: Array<{ materialId: string; name: string }>; left?: Array<{ name: string; qty: number; salesMinor: number; fixable?: boolean; stuck?: boolean; archived?: boolean; parts?: Record<'fixable' | 'stuck' | 'archived', { qty: number; salesMinor: number }> }>;
    fixableDishes?: number; stuckDishes?: number; soldUnpriced?: Array<{ materialId: string; name: string }>;
    archivedDishes?: number; archivedUnpriced?: Array<{ materialId: string; name: string }>;
  };
}
export type LossKind = 'wasted' | 'lost' | 'found';
/** `GET /api/v1/reports/stock-loss` */
export interface StockLossReportPage {
  window: MoneyWindow;
  /** Jira GRW-741 — what was used of each item, net of what came back before cooking, at the cost it was used at. Absent from an older API. */
  used?: Array<{ materialId: string; name: string; unit: MaterialUnit; qty: number; valueMinor: number; unpriced: boolean }>;
  totals: { wastedMinor: number; lostMinor: number; foundMinor: number; entries: number; unpricedEntries: number };
  byDay: Array<{ dateISO: string; wastedMinor: number; lostMinor: number; foundMinor: number; entries: number }>;
  byItem: Array<{ materialId: string; name: string; unit: MaterialUnit; wastedQty: number; wastedMinor: number; lostQty: number; lostMinor: number; foundQty: number; foundMinor: number; unpriced: boolean }>;
  entries: Array<{ atISO: string; dateISO: string; materialId: string; name: string; unit: MaterialUnit; kind: LossKind; qty: number; valueMinor: number | null; reason: WasteReason | null; note: string | null; dish: string | null; by: string | null }>;
  moreEntries: number;
}

/** Jira GRW-735 — a branch's coupon or buy-get offer, as Settings › Coupons and offers lists it. */
export interface BillOffer {
  id: string;
  kind: 'coupon' | 'bogo';
  name: string;
  code: string | null;
  /** 20% = 2000. */
  offBp: number | null;
  offMinor: number | null;
  minBillMinor: number;
  usesPerGuest: number | null;
  productId: string | null;
  productName: string | null;
  buyQty: number | null;
  getQty: number | null;
  validFrom: string | null;
  validUntil: string | null;
  used: number;
}

/** Jira GRW-735 — what the offers take off a bill: the buy-get offers, the coupon (or why not), and which of it and the discount is kept. */
export interface BillOffersQuote {
  bogo: Array<{ name: string; offMinor: number }>;
  coupon: { code: string | null; name: string; offMinor: number } | null;
  couponRefusal: string | null;
  kept: 'coupon' | 'discount' | null;
  /** Jira GRW-798 — by line of a bill not yet rung up, in its order: what each is given, and by which offer. */
  lineOffers?: Array<Array<{ offerId: string | null; kind: 'bogo' | 'coupon'; offMinor: number }>>;
  billMinor: number;
  dueMinor: number;
  /** Jira GRW-736 — the business adds GST on top: `taxMinor` is it, on the bill after its offers, discount and points; `dueMinor` includes it. */
  taxOnTop?: boolean;
  taxMinor?: number;
  /** QA of the overnight stack (item 7) — the bill was printed, and its paper asks for another amount than this payment would take. */
  printedOutOfDate?: boolean;
  /** Review, 2026-12-29 — an unpaid order that is ₹0 already, though its dishes have a price, and the owner has not said why: a free bill. */
  freeBill?: boolean;
}

/* Jira GRW-758 — the restaurant's Reports tabs (`/api/v1/reports/restaurant/*`). Money in paise, as numbers. */
export interface RestaurantWindow {
  key: 'last_7_days' | 'last_4_weeks' | 'this_month' | 'custom';
  from: string;
  to: string;
  days: number;
  previous: { from: string; to: string };
}
/** A figure and the same figure for the days before. `changePct` null: nothing to compare with. */
export interface RestaurantCompared {
  value: number;
  previous: number | null;
  changePct: number | null;
}
export interface RestaurantFreshness {
  builtAt: string | null;
  liveDays: number;
}
export interface RestaurantOverviewPage {
  window: RestaurantWindow;
  sales: RestaurantCompared;
  bills: RestaurantCompared;
  averageBillMinor: { value: number | null; previous: number | null };
  /**
   * Absent for anyone who may not see what dishes cost. `profitMinor` is null when no dish sold had a cost price (owner,
   * 2026-11-24); `costedSalesMinor` of `salesMinor` is what a partial profit covers. Those two and `missingDishes` are
   * absent from an older API.
   */
  profit: {
    profitMinor: number | null;
    marginPct: number | null;
    costedSalesMinor?: number;
    salesMinor?: number;
    uncostedSalesMinor: number;
    missingDishes?: number;
    thrownMinor?: number;
  } | null;
  /**
   * Owner, 2026-12-27 — `profitMinor` is that day's profit (before expenses), for the "Sales | Profit" chart. Sent only to
   * someone who sees cost, and only when the days have a profit at all; absent otherwise and from an older API.
   */
  byDay: Array<{ day: string; salesMinor: number; profitMinor?: number }>;
  /**
   * Owner, 2026-11-24 — Sales by where the order came from (dine_in · takeaway · delivery for the restaurant's own,
   * swiggy · zomato for an app), the top dish and the busiest hour, for "Where sales came from" and "Worth a look".
   * Absent from an older API.
   */
  sources?: Array<{ key: string; salesMinor: number }>;
  topDish?: { name: string; qty: number; salesMinor: number } | null;
  busiest?: { hour: number; bills: number; sharePct: number } | null;
  freshness: RestaurantFreshness;
}
export interface RestaurantSalesPage {
  window: RestaurantWindow;
  moneyIn: RestaurantCompared;
  discountsMinor: number;
  refundsMinor: number;
  deliveryCutMinor: number;
  serviceChargeMinor: number;
  taxMinor: number;
  busyHours: Array<{ hour: number; salesMinor: number; bills: number }>;
  byPayment: Array<{ mode: string; minor: number }>;
  /** Jira GRW-799 (BR-2) — the cash of these days that came with bills after closing. */
  lateCashMinor?: number;
  byOrderType: Array<{ type: string; salesMinor: number; bills: number }>;
  byChannel: Array<{ channel: string; salesMinor: number; bills: number }>;
  /** Owner, 2026-11-24 — dine-in Sales ÷ the guests at tables that said how many sat down. Absent from an older API. */
  perHead?: { salesMinor: number; guests: number; tables: number; perHeadMinor: number } | null;
  freshness: RestaurantFreshness;
}
export interface RestaurantDish {
  name: string;
  productId: string | null;
  qty: number;
  previousQty: number;
  salesMinor: number;
  /** Only for someone who may see cost; null when the dish has no cost price. */
  profitMinor?: number | null;
  /** Owner, 2026-11-24 — the sizes joined into this row ("Full 41 · Half 41"); absent or empty for one dish. */
  sizes?: Array<{ label: string; qty: number }>;
}
export interface RestaurantItemsPage {
  window: RestaurantWindow;
  dishesSold: RestaurantCompared;
  /** `thrownMinor`: what the ones cooked before they were taken off cost to make — cost viewers only. */
  cancelled: { qty: number; minor: number; thrownQty: number; thrownMinor?: number };
  top: RestaurantDish[];
  sellingCount: number;
  /** Owner, 2026-11-24 — the chart's "By plates", what one plate makes (cost viewers), and what moved. Absent from an older API. */
  topByPlates?: RestaurantDish[];
  perPlate?: Array<{ name: string; qty: number; perPlateMinor: number }>;
  movers?: Array<{ name: string; qty: number; previousQty: number; diff: number }>;
  notSelling: { names: string[]; rows?: Array<{ name: string; priceMinor: number }>; count: number };
  freshness: RestaurantFreshness;
}
export interface RestaurantCancelledPage {
  window: RestaurantWindow;
  rows: Array<{ name: string; qty: number; minor: number; reason: string | null; by: string | null; at: string; cooked: boolean; wholeOrder?: boolean }>;
}

/* Jira GRW-759 — the Tips tab. Each card carries the numbers it is based on; the screen writes the words. */
export type TipPayload =
  | { rule: 'sales_change'; sales: number; previousSales: number; bills: number; previousBills: number; averageBill: number; previousAverageBill: number; pct: number }
  | { rule: 'busy_shift'; block: 'morning' | 'lunch' | 'evening' | 'late'; sales: number; previousSales: number; pct: number }
  | { rule: 'dish_move'; name: string; qty: number; previousQty: number; sales: number; previousSales: number; pct: number }
  | { rule: 'cancelled'; qty: number; minor: number; pctOfSales: number; topReason: string | null; topReasonQty: number }
  /* Jira GRW-760 — the kitchen's cost tips (cost viewers only). Quantities in thousandths of the unit. */
  | { rule: 'dish_cost_up'; name: string; perPlate: number; previousPerPlate: number; qty: number; extraMonthly: number; ingredient: { name: string; unit: string; price: number; previousPrice: number } | null }
  | { rule: 'food_wasted'; wastedMinor: number; usedMinor: number; pct: number; material: string | null; reason: string | null }
  | { rule: 'count_short'; name: string; unit: string; diffQty: number; expectedQty: number; diffMinor: number; pct: number }
  | { rule: 'guests_back'; cameBack: number; previousCameBack: number; guests: number; previousGuests: number; pct: number }
  // Owner, 2026-11-24 — new guests who ordered this dish on their first visit came back more than new guests in all.
  | { rule: 'dish_brings_back'; name: string; firstTimers: number; cameBack: number; pct: number; allFirstTimers: number; allPct: number; from: string; to: string };
export interface TipCard {
  rule: TipPayload['rule'];
  needs?: '' | 'cost';
  effect: number;
  sure: 'very' | 'fairly';
  bills: number;
  windows: { from: string; to: string; previousFrom: string; previousTo: string };
  payload: TipPayload;
}
export interface RestaurantTipsPage {
  tips: TipCard[];
  bills: number;
  minBills: number;
  builtAt: string | null;
  stale: boolean;
  /** Jira GRW-760 — kitchen stock on, recipes behind under 80% of sales. Absent from an older API. */
  recipesShort?: boolean;
}

/* Jira GRW-761 — the Customers tab. Names and amounts are null for someone not allowed to see guests. */
export interface RestaurantCustomersPage {
  window: RestaurantWindow;
  cameBack: RestaurantCompared;
  newGuests: RestaurantCompared;
  capturePct: number;
  bills: number;
  lowCapture: boolean;
  /** `phone` only on a row with no name, for a login that may see it (owner, 2026-12-29). Absent from an older API. */
  top: Array<{ customerId: string | null; name: string | null; phone?: string; visits: number; salesMinor: number | null }>;
  guestCount: number;
  /**
   * Owner, 2026-11-24 — "think like a data scientist". The top fifth of guests' share of Sales (null under 5 guests); new
   * guests of the last 4 months by their first visit and how many came back within 30 days (pct null under 10); and
   * regulars away twice their usual gap, today (rows only for someone allowed to see guests). Absent from an older API.
   */
  topShare?: { guests: number; pct: number } | null;
  returnByMonth?: Array<{ month: string; newGuests: number; cameBack: number; pct: number | null; partial: boolean }>;
  overdue?: { count: number; rows: Array<{ customerId: string; name: string | null; phone: string; visits: number; usualGapDays: number; lastSeenDaysAgo: number; favouriteDish?: string | null }> };
  /** Owner, 2026-11-27 — guests who can spend their points today; null where rewards are off, absent on an older API. */
  pointsWaiting?: RestaurantPointsWaiting | null;
  /** Owner, 2026-11-27 — fans of a dish (3+ bills with it) not in for 15 days, by dish; absent on an older API. */
  dishFans?: RestaurantDishFans;
  /** Owner, 2026-11-28 — three lists that help a shop grow (reports/GrowthLists.tsx); absent on an older API. */
  growth?: CustomerGrowth;
}

/** Owner, 2026-11-28 — counted back from today. `rows` (at most 20) only for someone allowed to see customers; `count` is the whole. */
export interface CustomerGrowth {
  boughtOnce: { count: number; rows: Array<GrowthPerson & { daysAgo: number; salesMinor: number }> };
  spendingLess: { count: number; rows: Array<GrowthPerson & { beforeMinor: number; nowMinor: number; dropPct: number }> };
  /** Null in a business's first year: there is no "this time last year". */
  lastYearNow: { count: number; from: string; to: string; rows: Array<GrowthPerson & { lastYearDay: string; lastYearMinor: number }> } | null;
}
export interface GrowthPerson {
  customerId: string;
  name: string | null;
  phone: string;
}

export interface RestaurantDishFans {
  count: number;
  awayDays: number;
  minOrders: number;
  /** `key`: the dish's product at one branch; its name without the size across every branch (each sells its own copy). */
  dishes: Array<{ key: string; dish: string; fans: number; rows: Array<{ customerId: string; name: string | null; phone: string; orders: number; lastSeenDaysAgo: number }> }>;
}

export interface RestaurantPointsWaiting {
  count: number;
  minRedeemPoints: number;
  /** The most of one bill points may pay, in percent; absent on an older API (read as 100). */
  redeemCapPct?: number;
  rows: Array<{ customerId: string; name: string | null; phone: string; points: number; worthMinor: number; expiring: { points: number; on: string } | null }>;
}

/* ───────── The salon's Reports tabs (Overview · Sales · Services · Team · Clients · Tips), the restaurant's layout ───────── */

export type SalonSource = 'whatsapp' | 'booked' | 'walk_in' | 'products';

export interface SalonOverviewPage {
  window: RestaurantWindow;
  sales: RestaurantCompared;
  visits: RestaurantCompared;
  averageVisitMinor: { value: number | null; previous: number | null };
  noShows: { count: number; minor: number; previous: number | null };
  byDay: Array<{ day: string; salesMinor: number }>;
  sources: Array<{ key: SalonSource; salesMinor: number; visits: number }>;
  topService: { name: string; count: number; salesMinor: number } | null;
  topPerson: { name: string; visits: number; salesMinor: number; key?: 'unassigned' } | null;
  busiest: { hour: number; visits: number; sharePct: number } | null;
}

export interface SalonSalesPage {
  window: RestaurantWindow;
  /** Null with no completed visit (counter sales only). */
  averageVisit: RestaurantCompared | null;
  discountsMinor: number;
  refundsMinor: number;
  busyHours: Array<{ hour: number; salesMinor: number; visits: number }>;
  byPayment: Array<{ mode: string; minor: number }>;
  /** Jira GRW-799 (BR-2) — the cash of these days that came with bills after closing. */
  lateCashMinor?: number;
}

export interface SalonServiceRow {
  id: string | null;
  name: string;
  count: number;
  previousCount: number;
  salesMinor: number;
}

export interface SalonServicesPage {
  window: RestaurantWindow;
  servicesDone: RestaurantCompared;
  cancelled: { count: number; minor: number };
  top: SalonServiceRow[];
  topByCount: SalonServiceRow[];
  doneCount: number;
  movers: Array<{ name: string; count: number; previousCount: number; diff: number }>;
  barelyBooked: { rows: Array<{ name: string; count: number }>; count: number; menuTotal: number };
  products: { rows: Array<{ name: string; qty: number; minor: number }>; count: number };
  packages: { rows: Array<{ name: string; count: number; minor: number }>; count: number };
}

export interface SalonPersonRow {
  id: string;
  name: string;
  key?: 'unassigned';
  visits: number;
  salesMinor: number;
  previousSalesMinor: number | null;
  averageMinor: number | null;
  busyPct: number | null;
  noShowPct: number | null;
}

export interface SalonTeamPage {
  window: RestaurantWindow;
  working: number;
  busyPct: number | null;
  previousBusyPct: number | null;
  people: SalonPersonRow[];
  freeTime: Array<{ id: string; name: string; busyPct: number }>;
}

export interface SalonClientsPage {
  window: RestaurantWindow;
  cameBack: RestaurantCompared;
  newClients: RestaurantCompared;
  clientCount: number;
  topShare: { guests: number; pct: number } | null;
  returnByMonth: Array<{ month: string; newGuests: number; cameBack: number; pct: number | null; partial: boolean }>;
  returnDays: number;
  overdue: { count: number; rows: Array<{ customerId: string; name: string | null; phone: string; usualGapDays: number; lastSeenDaysAgo: number; favouriteDish?: string | null }> };
  /** `phone` only on a row with no name, for a login that may see it (owner, 2026-12-29). Absent from an older API. */
  top: Array<{ customerId: string | null; name: string | null; phone?: string; visits: number; salesMinor: number | null }>;
}

export type SalonTipPayload =
  | { rule: 'sales_change'; pct: number; sales: number; previousSales: number; visits: number; previousVisits: number; averageVisit: number; previousAverageVisit: number }
  | { rule: 'no_shows'; count: number; previous: number | null; minor: number; ratePct: number }
  | { rule: 'service_move'; name: string; count: number; previousCount: number }
  | { rule: 'overdue'; count: number }
  | { rule: 'free_time'; name: string; busyPct: number; teamBusyPct: number | null };

export interface SalonTip {
  rule: SalonTipPayload['rule'];
  sure: 'high' | 'medium' | 'low';
  visits: number;
  payload: SalonTipPayload;
}

export interface SalonTipsPage {
  windows: { from: string; to: string; previous: { from: string; to: string } };
  visits: number;
  minVisits: number;
  tips: SalonTip[];
}

export interface SalonChairsPage {
  window: RestaurantWindow;
  tooLong?: true;
  emptyHours: number | null;
  workingHours: number;
  perBookedHourMinor: number | null;
  busiestDay: { dow: number; pct: number } | null;
  quietestDay: { dow: number; pct: number } | null;
  grid: Array<{ dow: number; hour: number; pct: number; emptyHours: number }>;
  emptiest: Array<{ dow: number; hour: number; emptyHours: number; pct: number }>;
  people: Array<{ id: string; name: string; emptyHours: number; pct: number }>;
}

export interface SalonLoyaltyPage {
  windows: { from: string; to: string; previous: { from: string; to: string } };
  rebookPct: number | null;
  previousRebookPct: number | null;
  visits: number;
  rebooked: number;
  usualGapDays: number | null;
  yearSpendPerClientMinor: number | null;
  lost: number;
  curve: Array<{ month: number; clients: number; came: number; pct: number | null }>;
  people: Array<{ id: string; name: string; visits: number; rebookPct: number }> | null;
  serviceGaps: Array<{ name: string; returns: number; days: number }>;
}

/** Owner, 2026-11-29 — the codes Make barcodes gave. */
export interface MadeBarcodes {
  products: number;
  sizes: number;
  codes: Array<{ productId: string; variantId: string | null; name: string; size: string | null; barcode: string }>;
}
/** Owner, 2026-11-29 — one apply of the bulk price screen, for its history and Undo. */
export interface PriceBatch {
  batchId: string;
  at: string;
  by: string | null;
  count: number;
  undone: boolean;
}

/* ───────────── Jira GRW-789 — Expenses: what the business spends, salary included ───────────── */

/** The fixed list, the same words in every kind of business (owner, 2026-12-12). Order = the order on screen. */
export const EXPENSE_CATEGORIES = ['rent', 'salary', 'utilities', 'supplies', 'repairs', 'refreshments', 'transport', 'other'] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

/** Who a salary went to: somebody in the app, or a name typed for somebody who is not (a cleaner, a helper). */
export type ExpensePayee = { kind: 'staff'; id: string; name: string } | { kind: 'name'; id: null; name: string };

export interface Expense {
  id: string;
  locationId: string;
  category: ExpenseCategory;
  amountMinor: number;
  /** The business's own day, `YYYY-MM-DD`. */
  spentOn: string;
  /** Salary only: the month it is for, `YYYY-MM`. */
  salaryMonth: string | null;
  payee: ExpensePayee | null;
  photoUrl: string | null;
  /** Copied when the row was written; the API falls back to the role's word. */
  /** `name` as they were named then; null when their login had no name — then `role` says who, in the reader's language (develop QA 2026-12-16). Older API: no `role`. */
  addedBy: { id: string | null; name: string | null; role?: 'owner' | 'manager' | 'desk' | 'staff' | null; roleName?: string | null };
  createdAt: string;
  deletedAt: string | null;
}

/** `GET /api/v1/expenses` — the totals count live expenses only; `deleted=1` lists the deleted ones, to restore. */
export interface ExpensesReportPage {
  totalMinor: number;
  byCategory: Array<{ category: ExpenseCategory; amountMinor: number; count: number }>;
  byDay: Array<{ date: string; amountMinor: number }>;
  salaryByPayee: Array<{ payeeName: string; amountMinor: number }>;
  rows: Expense[];
}

export interface ExpenseInput {
  /** Absent: the business has one branch, and the API takes it. */
  locationId?: string;
  category: ExpenseCategory;
  amountMinor: number;
  spentOn: string;
  salaryMonth?: string | null;
  payee?: { kind: 'staff'; id: string } | { kind: 'name'; name: string } | null;
}

/** `GET /api/v1/expenses/payees` — the branch's people, and names typed before for people not in the app. */
export interface ExpensePayees {
  staff: Array<{ id: string; name: string }>;
  typed: string[];
}

/** `GET|PUT /api/v1/settings/expenses` — the most the desk may add in one expense. 0 = the desk adds none. */
export interface ExpenseSettings {
  deskLimitMinor: number;
}

/* ───────────── Jira GRW-794 — Reports › Delivery apps: the weekly payout file checked against the till ───────────── */

export type PayoutApp = 'swiggy' | 'zomato';
export type PayoutGroup = 'paid_right' | 'charged_more' | 'not_at_till' | 'not_in_file' | 'check_number' | 'sold_but_cancelled' | 'cancelled';

export interface PayoutAppSummary {
  app: PayoutApp;
  orders: number;
  delivered: number;
  cancelled: number;
  paidRight: number;
  chargedMore: { orders: number; shortMinor: number; chargedBp: number | null; agreedBp: number | null };
  notInFile: { orders: number; shortMinor: number };
  notAtTill: number;
  /** Till orders with no app number, or one another till order already answers for — never counted as missing. */
  checkNumber: number;
  /** Cancelled in the app's file but still a sale at the till. */
  soldButCancelled: number;
  unrated: number;
  money: { foodMinor: number; commissionMinor: number; commissionGstMinor: number; adsMinor: number; tdsMinor: number; otherMinor: number; bankMinor: number };
  cancelledPaidMinor: number;
}

export interface PayoutCheckFile {
  app: PayoutApp;
  locationId: string;
  from: string;
  to: string;
  uploadedAt: string;
  rows: number;
}

export interface PayoutCheckPage {
  from: string;
  to: string;
  branch: string | null;
  apps: PayoutAppSummary[];
  agreedBp: Partial<Record<PayoutApp, number>>;
  reasons: Array<{ reason: 'customer' | 'restaurant' | 'item_issue' | 'rider' | 'other'; orders: number }>;
  weekly: Array<{ weekFrom: string; orders: number; cancelled: number }>;
  previous: { from: string; to: string; orders: number; cancelled: number };
  files: PayoutCheckFile[];
}

export interface PayoutOrderLine {
  kind: 'row' | 'till';
  app: PayoutApp;
  orderRef: string;
  day: string;
  atISO: string | null;
  saleId: string | null;
  group: PayoutGroup;
  billMinor: number;
  expectedMinor: number;
  paidMinor: number;
  shortMinor: number;
  agreedBp: number | null;
  chargedBp: number | null;
  cancelReason: string | null;
  cancelWords: string | null;
}

export interface PayoutOrdersPage {
  from: string;
  to: string;
  page: number;
  pageSize: number;
  total: number;
  orders: PayoutOrderLine[];
}

/** Owner, 2026-12-17 — how a payout file was read, before anything is kept (`?preview=1`). */
export type PayoutField = 'orderId' | 'date' | 'bill' | 'net' | 'status' | 'commission' | 'commissionGst' | 'ads' | 'tds' | 'outlet' | 'reason';
export interface PayoutPreview {
  preview: true;
  app: PayoutApp;
  locationId: string;
  fileName: string | null;
  sheetName: string;
  /** Every field, in the order shown; `heading` is the file's own column name, null when the file has no such column. */
  columns: Array<{ field: PayoutField; heading: string | null }>;
  /** The file's headings nothing was read from (a customer's name, say). Headings only, never a value. */
  unusedHeadings: string[];
  sample: Array<{ orderRef: string; day: string; status: 'delivered' | 'cancelled'; billMinor: number; netPayoutMinor: number }>;
  orders: number;
  cancelled: number;
  netPayoutMinor: number;
  statedTotalMinor: number | null;
  periodFrom: string;
  periodTo: string;
  outletRef: string | null;
  alreadyImported: boolean;
  replacesSameDays: boolean;
}

export interface PayoutUploadResult {
  fileId: string;
  alreadyChecked: boolean;
  replacedFileId: string | null;
  /** Review 2026-12-17 — every live file this one replaced (the same days here, and the same file checked for another branch or app). */
  replacedFileIds: string[];
  periodFrom: string;
  periodTo: string;
  app: PayoutApp;
  locationId: string;
  summary: PayoutAppSummary;
}

/** One change made to a paid bill after it was paid (owner, 2026-12-26), oldest first. */
export interface BillEditEntry {
  at: string;
  by: string | null;
  byRole: string | null;
  reason: string | null;
  beforeMinor: number;
  afterMinor: number;
  discountMinor: number | null;
  refundMode: string | null;
  paidByBefore: string | null;
  paidByAfter: string | null;
  creditAgainstInvoice?: string | null;
}

/**
 * Review 2, 2026-12-26 — `GET /api/v1/sales/:key/edit`: whether THIS viewer may edit the bill now (the server's own checks:
 * role, the route's grant, branch, window, what is left), the total an edit can discount, and the edits so far.
 */
export interface BillEditState {
  visitKey: string;
  canEdit: boolean;
  totalMinor: number;
  paidBy: string | null;
  paidInParts: boolean;
  paidWays: string[];
  isOwner: boolean;
  edits: BillEditEntry[];
}

/** Jira GRW-798 — what a bill taken offline was flagged for; `detail` holds the figures of its code. */
export interface FlagToCheck {
  id: string;
  code: string;
  detail: Record<string, unknown>;
  checkedAt: string | null;
  checkedBy: string | null;
  /** A manager may not mark this one. Absent from an API of before Jira GRW-809: the bill's `own` is used. */
  own?: boolean;
  /** Jira GRW-809 — who cancelled, on a cancel's flag. */
  cancelledBy?: string | null;
}
export interface BillToCheck {
  saleId: string;
  token: string | null;
  /** Null: flagged by an online cancel (Jira GRW-809), which has no till. */
  till: string | null;
  branch: string;
  locationId: string;
  soldAt: string;
  totalMinor: number;
  /** Who took it, as the till says; null when it does not say. */
  takenBy: string | null;
  /** Who sent it; null when that is the same person. */
  sentBy: string | null;
  /** This manager took or sent it, or nobody says who took it: the owner marks it. */
  own: boolean;
  /** Something of it has not come back yet; absent from an older API. */
  returnable?: boolean;
  /** Jira GRW-805 — a salon's visit kept offline (its id is the visit's); absent from an older API. */
  visit?: boolean;
  /** Jira GRW-806 — a visit's guest, read as the list is asked for; null: a walk-in with no name. Absent from an older API. */
  guest?: string | null;
  /** Jira GRW-806 (AC-4) — each payment taken again for a booking paid already, and the owner's choice of it. */
  paidTwice?: Array<{ id: string; amountMinor: number; paymentMode: string | null; payments: Array<{ mode: string; amountMinor: number }> | null; soldAt: string; token: string | null; decision: 'refund' | 'advance' | null }> | null;
  flags: FlagToCheck[];
}
/** `count` is of all of them; each list is one page, and `more` is what to ask the next one with. */
export interface NeedsChecking {
  /** Jira GRW-809 (FR-8) — counter orders of past days still waiting for their money. Absent from an older API. */
  notPaid?: Array<{ saleId: string; token: string | number | null; branch: string; soldAt: string; totalMinor: number }>;
  count: number;
  bills: BillToCheck[];
  more: { bills: string | null; notSaved: string | null; removed?: string | null; checked?: string | null };
  /** Jira GRW-804 — "Is the piece in your hand?" answered yes at 0 left, per person, in the last 30 days: the owner's alone. */
  /**
   * Jira GRW-804 — per person, the last 30 days: pieces sold at 0 left "in my hand"; review S6 — pieces sold past the count on a bill that never
   * asked, and quick items. The last four are absent from an older API.
   */
  byHand?: Array<{ takenBy: string | null; bills: number; pieces: number; unaskedBills?: number; unaskedPieces?: number; quickBills?: number; quickPieces?: number }>;
  /** What was marked, one entry a mark: as `removed`. `saved_differently` has both amounts in its detail. */
  checked?: Array<Omit<FlagToCheck, 'checkedAt'> & { checkedAt: string; saleId: string; token: string | null; branch: string; totalMinor: number; takenBy: string | null }>;
  /** Of the last 90 days, for the owner; in no count. */
  removed?: Array<{
    id: string;
    token: string | null;
    branch: string;
    totalMinor: number | null;
    takenBy: string | null;
    removedBy: string | null;
    reason: string;
    removedAt: string;
    lines: Array<{ name: string; qty: number }>;
  }>;
  notSaved: Array<{
    id: string;
    key: string;
    token: string | null;
    branch: string;
    takenAt: string | null;
    receivedAt: string;
    totalMinor: number | null;
    takenBy: string | null;
    sentBy: string | null;
    /** This manager took or sent it, or nobody says who took it: the owner removes it. */
    own: boolean;
    reason: string;
    lines: Array<{ name: string; qty: number }>;
    /** Security re-probe N3 (GRW-807) — the money the till took for it (a stopped table with a kept payment). Absent from a server before. */
    taken?: Array<{ mode: string; amountMinor: number }>;
    /** Re-review 4 (E3, GRW-807) — the till says more was taken than the server can show: said with no amount. */
    takenClaimedMore?: true;
    /** Blind QA re-test (Q1, GRW-807) — a stopped table, as the server read it: its name, every line on its bill, and their total: each at its price × qty, no GST added on top. */
    table?: { name: string; lines: Array<{ name: string; qty: number; amountMinor: number }>; totalMinor: number };
    /** Its number is saved with another total or other goods: the owner sees both, and marks it. */
    saved?: { totalMinor: number; lines: Array<{ name: string; qty: number }> } | null;
  }>;
}
