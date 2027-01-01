/**
 * Jira GRW-805 (round 6, F1) — the one-page Record payment form bills services alone. Its "Add products to this bill" opens the till
 * (`PayFlow`, `?tab=products`), and what the desk had already put on the bill goes with it: the services at the amounts typed, a package
 * at its amount, who did it, and who is paying. Nothing has been written yet when the link is followed (the form hides it once its visit
 * is saved), so the till's bill is the only one.
 *
 * Kept in this tab's sessionStorage for one hand-over: the till takes it once and it is gone, so a reload or Back never adds it twice.
 * Another branch's, or one older than ten minutes, is not taken.
 */
export interface CarriedLine {
  serviceId: string;
  /** What this line is charged at, when it is not the service's list price. */
  paidMinor?: number;
  /** A leg of a package: every leg of one package on the bill has the same `n`, and the package's amount. */
  pkg?: { id: string; n: number; title: string; priceMinor: number };
}
export type CarriedClient = { kind: 'existing'; id: string; name: string | null; phone: string | null } | { kind: 'named'; name: string; phone: string | null };
export interface TillCarry {
  at: number;
  branch: string | null;
  lines: CarriedLine[];
  /** A stylist's id, or null for nobody. */
  stylist: string | null;
  client: CarriedClient | null;
}

const KEY = 'growza.till.carry';
const FRESH_MS = 10 * 60_000;

/** What the one-page form holds, as it holds it. */
export interface FormLine {
  serviceId: string;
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
 * packages, each with its own key). An amount typed that is the list price is no amount at all.
 */
export function carriedLines(picked: FormLine[], extras: FormLine[], offer: { id: string; title: string; priceMinor: string | null; typed: string } | null): CarriedLine[] {
  const one = (l: FormLine): CarriedLine => {
    const paid = rupees(l.paidRupees);
    return paid !== null && paid !== Number(l.priceMinor ?? 0) ? { serviceId: l.serviceId, paidMinor: paid } : { serviceId: l.serviceId };
  };
  let n = 0;
  const first = offer ? { id: offer.id, n: n++, title: offer.title, priceMinor: rupees(offer.typed) ?? Number(offer.priceMinor ?? 0) } : null;
  const out: CarriedLine[] = picked.map((l) => (first ? { serviceId: l.serviceId, pkg: first } : one(l)));
  const keys = new Map<string, number>();
  for (const x of extras) {
    if (!x.pkg) {
      out.push(one(x));
      continue;
    }
    if (!keys.has(x.pkg.key)) keys.set(x.pkg.key, n++);
    out.push({ serviceId: x.serviceId, pkg: { id: x.pkg.id, n: keys.get(x.pkg.key)!, title: x.pkg.title, priceMinor: rupees(x.pkg.typed) ?? Number(x.pkg.priceMinor) } });
  }
  return out;
}

export function carryToTill(carry: Omit<TillCarry, 'at'>): void {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify({ ...carry, at: Date.now() } satisfies TillCarry));
  } catch {
    /* Storage blocked: the till opens on an empty bill, as the link did before. */
  }
}

/** Taken once: read and removed. Null when there is none, it is another branch's, or it is stale. */
export function takeCarry(branch: string | null): TillCarry | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (raw === null) return null;
    window.sessionStorage.removeItem(KEY);
    const c = JSON.parse(raw) as TillCarry;
    if (!c || !Array.isArray(c.lines) || typeof c.at !== 'number' || Date.now() - c.at > FRESH_MS) return null;
    if (branch && c.branch && c.branch !== branch) return null;
    return c;
  } catch {
    return null;
  }
}
