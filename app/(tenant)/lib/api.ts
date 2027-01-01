// Server-side (SSR) talks to the API directly on the host machine. Client-side
// uses a SAME-ORIGIN relative base ('') — the browser calls '/api/...' on
// whatever host served the page, and Next's rewrite (next.config.ts) proxies
// it to the API. One origin means the app works identically over localhost, a
// LAN IP, or an HTTPS tunnel, with no port juggling or mixed-content blocking
// (the latter is what a PWA install over HTTPS requires).
import { serverAnswered } from './server-answer';
import { withinAnswerLimit } from './answer-limit';
import type { ReturnLine } from './return-line';
import type { AlertKind, DeviceSubscription } from './push-alerts';
import { announceOrdersChanged, changesOrders } from './orders-changed';

const API_URL = typeof window !== 'undefined' ? '' : (process.env.API_URL ?? 'http://localhost:3001');

/**
 * Jira GRW-310 — `/me` once per server render.
 *
 * The layout, the page and the page title (`generateMetadata`) each asked for it,
 * so a single page load fetched it up to three times, and the dashboard re-renders
 * that whole tree every few seconds on the live screens. `cache` is React's
 * per-request memo: every caller inside one render shares one call, and the next
 * request starts clean. Server only — in the browser it would hold a stale answer
 * for the life of the tab, so the client keeps calling straight through.
 */
const meThisRender = cache(() => get<Me>('/api/v1/me'));

/**
 * Jira GRW-66 · GRW-160 — the credential the server-side half of this file
 * would otherwise not send.
 *
 * Every page under `(tenant)` is a server component, so most requests in this
 * file are made by the NEXT SERVER, not the browser — and a server-side `fetch`
 * inherits nothing from the visitor's browser. The session cookie GRW-159 sets
 * would simply not be on the request, and every server-rendered page would 401
 * in production while the client-side calls (same-origin, through the rewrite,
 * cookie attached automatically) carried on working. Exactly the kind of gap
 * that looks fine until it is deployed.
 *
 * `next/headers` is imported dynamically because this module is also bundled
 * into client components, where importing it at the top level is a build error.
 */
const SESSION_COOKIE = 'growza_session';
/**
 * Jira GRW-674 (SEC-05) — the name the session has in production.
 *
 * The API issues it as `__Host-growza_session` there, a name a sibling host such as growza.biz cannot plant
 * (the browser refuses the prefix without `Secure`, `Path=/` and no `Domain`). In development it stays plain,
 * because the prefix needs https. This server does not decide which applies: it forwards whichever cookie the
 * browser sent, UNDER THE NAME IT CAME IN, and the API alone decides what it will accept. A planted
 * `growza_session` on production is therefore forwarded as exactly that and refused there, the same as no
 * session at all — this file never turns one name into the other.
 */
const SESSION_COOKIE_PRODUCTION = '__Host-growza_session';

async function authHeaders(): Promise<Record<string, string>> {
  if (typeof window !== 'undefined') return {};
  try {
    const { cookies, headers } = await import('next/headers');
    const jar = await cookies();
    const hostLocked = jar.get(SESSION_COOKIE_PRODUCTION)?.value;
    const token = hostLocked ?? jar.get(SESSION_COOKIE)?.value;
    const forwardedFor = (await headers()).get('x-forwarded-for');
    return serverSideHeaders({ token, forwardedFor, hostLocked: hostLocked !== undefined });
  } catch {
    // `cookies()` throws outside a request scope (a build-time render, say).
    // No cookie is the honest answer there, and the caller's 401 handling is
    // already correct for it.
    return {};
  }
}

/**
 * Jira GRW-650 — the visitor's address travels with the server-side call.
 *
 * The API rate-limits unauthenticated callers per IP, keyed on `request.ip`,
 * which under its `TRUST_PROXY=1` is the last entry of `X-Forwarded-For`.
 * Caddy writes that header on the way in. The browser's own calls carry it
 * through the rewrite untouched — but a `fetch` made HERE, by the Next server
 * on the visitor's behalf, used to carry only the cookie, so every visitor's
 * page renders reached the API from this container's address. One bucket for
 * the whole platform, spent by whoever loaded a page.
 *
 * Forwarded verbatim, not rewritten: Caddy has already appended the true
 * client address LAST, so a visitor who sends a forged header produces
 * `forged, real` and the API keys on `real`. Rewriting it here could only
 * make that worse. Absent locally, where nothing sits in front of Next, and
 * then not sent at all — the API falls back to the socket peer, as before.
 *
 * Exported for its test; nothing else should call it.
 */
export function serverSideHeaders(input: { token?: string | null; forwardedFor?: string | null; hostLocked?: boolean }): Record<string, string> {
  const out: Record<string, string> = {};
  if (input.token) out.cookie = `${input.hostLocked ? SESSION_COOKIE_PRODUCTION : SESSION_COOKIE}=${input.token}`;
  if (input.forwardedFor) out['x-forwarded-for'] = input.forwardedFor;
  return out;
}

// GRW-171 — the shapes moved to their own files; re-exported so every
// existing `import { Service } from '../lib/api'` still resolves.
export * from './api-types';
export * from './report-types';
export * from './home-types';
export * from './branch-types';

// `export *` re-exports for callers but does not bring the names into this
// file's own scope, and the method table below is typed with them.
import { bareRefusalMessage, genericFailureMessage, localiseApiMessage } from './api-messages';
import { cache } from 'react';
import type { MyEarnings } from './api-types.js';
import type {
  BranchTableOrders,
  DiningArea,
  OrderDetail,
  ChannelBranches,
  SetChannelBranchResult,
  ChannelConnection,
  ChannelCheckResult,
  SaveChannelKeysResult,
  SetStockBufferResult,
  ChannelOrdersLine,
  ChannelQueuePage,
  HeldPage,
  StockReportPage,
  ByChannelPage,
  DeliveryAppTally,
  PayoutCheckPage,
  PayoutOrdersPage,
  PayoutPreview,
  PayoutUploadResult,
  PayoutApp,
  DeliveryTallyRange,
  CounterReportPage,
  DiscountReportPage,
  PaymentsReportPage,
  ProfitReportPage,
  Expense,
  ExpenseInput,
  ExpensePayees,
  ExpenseSettings,
  ExpensesReportPage,
  ReturnsReportPage,
  RefundsReportPage,
  SellersRange,
  ReorderPage,
  ReorderQuery,
  ReorderRule,
  ReorderRules,
  BestSellersPage,
  DeadStockPage,
  SellersQuery,
  StockReportQuery,
  ReleaseResult,
  SizeToMap,
  ImportSummary,
  MarketplaceCodesPage,
  SaveCodesBody,
  SaveCodesResult,
  ExchangeBody,
  ExchangeResult,
  OrdersPage,
  ShopHome,
  ActivityEvent,
  Appointment,
  AppointmentStatus,
  AttendanceRegister,
  AttendanceRow,
  PendingAttendanceRow,
  BookingCorrection,
  AvailabilityResponse,
  Capacity,
  ChairsNow,
  ChatState,
  CheckoutExtraServiceInput,
  CheckoutGroupMemberInput,
  CheckoutResponse,
  ConfirmResponse,
  CustomerPage,
  CustomerSort,
  CustomerStats,
  CustomerStatusFilter,
  HoldResponse,
  Me,
  CreatedOffer,
  Offer,
  OfferInput,
  PaymentMode,
  Provider,
  ProviderDay,
  ProviderDetail,
  ProviderStats,
  ProviderWorkingHourRow,
  ProvidersOverview,
  SearchResult,
  SeedCatalog,
  Service,
  ServiceAdmin,
  ServiceCategory,
  ServiceCategoryAdmin,
  ServiceImportItem,
  ServiceInput,
  SettingsSummary,
  SortDirection,
  Product,
  ProductImportItem,
  ProductImportResult,
  ShelfSize,
  MenuDish,
  MenuImportResult,
  MenuReview,
  ProductCategory,
  ProductBatches,
  ExpiringList,
  ThrownAway,
  ThrownAwayReport,
  TraceResult,
  BatchHold,
  ExpiryFilter,
  ProductInput,
  ProductSales,
  ProductSizes,
  ShelfShown,
  Size,
  SizeAxis,
  SizeGridCell,
  ReturnQuote,
  SizeSeen,
  ReturnSaleProductsResponse,
  StockMovement,
  StockTakeDraft,
  StockTakeResult,
  MovementKind,
  ManualMovementKind,
  VisitRewards, AddonGroup, AddonGroupInput, KitchenCard, KitchenStockList, StockMaterial, MaterialUnit, DishRecipe, MaterialImportRow, MaterialImportReview,
  StockSupplier, SupplierPage, SupplierAccount, SendBack, SendBackReason, ToPayPage, ClearedBill, SupplierPaymentRow, SupplierPayMode, SupplierOrderPage, SupplierOrderDetail, SupplierOrderEdit, SupplierOrderState, DeliveryPage, DeliveryDetail, DeliveryInput, CostHistory, RememberedPack, PurchaseSummary, PurchaseDetail, PurchaseInput, WasteReason, MaterialMovement, StockCount, FinishedCount,
  BuyList, PriceTrend, DishCost, FoodCostReportPage, StockLossReportPage, RecipeCostDish, MadeBarcodes, PriceBatch, BillEditState, NeedsChecking } from './api-types';
import type { DaySummary, HomeOverview, HomePeriod, QueueEntry, ShopDaySummary, TokenBoard } from './home-types';
import type { TillBookings, TillPack, TillReport, TillRow } from './tills';
export type { TillPack, TillReport };
import type { BranchSettings } from './branch-types';

/** Where a business stands on payment QRs: the business-wide one, and each branch's own. */
export interface PaymentQrState {
  paymentQrUrl: string | null;
  branches: Array<{ id: string; name: string; isPrimary: boolean; paymentQrUrl: string | null }>;
  /** Jira GRW-729 — the UPI ID a printed bill's QR pays, and the name shown with it. Absent from an older API. */
  upi?: { vpa: string; payee: string } | null;
}
import type { GeoFix } from './geo-fix';

/** Jira GRW-563 — what the self check-in route answers. */
export interface SelfMarkResult {
  row: AttendanceRow;
  /** Inside the fence: counted by itself. Otherwise the row waits for the owner. */
  placed: boolean;
  distanceM: number | null;
}
import type { ReceivedDate, BillOffer, BillOffersQuote, DocumentTicket, KitchenStations, KitchenTicketDto, OrderKitchenTickets, AutopayStart, BranchClosePreview, OwnerBill, OwnerBilling, OwnerBillPage } from './api-types';
import { downscaleImage } from './downscale';
import { stockReportParams } from './stock-report-params';
import { renewForRequest } from './resume-session';
import { whenNoBill } from './open-bill';
import { announceProductsChanged, changesProducts } from './products-changed';
import { withSessionRenewal } from './session-renewal';
import type {
  ClientProfile,
  ReportBookings,
  ReportCustomers,
  ReportOverview,
  ReportRangeKey,
  ReportRevenue,
  ReportServices,
  ReportStaff,
  ReportTabKey,
  ReportTodo,
} from './report-types';

/**
 * Thrown for the 409s the booking API sends back — the slot-just-taken / hold-expired / already-checked-out
 * cases, and every other 409 besides, because `send()` makes no distinction.
 *
 * Jira GRW-442 — it carries the response body now. A 409 is the API refusing on purpose, and some of them say
 * more than a sentence: retiring a service a package sells answers with the packages that hold it, so the
 * screen can name them and offer the way out. That detail was parsed and thrown away.
 *
 * Optional and untyped at this layer: the shape belongs to the route that sent it, and a caller that only
 * wants the sentence carries on reading `.message` exactly as before.
 */

/**
 * Any other non-ok response, with the real status and server message
 * preserved — callers that need to react to a specific status (e.g. 404
 * "no active conversation" meaning restart, vs. a generic failure meaning
 * just show an error) can check `.status` instead of string-matching text.
 */
/** Jira GRW-72 — the pages a role grants, and how far. Mirrors `platform/permissions.ts` in the API. */
export type RolePageKey = 'bookings' | 'clients' | 'services' | 'offers' | 'staff' | 'attendance' | 'reports' | 'settings' | 'tables' | 'kitchen';
export type RoleLevel = 'none' | 'view' | 'manage';
export type RoleWorksLike = 'manager' | 'receptionist' | 'staff';
export interface ShopRole {
  id: string;
  name: string;
  memberCount: number;
  scheduleScoped: boolean;
  isBuiltin: boolean;
  worksLike: RoleWorksLike | null;
  permissions: Record<RolePageKey, RoleLevel>;
}
export interface RoleTemplate {
  name: string;
  works_like: RoleWorksLike;
  schedule_scoped?: boolean;
  grants: Partial<Record<RolePageKey, RoleLevel>>;
}
export interface RolesPayload {
  pages: Array<{ key: RolePageKey; label: string }>;
  roles: ShopRole[];
  templates: RoleTemplate[];
}
export interface RoleBody {
  name: string;
  scheduleScoped: boolean;
  worksLike: RoleWorksLike | null;
  permissions: Record<RolePageKey, RoleLevel>;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    /**
     * The API's machine-readable `error` field, when it sent one.
     *
     * GRW-164 — a screen that has to branch on WHY it was refused should not be
     * matching on prose. The message is for the person; this is for the code.
     */
    public code?: string,
    /** GRW-164 — support contacts, when the API sent them. Rendered as tappable links. */
    public support?: { phone?: string },
    /**
     * Jira GRW-473 — which field the server objected to (`field` in its 400), so a form can mark that field. It was
     * dropped here, so no form could; every one fell back to a banner.
     */
    public field?: string,
    /** Jira GRW-473 — the whole parsed body, for a refusal that carries more than a sentence (an existing id, a count). */
    public body?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
  /** Jira GRW-797 — how long the server asked to wait (`Retry-After`), when it said. */
  retryAfterMs?: number;
}
export class BookingConflictError extends ApiError {
  /*
   * Jira GRW-473 — an ApiError, so every screen that shows "the server's reason for a 4xx" shows this one too. It
   * was a plain Error: the till, the walk-in sheet, the team panel and Free times all fell back to a generic line
   * for every 409, though each 409 says exactly what was wrong.
   */
  constructor(
    message: string,
    public details?: unknown,
    code?: string,
  ) {
    super(409, message, code, undefined, fieldOf(details), details);
    this.name = 'BookingConflictError';
  }
}

/**
 * Jira GRW-478 — the server's reason for any 4xx, or `fallback`. A refusal says what to do ("has bookings coming
 * up", "already on this team", "the plan allows 3"); a screen that showed "save failed" instead, or only passed
 * through one status, sent the owner to retry something retrying cannot fix. A 5xx or a network failure keeps
 * the screen's own sentence — the server's text there is not written for a person.
 */
export function reasonOr(error: unknown, fallback: string): string {
  return error instanceof ApiError && error.status >= 400 && error.status < 500 ? error.message : fallback;
}

/** Jira GRW-230 — `?location=` for a branch's settings, nothing for the business's. */
const atBranch = (location?: string | null) => (location ? `?location=${encodeURIComponent(location)}` : '');

/** What the customer list is asked for — by the screen (`api.customers`) and by the file (`api.customersExport`). */
interface CustomerListArgs {
  search?: string;
  status?: CustomerStatusFilter;
  sort?: CustomerSort;
  direction?: SortDirection;
  limit?: number;
  offset?: number;
  /** Jira GRW-392 — one branch's clients; absent is every branch's (a receptionist always gets their own). */
  location?: string | null;
}
function customerListQuery(args: CustomerListArgs): string {
  const params = new URLSearchParams();
  if (args.location) params.set('location', args.location);
  if (args.search) params.set('search', args.search);
  if (args.status && args.status !== 'all') params.set('status', args.status);
  if (args.sort && args.sort !== 'recent') params.set('sort', args.sort);
  if (args.direction && args.direction !== 'desc') params.set('direction', args.direction);
  if (args.limit != null) params.set('limit', String(args.limit));
  if (args.offset != null) params.set('offset', String(args.offset));
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

/**
 * Owner, 2026-11-24 — every request from the browser goes through here: a "signed out" answer on a page already open
 * renews the session once and repeats the request once before /login (session-renewal.ts says what it will and will
 * not do). On the server (`window` undefined), on the sign-in page and for the /auth/ routes it is plain `fetch`.
 */
const apiFetch = withSessionRenewal(
  // Jira GRW-803 round 3 (#5) — an answer that came back is the one sign that the internet works (`server-answer.ts`).
  (input, init) =>
    fetch(input, init).then((res) => {
      if (res.ok) serverAnswered();
      return res;
    }),
  () => renewForRequest(),
  (input) => typeof window !== 'undefined' && window.location.pathname !== '/login' && !input.includes('/api/v1/auth/'),
);

async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await apiFetch(`${API_URL}${path}`, { cache: 'no-store', headers: await authHeaders(), signal });
  if (!res.ok) throw await apiError(res, path);
  return res.json() as Promise<T>;
}

/** Re-review 2 (C2, GRW-807) — a read that says which till asks in a header, never in the URL: URLs are written to logs. */
async function getWithHeaders<T>(path: string, extra: Record<string, string>): Promise<T> {
  const res = await apiFetch(`${API_URL}${path}`, { cache: 'no-store', headers: { ...(await authHeaders()), ...extra } });
  if (!res.ok) throw await apiError(res, path);
  return res.json() as Promise<T>;
}

/** Jira GRW-797 — asked by itself while somebody works: signed out takes nobody away from their page. */
const getInTime = <T>(path: string): Promise<T> =>
  withinAnswerLimit(async (signal) => {
    const res = await apiFetch(`${API_URL}${path}`, { cache: 'no-store', headers: await authHeaders(), signal });
    if (!res.ok) throw await apiError(res, path, true);
    return res.json() as Promise<T>;
  });

/** Jira GRW-800 — as `getInTime`, for an answer that may be megabytes: a slow line has a minute. */
async function getQuietly<T>(path: string): Promise<T> {
  const res = await apiFetch(`${API_URL}${path}`, { cache: 'no-store', headers: await authHeaders(), signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw await apiError(res, path, true);
  return res.json() as Promise<T>;
}

/** Jira GRW-794 — a download the API writes itself (a .csv): the body as text, for a Blob. */
async function getText(path: string): Promise<string> {
  const res = await apiFetch(`${API_URL}${path}`, { cache: 'no-store', headers: await authHeaders() });
  if (!res.ok) throw await apiError(res, path);
  return res.text();
}

/** The one place an error response becomes an ApiError, so `code` can never be dropped by one call site. */
async function apiError(res: Response, path: string, stay = false): Promise<ApiError> {
  const { message, code, support, body } = await extractError(res, path, stay);
  const error = new ApiError(res.status, message, code, support, fieldOf(body), body);
  const wait = Number(res.headers?.get('retry-after') ?? NaN);
  if (wait > 0) error.retryAfterMs = wait * 1_000;
  return error;
}

/** The `field` a refusal named, when it named one. */
function fieldOf(body: unknown): string | undefined {
  const field = (body as { field?: unknown } | null)?.field;
  return typeof field === 'string' ? field : undefined;
}

/** One function, so that a till that is refused again and again goes once. */
/*
 * Review of GRW-803 (S6) — and before it goes, what this device keeps of customers is closed, as at a sign-out (`forgetOnSignOut`). Waited
 * for, never raced: it is bounded by its own store limits. Imported when needed: `till-people.ts` imports this file.
 */
const toSignIn = () =>
  void import('./till-people')
    .then((m) => m.forgetOnSignOut())
    .catch(() => undefined)
    .finally(() => window.location.assign('/login'));

async function extractError(
  res: Response,
  path: string,
  /** Jira GRW-797 — sent by itself while somebody works on another screen: signed out is said there, and takes nobody away from it. */
  stay = false,
): Promise<{ message: string; code?: string; support?: { phone?: string }; body: unknown }> {
  const body = (await res.json().catch(() => null)) as
    | { error?: string; detail?: string; support?: { phone?: string } }
    | null;
  // `detail` first: the API's capability denials follow 00 §4 and put a
  // machine-readable code in `error` with the sentence in `detail`, so
  // reading `error` alone showed an owner the words "capability_denied".
  // Every other endpoint sends a human message in `error` and no `detail`,
  // so this changes nothing for them.
  const lang = typeof document === 'undefined' ? 'en' : document.documentElement.lang;
  // Jira GRW-478 — a bare code with no sentence ("forbidden", "unauthorized") is said in words, never shown raw.
  const bare = !body?.detail && body?.error ? bareRefusalMessage(body.error, lang) : null;
  // Security audit 2026-11-14 (#19) — a 500 carries the request id now; said after the sentence so a support call can quote it.
  const ref = typeof (body as { requestId?: unknown } | null)?.requestId === 'string' ? (body as { requestId: string }).requestId : null;
  const said = (bare ?? body?.detail ?? body?.error ?? genericFailureMessage(lang)) + (ref && res.status >= 500 ? ` (ref ${ref})` : '');
  // Jira GRW-478 — the guard's 401 means the session is gone. In the browser, go and sign in again rather than
  // leave a button that can only fail; a wrong password elsewhere (sign-in, invites) sends a sentence, not this code.
  if (!stay && res.status === 401 && body?.error === 'unauthorized' && typeof window !== 'undefined' && window.location.pathname !== '/login') {
    // `SIGN_IN_PATH` (session-policy.ts), written out: that file imports this one.
    // Not under an open bill (Jira GRW-800): a till that reads by itself would take it away. What the person did says that it needs a sign-in.
    whenNoBill(toSignIn);
  }
  return {
    // Jira GRW-365 — in the browser, a sentence we have in Hindi shows in Hindi when the page is; the server side
    // (which cannot see the visitor's language here) and every unknown sentence keep the API's own words.
    message: bare ?? (typeof document === 'undefined' ? said : localiseApiMessage(said, lang)),
    code: body?.error,
    ...(body?.support ? { support: body.support } : {}),
    // Jira GRW-442 — a 409 that says more than a sentence needs the rest of it, and the body can only be read once.
    body,
  };
}




/** Jira GRW-633 — the filters of the reorder list, as a query string. */
function reorderParams(q: ReorderQuery): string {
  const p = new URLSearchParams();
  if (q.location) p.set('location', q.location);
  if (q.categoryId) p.set('categoryId', q.categoryId);
  if (q.page !== undefined) p.set('page', String(q.page));
  if (q.pageSize !== undefined) p.set('pageSize', String(q.pageSize));
  if (q.ids) p.set('ids', q.ids.join(','));
  return p.toString();
}

/** Jira GRW-632 — the filters of the two sales views, as a query string. */
/** Owner, 2026-11-14 — the money reports read a custom window of calendar days, like the counter report. */
export interface MoneyReportQuery {
  from: string;
  to: string;
  location?: string | null;
}

function moneyParams(q: MoneyReportQuery): string {
  const p = new URLSearchParams({ range: 'custom', from: q.from, to: q.to });
  if (q.location) p.set('location', q.location);
  return p.toString();
}

function sellersParams(q: SellersQuery): string {
  const p = new URLSearchParams({ range: q.range });
  if (q.location) p.set('location', q.location);
  if (q.categoryId) p.set('categoryId', q.categoryId);
  if (q.page !== undefined) p.set('page', String(q.page));
  if (q.pageSize !== undefined) p.set('pageSize', String(q.pageSize));
  // Jira GRW-643 — only `range: 'custom'` carries these; the route refuses a custom window missing either.
  if (q.from) p.set('from', q.from);
  if (q.to) p.set('to', q.to);
  return p.toString();
}

/* ---- Reports (GRW-48) ------------------------------------------------- */

/** `keepalive` (blind QA, 2026-12-29): the request is finished by the browser even when its page is closed while it is on its way. */
async function send<T>(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown, { quiet = false, ...how }: { signal?: AbortSignal; keepalive?: boolean; quiet?: boolean } = {}): Promise<T> {
  const res = await apiFetch(`${API_URL}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(await authHeaders()),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    ...how,
  });
  if (res.status === 409) {
    // Read once: the body is consumed by `extractError`, so it hands back what it parsed (GRW-442).
    const { message, body, code } = await extractError(res, path);
    throw new BookingConflictError(message, body, code);
  }
  if (!res.ok) throw await apiError(res, path, quiet);
  // Owner, 2026-11-21 — an order changed here: an open Home (this tab or another) reads its orders once (orders-changed.ts).
  if (!quiet && changesOrders(path)) announceOrdersChanged();
  if (changesProducts(path)) announceProductsChanged();
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

/**
 * Every Reports tab, through one path builder.
 *
 * Under /reports/, never /analytics/ — these are fetched from the browser on
 * every tab and range change, and that path segment is a common ad-blocker
 * pattern. A blocked first-party request looks exactly like a network
 * failure client-side.
 */
function reportGet<T>(
  tab: string,
  range: ReportRangeKey,
  compare: boolean,
  from?: string,
  to?: string,
  filters?: ReportFilters,
  /** Jira GRW-238 — one branch; omitted: the whole business. */
  location?: string | null,
) {
  const params = new URLSearchParams({ range, compare: String(compare) });
  if (location) params.set('location', location);
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  // Repeated rather than comma-joined: a service called "Cut & Blow-dry, Long"
  // would split a joined list in the wrong place, and `append` is the shape
  // Fastify already parses into an array.
  for (const id of filters?.providerIds ?? []) params.append('providerId', id);
  for (const id of filters?.serviceIds ?? []) params.append('serviceId', id);
  for (const s of filters?.statuses ?? []) params.append('status', s);
  return get<T>(`/api/v1/reports/${tab}?${params.toString()}`);
}

/** What the Filters drawer is narrowing a report to (GRW-60). */
export interface ReportFilters {
  providerIds: string[];
  serviceIds: string[];
  statuses: string[];
}

export interface ReportFilterOption {
  id: string;
  name: string;
  retired: boolean;
}

export interface ReportFilterOptions {
  providers: ReportFilterOption[];
  services: ReportFilterOption[];
}

/**
 * The tabs a filter can honestly narrow.
 *
 * Every figure on these is bookings in a period, which is the row set a
 * filter narrows. What to do, Overview and Clients are not here: their figures
 * are all-time customer recency, or a statement about the whole business, so
 * a per-booking filter would change what the number means rather than which
 * rows it covers.
 */
export const FILTERABLE_REPORT_TABS: ReportTabKey[] = ['revenue', 'bookings', 'services', 'staff'];

export function isFilterableReportTab(tab: ReportTabKey): boolean {
  return FILTERABLE_REPORT_TABS.includes(tab);
}

/** True when no group has a selection, so the report is unnarrowed. */
export function hasNoFilters(filters: ReportFilters): boolean {
  return countFilters(filters) === 0;
}

export function countFilters(filters: ReportFilters): number {
  return filters.providerIds.length + filters.serviceIds.length + filters.statuses.length;
}

const post = <T>(path: string, body: unknown) => send<T>('POST', path, body);
/** Jira GRW-803 — what a till checks a typed PIN against: the slow hash of it, bound to this person and this device (`till-people.ts`). */
export interface TillPinCheck {
  salt: string;
  iterations: number;
  check: string;
}
/** Jira GRW-803 — what `POST /api/v1/me/till-key` answers: the person here, and this device's seal keys (review S7: one per device). */
export interface TillKeyAnswer {
  name: string | null;
  pin: TillPinCheck | null;
  /** Review S1 (c) — closes this person's signing key on this device; null with no PIN. Used at once, never kept. */
  wrapKey: string | null;
  /** Review of GRW-803 round 2 (R4 b, C7) — null: none for this person on this till (held to another branch), or none to be had just now. */
  seal: { id: string; key: string } | null;
  openWith: Array<{ id: string; key: string }>;
}
/** A sale or a payment: the till stops waiting after `ANSWER_LIMIT_MS`. */
const postInTime = <T>(path: string, body: unknown, quiet = false) => withinAnswerLimit((signal) => send<T>('POST', path, body, { signal, quiet }));
const patch = <T>(path: string, body: unknown) => send<T>('PATCH', path, body);
// PUT, not PATCH: an attendance row is identified by (provider, date), so the
// same request twice has to mean the same thing (GRW-170).
const put = <T>(path: string, body: unknown, keepalive = false) => send<T>('PUT', path, body, { keepalive });
const del = <T>(path: string) => send<T>('DELETE', path);

/** Jira GRW-807 (FR-1) — what every change of a table's bill carries, online too: made once per change, kept until it is answered. */
export interface TableKeys {
  actionId: string;
  tableBillId?: string;
  takenAt: string;
}
/** Jira GRW-807 (FR-3) — `GET /api/v1/tables/open-bills`. */
export interface TableOpenBills {
  at: string;
  tables: Array<{ id: string; name: string; area: string; areaId: string; seatedAt: string | null; seatedGuests: number | null }>;
  bills: Array<{
    id: string; tableId: string | null; tableName: string | null; guests: number | null; soldAt: string; serviceChargeBp: number | null; totalMinor: number;
    /** Review #4 — the bill adds GST on top. */
    gstOnTop?: boolean;
    lines: Array<{ id: string; productId: string | null; variantId: string | null; name: string; kind: string; qty: number; priceMinor: number; paidMinor: number; cancelled: boolean; sent: boolean; takenFromId: string | null; gstRateBp?: number | null }>;
  }>;
  roomKeepers: string[];
  /** Review #4 — the business's GST for a table bill opened offline. */
  gst?: { onTop: boolean; dineInRateBp: number | null };
  /** The room's map, in the same answer: the copy is one request, never a second map request. */
  areas: DiningArea[];
}
/** Jira GRW-647 — a DELETE that names what to forget in its body: a push endpoint is too long for a query string. */
const delWith = <T>(path: string, body: unknown) => send<T>('DELETE', path, body);
/** The most products a category delete may name (the API's own limit); a larger category is deleted as before, unnamed. */
const NAMED_PRODUCTS_MAX = 20_000;

/**
 * Multipart upload — deliberately not routed through send(), the browser needs to set its own boundary'd Content-Type, not JSON.
 *
 * Jira GRW-558 — every picture is made small HERE, at the one place uploads go
 * through, rather than at each screen that has a photo control. A 4 MB
 * camera-roll photo leaves at around 120 KB, which on a salon's connection is
 * the difference between an instant save and a progress bar. `downscaleImage`
 * fails open on anything unexpected, so the server's cap and byte-sniff stay
 * the real limits and this can never be the reason an upload is refused.
 */
async function uploadFile<T>(path: string, field: string, file: File): Promise<T> {
  const form = new FormData();
  // Only pictures. This helper also carries the service-sheet import, and a CSV went through
  // `downscaleImage` to be rescued by its own try/catch — working by accident, which is not the
  // same as working. A spreadsheet has no business being handed to `createImageBitmap`.
  // An empty `type` still goes through: a browser that cannot name the file may still be
  // holding a photo, and `downscaleImage` fails open on anything it cannot decode.
  const isPicture = file.type === '' || file.type.startsWith('image/');
  form.append(field, isPicture ? await downscaleImage(file) : file);
  // No Content-Type of our own — the browser must set its own boundary'd one.
  const res = await apiFetch(`${API_URL}${path}`, { method: 'POST', body: form, headers: await authHeaders() });
  if (!res.ok) throw await apiError(res, path);
  if (changesProducts(path)) announceProductsChanged();
  return res.json() as Promise<T>;
}

export interface PaymentLink {
  url: string;
  expiresAt: string;
  amountMinor: number;
  currency: string;
  invoiceId: string;
}

export interface PendingInvite {
  id: string;
  phone: string;
  /** The name the owner typed when inviting; null for an invite sent before names, or a stylist's. */
  name?: string | null;
  role: string;
  /** Jira GRW-73 — the role the owner named, by id and name; absent or null when none was. */
  tenantRoleId?: string | null;
  roleName?: string | null;
  providerId: string | null;
  /** Jira GRW-237 — the branch a receptionist is invited to; null for one branch or a stylist. */
  locationId?: string | null;
  createdAt: string;
  expiresAt: string;
}

/** Jira GRW-237 — somebody who can sign in, and the branch a receptionist works at (null = every branch). */
export interface TeamMember {
  userId: string;
  role: string;
  phone: string | null;
  /** Their own name, when they (or the invite) set one. */
  name?: string | null;
  /** Jira GRW-73 — the role they hold, by id and name; null for everyone from before roles, and for the owner. */
  tenantRoleId?: string | null;
  roleName?: string | null;
  providerId: string | null;
  providerName: string | null;
  locationId: string | null;
  locationName: string | null;
}

/**
 * Jira GRW-63 · GRW-67 — the token comes back ONCE, on creation, and no route
 * returns it again. The screen has to put it in front of the owner there and
 * then; there is no "show me that link again".
 */
export interface CreatedInvite {
  id: string;
  token: string;
  expiresAt: string;
  resent: boolean;
}

/** Jira GRW-647 — what `GET /alerts/prefs` answers: all four kinds, and how many devices are signed in. */
/**
 * Jira GRW-648 — one client's reward balance, and what this bill could take off.
 *
 * `enabled` false is a business that does not give points: everything else is zero and no screen draws
 * anything. `maxRedeemable` and `discountMinor` are the till's offer and are 0 unless a `billMinor` was asked
 * against — the cap is a share of a bill, so without one there is no answer to give.
 */
export interface CustomerRewards {
  enabled: boolean;
  /**
   * Owner, 2026-11-07 — no number, no points: a client saved by name alone earns and spends nothing, and the till asks
   * for the number instead. Absent from an older API.
   */
  needsPhone?: boolean;
  /** What THIS bill would earn — the number the till quotes when it asks for the client's mobile. Absent from an older API. */
  wouldEarn?: number;
  balance: number;
  pointValueMinor: number;
  minRedeemPoints: number;
  /**
   * The smallest bill these rules can take a point off at all — ₹125 for a 25-point floor under a 20% cap.
   *
   * The till shows a balance whether or not it can be spent, so it has to be able to say WHY it cannot,
   * and "this bill is too small" is the reason nobody guesses. 0 when rewards are off.
   */
  minBillMinor: number;
  maxRedeemable: number;
  discountMinor: number;
  /**
   * Of the balance above, how many are still in this business's hold — points they HAVE and may not spend
   * yet (QA 2026-10-27, loophole L3). 0 for every business that keeps no hold, which is the default.
   */
  heldPoints: number;
  /** The next lot to die, and when. Null when nothing of theirs expires. */
  expiring: { points: number; at: string } | null;
}

/** Jira GRW-648 — Settings › Reward points, and what the till and the client card read from the same numbers. */
export interface RewardSettings {
  enabled: boolean;
  /** Basis points of a bill: 200 is 2%. The screen shows a percent; the capability keeps the unit it is stored in. */
  earnBps: number;
  /** 0 means points never die. */
  expiryDays: number;
  /** How long points must sit before they can be spent. 0 — the default — means straight away. */
  holdHours: number;
  pointValueMinor: number;
  minRedeemPoints: number;
  redeemCapBps: number;
  /** The most the platform allows, as this business's vertical leaves it. */
  maxEarnBps: number;
  maxExpiryDays: number;
  maxHoldHours: number;
  /** False where points are not permitted at all — the switch is not drawn. */
  available: boolean;
  /** False between subscriptions: there is nowhere for the choice to live. */
  changeable: boolean;
}

export interface AlertPrefs {
  prefs: Array<{ kind: AlertKind; enabled: boolean }>;
  devices: number;
}

/** Jira GRW-794 — the payout check's query: empty values are left out, so "every branch" and "both apps" are the API's own default. */
function payoutParams(q: Record<string, string | number | null | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    if (v === null || v === undefined || v === '' || (k === 'app' && v === 'all')) continue;
    p.set(k === 'location' ? 'locationId' : k, String(v));
  }
  return p.toString();
}

/** Jira GRW-798 — a kept bill nobody could save, as the till has it. */
export interface UnsavedCopy {
  location: string;
  token?: string;
  totalMinor?: number;
  takenAt?: string;
  deviceKey: string | null;
  takenBy?: string;
  reason: string;
  bill: Record<string, unknown>;
}

/** What the server has under a bill's key; `by`: who removed it there. */
export interface HeldBill {
  totalMinor: number | null;
  lines: Array<{ productId: string | null; variantId: string | null; qty: number; paidMinor: number }>;
  by: { name: string | null; owner: boolean } | null;
}

export const api = {
  /** Whose cookie this browser holds now — another tab may have signed in since the page was loaded. */
  meNow: () => getInTime<Me>('/api/v1/me'),
  me: () => (typeof window === 'undefined' ? meThisRender() : get<Me>('/api/v1/me')),
  /**
   * Jira GRW-647 — phone alerts: this person's four switches, their devices, and the key a browser needs to
   * subscribe. Everything here is the SIGNED-IN person's own; there is no way to read or set anybody else's.
   */
  /**
   * Jira GRW-648 — what this business's reward points do, and the ceilings the screen says "up to" against.
   *
   * `changeable` is false between subscriptions: the choice is stored as an override on the live one, so
   * there is nowhere to put it and the screen says that rather than pretending to save.
   */
  /**
   * What this client has in points — and, with a bill, the most of it this bill may take.
   *
   * One route for both readers on purpose: the card's figure and the till's offer must be the same number,
   * and two routes would be two chances for them not to be.
   */
  customerRewards: (customerId: string, billMinor?: number) =>
    get<CustomerRewards>(`/api/v1/customers/${customerId}/rewards${billMinor === undefined ? '' : `?billMinor=${billMinor}`}`),
  rewardSettings: () => get<RewardSettings>('/api/v1/settings/rewards'),
  /** Any of the three. Answers with what was WRITTEN — a rate over the platform's ceiling comes back clamped. */
  saveRewardSettings: (body: { enabled?: boolean; earnBps?: number; expiryDays?: number; holdHours?: number }) =>
    patch<RewardSettings>('/api/v1/settings/rewards', body),
  /** Jira GRW-718 — every open branch and its Table orders switch. Owner only; 403 at a business with no tables. */
  tableOrders: () => get<{ branches: BranchTableOrders[] }>('/api/v1/settings/table-orders'),
  /** Switching off is refused (409) while a table at that branch has an open bill; the message says how many. */
  setTableOrders: (branchId: string, on: boolean) => put<{ branches: BranchTableOrders[] }>(`/api/v1/settings/table-orders/${branchId}`, { on }),
  /** Jira GRW-714 — the kitchen screen: today's open orders at a branch, no money. */
  /** Jira GRW-733 — `station`: one station's part only (an id, or 'kitchen' for the default); absent: every dish. */
  kitchen: (location: string, station?: string | null) =>
    // Jira GRW-808 (review #1) — `at`: when the server read these cards, on its clock (a press kept offline sends it back as `seen`).
    get<{ lateMinutes: number; cards: KitchenCard[]; stations?: Array<{ id: string; name: string }>; at?: string }>(
      `/api/v1/kitchen?location=${encodeURIComponent(location)}${station ? `&station=${encodeURIComponent(station)}` : ''}`,
    ),
  /** Jira GRW-733 — with `station`, that station's part is Ready; the order is Ready once every station's is (BR-02). */
  /** Jira GRW-808 (FR-6) — `kept`: pressed with no internet, sent now with its own id and when it was pressed (saved once, at that time). */
  /** Re-review N1 — a press made online names itself (`pressId`, `pressedAt`); an Undo names the Ready it takes back (`undoes`). */
  kitchenReady: (saleId: string, ready: boolean, station?: string | null, kept?: { actionId?: string; at?: string; seen?: string; pressId?: string; pressedAt?: string; undoes?: string }) =>
    post<{ saleId: string; readyAt?: string | null; orderReady?: boolean; applied?: boolean; superseded?: boolean; already?: boolean }>(
      `/api/v1/kitchen/${encodeURIComponent(saleId)}/ready`,
      { ready, ...(station ? { station } : {}), ...(kept ?? {}) },
    ),
  /** Jira GRW-733 — Settings › Kitchen stations: a branch's stations and its menu categories' stations. */
  kitchenStations: (location: string) => get<KitchenStations>(`/api/v1/kitchen/stations?location=${encodeURIComponent(location)}`),
  addKitchenStation: (location: string, name: string) => post<KitchenStations>('/api/v1/kitchen/stations', { location, name }),
  renameKitchenStation: (id: string, name: string) => patch<KitchenStations>(`/api/v1/kitchen/stations/${encodeURIComponent(id)}`, { name }),
  removeKitchenStation: (id: string) => del<KitchenStations>(`/api/v1/kitchen/stations/${encodeURIComponent(id)}`),
  setCategoryStation: (location: string, categoryId: string, stationId: string | null) =>
    put<KitchenStations>('/api/v1/kitchen/stations/categories', { location, categoryId, stationId }),
  kitchenDishDone: (lineId: string, done: boolean, kept?: { actionId: string; at: string; seen?: string }) =>
    post<{ lineId: string; done: boolean; applied?: boolean }>(`/api/v1/kitchen/lines/${encodeURIComponent(lineId)}/done`, { done, ...(kept ?? {}) }),
  setKitchenLate: (branchId: string, lateMinutes: number) => put<{ lateMinutes: number }>(`/api/v1/settings/kitchen/${encodeURIComponent(branchId)}`, { lateMinutes }),
  /** Jira GRW-737 — kitchen stock: raw materials (quantities in thousandths), the owner's switch, opening counts, and each dish's recipe. */
  kitchenStock: (location?: string | null, filter: 'all' | 'low' = 'all') =>
    get<KitchenStockList>(`/api/v1/stock/materials?filter=${filter}${location ? `&location=${encodeURIComponent(location)}` : ''}`),
  saveMaterial: (id: string | null, body: { locationId?: string; name?: string; unit?: MaterialUnit; category?: string | null; lowStockAt?: number; priceMinor?: number }) =>
    id ? patch<{ material: StockMaterial }>(`/api/v1/stock/materials/${encodeURIComponent(id)}`, body) : post<{ material: StockMaterial }>('/api/v1/stock/materials', body),
  archiveMaterial: (id: string) => post<{ material: StockMaterial }>(`/api/v1/stock/materials/${encodeURIComponent(id)}/archive`, {}),
  openingStock: (entries: Array<{ materialId: string; qty: number }>) => post<{ materials: StockMaterial[] }>('/api/v1/stock/materials/opening', { entries }),
  setKitchenStock: (on: boolean) => put<{ on: boolean }>('/api/v1/settings/kitchen-stock', { on }),
  readMaterialFile: (location: string, file: File) =>
    uploadFile<MaterialImportReview>(`/api/v1/stock/materials/import/parse?location=${encodeURIComponent(location)}`, 'file', file),
  importMaterials: (location: string, items: MaterialImportRow[]) =>
    post<{ added: number; already: number }>('/api/v1/stock/materials/import', { locationId: location, items }),
  /** Jira GRW-738 — an item's recent history (who, why, which stock in), newest first. */
  materialMovements: (id: string) => get<{ movements: MaterialMovement[] }>(`/api/v1/stock/materials/${encodeURIComponent(id)}/movements`),
  /** Jira GRW-738 — suppliers (last used first) and the pack each item last came in from them. Owner and manager only. */
  suppliers: (location: string, withArchived = false) =>
    get<{ suppliers: StockSupplier[]; packs: RememberedPack[] }>(`/api/v1/stock/suppliers?location=${encodeURIComponent(location)}${withArchived ? '&archived=1' : ''}`),
  /** Jira GRW-775 FR-02 — one page of the branch's suppliers, searched by name or phone on the server (20 a page). */
  searchSuppliers: (location: string, opts: { q?: string; page?: number; archived?: boolean } = {}) =>
    get<SupplierPage>(
      `/api/v1/stock/suppliers?location=${encodeURIComponent(location)}&page=${opts.page ?? 1}&q=${encodeURIComponent(opts.q ?? '')}${opts.archived ? '&archived=1' : ''}`,
    ),
  /** Jira GRW-775 NFR-09 — `idempotencyKey` (a new supplier): one per open form, so a double tap or a resend adds one. */
  saveSupplier: (
    id: string | null,
    body: { locationId?: string; name?: string; phone?: string | null; gstin?: string | null; notes?: string | null; paysInDays?: number | null; archived?: boolean; idempotencyKey?: string },
  ) =>
    id ? patch<{ supplier: StockSupplier }>(`/api/v1/stock/suppliers/${encodeURIComponent(id)}`, body) : post<{ supplier: StockSupplier }>('/api/v1/stock/suppliers', body),
  /** Jira GRW-741 FR-04 — `supplier`: only that supplier's stock ins (Inventory › Suppliers). */
  purchases: (location: string, offset = 0, supplier?: string) =>
    get<{ purchases: PurchaseSummary[]; more: boolean }>(
      `/api/v1/stock/purchases?location=${encodeURIComponent(location)}&offset=${offset}${supplier ? `&supplier=${encodeURIComponent(supplier)}` : ''}`,
    ),
  /** Jira GRW-741 — Inventory › Recipes: every dish at the branch, no-recipe dishes first, with its cost and food cost for whoever sees the money. */
  recipeCosts: (location: string) => get<{ dishes: RecipeCostDish[] }>(`/api/v1/stock/recipes?location=${encodeURIComponent(location)}`),
  purchase: (id: string) => get<{ purchase: PurchaseDetail }>(`/api/v1/stock/purchases/${encodeURIComponent(id)}`),
  /** A 409 `duplicate_bill` carries `enteredAt`; send again with `anyway: true` to save it regardless. */
  savePurchase: (id: string | null, body: PurchaseInput) =>
    id ? patch<{ purchase: PurchaseDetail }>(`/api/v1/stock/purchases/${encodeURIComponent(id)}`, body) : post<{ purchase: PurchaseDetail }>('/api/v1/stock/purchases', body),
  deletePurchase: (id: string) => del<{ deleted: true }>(`/api/v1/stock/purchases/${encodeURIComponent(id)}`),
  uploadPurchasePhoto: (id: string, file: File) => uploadFile<{ purchase: PurchaseDetail }>(`/api/v1/stock/purchases/${encodeURIComponent(id)}/photo`, 'photo', file),
  /** Jira GRW-776 — a shop's deliveries at one branch, newest first: 20 a page, searched on the server by supplier or bill number. */
  deliveries: (location: string, opts: { q?: string; page?: number } = {}) =>
    get<DeliveryPage>(`/api/v1/buying/deliveries?location=${encodeURIComponent(location)}&page=${opts.page ?? 1}&q=${encodeURIComponent(opts.q ?? '')}`),
  delivery: (id: string) => get<{ delivery: DeliveryDetail }>(`/api/v1/buying/deliveries/${encodeURIComponent(id)}`),
  /** Jira GRW-776 — save a new delivery (`id` null) or correct one. Refused 409 `duplicate_bill` (send `anyway`) or `already_sold`. */
  saveDelivery: (id: string | null, body: DeliveryInput) =>
    id
      ? patch<{ delivery: DeliveryDetail; order?: SupplierOrderDetail | null }>(`/api/v1/buying/deliveries/${encodeURIComponent(id)}`, body)
      : post<{ delivery: DeliveryDetail; order?: SupplierOrderDetail | null; payment?: SupplierPaymentRow | null }>('/api/v1/buying/deliveries', body),
  deleteDelivery: (id: string) => del<{ deleted: true }>(`/api/v1/buying/deliveries/${encodeURIComponent(id)}`),
  /**
   * Jira GRW-781 — send goods back to the supplier from a delivery. 400 `over_brought` carries `limit`, 409 `over_shelf` `onShelf`,
   * both with `name`. One request id per opened sheet (NFR-09).
   */
  sendBack: (deliveryId: string, body: { reason: SendBackReason; note?: string | null; lines: Array<{ lineId: string; qty: number }>; idempotencyKey: string }) =>
    post<{ sendBack: SendBack; delivery: DeliveryDetail; supplier: { id: string; name: string; phone: string | null }; creditMinor: number; balanceMinor: number }>(
      `/api/v1/buying/deliveries/${encodeURIComponent(deliveryId)}/send-back`,
      body,
    ),
  /** Jira GRW-781 BR-04 — the owner undoes a send-back, the same day (409 `not_today` after). */
  undoSendBack: (deliveryId: string, sendBackId: string) =>
    del<{ undone: true; delivery: DeliveryDetail; balanceMinor: number }>(`/api/v1/buying/deliveries/${encodeURIComponent(deliveryId)}/send-back/${encodeURIComponent(sendBackId)}`),
  uploadDeliveryPhoto: (id: string, file: File) => uploadFile<{ delivery: DeliveryDetail }>(`/api/v1/buying/deliveries/${encodeURIComponent(id)}/photo`, 'photo', file),
  /** Jira GRW-777 — a product's cost line: the average and its last three deliveries. `history` null for a viewer sent no cost. */
  costHistory: (product: string) => get<{ history: CostHistory | null }>(`/api/v1/buying/cost-history?product=${encodeURIComponent(product)}`),
  /** Jira GRW-776 FR-04 — what this branch last paid this supplier for each size of one product. Empty when never bought. */
  lastDeliveryPrices: (location: string, supplier: string, product: string) =>
    get<{ prices: Array<{ variantId: string | null; priceMinor: number; boughtOn: string }> }>(
      `/api/v1/buying/last-prices?location=${encodeURIComponent(location)}&supplier=${encodeURIComponent(supplier)}&product=${encodeURIComponent(product)}`,
    ),
  /** Jira GRW-778 — a branch's orders to its suppliers (every branch's for the owner when `location` is empty), 20 a page. */
  supplierOrders: (location: string, opts: { state?: SupplierOrderState | 'open' | ''; supplier?: string; page?: number } = {}) =>
    get<SupplierOrderPage>(
      `/api/v1/buying/orders?location=${encodeURIComponent(location)}&page=${opts.page ?? 1}&state=${encodeURIComponent(opts.state ?? '')}&supplier=${encodeURIComponent(opts.supplier ?? '')}`,
    ),
  supplierOrder: (id: string) => get<{ order: SupplierOrderDetail }>(`/api/v1/buying/orders/${encodeURIComponent(id)}`),
  /** Jira GRW-778 FR-01 — Make orders from To buy: one draft per branch and supplier. 400 `supplier_needed` names the rows (`keys`). */
  makeSupplierOrders: (body: { locationId?: string; lines: Array<{ keyId: string; qty: number; supplierId?: string | null }>; idempotencyKey: string }) =>
    post<{ orders: SupplierOrderDetail[] }>('/api/v1/buying/orders', body),
  saveSupplierOrder: (id: string, body: SupplierOrderEdit) => patch<{ order: SupplierOrderDetail }>(`/api/v1/buying/orders/${encodeURIComponent(id)}`, body),
  /** "I sent it" — after the wa.me link, the copied text or the print. */
  markSupplierOrderSent: (id: string) => post<{ order: SupplierOrderDetail }>(`/api/v1/buying/orders/${encodeURIComponent(id)}/sent`, {}),
  cancelSupplierOrder: (id: string) => post<{ order: SupplierOrderDetail }>(`/api/v1/buying/orders/${encodeURIComponent(id)}/cancel`, {}),
  /** Jira GRW-779 — "Close — the rest won't come": Part came → Done, the short lines kept. */
  closeSupplierOrder: (id: string, idempotencyKey: string) => post<{ order: SupplierOrderDetail }>(`/api/v1/buying/orders/${encodeURIComponent(id)}/close`, { idempotencyKey }),
  /** Jira GRW-780 — To pay: the branch's suppliers that are owed anything, most owed first (every branch's for the owner when `location` is empty). */
  toPay: (location: string, opts: { q?: string; page?: number } = {}) =>
    get<ToPayPage>(`/api/v1/buying/to-pay?location=${encodeURIComponent(location)}&page=${opts.page ?? 1}&q=${encodeURIComponent(opts.q ?? '')}`),
  /** Jira GRW-780 — a supplier's page: You owe, its bills and its payments (20 a page each). */
  supplierAccount: (id: string, opts: { billsPage?: number; paymentsPage?: number } = {}) =>
    get<{ account: SupplierAccount }>(`/api/v1/buying/suppliers/${encodeURIComponent(id)}/account?billsPage=${opts.billsPage ?? 1}&paymentsPage=${opts.paymentsPage ?? 1}`),
  /** Jira GRW-780 — pay a supplier: applied oldest-due first. 400 `over_owed` carries `owedMinor` and `name`. One request id per opened sheet. */
  paySupplier: (id: string, body: { amountMinor: number; mode: SupplierPayMode; paidOn: string; note?: string | null; fromTill?: boolean; idempotencyKey: string }) =>
    post<{ payment: SupplierPaymentRow; cleared: ClearedBill[]; balanceMinor: number }>(`/api/v1/buying/suppliers/${encodeURIComponent(id)}/payments`, body),
  /** Jira GRW-780 FR-06 — the owner undoes a payment; one recorded on an earlier day needs a `reason` (400 `reason_needed`). */
  undoSupplierPayment: (id: string, paymentId: string, reason: string | null) =>
    delWith<{ undone: true; balanceMinor: number }>(`/api/v1/buying/suppliers/${encodeURIComponent(id)}/payments/${encodeURIComponent(paymentId)}`, { reason }),
  /** Jira GRW-779 BR-01 — the owner opens a Done order again, once. */
  reopenSupplierOrder: (id: string, idempotencyKey: string) => post<{ order: SupplierOrderDetail }>(`/api/v1/buying/orders/${encodeURIComponent(id)}/reopen`, { idempotencyKey }),
  recordWastage: (body: { materialId: string; qty: number; reason: WasteReason; note?: string | null }) =>
    post<{ wasted: { materialId: string; name: string; stockBefore: number; stock: number; belowZero: boolean } }>('/api/v1/stock/wastage', body),
  /** QA 2026-11-19 — how much of ONE item there is now, typed on the item (the owner or a manager). */
  countItem: (id: string, qty: number) =>
    post<{ counted: { materialId: string; name: string; stockBefore: number; stock: number } }>(`/api/v1/stock/materials/${encodeURIComponent(id)}/count`, { qty }),
  /** The branch's open count as it stands now, or null: starts nothing. */
  openStockCount: (location: string) => get<{ count: StockCount | null }>(`/api/v1/stock/counts?location=${encodeURIComponent(location)}`),
  /** The branch's open count, or a new one (one per branch). */
  startCount: (location: string) => post<{ count: StockCount }>('/api/v1/stock/counts', { locationId: location }),
  saveCount: (id: string, entries: Array<{ materialId: string; qty: number | null }>) =>
    patch<{ count: StockCount }>(`/api/v1/stock/counts/${encodeURIComponent(id)}`, { entries }),
  /** A 409 `already_finished` carries `finishedBy`. */
  finishCount: (id: string) => post<{ finished: FinishedCount }>(`/api/v1/stock/counts/${encodeURIComponent(id)}/finish`, {}),
  recipe: (productId: string) => get<DishRecipe>(`/api/v1/products/${encodeURIComponent(productId)}/recipe`),
  /** Jira GRW-739 — what to buy (prices absent for the cook and the counter), an item's last five prices, and a dish's cost per size. */
  stockReorder: (location?: string | null) => get<BuyList>(`/api/v1/stock/reorder${location ? `?location=${encodeURIComponent(location)}` : ''}`),
  materialPrices: (id: string) => get<PriceTrend>(`/api/v1/stock/materials/${encodeURIComponent(id)}/prices`),
  dishCost: (productId: string) => get<DishCost>(`/api/v1/products/${encodeURIComponent(productId)}/cost`),
  saveRecipe: (productId: string, variantId: string | null, lines: Array<{ materialId: string; qty: number }>) =>
    put<DishRecipe>(`/api/v1/products/${encodeURIComponent(productId)}/recipe`, { variantId, lines }),
  /** Jira GRW-712 — the add-on groups, and which items offer which (`products: { productId: [groupId, …] }`). */
  addonGroups: () => get<{ groups: AddonGroup[]; products: Record<string, string[]> }>('/api/v1/addon-groups'),
  saveAddonGroup: (id: string | null, body: AddonGroupInput) =>
    id ? patch<{ id: string; groups: AddonGroup[] }>(`/api/v1/addon-groups/${id}`, body) : post<{ id: string; groups: AddonGroup[] }>('/api/v1/addon-groups', body),
  removeAddonGroup: (id: string) => del<{ groups: AddonGroup[] }>(`/api/v1/addon-groups/${id}`),
  setProductAddonGroups: (productId: string, groupIds: string[]) =>
    put<{ productId: string; groupIds: string[] }>(`/api/v1/products/${encodeURIComponent(productId)}/addon-groups`, { groupIds }),
  /** Jira GRW-724 — the owner offers a service charge at a branch, at a rate (0–20%). Offered, never added by itself. */
  setServiceChargeOffer: (branchId: string, on: boolean, ratePercent: number) =>
    put<{ branches: BranchTableOrders[] }>(`/api/v1/settings/service-charge/${branchId}`, { on, ratePercent }),
  /** Jira GRW-724 — add the branch's service charge to a table's bill (the guest agreed), or take it off (they said no). */
  // Jira GRW-807 (FR-1) — `keys`: the change's own action id, the bill it is of and when it was taken. Sent again with the same keys it
  // happens once; the server answers the first answer.
  setBillServiceCharge: (saleId: string, on: boolean, keys?: TableKeys) =>
    post<{ saleId: string; serviceChargeBp: number | null; serviceChargeMinor: number; totalMinor: number }>(`/api/v1/counter-sales/${encodeURIComponent(saleId)}/service-charge`, { on, ...keys }),
  /** Jira GRW-719 — a branch's areas and tables. 403 `tables_off` where the branch has Table orders off. */
  diningTables: (location: string) => get<{ areas: DiningArea[] }>(`/api/v1/tables?location=${encodeURIComponent(location)}`),
  /** Jira GRW-722 — a party to a free table; nothing goes to the kitchen again. */
  moveTable: (tableId: string, to: string) =>
    // Jira GRW-732 — `saleId` is null when Seated guests with no order moved: there is no bill yet.
    post<{ saleId: string | null; from: string; to: string; totalMinor: number }>(`/api/v1/tables/${encodeURIComponent(tableId)}/move`, { to }),
  /** Jira GRW-722 — this table's bill onto another open table's; this table is free. */
  joinTable: (tableId: string, into: string) =>
    post<{ saleId: string; from: string; to: string; totalMinor: number }>(`/api/v1/tables/${encodeURIComponent(tableId)}/join`, { into }),
  /** Jira GRW-732 — guests sit at a free table before ordering (409 `table_taken` when somebody just did). */
  seatTable: (tableId: string, guests: number | null, keys?: TableKeys) => post<{ areas: DiningArea[] }>(`/api/v1/tables/${encodeURIComponent(tableId)}/seat`, { guests, ...keys }),
  /** Jira GRW-732 — Free again: the seated guests left before ordering. Nothing was a sale. */
  // A DELETE carries no body: its keys go in the address (no guest's data is in them).
  freeTable: (tableId: string, keys?: TableKeys) =>
    del<{ areas: DiningArea[] }>(`/api/v1/tables/${encodeURIComponent(tableId)}/seat${keys ? `?${new URLSearchParams({ actionId: keys.actionId, takenAt: keys.takenAt, ...(keys.tableBillId ? { tableBillId: keys.tableBillId } : {}) })}` : ''}`),
  /** Jira GRW-807 (FR-3) — the room's open bills with their dishes, for every device to keep. No guest's phone or name. */
  /** Security re-probe N2 — `deviceKey`: this till's, while nothing of it waits; the server keeps the copy's time as the till's. */
  tableOpenBills: (location: string, deviceKey: string | null = null) =>
    getWithHeaders<TableOpenBills>(`/api/v1/tables/open-bills?location=${encodeURIComponent(location)}`, deviceKey ? { 'x-till-device': deviceKey } : {}),
  /** Jira GRW-807 (FR-4, FR-10) — this till runs the room with no internet, or gives it back. Never a waiter's. */
  roomKeeper: (location: string, deviceKey: string, state: 'took' | 'seen' | 'gave_back') =>
    post<{ letter: string; keeping: boolean; alsoKeeping: string[] }>('/api/v1/tables/room-keeper', { location, deviceKey, state }),
  /** Jira GRW-807 (FR-6..FR-9) — one change the room keeper took with no internet, in its table's order. */
  offlineTableAction: (body: unknown) => post<{ saleId?: string; replayed?: boolean; secondBill?: boolean; flags?: string[] }>('/api/v1/tables/offline-actions', body),
  addDiningArea: (location: string, name: string) => post<{ id: string; areas: DiningArea[] }>('/api/v1/tables/areas', { location, name }),
  renameDiningArea: (areaId: string, name: string) => patch<{ areas: DiningArea[] }>(`/api/v1/tables/areas/${areaId}`, { name }),
  removeDiningArea: (areaId: string) => del<{ areas: DiningArea[] }>(`/api/v1/tables/areas/${areaId}`),
  /** One named table, or `count` of them numbered from the first free T-number at the branch. */
  addDiningTables: (areaId: string, body: { name: string; seats?: number | null } | { count: number; seats?: number | null }) =>
    post<{ ids: string[]; areas: DiningArea[] }>(`/api/v1/tables/areas/${areaId}/tables`, body),
  updateDiningTable: (tableId: string, body: { name?: string; seats?: number | null; areaId?: string }) =>
    patch<{ areas: DiningArea[] }>(`/api/v1/tables/${tableId}`, body),
  removeDiningTable: (tableId: string) => del<{ areas: DiningArea[] }>(`/api/v1/tables/${tableId}`),
  /** Jira GRW-735 — a branch's coupons and buy-get offers (owner or manager). */
  billOffers: (location: string) => get<{ offers: BillOffer[] }>(`/api/v1/bill-offers?location=${encodeURIComponent(location)}`),
  addBillOffer: (body: Record<string, unknown>) => post<{ id: string; offers: BillOffer[] }>('/api/v1/bill-offers', body),
  removeBillOffer: (id: string) => del<{ offers: BillOffer[] }>(`/api/v1/bill-offers/${id}`),
  /** Jira GRW-735 — what the coupon and the buy-get offers take off a bill (an unpaid one by id, or lines not yet sent). */
  billOffersQuote: (body: Record<string, unknown>) => post<BillOffersQuote>('/api/v1/bill-offers/quote', body),
  /** Jira GRW-734 — an area's prices: its % change on the menu (null = none) and its fixed prices, replaced together. */
  setAreaPrices: (areaId: string, body: { changePct: number | null; prices: Array<{ productId: string; priceMinor: number }> }) =>
    put<{ areas: DiningArea[] }>(`/api/v1/tables/areas/${areaId}/prices`, body),
  reorderDiningTables: (location: string, areas: string[], tables: Record<string, string[]>) =>
    put<{ areas: DiningArea[] }>('/api/v1/tables/order', { location, areas, tables }),
  alertPrefs: () => get<AlertPrefs>('/api/v1/alerts/prefs'),
  setAlertPref: (kind: AlertKind, enabled: boolean) => put<{ kind: AlertKind; enabled: boolean }>('/api/v1/alerts/prefs', { kind, enabled }),
  /** `null` when this deployment has no VAPID keys — the screen then says alerts are not set up. */
  vapidKey: () => get<{ publicKey: string | null }>('/api/v1/alerts/vapid-key'),
  saveAlertDevice: (device: DeviceSubscription) => post<void>('/api/v1/alerts/subscriptions', device),
  forgetAlertDevice: (endpoint: string) => delWith<void>('/api/v1/alerts/subscriptions', { endpoint }),
  /** GRW-202 — change your own password. Needs the current one; the session says who you are. */
  changePassword: (body: { currentPassword: string; newPassword: string }) =>
    post<{ ok: true }>('/api/v1/auth/change-password', body),
  /**
   * GRW-145 — ask for a hosted page to settle what is owed.
   *
   * Takes nothing: the bill is resolved from the session, so there is no field
   * here that could name somebody else's invoice.
   */
  paymentLink: () => post<PaymentLink>('/api/v1/billing/payment-link', {}),
  /** Jira GRW-241 — asks for the mandate approval page. Returning one means nothing has been approved yet. */
  startAutopay: () => post<AutopayStart>('/api/v1/billing/autopay', {}),
  // Jira GRW-243 — Settings › Billing.
  billing: () => get<OwnerBilling>('/api/v1/billing'),
  // Jira GRW-254 — every bill, and one opened.
  bills: (page = 1) => get<OwnerBillPage>(`/api/v1/billing/invoices?page=${page}`),
  bill: (id: string) => get<OwnerBill>(`/api/v1/billing/invoices/${encodeURIComponent(id)}`),
  /** Jira GRW-379 — `location`: one branch's menu. Absent: every branch's, which a one-branch business has one of. */
  services: (location?: string) => get<Service[]>(`/api/v1/services${location ? `?location=${encodeURIComponent(location)}` : ''}`),
  /** Owner, 2026-10-14 — what the till can sell beside the services: the branch's active products. */
  products: (location?: string | null) => get<Product[]>(`/api/v1/products${location ? `?location=${encodeURIComponent(location)}` : ''}`),
  /** The Products screen: the whole shelf at one branch, retired ones too. */
  productsAll: (location: string) => get<Product[]>(`/api/v1/products/all?location=${encodeURIComponent(location)}`),
  /** Owner, 2026-11-29 — a code for every product and size at the branch that has none (EAN-13, in-store prefix 29). */
  /** Stock redesign 2026-11-30 — with `productId`, only that product's codes (its row's Generate barcode). */
  /** Jira GRW-770 — with `productIds`, only those products (the import's Done screen). */
  makeBarcodes: (location: string, productId?: string, productIds?: string[]) =>
    post<MadeBarcodes>('/api/v1/products/barcodes', { locationId: location, ...(productId ? { productId } : {}), ...(productIds ? { productIds } : {}) }),
  /** Owner, 2026-11-29 — many prices at once: all or none, refused (409, `code: 'stale'`) when a price changed since the list was read. */
  changePrices: (location: string, changes: Array<{ productId: string; variantId: string | null; fromMinor: number | null; toMinor: number }>) =>
    post<{ batchId: string; changed: number }>('/api/v1/products/prices', { locationId: location, changes }),
  priceChanges: (location: string) => get<{ changes: PriceBatch[] }>(`/api/v1/products/prices/changes?location=${encodeURIComponent(location)}`),
  undoPriceChange: (location: string, batchId: string) => post<{ restored: number; kept: string[] }>('/api/v1/products/prices/undo', { locationId: location, batchId }),
  createProduct: (location: string, body: ProductInput) => post<Product>('/api/v1/products', { ...body, locationId: location }),
  updateProduct: (id: string, body: Partial<ProductInput>) => patch<Product>(`/api/v1/products/${id}`, body),
  /**
   * QA judge, 29 Dec 2026 — `shown`: the shelf the question showed (not sent where stock is not counted). Another one now: 409
   * `product_changed` with the new count, and nothing is deleted.
   */
  deleteProduct: (id: string, shown?: ShelfShown) => delWith<void>(`/api/v1/products/${id}`, shown),
  /** Jira GRW-782 — "Has an expiry date". Off is refused (409 `has_dates`) while a batch has a date, unless `forgetDates`. */
  switchExpiry: (id: string, on: boolean, forgetDates = false) =>
    patch<Product>(`/api/v1/products/${id}`, { hasExpiry: on, ...(forgetDates ? { forgetDates: true } : {}) }),
  /** Jira GRW-782 — a product's batches by date, per size. */
  productBatches: (id: string) => get<{ batches: ProductBatches }>(`/api/v1/products/${id}/batches`),
  /** Jira GRW-782 — the split: must add up to `seenStock` (409 `stock_moved` when a sale landed since). Once per key. */
  splitBatches: (
    id: string,
    body: { variantId: string | null; seenStock: number; batches: Array<{ expiresOn: string | null; batchNo: string | null; qty: number }>; idempotencyKey: string },
  ) => put<{ batches: ProductBatches }>(`/api/v1/products/${id}/batches`, body),
  /** Jira GRW-786 — one page of a branch's batches expired, expiring this week, or going off soon; searched on the server. */
  expiringBatches: (location: string, when: ExpiryFilter, opts: { q?: string; page?: number } = {}, signal?: AbortSignal) => {
    const q = new URLSearchParams({ when, location, page: String(opts.page ?? 1) });
    if (opts.q && opts.q.trim()) q.set('q', opts.q.trim());
    return get<ExpiringList>(`/api/v1/stock/batches?${q.toString()}`, signal);
  },
  /** Jira GRW-786 (D5) — "Warn me before expiry" for the whole business, 1 to 365 days. The owner's. */
  setExpiryWarnDays: (days: number) => put<{ warnDays: number }>('/api/v1/stock/batches/warn-days', { days }),
  /**
   * Jira GRW-787 — throw away expired batches: the rows named (`qty` = part of one), or every expired one at `location`. Owner or
   * manager; once per key. 201 = done, 200 with `units` 0 = nothing to do; 409 `not_expired` = "This isn't expired any more".
   */
  throwAwayBatches: (body: { batchIds?: string[]; allExpired?: true; qty?: number; location?: string; idempotencyKey: string; reason?: 'recalled' | 'damaged' }) =>
    post<ThrownAway>('/api/v1/stock/batches/throw-away', body),
  /**
   * Jira GRW-788 — find a batch: the batches whose number starts with `q` (≥ 2 letters), and one page of the bills that took them.
   * The owner or a manager; a branch-held login sees its own branch whatever `location` says.
   */
  traceBatches: (q: string, opts: { page?: number; location?: string } = {}, signal?: AbortSignal) => {
    const p = new URLSearchParams({ q: q.trim(), page: String(opts.page ?? 1) });
    if (opts.location) p.set('location', opts.location);
    return get<TraceResult>(`/api/v1/stock/batches/trace?${p.toString()}`, signal);
  },
  /** Jira GRW-788 (FR-03) — the bills as a file; the owner's, audited, a few a minute. */
  traceBatchesCsv: async (q: string, location?: string): Promise<string> => {
    const p = new URLSearchParams({ q: q.trim() });
    if (location) p.set('location', location);
    const path = `/api/v1/stock/batches/trace/export?${p.toString()}`;
    const res = await apiFetch(`${API_URL}${path}`, { cache: 'no-store', headers: await authHeaders() });
    if (!res.ok) throw await apiError(res, path);
    return res.text();
  },
  /** Jira GRW-788 (FR-04) — keep a batch off the till until it is released; the owner or a manager, once per key. */
  holdBatch: (id: string, idempotencyKey: string) => post<BatchHold>(`/api/v1/stock/batches/${encodeURIComponent(id)}/hold`, { idempotencyKey }),
  releaseBatch: (id: string, idempotencyKey: string) => post<BatchHold>(`/api/v1/stock/batches/${encodeURIComponent(id)}/release`, { idempotencyKey }),
  /** Jira GRW-787 (BR-03) — put a throw-away back, the same day; the owner's. */
  undoThrowAway: (throwAwayId: string, idempotencyKey: string) => post<ThrownAway>('/api/v1/stock/batches/throw-away/undo', { throwAwayId, idempotencyKey }),
  /** Jira GRW-787 (FR-04) — the Stock report's "Thrown away", by reason, for the chosen days (today when none). */
  thrownAway: (q: { from: string; to: string; location?: string }) => {
    const p = new URLSearchParams({ from: q.from, to: q.to });
    if (q.location) p.set('location', q.location);
    return get<ThrownAwayReport>(`/api/v1/reports/stock/thrown-away?${p.toString()}`);
  },
  /**
   * Review, 29 Dec 2026 — 100 at a time, each request with the shelf the question showed for its own products (`shownOf`; none where
   * stock is not counted). Another count now: 409 `products_changed`, none of that request is deleted and the rest is not sent.
   * `onDeleted` says which are gone after each request, so a later refusal does not hide them; `onSend` says which are asked for next,
   * so an answer that is lost on the way is known to be about those.
   */
  deleteProducts: async (location: string, productIds: string[], opts: { shownOf?: (ids: readonly string[]) => ShelfShown; onSend?: (ids: readonly string[]) => void; onDeleted?: (ids: readonly string[]) => void } = {}) => {
    let deleted = 0;
    for (let i = 0; i < productIds.length; i += 100) {
      const chunk = productIds.slice(i, i + 100);
      const id = chunk[0]!;
      opts.onSend?.(chunk);
      const res = await delWith<{ ok: true; deleted: number }>(
        `/api/v1/products/${id}?location=${encodeURIComponent(location)}&ids=${chunk.map(encodeURIComponent).join(',')}`,
        opts.shownOf?.(chunk),
      );
      deleted += res.deleted;
      opts.onDeleted?.(chunk);
    }
    return { ok: true as const, deleted };
  },
  /** Jira GRW-770 — the column match the business remembers for a file with these columns, or null. */
  importSizes: (location: string) => get<ShelfSize[]>(`/api/v1/products/import/sizes?location=${encodeURIComponent(location)}`),
  /** `matcher`: the version of the dashboard's column matcher that kept the match (`MATCHER_VERSION`); null or absent for one kept before it had a version, or from an older API. */
  findImportColumnMap: (headers: string[]) => post<{ map: Record<string, string> | null; matcher?: number | null }>('/api/v1/products/import/column-map/find', { headers }),
  saveImportColumnMap: (headers: string[], map: Record<string, string>, matcher: number) => put<void>('/api/v1/products/import/column-map', { headers, map, matcher }),
  parseProductSheet: (file: File) => uploadFile<{ headers: string[]; rows: string[][] }>('/api/v1/products/import/parse', 'file', file),
  /** Jira GRW-715 — read a menu file (Growza's own, or Petpooja's export). Writes nothing: the review comes back. */
  parseMenuFile: (location: string, file: File) =>
    uploadFile<MenuReview>(`/api/v1/products/menu-import/parse?location=${encodeURIComponent(location)}`, 'file', file),
  /** Jira GRW-715 — add the reviewed menu. The server checks it again; the same menu twice adds nothing twice. */
  importMenu: (location: string, dishes: MenuDish[]) => post<MenuImportResult>('/api/v1/products/menu-import', { locationId: location, dishes }),
  /** Retail hardening 2026-11-28 — `idempotencyKey`: one per review, so the same file sent again adds nothing twice. */
  importProducts: (location: string, items: ProductImportItem[], idempotencyKey?: string) =>
    post<ProductImportResult>('/api/v1/products/import', { items, locationId: location, ...(idempotencyKey ? { idempotencyKey } : {}) }),
  uploadProductPhoto: (id: string, file: File) => uploadFile<Product>(`/api/v1/products/${id}/photo`, 'photo', file),
  removeProductPhoto: (id: string) => del<Product>(`/api/v1/products/${id}/photo`),
  /** 0117 — the shelf's categories at a branch, each with its count, empty ones included. */
  productCategories: (location: string) => get<ProductCategory[]>(`/api/v1/product-categories?location=${encodeURIComponent(location)}`),
  createProductCategory: (location: string, name: string) => post<ProductCategory>('/api/v1/product-categories', { name, locationId: location }),
  renameProductCategory: (location: string, id: string, name: string) => patch<ProductCategory>(`/api/v1/product-categories/${id}?location=${encodeURIComponent(location)}`, { name }),
  /**
   * Blind QA, 29 Dec 2026 — `productIds`: the products the question on the screen named. The API deletes the category with its
   * products only when it holds exactly those; otherwise 409 `category_changed` and nothing is deleted (a product filed under it
   * by someone else meanwhile was deleted unseen). Sent only with `deleteProducts`; "keep the items" names nothing. `shown`: the
   * shelf the question showed, held to in the same way.
   */
  deleteProductCategory: (location: string, id: string, opts?: { deleteProducts?: boolean; productIds?: readonly string[]; shown?: ShelfShown }) =>
    delWith<{ released: number; deleted?: number }>(
      `/api/v1/product-categories/${id}?location=${encodeURIComponent(location)}${opts?.deleteProducts ? '&deleteProducts=true' : ''}`,
      // No body at all when nothing is named: the request is then the one it always was.
      opts?.deleteProducts && opts.productIds && opts.productIds.length <= NAMED_PRODUCTS_MAX ? { productIds: opts.productIds, ...opts.shown } : undefined,
    ),
  /** What a product sold in the last 30 days, by day. */
  productSales: (id: string, days = 30) => get<ProductSales>(`/api/v1/products/${id}/sales?days=${days}`),
  /** 0116 — the ledger behind a product's count, newest first. */
  productMovements: (id: string) => get<StockMovement[]>(`/api/v1/products/${id}/movements`),
  /** A delivery, a breakage, one used by the business, one brought back, or a recount. `qty` is how many; the kind gives the sign. */
  moveStock: (
    id: string,
    body: {
      kind: ManualMovementKind;
      qty?: number;
      /** A recount: the count itself, set on the server (a sale since the sheet opened is not lost). */
      count?: number;
      note?: string;
      /** Retail hardening 2026-11-28 — one per action, kept across its retries, so a repeat adds nothing twice. */
      idempotencyKey?: string;
      /** Jira GRW-783 — "Received" of a product kept by date: the dates on the packs, adding up to `qty`. */
      batches?: ReceivedDate[];
      /** Jira GRW-783 — the size that came (a product with sizes). */
      variantId?: string;
    },
  ) => post<Product>(`/api/v1/products/${id}/movements`, body),
  /** Jira GRW-574 (0122) — move N of a product to another branch: transfer_out here, transfer_in there, one transfer_id. */
  transferProduct: (id: string, body: { toLocationId: string; qty: number; note?: string; idempotencyKey?: string }) =>
    post<{ transferId: string; from: Product; to: Product }>(`/api/v1/products/${id}/transfer`, body),
  /** Jira GRW-601 — move sizes of a product to another branch: a number for each size, one transfer, both ledgers naming the size. */
  transferSizes: (id: string, body: { toLocationId: string; sizes: Array<{ variantId: string; qty: number }>; note?: string; idempotencyKey?: string }) =>
    post<{ transferId: string; from: Product; to: Product; moved: Array<{ variantId: string; label: string; qty: number }> }>(`/api/v1/products/${id}/transfer`, body),
  /** Jira GRW-598 — a product's options and sizes, in one read, with the `version` the next save sends back. */
  productSizes: (id: string) => get<ProductSizes>(`/api/v1/products/${id}/sizes`),
  /**
   * Jira GRW-598 — the whole sizes grid in ONE save: the options and every size, all or none. A size with no cell is
   * retired, a blank cell makes nothing, and a save from a screen that is out of date is refused (409, with what is there now).
   */
  /** Owner, 26 Dec 2026 — one size's own price or cost, from "Price by size" on the product (null = follow the product). */
  updateSize: (id: string, variantId: string, body: { priceMinor?: number | null; costMinor?: number | null }) =>
    patch<Size>(`/api/v1/products/${id}/variants/${variantId}`, body),
  saveSizeGrid: (id: string, body: { axes: SizeAxis[]; cells: SizeGridCell[]; version?: string; seen?: SizeSeen[] }) => put<ProductSizes>(`/api/v1/products/${id}/variants`, body),
  /** Jira GRW-574 (0123) — the branch's shelf for a stock take pass, and saving the pass in one transaction. */
  stockTakeProducts: (location: string) => get<Product[]>(`/api/v1/products/stock-take?location=${encodeURIComponent(location)}`),
  saveStockTake: (location: string, body: { counts: { productId: string; count: number }[]; sizes?: { variantId: string; count: number }[]; note?: string }) =>
    post<StockTakeResult>('/api/v1/products/stock-take', { ...body, locationId: location }),
  /** Jira GRW-602 (0134) — the numbers typed into this branch's stock take and not yet committed, kept on the server. */
  stockTakeDraft: (location: string) => get<StockTakeDraft>(`/api/v1/products/stock-take/draft?location=${encodeURIComponent(location)}`),
  saveStockTakeDraft: (location: string, body: { products: Record<string, string>; sizes: Record<string, string> }) =>
    put<void>(`/api/v1/products/stock-take/draft?location=${encodeURIComponent(location)}`, body),
  clearStockTakeDraft: (location: string) => del<void>(`/api/v1/products/stock-take/draft?location=${encodeURIComponent(location)}`),
  /**
   * Jira GRW-375 — services closest in MEANING to what was typed. 503 means
   * embeddings are not configured (prod today) or the provider is away; the
   * caller keeps using the browser's own spelling-tolerant matching.
   */
  suggestCatalog: (q: string, location?: string, signal?: AbortSignal) =>
    get<{ hits: Array<{ serviceId: string; score: number }>; floors?: { rescue: number; withMatches: number } }>(
      // Jira GRW-379 — the branch the list is for, so a suggestion is never a service sold elsewhere.
      `/api/v1/catalog/suggest?q=${encodeURIComponent(q)}${location ? `&location=${encodeURIComponent(location)}` : ''}`,
      signal,
    ),
  /**
   * Everyone, or — with `service` (Jira GRW-461) — only the people who can do that one thing.
   *
   * The same question the walk-in write asks before it picks a chair, so a screen can ask it first instead of
   * offering a stylist the save will refuse with "No staff member can perform that service".
   */
  providers: (opts?: { service?: string; location?: string | null }) => {
    const q = new URLSearchParams();
    if (opts?.service) q.set('service', opts.service);
    if (opts?.location) q.set('location', opts.location);
    const qs = q.toString();
    return get<Provider[]>(`/api/v1/providers${qs ? `?${qs}` : ''}`);
  },
  /**
   * GRW-170 — the register for a day or a range, including everybody nobody
   * marked. `location` is Jira GRW-249 — one branch's register; a receptionist
   * has one already and this is ignored for them.
   */
  attendance: (date: string, to?: string, providerId?: string, location?: string | null) =>
    get<AttendanceRegister>(
      `/api/v1/attendance?date=${encodeURIComponent(date)}` +
        `${to ? `&to=${encodeURIComponent(to)}` : ''}` +
        `${providerId ? `&providerId=${encodeURIComponent(providerId)}` : ''}` +
        `${location ? `&location=${encodeURIComponent(location)}` : ''}`,
    ),
  markAttendance: (input: {
    providerId: string;
    date: string;
    status: string;
    inTime?: string | null;
    outTime?: string | null;
    note?: string | null;
    /**
     * Jira GRW-563 — where the desk's own device is, when its branch is fenced (`fenceApplies`).
     * The API has always read these; nothing sent them, so every row a fenced branch's desk typed was
     * written `pending` and waited for the owner — including each one of a "Mark everyone present".
     */
    lat?: number;
    lng?: number;
    accuracyM?: number | null;
  }) => put<AttendanceRow>('/api/v1/attendance', input),
  clearAttendance: (providerId: string, date: string) =>
    del<{ ok: true }>(`/api/v1/attendance?providerId=${encodeURIComponent(providerId)}&date=${encodeURIComponent(date)}`),
  /*
   * Jira GRW-563 — a stylist's own day from her own phone. The body is only what the phone said; `{}` when it
   * said nothing. No provider and no branch: both come from the session, and the fence is her own branch's.
   */
  selfCheckIn: (fix: GeoFix | null) => post<SelfMarkResult>('/api/v1/attendance/self/in', fix ?? {}),
  selfCheckOut: (fix: GeoFix | null) => post<SelfMarkResult>('/api/v1/attendance/self/out', fix ?? {}),
  /** Jira GRW-563 — marks waiting for a decision; a desk's own branch, the owner's picked one (null: every branch). */
  pendingAttendance: (location?: string | null) =>
    get<{ count: number; rows: PendingAttendanceRow[] }>(`/api/v1/attendance/pending${location ? `?location=${encodeURIComponent(location)}` : ''}`),
  decideAttendance: (id: string, decision: 'approved' | 'rejected', reason?: 'not_at_branch' | 'wrong_time' | 'other') =>
    post<{ row: AttendanceRow; needsMoving: number; pending: number }>(`/api/v1/attendance/${encodeURIComponent(id)}/approval`, { decision, ...(reason ? { reason } : {}) }),
  /**
   * GRW-168 — the roster's rostered minutes over a day range, already scoped
   * to the caller. The "busy" figure's denominator; see the route for why it
   * is not computed in the browser.
   */
  capacity: (date: string, to?: string) =>
    get<Capacity>(`/api/v1/capacity?date=${encodeURIComponent(date)}${to ? `&to=${encodeURIComponent(to)}` : ''}`),
  /** `date` alone = one day; `date` + `to` = an inclusive day range (the Bookings From/To filter). */
  appointments: (
    date?: string,
    to?: string,
    providerId?: string,
    customerId?: string,
    /** `'queue'` — QA 13 Nov 2026, bug 10: the till's token queue, today's orders without amounts for a desk the takings are not opened to. */
    opts?: { includeSales?: boolean | 'queue' },
  ) => {
    const params = new URLSearchParams();
    if (date) params.set('date', date);
    if (to) params.set('to', to);
    if (providerId) params.set('providerId', providerId);
    if (customerId) params.set('customerId', customerId);
    if (opts?.includeSales) params.set('includeSales', opts.includeSales === 'queue' ? 'queue' : '1');
    const qs = params.toString();
    return get<Appointment[]>(`/api/v1/appointments${qs ? `?${qs}` : ''}`);
  },
  /** Jira GRW-222 — the owner's Home. `location` null or absent means the whole business. */
  home: (period: HomePeriod = 'today', location?: string | null) =>
    get<HomeOverview>(`/api/v1/home?period=${period}${location ? `&location=${encodeURIComponent(location)}` : ''}`),
  /** Jira GRW-609 — a shop's Home in one read. `location` null or absent means every branch (the owner); the front desk's is its own. */
  shopHome: (location?: string | null) => get<ShopHome>(`/api/v1/home/shop${location ? `?location=${encodeURIComponent(location)}` : ''}`),
  /**
   * Jira GRW-614 — the Orders list: one page, filtered and searched by the SERVER. `channel` and `status` are the API's
   * own values, comma-separated for several (`new,packed` is "still to send"); `location` absent is every branch.
   *
   * `customerId` narrows it to one client, for the "See orders" on their card. By id, never by name: `q` matches text,
   * so two guests called Sharma would read as one person and a renamed client would stop matching their own orders.
   */
  orders: (args: { channel?: string; status?: string; q?: string; type?: string; customerId?: string; page?: number; pageSize?: number; location?: string | null } = {}) => {
    const params = new URLSearchParams();
    if (args.channel) params.set('channel', args.channel);
    if (args.status) params.set('status', args.status);
    if (args.q) params.set('q', args.q);
    if (args.type) params.set('type', args.type);
    if (args.customerId) params.set('customerId', args.customerId);
    if (args.page && args.page > 1) params.set('page', String(args.page));
    if (args.pageSize != null) params.set('pageSize', String(args.pageSize));
    if (args.location) params.set('location', args.location);
    const qs = params.toString();
    return get<OrdersPage>(`/api/v1/orders${qs ? `?${qs}` : ''}`);
  },
  /** Jira GRW-615 — one order, whole: its lines, its history, who it is for, and the moves it may be offered. */
  order: (id: string) => get<OrderDetail>(`/api/v1/orders/${encodeURIComponent(id)}`),
  /** Jira GRW-721 — take dishes off a table's unpaid bill: owner or manager, with a reason; the kitchen gets a cancel slip. */
  // Jira GRW-737 — `cooked`: asked only when the server answers `cooked_unknown` (a dish the kitchen was sent and never ticked Done).
  cancelBillItems: (saleId: string, lineIds: string[], reason: string, cooked?: boolean, some?: { qty: number; seenQty: number }, keys?: TableKeys) =>
    // Jira GRW-733 — `cancelSlips`: one per station a dish taken off went to (BR-03); `cancelSlip` is the first.
    // Jira GRW-747 — `some`: only this many of the ONE line come off, the line's qty as the screen saw it (a stale one is refused).
    post<{ saleId: string; totalMinor: number; cancelSlip: KitchenTicketDto | null; cancelSlips?: KitchenTicketDto[] }>(`/api/v1/counter-sales/${encodeURIComponent(saleId)}/cancel-items`, {
      lineIds,
      reason,
      ...(cooked === undefined ? {} : { cooked }),
      ...(some ? { qty: some.qty, seenQty: some.seenQty } : {}),
      ...keys,
    }),
  /** Jira GRW-720 — Dine-in to Takeaway or back after the order was taken: owner or manager, until the bill prints. */
  changeOrderType: (saleId: string, orderType: 'dine_in' | 'takeaway') =>
    put<{ orderType: 'dine_in' | 'takeaway'; packSlip: KitchenTicketDto | null; packSlips?: KitchenTicketDto[] }>(`/api/v1/counter-sales/${encodeURIComponent(saleId)}/order-type`, { orderType }),
  /**
   * Jira GRW-615 — move an order along. `expected` is the state this screen believes the order is in: when the order has
   * moved on elsewhere the API refuses with 409 and says where it is now, instead of overwriting the other desk.
   */
  /** Jira GRW-625 — try again to tell the marketplace what the shop decided about an order. One attempt, safe to repeat. */
  tellMarketplaceAgain: (id: string) => post<{ queued: number }>(`/api/v1/orders/${id}/tell-marketplace`, {}),
  /**
   * Jira GRW-613 — this buyer is somebody the shop already knows: attach the client.
   *
   * One order at a time and never a match we make for them (BR-02), so the id comes from a person choosing a name.
   * The route has been there since GRW-613 and nothing called it, which `ui-actions.test.ts` reported as a write the
   * desk is granted and is offered nowhere (review, 2026-10-22).
   */
  attachOrderClient: (id: string, customerId: string) =>
    post<{ id: string; clientId: string }>(`/api/v1/orders/${encodeURIComponent(id)}/client`, { customerId }),
  /** QA 2026-10-23 — `saleable` (came back only): what came back is returned too, back on the shelf or kept off it as damaged. */
  // Jira GRW-737 — `cooked`: sent only when a cancel answered `cooked_unknown` (a dish the kitchen was sent and never ticked Done).
  moveOrder: (id: string, status: string, expected: string, extra: { saleable?: boolean; cooked?: boolean } = {}) =>
    patch<{ id: string; status: string; moved: boolean; cameBack?: { recorded: boolean; units: number; detail?: string } }>(
      `/api/v1/orders/${encodeURIComponent(id)}/status`,
      { status, expected, ...extra },
    ),
  /** Jira GRW-619 — import an order report: the marketplace is chosen by the owner and sent with it; one request, whole orders, importing it twice changes nothing. */
  importOrdersFile: (channel: 'flipkart' | 'amazon', file: File, idempotencyKey: string) =>
    uploadFile<ImportSummary>(`/api/v1/marketplace-imports?channel=${channel}&idempotencyKey=${encodeURIComponent(idempotencyKey)}`, 'file', file),
  importOrdersText: (channel: 'flipkart' | 'amazon', text: string, idempotencyKey: string) => post<ImportSummary>('/api/v1/marketplace-imports', { channel, text, idempotencyKey }),
  /** Jira GRW-641 — which branch each marketplace sells from, and the branches it could. */
  channelBranches: () => get<ChannelBranches>('/api/v1/channels'),
  setChannelBranch: (channel: 'flipkart' | 'amazon', locationId: string) => put<SetChannelBranchResult>(`/api/v1/channels/${channel}/branch`, { locationId }),
  // Jira GRW-621 — a marketplace's seller keys. Write-only: nothing here can read a value back.
  channelKeys: (channel: 'flipkart' | 'amazon') => get<ChannelConnection>(`/api/v1/channels/${channel}/status`),
  saveChannelKeys: (channel: 'flipkart' | 'amazon', fields: Record<string, string>) => put<SaveChannelKeysResult>(`/api/v1/channels/${channel}/credentials`, { fields }),
  checkChannelKeys: (channel: 'flipkart' | 'amazon') => post<ChannelCheckResult>(`/api/v1/channels/${channel}/check`, {}),
  /** Jira GRW-623 — when each connected marketplace's orders were last brought in. Owner and manager only. */
  channelOrdersStatus: () => get<{ channels: ChannelOrdersLine[] }>('/api/v1/channels/pull-status'),
  /** Jira GRW-626 — what is waiting for a marketplace and what failed, one page. Owner and manager only. */
  channelQueue: (channel: 'flipkart' | 'amazon', page: number, pageSize = 10) => get<ChannelQueuePage>(`/api/v1/channels/${channel}/queue?page=${page}&pageSize=${pageSize}`),
  /** Jira GRW-626 — try everything that stopped or is waiting on a backoff again. Safe to repeat. */
  retryChannelQueue: (channel: 'flipkart' | 'amazon') => post<{ sizes: number; messages: number }>(`/api/v1/channels/${channel}/retry`, {}),
  /** Jira GRW-624 — how many of each size to keep back from online orders. */
  setStockBuffer: (channel: 'flipkart' | 'amazon', buffer: number) => put<SetStockBufferResult>(`/api/v1/channels/${channel}/stock-buffer`, { buffer }),
  /** Jira GRW-637 — the refunds recorded on online orders, one row per refund; a record, never an instruction. */
  refundsReport: (q: { range: SellersRange; channel?: string; location?: string; page?: number; pageSize?: number }) => {
    const p = new URLSearchParams(sellersParams({ range: q.range, location: q.location, page: q.page, pageSize: q.pageSize }));
    if (q.channel) p.set('channel', q.channel);
    return get<RefundsReportPage>(`/api/v1/reports/refunds?${p.toString()}`);
  },
  /** Jira GRW-637 — the same refunds as a file; the server writes it. */
  refundsCsv: async (q: { range: SellersRange; channel?: string; location?: string }): Promise<string> => {
    const p = new URLSearchParams(sellersParams({ range: q.range, location: q.location }));
    if (q.channel) p.set('channel', q.channel);
    const path = `/api/v1/reports/refunds/export?${p.toString()}`;
    const res = await apiFetch(`${API_URL}${path}`, { cache: 'no-store', headers: await authHeaders() });
    if (!res.ok) throw await apiError(res, path);
    return res.text();
  },
  /** Jira GRW-635 — what came back and why, by reason, with a parcel that never arrived apart. */
  // Owner, 2026-11-28 — the shop's Reports › Returns tab asks for its two dates (`range: 'custom'`), as the other tabs do.
  returnsReport: (q: { range: SellersRange | 'custom'; from?: string; to?: string; location?: string }) =>
    get<ReturnsReportPage>(`/api/v1/reports/returns?${sellersParams({ range: q.range as SellersRange, location: q.location, from: q.from, to: q.to })}`),
  /** Jira GRW-591 — the counter report: what was taken, what earned it, when the rush was, what changed. */
  counterReport: (q: { range: ReportRangeKey; location?: string | null; from?: string; to?: string }) =>
    get<CounterReportPage>(`/api/v1/reports/counter?${sellersParams({ range: q.range, location: q.location ?? undefined, from: q.from, to: q.to })}`),
  /** Jira GRW-758 — the restaurant's Reports tabs, over two dates (inclusive) and a branch. */
  restaurantReport: <T>(tab: 'overview' | 'sales' | 'items' | 'cancelled' | 'tips' | 'customers', q: { from: string; to: string; location?: string | null }) =>
    get<T>(`/api/v1/reports/restaurant/${tab}?${new URLSearchParams({ range: 'custom', from: q.from, to: q.to, ...(q.location ? { location: q.location } : {}) }).toString()}`),
  /** The salon's Reports tabs, in the restaurant's layout, over two dates (inclusive) and a branch. */
  salonReport: <T>(tab: 'overview' | 'sales' | 'services' | 'team' | 'chairs' | 'clients' | 'loyalty' | 'tips', q: { from: string; to: string; location?: string | null }) =>
    get<T>(`/api/v1/reports/salon/${tab}?${new URLSearchParams({ range: 'custom', from: q.from, to: q.to, ...(q.location ? { location: q.location } : {}) }).toString()}`),
  /** Owner, 2026-11-14 — a counter business's profit, discounts and payments, over the same range as the counter report. */
  /*
   * Jira GRW-789 — Expenses. The report reads the same dates and branch as the money reports; a bill photo goes up after
   * the save (as a stock-in's does), so a failed upload never costs the expense.
   */
  expensesReport: (q: MoneyReportQuery & { deleted?: boolean }) => {
    const p = new URLSearchParams({ from: q.from, to: q.to });
    if (q.location) p.set('locationId', q.location);
    if (q.deleted) p.set('deleted', '1');
    return get<ExpensesReportPage>(`/api/v1/expenses?${p.toString()}`);
  },
  createExpense: (body: ExpenseInput) => post<Expense>('/api/v1/expenses', body),
  updateExpense: (id: string, body: Partial<ExpenseInput>) => patch<Expense>(`/api/v1/expenses/${encodeURIComponent(id)}`, body),
  deleteExpense: (id: string) => del<void>(`/api/v1/expenses/${encodeURIComponent(id)}`),
  restoreExpense: (id: string) => post<Expense>(`/api/v1/expenses/${encodeURIComponent(id)}/restore`, {}),
  uploadExpensePhoto: (id: string, file: File) => uploadFile<Expense>(`/api/v1/expenses/${encodeURIComponent(id)}/photo`, 'photo', file),
  expensePayees: (location: string) => get<ExpensePayees>(`/api/v1/expenses/payees?locationId=${encodeURIComponent(location)}`),
  expenseSettings: () => get<ExpenseSettings>('/api/v1/settings/expenses'),
  setExpenseSettings: (body: ExpenseSettings) => put<ExpenseSettings>('/api/v1/settings/expenses', body),
  profitReport: (q: MoneyReportQuery) => get<ProfitReportPage>(`/api/v1/reports/profit?${moneyParams(q)}`),
  discountReport: (q: MoneyReportQuery) => get<DiscountReportPage>(`/api/v1/reports/discounts?${moneyParams(q)}`),
  paymentsReport: (q: MoneyReportQuery) => get<PaymentsReportPage>(`/api/v1/reports/payments?${moneyParams(q)}`),
  /** Jira GRW-739 — food cost by day and dish, and wastage / what counts found missing. Up to 92 days; money roles only. */
  foodCostReport: (q: MoneyReportQuery) => get<FoodCostReportPage>(`/api/v1/reports/food-cost?${moneyParams(q)}`),
  stockLossReport: (q: MoneyReportQuery) => get<StockLossReportPage>(`/api/v1/reports/stock-loss?${moneyParams(q)}`),
  /** Jira GRW-634 — what was billed on each channel over a range, beside the period before; billed, not received. */
  byChannel: (q: { range: ReportRangeKey; location?: string; from?: string; to?: string }) =>
    get<ByChannelPage>(`/api/v1/reports/by-channel?${sellersParams({ range: q.range, location: q.location, from: q.from, to: q.to })}`),
  /** Jira GRW-658 — what each delivery app should pay over a range, after the commission the owner has set for it. An estimate. */
  deliveryAppTally: (q: { range: DeliveryTallyRange; location?: string | null }) =>
    get<DeliveryAppTally>(`/api/v1/delivery-apps/tally?${new URLSearchParams({ range: q.range, ...(q.location ? { location: q.location } : {}) }).toString()}`),
  /** Jira GRW-658 — the owner's commission for one app, in percent to two places (null clears it). */
  /** Owner, 2026-12-17 — `fillPast` also gives it to this app's past orders that have none; `withoutCommission` is how many are left. */
  setDeliveryAppCommission: (app: 'swiggy' | 'zomato', percent: number | null, fillPast?: boolean) =>
    put<{ app: string; commissionBp: number | null; filled: number; withoutCommission: number }>(`/api/v1/delivery-apps/${app}/commission`, fillPast ? { percent, fillPast } : { percent }),
  /** Jira GRW-794 — check one weekly payout file from an app, for one branch. Refusals come back as ApiError with the plain reason. */
  /** Owner, 2026-12-17 — read a payout file and say how it was read; nothing is kept. */
  previewPayoutFile: (app: PayoutApp, locationId: string, file: File) =>
    uploadFile<PayoutPreview>(`/api/v1/delivery-apps/${app}/payout-files?${new URLSearchParams({ locationId, preview: '1' }).toString()}`, 'file', file),
  uploadPayoutFile: (app: PayoutApp, locationId: string, file: File) =>
    uploadFile<PayoutUploadResult>(`/api/v1/delivery-apps/${app}/payout-files?${new URLSearchParams({ locationId }).toString()}`, 'file', file),
  /** Jira GRW-794 — the payout check for a period (the latest checked file's, when none is named). */
  payoutCheck: (q: { from?: string; to?: string; location?: string | null; app?: PayoutApp | 'all' }) =>
    get<PayoutCheckPage>(`/api/v1/delivery-apps/payout-check?${payoutParams(q)}`),
  /** Jira GRW-794 — a page of orders in one group, or in Needs a look. */
  payoutOrders: (q: { from: string; to: string; location?: string | null; app?: PayoutApp | 'all'; group: string; page: number }) =>
    get<PayoutOrdersPage>(`/api/v1/delivery-apps/payout-check/orders?${payoutParams(q)}`),
  /** Jira GRW-794 — the same orders as a spreadsheet the owner can send the app. */
  payoutOrdersCsv: (q: { from: string; to: string; location?: string | null; app?: PayoutApp | 'all'; group: string }) =>
    getText(`/api/v1/delivery-apps/payout-check/orders.csv?${payoutParams(q)}`),
  /** Jira GRW-633 — what to order before the season, size by size: last year's sales in the same days, less the shelf. */
  reorder: (q: ReorderQuery) => get<ReorderPage>(`/api/v1/reports/reorder?${reorderParams(q)}`),
  /** Jira GRW-633 — the owner's own number over a suggestion (null clears it). `typed` (2026-12-29): the API keeps the last typed on a device; an older API does not read it. */
  setReorderOverride: (body: { keyId: string; from: string; to: string; qty: number | null; typed: { on: string; no: number } }) => put<{ keyId: string; qty: number | null }>('/api/v1/reports/reorder/override', body, true),
  /** Jira GRW-633 — each category's lead time and coverage at one branch. */
  reorderRules: (location: string) => get<ReorderRules>(`/api/v1/reports/reorder/rules?location=${encodeURIComponent(location)}`),
  setReorderRule: (body: { categoryId: string; leadDays: number | null; coverDays: number | null }) => put<ReorderRule>('/api/v1/reports/reorder/rules', body),
  /** Jira GRW-633 — the list as a file, with the owner's own numbers; the server writes it. */
  reorderCsv: async (q: Omit<ReorderQuery, 'page' | 'pageSize' | 'ids'>): Promise<string> => {
    const path = `/api/v1/reports/reorder/export?${reorderParams(q)}`;
    const res = await apiFetch(`${API_URL}${path}`, { cache: 'no-store', headers: await authHeaders() });
    if (!res.ok) throw await apiError(res, path);
    return res.text();
  },
  /** Jira GRW-632 — the sizes that sold in a window, beside the same window a year earlier. */
  bestSellers: (q: SellersQuery) => get<BestSellersPage>(`/api/v1/reports/best-sellers?${sellersParams(q)}`),
  /** Jira GRW-632 — the sizes on the shelf that did not sell in a window, the longest-unsold first. */
  deadStock: (q: SellersQuery) => get<DeadStockPage>(`/api/v1/reports/dead-stock?${sellersParams(q)}`),
  /** Jira GRW-631 — the shelf size by size with its worth at cost; one page of styles, the totals over all of them. */
  stockReport: (q: StockReportQuery) => get<StockReportPage>(`/api/v1/reports/stock?${stockReportParams(q)}`),
  /** Jira GRW-631 — the same report as a file: the server writes it, so the file can never be a second answer. */
  stockReportCsv: async (q: Omit<StockReportQuery, 'page' | 'pageSize' | 'filter'>): Promise<string> => {
    const path = `/api/v1/reports/stock/export?${stockReportParams(q)}`;
    const res = await apiFetch(`${API_URL}${path}`, { cache: 'no-store', headers: await authHeaders() });
    if (!res.ok) throw await apiError(res, path);
    return res.text();
  },
  /** Jira GRW-620 — the codes holding marketplace orders back, grouped by code and paged on the server. */
  heldCodes: (q: { channel?: 'flipkart' | 'amazon'; q?: string; page?: number; pageSize?: number }) => {
    const p = new URLSearchParams();
    if (q.channel) p.set('channel', q.channel);
    if (q.q?.trim()) p.set('q', q.q.trim());
    p.set('page', String(q.page ?? 1));
    p.set('pageSize', String(q.pageSize ?? 10));
    return get<HeldPage>(`/api/v1/marketplace-imports/held?${p.toString()}`);
  },
  releaseHeld: (channel: 'flipkart' | 'amazon', codes?: string[]) => post<ReleaseResult>('/api/v1/marketplace-imports/held/release', { channel, codes }),
  dismissHeld: (channel: 'flipkart' | 'amazon', code: string, reason: string) =>
    post<ReleaseResult & { dismissedLines: number; closedOrders: number }>('/api/v1/marketplace-imports/held/dismiss', { channel, code, reason }),
  /** The shelf's sizes whose product name contains `q`, to pick the one a code points at — searched on the server, a page at a time. */
  sizesToMap: (channel: 'flipkart' | 'amazon', q: string) => get<{ rows: SizeToMap[]; total: number }>(`/api/v1/marketplace-codes/unmapped?channel=${channel}&all=1&q=${encodeURIComponent(q)}&pageSize=12`),
  /** Jira GRW-618 — a marketplace's own codes: one page, by channel and product. A product's codes are few, so the screen pages through them. */
  marketplaceCodes: (q: { channel?: 'flipkart' | 'amazon'; productId?: string; page?: number; pageSize?: number }) => {
    const p = new URLSearchParams();
    if (q.channel) p.set('channel', q.channel);
    if (q.productId) p.set('productId', q.productId);
    p.set('page', String(q.page ?? 1));
    p.set('pageSize', String(q.pageSize ?? 100));
    return get<MarketplaceCodesPage>(`/api/v1/marketplace-codes?${p.toString()}`);
  },
  /** Add, repoint or paste many — one request, one transaction: all of it or none. */
  saveMarketplaceCodes: (body: SaveCodesBody) => put<SaveCodesResult>('/api/v1/marketplace-codes', body),
  deleteMarketplaceCode: (id: string) => del<{ id: string; deleted: boolean }>(`/api/v1/marketplace-codes/${encodeURIComponent(id)}`),
  /** Jira GRW-617 — swap a size on an order. The quote runs the whole swap and rolls it back: the sheet states the server's difference, never its own. */
  exchangeQuote: (id: string, body: ExchangeBody) => post<ExchangeResult>(`/api/v1/orders/${encodeURIComponent(id)}/exchange/quote`, body),
  exchangeOrder: (id: string, body: ExchangeBody) => post<ExchangeResult>(`/api/v1/orders/${encodeURIComponent(id)}/exchange`, body),
  /** Jira GRW-222 — the walk-in queue. Adding is the arrival; giving to staff is the start. */
  // Jira GRW-244 — `location`: one branch's queue (owner); a receptionist's is their own.
  walkInQueue: (location?: string | null) => get<QueueEntry[]>(`/api/v1/walk-in-queue${atBranch(location)}`),
  addToQueue: (input: { customerId?: string; customerName?: string; customerPhone?: string; /** May be empty (GRW-284). */ serviceIds: string[]; offerId?: string; idempotencyKey?: string; location?: string }) =>
    post<QueueEntry>('/api/v1/walk-in-queue', input),
  /** Jira GRW-284 — `serviceIds` only when the token was issued by name alone. */
  giveToStaff: (entryId: string, schedulableId: string, serviceIds?: string[]) =>
    post<{ appointmentId: string; schedulableId: string; startAt: string; endAt: string; overlapping: boolean }>(`/api/v1/walk-in-queue/${entryId}/give`, {
      schedulableId,
      ...(serviceIds?.length ? { serviceIds } : {}),
    }),
  queueEntryLeft: (entryId: string) => post<{ status: 'left' }>(`/api/v1/walk-in-queue/${entryId}/left`, {}),
  /** Jira GRW-403 — today's tokens with their state. `location`: one branch (owner); a front desk's is their own. */
  tokensToday: (location?: string | null) => get<TokenBoard>(`/api/v1/tokens/today${atBranch(location)}`),
  /** Jira GRW-405 — a booked client has arrived: today's token for that booking (the same one again on a repeat). */
  markArrived: (appointmentId: string) => post<{ id: string; tokenNo: number | null; created: boolean }>('/api/v1/tokens', { appointmentId }),
  /** Both shapes come back from this one route; `kind` says which (a shop's day has no bookings in it). */
  daySummary: (location?: string | null) =>
    get<DaySummary | ShopDaySummary>(`/api/v1/home/day-summary${location ? `?location=${encodeURIComponent(location)}` : ''}`),
  /**
   * Reports. Under /reports/, never /analytics/ — this is fetched from the
   * browser on every tab and range change, and that path segment is a common
   * ad-blocker pattern.
   */
  reportsOverview: (r: ReportRangeKey, c: boolean, f?: string, t?: string, b?: string | null) => reportGet<ReportOverview>('overview', r, c, f, t, undefined, b),
  // Jira GRW-393 — the drawer offers the report's own branch.
  reportFilterOptions: (branch?: string | null) =>
    get<ReportFilterOptions>(`/api/v1/reports/filters${branch ? `?location=${encodeURIComponent(branch)}` : ''}`),
  reportsRevenue: (r: ReportRangeKey, c: boolean, f?: string, t?: string, x?: ReportFilters, b?: string | null) => reportGet<ReportRevenue>('revenue', r, c, f, t, x, b),
  reportsBookings: (r: ReportRangeKey, c: boolean, f?: string, t?: string, x?: ReportFilters, b?: string | null) => reportGet<ReportBookings>('bookings', r, c, f, t, x, b),
  reportsServices: (r: ReportRangeKey, c: boolean, f?: string, t?: string, x?: ReportFilters, b?: string | null) => reportGet<ReportServices>('services', r, c, f, t, x, b),
  reportsStaff: (r: ReportRangeKey, c: boolean, f?: string, t?: string, x?: ReportFilters, b?: string | null) => reportGet<ReportStaff>('staff', r, c, f, t, x, b),
  /** The What to do tab: this week, this month and today — no range to pick. */
  reportsTodo: (branch?: string | null) =>
    get<ReportTodo>(`/api/v1/reports/todo${branch ? `?location=${encodeURIComponent(branch)}` : ''}`),
  reportsCustomers: (r: ReportRangeKey, c: boolean, f?: string, t?: string, b?: string | null) => reportGet<ReportCustomers>('customers', r, c, f, t, undefined, b),
  /** One client's derived profile, for the card that opens from a row. */
  clientProfile: (id: string) => get<ClientProfile>(`/api/v1/reports/client/${id}`),
  /** Jira GRW-477 — `location` is the header's branch; absent means the whole business (a pinned role's own, server-side). */
  notifications: (limit = 20, location?: string | null) =>
    get<ActivityEvent[]>(`/api/v1/notifications?limit=${limit}${location ? `&location=${encodeURIComponent(location)}` : ''}`),
  /** Jira GRW-310 — an opaque string that changes when anything the live screens show changes. A timeout in the browser, so a stalled request cannot hold the poll shut. */
  liveVersion: (timeoutMs?: number) =>
    get<{ version: string }>('/api/v1/live-version', timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined).then((r) => r.version),
  /** Jira GRW-72 — Settings › Roles (a shop's owner). */
  roles: () => get<RolesPayload>('/api/v1/roles'),
  createRole: (body: RoleBody) => post<ShopRole>('/api/v1/roles', body),
  updateRole: (id: string, body: Partial<RoleBody>) => patch<ShopRole>(`/api/v1/roles/${encodeURIComponent(id)}`, body),
  deleteRole: (id: string) => del<void>(`/api/v1/roles/${encodeURIComponent(id)}`),
  teamInvites: () => get<{ invites: PendingInvite[] }>('/api/v1/team/invites'),
  /** `jointOwner: true` makes a second OWNER: a phone and a name and nothing else, and only an owner may send it. */
  createTeamInvite: (body: { phone: string; providerId?: string | null; role?: 'staff' | 'receptionist'; locationId?: string | null; name?: string | null; tenantRoleId?: string; jointOwner?: true }) =>
    post<CreatedInvite>('/api/v1/team/invites', body),
  teamMembers: () => get<{ members: TeamMember[] }>('/api/v1/team/members'),
  setTeamMemberBranch: (userId: string, locationId: string) =>
    patch<{ ok: true }>(`/api/v1/team/members/${userId}`, { locationId }),
  /** Jira GRW-73 — give a member a role, or take theirs away with null. */
  setTeamMemberRole: (userId: string, tenantRoleId: string | null) => patch<{ ok: true }>(`/api/v1/team/members/${userId}`, { tenantRoleId }),
  revokeTeamInvite: (id: string) => del<{ ok: true }>(`/api/v1/team/invites/${id}`),
  /** Jira GRW-470 — take a receptionist's or stylist's login away from this business. */
  removeTeamMember: (userId: string) => del<{ ok: true }>(`/api/v1/team/members/${userId}`),
  // Jira GRW-230 — `location`: that branch's settings; omitted: the business defaults.
  settings: (location?: string | null) => get<SettingsSummary>(`/api/v1/settings${atBranch(location)}`),
  resetBranchSettings: (location: string, keys: string[]) =>
    post<SettingsSummary>(`/api/v1/settings/branch-reset${atBranch(location)}`, { keys }),
  /** Jira GRW-396 — this branch's saved values for these keys become every branch's. */
  applyBranchSettingsToAll: (location: string, keys: string[]) =>
    post<SettingsSummary>(`/api/v1/settings/apply-to-all${atBranch(location)}`, { keys }),
  updateProfile: (body: {
    name?: string;
    timezone?: string;
    phone?: string;
    description?: string;
    googleReviewUrl?: string;
    /** Owner, 2026-12-26 — '' clears each. */
    instagramUrl?: string;
    facebookUrl?: string;
    thankYouNote?: string;
    /** Jira GRW-713 — 14 digits, or '' to clear. */
    fssaiLicense?: string;
    locationName?: string;
    addressLine1?: string;
    addressCity?: string;
  }, location?: string | null) => patch<SettingsSummary>(`/api/v1/settings/profile${atBranch(location)}`, body),
  branchSettings: () => get<{ branches: BranchSettings[] }>('/api/v1/settings/branches'),
  // Jira GRW-246 — the owner closes a branch, or makes one main; the close shows the new bill first (GRW-240).
  branchClosePreview: (id: string) => get<BranchClosePreview>(`/api/v1/settings/branches/${id}/close-preview`),
  closeBranch: (id: string, reason: string) => post<{ branches: BranchSettings[] }>(`/api/v1/settings/branches/${id}/close`, { reason }),
  makeMainBranch: (id: string, reason: string) => post<{ branches: BranchSettings[] }>(`/api/v1/settings/branches/${id}/make-main`, { reason }),
  updateBranch: (
    id: string,
    body: {
      name?: string;
      addressLine1?: string;
      addressCity?: string;
      /** Jira GRW-563 — the attendance fence: a pin (null clears it), or a pasted maps link; radius and the switches. */
      geoPin?: { lat: number; lng: number } | null;
      geoLink?: string;
      geoRadiusM?: number;
      geoEnabled?: boolean;
      geoDeskApproves?: boolean;
    },
  ) =>
    patch<{ branch: BranchSettings }>(`/api/v1/settings/branches/${id}`, body),
  uploadBusinessLogo: (file: File) => uploadFile<SettingsSummary>('/api/v1/settings/logo', 'logo', file),
  /** Jira GRW-728 — the owner takes the logo off; bills print the name alone again. */
  removeBusinessLogo: () => del<SettingsSummary>('/api/v1/settings/logo'),
  /** Jira GRW-728 — the logo as a data URI, for what draws it on a canvas (the print preview, the shared bill image). */
  businessLogo: () => get<{ logo: string | null }>('/api/v1/logo'),
  /*
   * The payment QR a salon holds up at the till — the business's, and a branch's own.
   *
   * All four answer with the same shape, so one screen state is replaced by one
   * response and nothing has to be re-fetched after a change.
   */
  paymentQr: () => get<PaymentQrState>('/api/v1/settings/payment-qr'),
  uploadPaymentQr: (file: File) => uploadFile<PaymentQrState>('/api/v1/settings/payment-qr', 'qr', file),
  removePaymentQr: () => del<PaymentQrState>('/api/v1/settings/payment-qr'),
  /** Jira GRW-729 — save the UPI ID and payee name; an empty ID clears it. */
  saveUpiId: (body: { vpa: string; payee: string }) => put<PaymentQrState>('/api/v1/settings/payment-qr/upi', body),
  uploadBranchPaymentQr: (id: string, file: File) => uploadFile<PaymentQrState>(`/api/v1/settings/branches/${id}/payment-qr`, 'qr', file),
  removeBranchPaymentQr: (id: string) => del<PaymentQrState>(`/api/v1/settings/branches/${id}/payment-qr`),
  /** Jira GRW-582 — the summary the document screen's chrome needs; the document itself comes from /html. */
  document: (id: string) =>
    get<{
      id: string;
      number: string;
      docType: 'tax_invoice' | 'bill_of_supply' | 'receipt';
      status: 'issued' | 'cancelled';
      grandTotalMinor: number;
      businessName: string;
      customerName: string;
      customerPhone: string | null;
      /** Only where there is no name on it, for a login that may see it (owner, 2026-12-29): shown in the name's place. */
      customerNumber?: string;
      /** False when the server has no PDF renderer, so the screen does not offer a Download that cannot work. */
      pdfAvailable?: boolean;
    }>(`/api/v1/documents/${id}`),

  /** Jira GRW-582 — what the document for this bill would be. Asked before the button is offered, never after. */
  documentPreview: (visitKey: string) =>
    get<{
      docType: 'tax_invoice' | 'bill_of_supply' | 'receipt';
      showsTax: boolean;
      issued: { id: string; number: string } | null;
      /** Jira GRW-801 (AC-2) — the bill's own GST mode, as it was charged. Absent from an older API. */
      pricesIncludeTax?: boolean;
      totals?: { taxableMinor: number; cgstMinor: number; sgstMinor: number; igstMinor: number };
    }>(
      `/api/v1/bills/${visitKey}/document/preview`,
    ),
  /** Idempotent per bill: a second call answers with the document already issued. */
  /**
   * QA of the overnight stack (item 7) — `held`: the coupon or the counter's discount the guest is about to pay with, on
   * an unpaid table bill. The bill is printed with it (and its QR asks for what the payment will take); a print without
   * it replaces a paper that had one.
   */
  issueDocument: (visitKey: string, held?: { couponCode?: string; discountMinor?: number }) =>
    post<{ id: string; number: string; docType: string }>(`/api/v1/bills/${visitKey}/document`, held ?? {}),

  /**
   * Jira GRW-582 — a link the customer can open with no account. The token comes back once and only its hash is kept,
   * so asking again makes a new link; the ones already sent keep working until they run out on their own.
   */
  shareDocument: (id: string) => post<{ token: string; expiresAt: string }>(`/api/v1/documents/${id}/share`, {}),
  /** Jira GRW-674 (SEC-12) — every link of this document stops working now. `stopped` is how many were still live. */
  stopSharingDocument: (id: string) => del<{ ok: true; stopped: number }>(`/api/v1/documents/${id}/share`),

  /** Jira GRW-582 — Settings › GST. One Save; the API decides what belongs to the business and what to the branch. */
  updateGstSettings: (
    body: {
      status?: 'regular' | 'composition' | 'unregistered';
      gstin?: string;
      legalName?: string;
      registeredAddress?: string;
      invoicePrefix?: string;
      invoiceFooter?: string;
      /** Owner, 2026-12-01 — the return and exchange line; always the whole business's. */
      returnLine?: ReturnLine;
      branchState?: string;
      branchStateCode?: string;
      branchGstin?: string;
      /** Jira GRW-736 — prices include GST, or GST is added on top at the till. */
      pricesIncludeTax?: boolean;
      /** Jira GRW-736 — a rate per order type (basis points), null for the dish's own rate. */
      orderTypeRates?: { dine_in: number | null; takeaway: number | null; delivery: number | null };
    },
    location?: string | null,
  ) => patch<SettingsSummary>(`/api/v1/settings/gst${atBranch(location)}`, body),

  /**
   * Owner, 2026-12-26 — change a paid bill: a missed discount given back (and how), or the way it was paid put right. The
   * owner or a manager, within the return window. A bill already handed over answers 409 `document_issued` until acknowledged.
   */
  /** Review 2 — may THIS viewer edit this bill now, what an edit can discount, and the edits so far. Any key of the bill. */
  billEdit: (key: string) => get<BillEditState>(`/api/v1/sales/${encodeURIComponent(key)}/edit`),
  editBill: (
    saleId: string,
    body: {
      discountMinor?: number;
      refundMode?: 'cash' | 'card' | 'upi' | 'other';
      paidBy?: 'cash' | 'card' | 'upi' | 'other';
      reason?: string;
      acknowledgeIssuedDocument?: boolean;
      idempotencyKey?: string;
    },
  ) => post<{ beforeMinor: number; afterMinor: number; discountMinor: number; replayed: boolean }>(`/api/v1/sales/${encodeURIComponent(saleId)}/edit`, body),

  /** QA, 2026-12-29 — what that return would give back: asked before it is made, writes nothing. */
  quoteReturn: (visitKey: string, items: Array<{ productId: string; qty: number }>) =>
    post<ReturnQuote>(`/api/v1/sales/${encodeURIComponent(visitKey)}/returns/quote`, { items }),

  /** 0127 — return one or more products against a settled bill within the business's return window. */
  returnSaleProducts: (
    visitKey: string,
    body: {
      items: Array<{ productId: string; qty: number }>;
      restock?: boolean;
      reason?: string;
      /** Jira GRW-635 — why it came back, from the small set; "other" needs the words in `reasonText`. Optional at the counter. */
      reasonCode?: 'size' | 'not_as_described' | 'faulty' | 'wrong_item' | 'changed_mind' | 'other';
      reasonText?: string;
      /** How the refund was paid out. Required: the drawer has to balance. */
      refundMode: 'cash' | 'card' | 'upi' | 'other';
      /** Stable for one return, so a retry after a lost response returns nothing more. */
      idempotencyKey?: string;
      /** The desk has been told an issued invoice is not changed by this return. */
      acknowledgeIssuedDocument?: boolean;
      /** An owner may accept a return after the business's return window has ended. */
      overrideReturnWindow?: boolean;
      /** The sum the desk was shown: another one is refused (`refund_changed`), never recorded. */
      expectedRefundMinor?: number;
    },
  ) => post<ReturnSaleProductsResponse>(`/api/v1/sales/${encodeURIComponent(visitKey)}/returns`, body),

  updateBookingRules: (body: {
    slotGranularityMin?: number;
    slotPolicy?: 'fixed_grid' | 'gap_packed';
    minNoticeMin?: number;
    bookingHorizonDays?: number;
    cancellationCutoffMin?: number;
    staffSeesClientContact?: boolean;
    attendanceLateGraceMin?: number;
    productReturnWindowDays?: number;
    /** The hour the closing summary arrives, in the business's own timezone (0–23). */
    daySummaryHour?: number;
    reportAccess?: Record<string, string[]>;
    closedDates?: string[];
    /** Jira GRW-397 — every branch's closed days, a day at a time (business only). */
    closedDatesAdd?: string[];
    closedDatesRemove?: string[];
  }, location?: string | null) => patch<SettingsSummary>(`/api/v1/settings/booking${atBranch(location)}`, body),
  updateReminders: (reminderRules: Array<{ ruleKey: string; offsetMin: number; template: string }>, location?: string | null) =>
    patch<SettingsSummary>(`/api/v1/settings/reminders${atBranch(location)}`, { reminderRules }),
  updateOrgWorkingHours: (workingHours: Array<{ weekday: number; startTime: string; endTime: string }>, location?: string | null) =>
    patch<SettingsSummary>(`/api/v1/settings/working-hours${atBranch(location)}`, { workingHours }),
  providerDay: (providerId?: string, date?: string) =>
    get<ProviderDay>(
      `/api/v1/provider-day${providerId || date ? `?${new URLSearchParams({ ...(providerId ? { providerId } : {}), ...(date ? { date } : {}) })}` : ''}`,
    ),
  /*
   * Jira GRW-216 — takes no provider id, deliberately. The route reads the one
   * on the caller's own session, so asking for a colleague's earnings is not a
   * check the frontend could forget — it is a request that cannot be made.
   *
   * 403 when the owner has not turned this on for them, which the caller must
   * distinguish from zero earnings: a stylist on revenue share who saw a blank
   * would reasonably conclude none of their work had been recorded.
   */
  myEarnings: () => get<MyEarnings>('/api/v1/my-earnings'),
  /*
   * Jira GRW-218 — correcting a client.
   *
   * PATCH, and the body is built by the caller so that omitting a key means
   * "leave it alone" while an explicit null means "clear it". A walk-in may
   * legitimately have no name and no number, so those two cases must stay
   * distinguishable all the way to the column.
   */
  updateCustomer: (id: string, body: { name?: string | null; phone?: string | null; dontMessage?: boolean }) =>
    patch<{ id: string; name: string | null; waPhone: string | null; optedOut?: boolean }>(`/api/v1/customers/${id}`, body),
  /** Jira GRW-477 — the owner's delete, undoable for the grace period (`graceDays`), then the worker erases it. */
  deleteCustomer: (id: string) => del<{ status: 'erasure_requested'; graceDays: number }>(`/api/v1/customers/${id}`),
  restoreCustomer: (id: string) => post<{ status: 'restored' }>(`/api/v1/customers/${id}/restore`, {}),
  /** Jira GRW-378 — one branch's catalogue; the Services screen always names the branch it shows. */
  allServices: (location: string) => get<ServiceAdmin[]>(`/api/v1/services/all?location=${encodeURIComponent(location)}`),
  serviceCategories: (location?: string | null) =>
    get<ServiceCategory[]>(`/api/v1/service-categories${location ? `?location=${encodeURIComponent(location)}` : ''}`),
  /**
   * Jira GRW-428 — the Services screen's own category list: one branch, empty categories included.
   *
   * `serviceCategories` above is the picker's list and leaves an empty category out, which would make a
   * category the owner has just created disappear the moment the screen reloaded.
   */
  categoriesAtBranch: (location: string) =>
    get<ServiceCategoryAdmin[]>(`/api/v1/service-categories/all?location=${encodeURIComponent(location)}`),
  createCategory: (location: string, name: string) =>
    post<ServiceCategoryAdmin>('/api/v1/service-categories', { name, locationId: location }),
  renameCategory: (location: string, id: string, name: string) =>
    patch<ServiceCategoryAdmin>(`/api/v1/service-categories/${id}?location=${encodeURIComponent(location)}`, { name }),
  /** Answers how many services were left with no category — the number the confirmation promised. */
  deleteCategory: (location: string, id: string) =>
    del<{ released: number }>(`/api/v1/service-categories/${id}?location=${encodeURIComponent(location)}`),
  /**
   * Jira GRW-428 — retires several of one branch's services at once.
   *
   * Retire, not delete: a service is referenced by its bookings, its stylists' skills and any combo it is in.
   * A list with a service of another branch in it refuses the whole call rather than retiring the rest.
   */
  retireServices: (location: string, serviceIds: string[]) =>
    post<{ ok: true; retired: number }>('/api/v1/services/retire', { locationId: location, serviceIds }),
  /**
   * Jira GRW-431 — deletes several of one branch's services outright.
   *
   * Partial on purpose, unlike `retireServices`: a service inside a combo is the catalogue's own state, not a
   * broken request, so the rest go and `blocked` names the ones that did not with what is in their way.
   */
  deleteServices: (location: string, serviceIds: string[]) =>
    post<{
      ok: true;
      deleted: number;
      bookingsKept: number;
      blocked: Array<{ id: string; name: string; blockers: { offers: Array<{ id: string; title: string }>; questions: Array<{ id: string; label: string }>; waitingInQueue: number } }>;
    }>('/api/v1/services/delete', { locationId: location, serviceIds }),
  /** One service, gone for good. Its bookings keep the name and price they were taken at (Jira GRW-430). */
  deleteService: (location: string, id: string) =>
    del<{ ok: true; bookingsKept: number }>(`/api/v1/services/${id}?location=${encodeURIComponent(location)}`),
  /** The whole branch's order, every time: a partial list is refused rather than half-applied. */
  reorderCategories: (location: string, categoryIds: string[]) =>
    post<ServiceCategoryAdmin[]>('/api/v1/service-categories/reorder', { locationId: location, categoryIds }),
  createService: (location: string, body: ServiceInput) => post<ServiceAdmin>('/api/v1/services', { ...body, locationId: location }),
  /** Jira GRW-378 — copy all (no ids) or some of another branch's services here; names already here are skipped. */
  copyServicesFromBranch: (from: string, to: string, serviceIds?: string[]) =>
    post<{ added: number; skipped: string[] }>('/api/v1/services/copy-from-branch', {
      fromLocationId: from,
      toLocationId: to,
      ...(serviceIds ? { serviceIds } : {}),
    }),
  updateService: (id: string, body: Partial<ServiceInput>) => patch<ServiceAdmin>(`/api/v1/services/${id}`, body),
  seedCatalog: (location: string) => get<SeedCatalog>(`/api/v1/services/seed-catalog?location=${encodeURIComponent(location)}`),
  parseServiceSheet: (file: File) => uploadFile<{ headers: string[]; rows: string[][] }>('/api/v1/services/import/parse', 'file', file),
  importServices: (location: string, items: ServiceImportItem[]) =>
    post<{ created: number; repriced: number }>('/api/v1/services/import', { items, locationId: location }),
  serviceUsage: (id: string) => get<{ bookings: number; providers: number; offers: number }>(`/api/v1/services/${id}/usage`),
  providersOverview: () => get<ProvidersOverview>('/api/v1/providers/overview'),
  providerDetail: (id: string) => get<ProviderDetail>(`/api/v1/providers/${id}`),
  providerStats: (id: string) => get<ProviderStats>(`/api/v1/providers/${id}/stats`),
  createProvider: (body: {
    displayName: string;
    phone: string;
    /** Jira GRW-234 — which branch; omitted means the main branch. */
    locationId?: string;
    title?: string | null;
    bio?: string | null;
    languages?: string | null;
    hiredAt?: string | null;
    /** GRW-183 — omitted means "follows the salon's hours", which is what almost every new hire does. */
    usesOrgHours?: boolean;
    /**
     * GRW-22 — the wizard's steps 3 and 2, sent with step 1.
     *
     * Omitting `serviceIds` means EVERY active service; omitting
     * `workingHours` keeps GRW-183's "follow the salon". Both defaults exist so
     * that "Save & close" from step 1 leaves a usable stylist rather than one
     * who is in the team list and bookable for nothing.
     *
     * They travel with the create rather than as follow-up requests because a
     * create that succeeds and a follow-up that fails is exactly the half-made
     * record this ticket is about.
     */
    serviceIds?: string[];
    workingHours?: ProviderWorkingHourRow[];
  }) => post<ProviderDetail>('/api/v1/providers', body),
  updateProviderProfile: (
    id: string,
    body: {
      displayName?: string;
      title?: string | null;
      phone?: string | null;
      bio?: string | null;
      languages?: string | null;
      hiredAt?: string | null;
      active?: boolean;
      usesOrgHours?: boolean;
      /** Jira GRW-216 — absent leaves it alone; the server COALESCEs. */
      seesOwnRevenue?: boolean;
      /** Jira GRW-234 — move to another branch; absent leaves it where it is. */
      locationId?: string;
      /** Jira GRW-386 — on a move: their services matched by name at the new branch, or none. */
      skillsOnMove?: 'match' | 'none';
    },
    // Jira GRW-386 — on a move, the services the new branch has no match for.
  ) => patch<ProviderDetail & { unmatchedSkills?: string[] }>(`/api/v1/providers/${id}`, body),
  updateProviderWorkingHours: (id: string, workingHours: ProviderWorkingHourRow[]) =>
    patch<{ workingHours: ProviderWorkingHourRow[] }>(`/api/v1/providers/${id}/working-hours`, { workingHours }),
  setProviderAvailabilityToday: (id: string, unavailableToday: boolean) =>
    patch<{ unavailableToday: boolean }>(`/api/v1/providers/${id}/availability-today`, { unavailableToday }),
  updateProviderServices: (id: string, serviceIds: string[]) =>
    patch<{ serviceIds: string[] }>(`/api/v1/providers/${id}/services`, { serviceIds }),
  /**
   * `serviceId` may repeat — the API sums the chain into one span (GRW-199).
   *
   * Built with `URLSearchParams` and `append`, not interpolated: an array
   * dropped into a template literal comma-joins, which Fastify would parse as
   * ONE id containing a comma and the lookup would 404. Same trap `reportGet`
   * documents a few lines above for provider and service filters.
   */
  availability: (serviceId: string | string[], date: string, providerId = 'any', location?: string | null) => {
    const params = new URLSearchParams({ date, providerId });
    // Jira GRW-235 — free times at one branch; omitted: every branch.
    if (location) params.set('location', location);
    for (const id of ([] as string[]).concat(serviceId)) params.append('serviceId', id);
    return get<AvailabilityResponse>(`/api/v1/availability?${params.toString()}`);
  },
  createHold: (serviceId: string, startAt: string, providerId?: string) =>
    post<HoldResponse>('/api/v1/holds', { serviceId, startAt, providerId }),
  confirmAppointment: (args: {
    holdKey: string;
    serviceId: string;
    startAt: string;
    /** GRW-166 — both ABSENT when the salon withholds client identity from staff. */
    customerPhone?: string;
    customerName?: string;
  }) => post<ConfirmResponse>('/api/v1/appointments', args),
  /** Jira GRW-385 — `branch`: a branch's booking link, opened in the demo; the chat starts there without asking. */
  chatStart: (phone: string, name?: string, branch?: string) => post<ChatState>('/api/v1/chat/start', { phone, name, ...(branch ? { branch } : {}) }),
  chatTap: (phone: string, optionId: string, nonce: string) =>
    post<ChatState>('/api/v1/chat/tap', { phone, optionId, nonce }),
  /** What the owner corrected on this booking, newest first. */
  bookingCorrections: (appointmentId: string) =>
    get<{ corrections: BookingCorrection[] }>(`/api/v1/appointments/${appointmentId}/corrections`),
  /** The owner fixes a finished booking's amount or service. `:id` is any leg of the visit. */
  correctBooking: (
    appointmentId: string,
    args: { legs: { appointmentId: string; serviceId?: string; paidAmountMinor: number }[]; reason?: string; confirmLargeAmount?: boolean; acknowledgeIssuedDocument?: boolean },
  ) => post<{ bookingGroupId: string | null; pointsMoved: number }>(`/api/v1/appointments/${appointmentId}/correct`, args),
  /** Jira GRW-318 — `wholeBooking` applies a cancel or a no-show to every still-confirmed service of the visit. */
  updateAppointmentStatus: (id: string, status: AppointmentStatus, wholeBooking = false) =>
    patch<{ id: string; status: AppointmentStatus }>(`/api/v1/appointments/${id}/status`, wholeBooking ? { status, wholeBooking: true } : { status }),
  checkout: (
    appointmentId: string,
    args: {
      /** Omit when the customer never got the originally booked service — it's cancelled instead of completed. */
      paidAmountMinor?: number;
      schedulableId?: string;
      paymentMode?: PaymentMode;
      /** Owner, 2026-10-14 — a bill paid two ways; the same list `/counter-sales` takes. */
      payments?: { mode: PaymentMode; amountMinor: number }[];
      /** Owner, 2026-10-14 — products sold at the till with this visit. */
      products?: { productId: string; qty: number; paidMinor: number }[];
      extraServices?: CheckoutExtraServiceInput[];
      /** The OTHER already-booked legs of this combo to complete in the same visit — existing appointments, not new ones. */
      groupMembers?: CheckoutGroupMemberInput[];
      /** Jira GRW-314 — the combo's other legs the customer never had: cancelled, chair released. */
      cancelMemberIds?: string[];
      /**
       * Jira GRW-648 — reward points to spend on this bill. The lines are sent at their OWN prices and the
       * server takes the discount off them, so a response's legs come back net of it.
       *
       * Undeclared until 2026-10-27: both tills passed it through a spread, which type-checks and documents
       * nothing. The next person to read this file could not see that the field existed.
       */
      redeemPoints?: number;
      /** Jira GRW-480 — sent again after "That is a large amount" is confirmed. */
      confirmLargeAmount?: boolean;
      /** Jira GRW-725 — why the owner gives the whole bill free. Only an owner may, and only with one (3–200 letters). */
      discountReason?: string;
      /** QA 2026-12-29 — this payment's key: sent again under it, the same payment is answered as taken. */
      idempotencyKey?: string;
    },
    // QA 2026-12-29 — `replayed`: this payment was taken before, at `paidAt`; nothing was taken now.
  ) => postInTime<CheckoutResponse & { replayed?: boolean; paidAt?: string }>(`/api/v1/appointments/${appointmentId}/checkout`, args),
  /**
   * Jira GRW-219 — move a booking to another time.
   *
   * Addressed by ANY leg of the visit: a combo moves as one, so the caller
   * hands over the row the receptionist tapped rather than working out which
   * of three appointments is the first one.
   *
   * A time somebody else has is refused: 409 `slot_taken`, with a sentence to
   * show (SAL-04, 6 Nov 2026). Nothing has moved when that comes back.
   */
  rescheduleAppointment: (
    appointmentId: string,
    args: { startAt: string; schedulableId?: string | null },
  ) =>
    post<{
      appointmentId: string;
      bookingGroupId: string;
      startAt: string;
      endAt: string;
      remindersScheduled: number;
    }>(`/api/v1/appointments/${appointmentId}/reschedule`, args),
  /** Jira GRW-477 — `location` is the header's branch; absent searches every branch. */
  search: (q: string, location?: string | null) =>
    get<SearchResult>(`/api/v1/search?q=${encodeURIComponent(q)}${location ? `&location=${encodeURIComponent(location)}` : ''}`),
  // Jira GRW-395 — one branch's combos (and the announcements); none is every branch.
  offers: (location?: string | null) => get<Offer[]>(`/api/v1/offers/all${atBranch(location)}`),
  offer: (id: string) => get<Offer>(`/api/v1/offers/${id}`),
  createOffer: (input: OfferInput) => post<CreatedOffer>('/api/v1/offers', input),
  updateOffer: (id: string, input: Partial<OfferInput>) => patch<Offer>(`/api/v1/offers/${id}`, input),
  deleteOffer: (id: string) => del<void>(`/api/v1/offers/${id}`),
  customers: (args: CustomerListArgs = {}) => get<CustomerPage>(`/api/v1/customers${customerListQuery(args)}`),
  /**
   * Retail QA, 29 Dec 2026 — the rows of the customers file, a hundred a request: the same search, group, order and branch as
   * the list. The owner's, a manager's, and a role the owner has opened Reports to (`mayExportCustomers`); the API refuses
   * anyone else in plain words. The list itself hands a login that may not take the file one screen (20 rows) at a time.
   */
  customersExport: (args: CustomerListArgs = {}) => get<CustomerPage>(`/api/v1/customers/export${customerListQuery(args)}`),
  customerStats: (location?: string | null) =>
    get<CustomerStats>(`/api/v1/customers/stats${location ? `?location=${encodeURIComponent(location)}` : ''}`),
  /** Jira GRW-392 — `locationId`: the branch whose client this is; absent is the main branch (or the desk's own). */
  createCustomer: (input: { phone: string; name?: string; locationId?: string }) =>
    post<{ id: string; waPhone: string | null; name: string | null }>('/api/v1/customers', input),
  /**
   * Jira GRW-199 — record a walk-in. Not `confirmAppointment`: there is no
   * hold, no future `startAt`, and this must succeed when every chair is taken.
   */
  /**
   * GRW-198 — every chair and who is in it, right now.
   *
   * Not availability: working hours and lead time are irrelevant to somebody
   * already standing in the room. The only question is whether the chair is
   * taken, and if so by whom and for how much longer.
   */
  chairs: () => get<ChairsNow>('/api/v1/chairs'),
  createWalkIn: (input: {
    customerId?: string;
    customerName?: string;
    customerPhone?: string;
    serviceIds: string[];
    offerId?: string;
    schedulableId?: string;
    /** Jira GRW-235 — the branch; "whoever is free" is picked from its staff. */
    location?: string;
    /** GRW-198 — the booking whose chair this walk-in is taking over. */
    reclaimAppointmentId?: string;
    /**
     * GRW-204 — one token per attempt, so a retry is not a second visit.
     *
     * Generated when the sheet opens and reused across every retry of the same
     * Start. The failure it exists for is not a double-tap — the button
     * disables itself — it is a request that SUCCEEDS and whose response never
     * arrives on a salon's wifi, leaving the receptionist looking at an error
     * for a visit that was already recorded.
     */
    idempotencyKey?: string;
  }) =>
    post<{
      appointmentId: string;
      /** Jira GRW-403 — the token this walk-in was given (the branch's next number). */
      tokenNo: number | null;
      bookingGroupId: string | null;
      customerId: string;
      schedulableId: string;
      startAt: string;
      endAt: string;
      overlapping: boolean;
      legs: { appointmentId: string; serviceId: string; startAt: string; endAt: string; overlapping: boolean }[];
    }>('/api/v1/walk-ins', input),
  /**
   * Jira GRW-293 (epic GRW-283) — a paid visit with no stylist. "Record
   * payment" only: `noStylist: true` is the only way this route is ever
   * called from the sheet — Walk-in now and For later keep `createWalkIn` /
   * `createBooking` untouched, always with a chair.
   */
  /**
   * Jira GRW-806 — a booking's payment kept on this device with no internet, sent as it was kept (`offline-sender.ts`). Its answer says what
   * became of it: paid on the booking, kept as paid twice, or saved as a walk-in because the booking was gone.
   */
  checkoutKept: (appointmentId: string, body: Record<string, unknown>) =>
    postInTime<{ appointmentId: string; bookingGroupId: string; outcome: 'paid' | 'paid_twice' | 'walk_in'; offlineToken: string | null; sentLate?: boolean; flags?: string[]; replayed?: boolean; savedAs?: string; tokenNo?: null }>(
      `/api/v1/appointments/${encodeURIComponent(appointmentId)}/checkout`,
      body,
      true,
    ),
  recordCounterSale: (
    input: {
      /** Jira GRW-480 — sent again after "That is a large amount" is confirmed. */
      confirmLargeAmount?: boolean;
      /** Jira GRW-720 — how a counter order is eaten, where the branch takes table orders. */
      orderType?: 'dine_in' | 'takeaway';
      /** Jira GRW-721 — the table: a new bill on a free table, or a round onto its open one. */
      tableId?: string;
      /** QA 2026-11-16 — the bill a round is for; refused if the table no longer has it. Jira GRW-807 (FR-2) — a new bill's own id. */
      tableBillId?: string;
      /** Jira GRW-807 (FR-1) — the round's own action id and when it was taken: sent again, it is one round. */
      actionId?: string;
      takenAt?: string;
      /** Jira GRW-732 — the till opened this table as Seated; an order at a table seated since it looked is refused. */
      tableSeated?: boolean;
      guests?: number;
      /** Jira GRW-403 — paying a waiting token: the server takes its client and branch from it. */
      queueEntryId?: string;
      /** Jira GRW-809 (FR-6) — the till an unpaid order stays on. */
      till?: { deviceKey: string };
      customerId?: string;
      customerName?: string;
      customerPhone?: string;
      services: { serviceId: string; paidAmountMinor: number; offerId?: string }[];
      offerId?: string;
      paymentMode?: PaymentMode;
      /** Owner, 2026-10-14 — a bill paid two ways: one entry per way, adding up to the bill. Wins over `paymentMode`. */
      payments?: { mode: PaymentMode; amountMinor: number }[];
      /** Owner, 2026-10-14 — products on the bill: which, how many, what was paid for the line. Needs a service on the bill too. */
      products?: { productId: string; qty: number; paidMinor: number }[];
      idempotencyKey?: string;
      location?: string;
      /** Owner, 2026-10-24 — a delivery app's order (Swiggy, Zomato): paid to the app, no way of paying asked, no client needed. */
      channel?: string;
      /** The app's own order number, when typed. */
      externalRef?: string;
      /**
       * Jira GRW-648 — reward points to spend on this bill. The lines are sent at their OWN prices and the
       * server takes the discount off them, so a response's legs come back net of it.
       *
       * Undeclared until 2026-10-27: both tills passed it through a spread, which type-checks and documents
       * nothing. The next person to read this file could not see that the field existed.
       */
      redeemPoints?: number;
      /** Send a counter order to the kitchen queue with payment pending; settled from Queue when handed over. */
      paymentPending?: boolean;
      /** Jira GRW-725 — why the owner gives the whole bill free. Only an owner may, and only with one (3–200 letters). */
      discountReason?: string;
      /** Jira GRW-716 — an order this till took with no internet, sent now: its till, its own count, when it was taken. */
      offline?: { deviceKey: string; tokenNo: number; takenAt: string };
      // The route refuses to guess: exactly one of these (GRW-293). A named stylist only when paying a token (GRW-403).
    } & ({ noStylist: true; schedulableId?: never } | { schedulableId: string; noStylist?: never }),
    /** Jira GRW-797 — a kept bill, sent by itself from any page: no screen is told per bill, and signed out is said on the bar. */
    kept = false,
  ) =>
    postInTime<{
      appointmentId: string;
      /** Jira GRW-403 — the token paid, or the one this sale was given. */
      tokenNo: number | null;
      bookingGroupId: string | null;
      /** Null for a delivery app's order rung up without a client (owner, 2026-10-24). */
      customerId: string | null;
      schedulableId: string | null;
      stylistUnassigned: boolean;
      startAt: string;
      endAt: string;
      overlapping: boolean;
      legs: { appointmentId: string; serviceId: string; paidAmountMinor: number; startAt: string; endAt: string }[];
      /** Jira GRW-648 — what this bill did to the client's reward balance. Absent when the business has rewards off. */
      rewards?: VisitRewards;
      /** Jira GRW-713 — the KOT this order sent to the kitchen. Absent where the business has no kitchen. */
      kot?: KitchenTicketDto;
      /** Jira GRW-733 — every slip this order made, one per station; `kot` is the first. Absent from an older API. */
      kots?: KitchenTicketDto[];
      /** Jira GRW-716 — an offline order's token ("A12"; `tokenNo` is then null), and whether it was flagged for the owner. */
      offlineToken?: string;
      sentLate?: boolean;
      /** Jira GRW-804 (review C2) — a kept bill: when the server saved it, by its clock. Absent from an older API. */
      savedAt?: string;
      /** Jira GRW-802 — a kept bill's GST bill number, given as it was saved; `billNoLater`: owed, not ready yet; `billNoMissing`: none will
       * come by waiting (`not_configured`: the GST details are not filled in). Absent from an older API. */
      billNo?: string;
      billNoLater?: boolean;
      billNoMissing?: string;
      /** QA 2026-12-29 — this key had saved the bill before, at `startAt`: nothing was sold now. */
      replayed?: boolean;
      /** Jira GRW-797 — and the number it goes by, when it was corrected since: not a bill to ring up again. */
      savedAs?: string;
    }>('/api/v1/counter-sales', input, kept),
  /** Jira GRW-798 — bills taken offline that need checking, of one branch or all this sign-in sees. */
  needsChecking: (location?: string | null, after: { bills?: string; notSaved?: string; removed?: string; checked?: string } = {}) => {
    const q = new URLSearchParams({ ...(location ? { location } : {}), ...(after.bills ? { billsAfter: after.bills } : {}), ...(after.notSaved ? { notSavedAfter: after.notSaved } : {}), ...(after.removed ? { removedAfter: after.removed } : {}), ...(after.checked ? { checkedAfter: after.checked } : {}) }).toString();
    return get<NeedsChecking>(`/api/v1/offline/needs-checking${q ? `?${q}` : ''}`);
  },
  /** Who marked it, and when: the first of two who did at once. */
  /** Jira GRW-802 — `today`: a bill of an ended year that waits is dated today; `billNo`: the number it got when it waited for this. */
  /** Jira GRW-806 (AC-4) — the owner's choice of a booking's second payment. */
  decidePaidTwice: (id: string, decision: 'refund' | 'advance') => post<{ decision: string; decidedAt: string }>(`/api/v1/offline/paid-twice/${encodeURIComponent(id)}`, { decision }),
  checkFlag: (flagId: string, date?: 'today') =>
    post<{ checkedAt: string; checkedBy: string | null; billNo?: string }>(`/api/v1/offline/needs-checking/${flagId}/checked`, date ? { date } : {}),
  /** Jira GRW-798 (FR-7) — a kept bill that can never be saved, whole: the owner sees it under Needs checking. */
  offlineNotSaved: (input: { key: string } & UnsavedCopy) =>
    post<{ kept: true; removed?: boolean; was?: HeldBill }>('/api/v1/offline/not-saved', input),
  /** Jira GRW-798 (FR-8) — by the bill's own key. `copy`: the bill whole, when only this device may have it; the owner's alone. */
  removeUnsavedBill: (key: string, input: { reason: string; deviceKey: string | null; copy?: UnsavedCopy }) =>
    post<{ removedAt: string; removedBy: string | null; was?: HeldBill }>(`/api/v1/offline/not-saved/${key}/remove`, input),
  /** Jira GRW-716 — this till's letter at its branch, so it can keep billing if the internet drops. */
  /** N4 (GRW-807) — `deviceProof`: this till's own secret, given once, to the first browser that asks (this one). */
  registerTill: (location: string, deviceKey: string) => post<{ letter: string; deviceProof?: string }>('/api/v1/till-devices', { location, deviceKey }),
  /** Jira GRW-803 — this person's key on this device (its public half), answered with their PIN check here and the business's seal key. */
  /** Review round 3 (#6) — `waitingSince`: the oldest bill still waiting here, so the server keeps the keys that may prove it. */
  tillKey: (deviceKey: string, publicKey: { kty: 'EC'; crv: 'P-256'; x: string; y: string }, waitingSince?: string | null, deviceProof?: string | null) =>
    post<TillKeyAnswer>('/api/v1/me/till-key', { deviceKey, publicKey, ...(waitingSince ? { waitingSince } : {}), ...(deviceProof ? { deviceProof } : {}) }),
  /**
   * Jira GRW-803 (FR-6) — the person's own till PIN; with `deviceKey`, this device's check of it at once. Review (S5): with the PIN they have
   * now, or with none yet, their account password.
   */
  setTillPin: (pin: string, deviceKey: string | null, proof: { currentPin?: string; password?: string }) =>
    put<{ set: true; pin?: TillPinCheck; wrapKey?: string }>('/api/v1/me/till-pin', { pin, ...(deviceKey ? { deviceKey } : {}), ...proof }),
  /** Jira GRW-799 (FR-1) — what this till still holds. By itself, so signed out takes nobody away. `last`: the page is being closed. */
  /** Jira GRW-800 — what a till keeps to sell with no internet: everything, or what changed after the `version` it has. */
  /** Jira GRW-806 (FR-2) — today's bookings of the branch, for the till to take their payment with no internet. */
  tillBookings: (location: string, deviceKey?: string) =>
    getQuietly<TillBookings>(`/api/v1/till-pack/bookings?locationId=${encodeURIComponent(location)}${deviceKey ? `&deviceKey=${encodeURIComponent(deviceKey)}` : ''}`),
  tillPack: (location: string, since?: string) => getQuietly<TillPack>(`/api/v1/till-pack?locationId=${encodeURIComponent(location)}${since ? `&since=${encodeURIComponent(since)}` : ''}`),
  tillPhotos: (location: string, products: readonly string[]) =>
    getQuietly<{ photos: Record<string, string> }>(`/api/v1/till-pack/photos?locationId=${encodeURIComponent(location)}&products=${products.join(',')}`),
  tillReport: (key: string, says: TillReport, last = false) => send<void>('POST', `/api/v1/till-devices/${key}/report`, says, { quiet: true, keepalive: last }),
  /** Jira GRW-799 (FR-3) — the tills of the branches this sign-in sees. */
  tills: () => get<{ tills: TillRow[] }>('/api/v1/till-devices'),
  /** The owner's or that branch's manager's; `lost` the owner's alone. `name` null: it goes by its letter again. */
  changeTill: (id: string, change: { name?: string | null; lost?: boolean; note?: string; resetCheck?: true }) => patch<{ id: string }>(`/api/v1/till-devices/${id}`, change),
  /**
   * Settle a counter order that was sent to the kitchen queue with payment pending (`paymentMode = null`).
   * Uses `POST /api/v1/counter-sales` with `settleSaleId` so anyone who may ring up a counter sale (including front desk)
   * may also collect payment when handing the order over from Queue.
   */
  settleCounterSale: (
    saleId: string,
    input: {
      paymentMode?: PaymentMode;
      payments?: { mode: PaymentMode; amountMinor: number }[];
      redeemPoints?: number;
      /** Owner, 2026-11-15 — a discount on the whole bill given at the Queue's payment, in paise (whole rupees). */
      discountMinor?: number;
      /** Jira GRW-725 — why the owner gives the whole bill free. Only an owner may, and only with one (3–200 letters). */
      discountReason?: string;
      /** Jira GRW-735 — a coupon typed at payment; never sent with `discountMinor` (the larger is kept, BR-01). */
      couponCode?: string;
      /** QA 2026-12-29 — the same when the payment is sent again (`settleOnce`). */
      idempotencyKey?: string;
      /** Jira GRW-809 — a pickup payment's action id and time, the same kept with no internet. */
      actionId?: string;
      takenAt?: string;
      /** QA 2026-12-29 — the total the screen shows: the server refuses it (`bill_changed`) when the order comes to another now. */
      dueMinor: number;
      /** QA 2026-12-29 (F1) — the dishes the screen shows, by bill line: other dishes at the same total are refused too. */
      lines?: Array<{ id: string; qty: number }>;
    },
  ) =>
    postInTime<{
      saleId: string;
      paymentMode: PaymentMode;
      paidAmountMinor: number;
      rewards?: VisitRewards;
      offers?: { applied: Array<{ kind: 'bogo' | 'coupon'; name: string; code: string | null; offMinor: number }>; kept: 'coupon' | 'discount' | null };
    }>('/api/v1/counter-sales', { settleSaleId: saleId, ...input }),
  /**
   * The number the client gave when the bill was handed over, kept.
   *
   * A counter sale is recordable with nobody attached — the three-tap screen defaults to the branch's anonymous
   * `Walk-in` row rather than demand a name. This is how it stops being anonymous: at "Send bill on WhatsApp", the
   * one moment somebody actually wants to give a number. Anonymous to named only; a visit that already has a named
   * client comes back 409.
   */
  /**
   * Owner, 4 Nov 2026 — the order went over the counter, told to the server so every device on the account agrees.
   * `handedOver: false` is the queue's own "Back to queue". Refused 400 `payment_needed` while the bill is unpaid.
   * Jira GRW-809 — its own route, under one action id, so a till with no internet keeps it and sends it once.
   */
  handOver: (saleId: string, input: { handedOver: boolean; actionId: string; takenAt: string; offline?: { deviceKey: string } }) =>
    post<{ saleId: string; handedOverAt: string | null; superseded?: true }>(`/api/v1/orders/${encodeURIComponent(saleId)}/handed-over`, input),
  /** Jira GRW-809 — a pay, add dishes or cancel a till kept with no internet (`pickup-store.ts`). */
  pickupStep: (body: Record<string, unknown>) => post<{ saleId?: string }>('/api/v1/counter-sales', body),
  /**
   * Owner, 9 Nov 2026 — cancel an order still waiting in the Queue for payment. It stays in Orders as Cancelled, and
   * where the business counts stock its units go back on the shelf. A paid order is refused (409): that is a return.
   */
  cancelPendingCounterSale: (saleId: string, cooked?: boolean, keys?: TableKeys) =>
    post<{ saleId: string; status: string; totalMinor: number; kot?: KitchenTicketDto; kots?: KitchenTicketDto[] }>('/api/v1/counter-sales', {
      cancelSaleId: saleId,
      ...(cooked === undefined ? {} : { cooked }),
      ...keys,
    }),
  /** Owner, 9 Nov 2026 — add more to an order still waiting for payment; it keeps its token and is paid for once. */
  addToPendingCounterSale: (saleId: string, products: Array<{ productId: string; variantId?: string; qty: number; paidMinor: number; sellExpired?: true }>, keys?: TableKeys) =>
    post<{ saleId: string; status: string; totalMinor: number; kot?: KitchenTicketDto; kots?: KitchenTicketDto[] }>('/api/v1/counter-sales', { addToSaleId: saleId, products, ...keys }),
  /** Jira GRW-713 — every KOT an order has had, oldest first, to print one again. */
  saleKots: (saleId: string) => get<OrderKitchenTickets>(`/api/v1/counter-sales/${encodeURIComponent(saleId)}/kots`),
  /** Jira GRW-713 — an issued document's own figures, laid out by the till for a thermal roll. */
  documentTicket: (id: string) => get<DocumentTicket>(`/api/v1/documents/${encodeURIComponent(id)}/ticket`),
  assignClientToSale: (appointmentId: string, input: { customerId?: string; phone?: string; name?: string; /** With a name alone: in place of the guest already on the bill, who otherwise stays. */ replaceGuest?: true }) =>
    // Jira GRW-747 — `customerId` is null when a name alone was given at a kitchen's till: it stays on the order.
    // QA 2026-12-12 — and the points the bill earned the guest, so the bill can say so. Absent from an older API.
    // QA 2026-12-13 — `undoable`: whether Undo can take this number back (a paid sale only, never a salon visit).
    // Absent from an older API, which is read as "yes", as before.
    // QA, 2026-12-29 — `guestStays`: nothing was changed, and `customerId` is the guest who was already there. Absent when
    // this login may not see the guest just added.
    post<{ appointmentIds: string[]; customerId?: string | null; guestStays?: true; rewards?: VisitRewards; undoable?: boolean }>(`/api/v1/counter-sales/${appointmentId}/assign-client`, input),
  /**
   * Owner, 2026-12-12 (loophole L2) — take back a number given after payment: the bill goes back to who it was for, and
   * the points it earned come off that number. The one who added it may for 10 minutes; owner or manager the same day.
   */
  unassignClientFromSale: (appointmentId: string) =>
    post<{ appointmentIds: string[]; customerId: string | null; pointsTakenBack: number }>(`/api/v1/counter-sales/${appointmentId}/unassign-client`, {}),
  /** Owner, 2026-12-12 (loophole L3) — a bill sent to somebody else's number is recorded (the server keeps the last 4 digits). */
  billSentElsewhere: (appointmentId: string, phone: string) => post<void>(`/api/v1/counter-sales/${appointmentId}/sent-elsewhere`, { phone }),
  /**
   * Jira GRW-199 — an advance booking, in one request.
   *
   * The two-step `createHold` + `confirmAppointment` pair stays for the
   * free-times screen. This one resolves the client by id (or creates them),
   * books 1..N services as one visit, and refuses with a 409 when the slot went
   * — which `BookingConflictError` already carries.
   */
  createBooking: (input: {
    customerId?: string;
    customerName?: string;
    customerPhone?: string;
    serviceIds: string[];
    offerId?: string;
    startAt: string;
    schedulableId?: string;
    /** Jira GRW-235 — the branch; "whoever is free" is picked from its staff. */
    location?: string;
  }) =>
    post<{
      appointmentIds: string[];
      appointmentId: string;
      customerId: string;
      schedulableId: string;
      startAt: string;
      endAt: string;
      remindersScheduled: number;
      /** Jira GRW-676 (SAL-05) — another booking this client already has at that time. The booking is still made. */
      clientAlsoBooked?: { startAt: string; staffName: string | null };
    }>('/api/v1/bookings', input),
  uploadServicePhoto: (id: string, file: File) => uploadFile<Service>(`/api/v1/services/${id}/photo`, 'photo', file),
  removeServicePhoto: (id: string) => del<Service>(`/api/v1/services/${id}/photo`),

  /**
   * Jira GRW-559 — a photo of somebody who works here.
   *
   * Goes through `uploadFile`, so the browser downscales before the wire
   * exactly as it does for a service photo.
   *
   * Only the stylist's photo, set from the staff screen. The signed-in
   * person's OWN photo (`/me/photo`) was built and then dropped: the role
   * allowlist for it lives in @growza-app/shared, growza-web pins a published
   * version, and it is not worth a package release on its own. The schema
   * column for it stays (migration 0104) so it costs nothing to finish later.
   */
  uploadProviderPhoto: (id: string, file: File) =>
    uploadFile<{ photoUrl: string | null }>(`/api/v1/providers/${id}/photo`, 'photo', file),
  removeProviderPhoto: (id: string) => del<{ photoUrl: string | null }>(`/api/v1/providers/${id}/photo`),

};

// Owner-app audit 2026-10-10 — moved to `lib/format.ts` with the billing screens' rounding rule; re-exported so the
// 78 call sites keep importing it from here.
export { formatMoney } from './format';

export function formatTime(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: timezone,
  }).format(new Date(iso));
}
