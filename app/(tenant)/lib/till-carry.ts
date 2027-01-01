/**
 * Jira GRW-805 (round 6, F1) — the one-page Record payment form bills services alone. Its "Add products to this bill" opens the till
 * (`PayFlow`, `?tab=products&carry=1`), and what the desk had already put on the bill goes with it: the services at the amounts typed, a
 * package at its amount, who did it, and who is paying. Nothing has been sent when the link is followed (round 7, C1: the form shows it
 * only while nothing it sent can be saved), so the till's bill is the only one.
 *
 * Round 7 (C4) — kept in this tab's sessionStorage until the till's bill is sent or cleared (`dropCarry`), so a reload of the till puts the
 * same bill back; the till takes it once per open. Only the link's own URL (`carry=1`) takes it.
 * Round 7 (S1) — it names the tenant and the person signed in, and only they take it, at the same branch (null only at null). Sign-out
 * forgets it (`sign-out.ts`). Another branch's, another person's, or one not opened for ten minutes is forgotten.
 */
export interface CarriedLine {
  serviceId: string;
  /** As the form showed it: said by the till if its menu has no such service (round 7, C3). */
  name: string;
  /** What this line is charged at, when it is not the service's list price. */
  paidMinor?: number;
  /** A leg of a package: every leg of one package on the bill has the same `n`, and the package's amount. */
  pkg?: { id: string; n: number; title: string; priceMinor: number };
}
export type CarriedClient = { kind: 'existing'; id: string; name: string | null; phone: string | null } | { kind: 'named'; name: string; phone: string | null };
export interface TillCarry {
  at: number;
  tenantId: string;
  userId: string;
  branch: string | null;
  lines: CarriedLine[];
  /** A stylist's id, or null for nobody. */
  stylist: string | null;
  client: CarriedClient | null;
}

/** Forgotten at sign-out with the rest this tab keeps about people (`sign-out.ts`). */
export const TILL_CARRY_KEY = 'growza.till.carry';
const KEY = TILL_CARRY_KEY;
const FRESH_MS = 10 * 60_000;

/** What the one-page form holds, as it holds it. */
export interface FormLine {
  serviceId: string;
  name: string;
  priceMinor: string | null;
  paidRupees?: string;
  pkg?: { id: string; key: string; title: string; priceMinor: string; typed: string };
}
const rupees = (typed: string | undefined): number | null => {
  if (typed === undefined || typed.trim() === '') return null;
  const n = Number(typed);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
};

/**
 * The form's lines as the till's: `picked` (the first package's legs when `offer` is set), then `extras` (more services, and more
 * packages, each with its own key). An amount typed that is the list price is no amount at all. Round 7 (C2) — an offer with no amount is
 * no package: its services go at their own amounts (the form passes `offer` only while its combo is on).
 */
export function carriedLines(picked: FormLine[], extras: FormLine[], offer: { id: string; title: string; priceMinor: string | null; typed: string } | null): CarriedLine[] {
  const one = (l: FormLine): CarriedLine => {
    const paid = rupees(l.paidRupees);
    return paid !== null && paid !== Number(l.priceMinor ?? 0) ? { serviceId: l.serviceId, name: l.name, paidMinor: paid } : { serviceId: l.serviceId, name: l.name };
  };
  let n = 0;
  const offerMinor = offer ? (rupees(offer.typed) ?? (offer.priceMinor ? Number(offer.priceMinor) : null)) : null;
  const first = offer && offerMinor !== null ? { id: offer.id, n: n++, title: offer.title, priceMinor: offerMinor } : null;
  const out: CarriedLine[] = picked.map((l) => (first ? { serviceId: l.serviceId, name: l.name, pkg: first } : one(l)));
  const keys = new Map<string, number>();
  for (const x of extras) {
    if (!x.pkg) {
      out.push(one(x));
      continue;
    }
    if (!keys.has(x.pkg.key)) keys.set(x.pkg.key, n++);
    out.push({ serviceId: x.serviceId, name: x.name, pkg: { id: x.pkg.id, n: keys.get(x.pkg.key)!, title: x.pkg.title, priceMinor: rupees(x.pkg.typed) ?? Number(x.pkg.priceMinor) } });
  }
  return out;
}

/** Who may take a carry: the tenant and person signed in, at the till's branch. */
export interface CarryOwner {
  tenantId: string | null | undefined;
  userId: string | null | undefined;
  branch: string | null;
}

/** Not written when the tenant or the person signed in is not known: nobody could take it safely. */
export function carryToTill(carry: Omit<TillCarry, 'at' | 'tenantId' | 'userId'>, owner: Omit<CarryOwner, 'branch'>): void {
  try {
    if (!owner.tenantId || !owner.userId) {
      window.sessionStorage.removeItem(KEY);
      return;
    }
    window.sessionStorage.setItem(KEY, JSON.stringify({ ...carry, tenantId: owner.tenantId, userId: owner.userId, at: Date.now() } satisfies TillCarry));
  } catch {
    /* Storage blocked: the till opens on an empty bill, as the link did before. */
  }
}

/** What the till finds: the carry; or this person's, made at another branch (`elsewhere`, said and forgotten); or nothing. */
export type TakenCarry = { carry: TillCarry } | { elsewhere: string | null } | null;

/**
 * The carry, for this open of the till. It stays (and its ten minutes start again) until `dropCarry`, so a reload finds it again.
 * Forgotten when it is malformed, stale, or not this tenant's and this person's — null, and nothing said of someone else's. This
 * person's own at another branch (null only matches null) is forgotten too, and its branch returned for the till to say so (round 8).
 */
export function takeCarry(owner: CarryOwner): TakenCarry {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (raw === null) return null;
    const c = JSON.parse(raw) as TillCarry;
    const theirs =
      !!c &&
      Array.isArray(c.lines) &&
      typeof c.at === 'number' &&
      Date.now() - c.at <= FRESH_MS &&
      !!owner.tenantId &&
      !!owner.userId &&
      c.tenantId === owner.tenantId &&
      c.userId === owner.userId;
    if (!theirs) {
      window.sessionStorage.removeItem(KEY);
      return null;
    }
    if ((c.branch ?? null) !== (owner.branch ?? null)) {
      window.sessionStorage.removeItem(KEY);
      return { elsewhere: c.branch ?? null };
    }
    window.sessionStorage.setItem(KEY, JSON.stringify({ ...c, at: Date.now() }));
    return { carry: c };
  } catch {
    dropCarry();
    return null;
  }
}

/** The till's bill was sent or cleared, or the form sent its own: nothing is carried any more. */
export function dropCarry(): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    /* Storage blocked: there is nothing kept to forget. */
  }
}
