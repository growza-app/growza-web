import { canSee, gridMayUse, mayUse, type MemberRole } from '../../(tenant)/lib/nav-policy';
import { ageOf, OVER_MS, readCopy, readLogin, type TillLogin } from '../../(tenant)/lib/till-copy';

/** Jira GRW-800 — what the page kept for a till with no internet shows: decided from this device alone. */
export type Shown =
  | { is: 'signIn' }
  | { is: 'noCopy'; login: TillLogin }
  | { is: 'over'; login: TillLogin; days: number }
  | { is: 'elsewhere'; login: TillLogin; till: string }
  | { is: 'till'; login: TillLogin; till: string };

// Jira GRW-805 — and a salon's Record payment: a walk-in's services are billed with no internet too. Last, so a shop's icon opens as before.
// Jira GRW-806 — and today's bookings, whose payment is taken from there. After Record payment: the app's icon still opens the till.
const TILLS = ['/pos', '/orders/new', '/products/sell', '/appointments/new', '/appointments'] as const;
/** Where the app's icon, a reload and the sign-in form lead: with somebody signed in here, to the till. */
const LEADS_TO_TILL = new Set<string>(['/', '/login', '/till-offline']);
const DAY_MS = 86_400_000;

/**
 * Jira GRW-805 — Record payment is not a menu entry: it is open to whoever may take a visit's money (as its page asks), at a business that
 * sells services.
 */
const takesVisits = ({ role, areas }: TillLogin['session']): boolean =>
  (areas?.services ?? true) && (areas?.pages ? gridMayUse('visit.recordPayment', areas.pages) : mayUse(role ?? null, 'visit.recordPayment'));

export function tillFor({ session }: Pick<TillLogin, 'session'>, path: string): string | null {
  const open = TILLS.filter((href) => (href === '/appointments/new' || href === '/appointments' ? takesVisits(session) : canSee(href, (session.role ?? null) as MemberRole | null, session.reportTabs, true, session.areas)));
  return open.find((href) => href === path) ?? open[0] ?? null;
}

export async function whatToShow(path: string): Promise<Shown> {
  const login = await readLogin().catch(() => null);
  if (!login) return { is: 'signIn' };
  const copies = await Promise.all((login.session.branches ?? []).map((b) => readCopy(b.id).catch(() => null)));
  const ages = copies.flatMap((c) => (c ? [ageOf(c)] : []));
  const till = tillFor(login, path);
  if (ages.length === 0 || till === null) return { is: 'noCopy', login };
  const youngest = Math.min(...ages);
  if (youngest > OVER_MS) return { is: 'over', login, days: Math.floor(youngest / DAY_MS) };
  return { is: till === path || LEADS_TO_TILL.has(path) ? 'till' : 'elsewhere', login, till };
}
