import { lineMinor, type BillLine } from '../appointments/new/BillCard';

/**
 * QA-A (Jira GRW-806, BR-3, FR-4) — "Yes, take the booking's payment" keeps what the walk-in bill already held: it goes to the booking's bill
 * as extras (booking plus extras), never dropped. Kept in this tab only, for this tenant, person and booking, for a few minutes.
 *
 * QA re-test 3 (QR-1) — a session with no user id (a dev or support sign-in) kept nothing, and the booking's bill opened bare. Now the lines
 * go in memory through the same navigation as well as in this tab's storage, keyed by the tenant and the person when there is one (the tab
 * is the rest of the key). Nothing is kept only with no tenant: the caller is told, and keeps the walk-in bill open.
 */
export const SAME_VISIT_KEY = 'growza.till.sameVisit';
const FRESH_MS = 10 * 60_000;

interface Kept {
  at: number;
  tenantId: string;
  userId: string;
  visitId: string;
  lines: BillLine[];
}
export interface SameVisitOwner {
  tenantId: string | null | undefined;
  userId: string | null | undefined;
}

/** What this page keeps for the booking's bill it opens next: the same navigation reads it, storage or none. */
let inMemory: Kept | null = null;
const personOf = (owner: SameVisitOwner) => owner.userId ?? '';

/**
 * The walk-in's lines, for the booking's bill about to open. True when they are kept (or there are none to keep): false only with no tenant,
 * and then the caller does not leave the walk-in bill.
 */
export function keepForBooking(visitId: string, lines: readonly BillLine[], owner: SameVisitOwner): boolean {
  inMemory = null;
  try {
    window.sessionStorage.removeItem(SAME_VISIT_KEY);
  } catch {
    /* Storage blocked: memory carries it. */
  }
  if (lines.length === 0) return true;
  if (!owner.tenantId) return false;
  const kept: Kept = { at: Date.now(), tenantId: owner.tenantId, userId: personOf(owner), visitId: visitId.toLowerCase(), lines: [...lines] };
  inMemory = kept;
  try {
    window.sessionStorage.setItem(SAME_VISIT_KEY, JSON.stringify(kept));
  } catch {
    /* Storage blocked: memory carries it through this navigation. */
  }
  return true;
}

/** The walk-in's lines kept for this booking, once: taken, they are forgotten. Another booking's, tenant's, person's or a stale one: none. */
export function takeForBooking(visitIds: readonly string[], owner: SameVisitOwner, now = Date.now()): BillLine[] | null {
  let kept: Partial<Kept> | null = inMemory;
  inMemory = null;
  try {
    const raw = window.sessionStorage.getItem(SAME_VISIT_KEY);
    window.sessionStorage.removeItem(SAME_VISIT_KEY);
    if (!kept && raw) kept = JSON.parse(raw) as Partial<Kept>;
  } catch {
    /* Storage blocked or spoilt: what memory has, if anything. */
  }
  if (!kept) return null;
  const ids = new Set(visitIds.map((id) => id.toLowerCase()));
  if (!owner.tenantId || kept.tenantId !== owner.tenantId || (kept.userId ?? '') !== personOf(owner) || !kept.visitId || !ids.has(kept.visitId)) return null;
  if (typeof kept.at !== 'number' || now - kept.at > FRESH_MS || !Array.isArray(kept.lines)) return null;
  return kept.lines;
}

/** The booking bill's address after Yes: `same=1` says lines were sent with it, so a bill that finds none says so. */
export const SAME_VISIT_PARAM = 'same';

/**
 * What the walk-in bill adds to the booking: every product, and each service the booking does not have already. A package that loses a leg
 * that way is no longer that package: its other legs go at their own prices.
 */
export function extrasFor(booked: readonly BillLine[], walkIn: readonly BillLine[]): BillLine[] {
  const have = new Set(booked.filter((l) => !l.product).map((l) => l.serviceId));
  const brokenPkg = new Set(walkIn.flatMap((l) => (l.pkg && have.has(l.serviceId) ? [l.pkg.key] : [])));
  return walkIn.flatMap((l): BillLine[] => {
    if (l.product) return [l];
    if (have.has(l.serviceId)) return [];
    if (l.pkg && brokenPkg.has(l.pkg.key)) {
      const { pkg: _pkg, ...own } = l;
      return [own];
    }
    return [l];
  });
}

/** "Haircut ₹300, Shampoo ₹200": what was added, for the line that says so. */
export function addedWords(added: readonly BillLine[], money: (minor: number) => string): string {
  const rows = new Map<string, { name: string; minor: number; n: number }>();
  for (const l of added) {
    const key = l.pkg ? `pkg:${l.pkg.key}` : l.product ? `p:${l.product.id}:${l.name}` : `s:${l.serviceId}`;
    const was = rows.get(key);
    if (l.pkg) {
      if (!was) rows.set(key, { name: l.pkg.title, minor: l.pkg.priceMinor, n: 1 });
      continue;
    }
    if (was) {
      was.minor += lineMinor(l);
      was.n += 1;
    } else rows.set(key, { name: l.name, minor: lineMinor(l), n: 1 });
  }
  return [...rows.values()].map((r) => `${r.name}${r.n > 1 ? ` ×${r.n}` : ''} ${money(r.minor)}`).join(', ');
}
