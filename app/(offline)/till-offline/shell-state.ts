import { canSee, type MemberRole } from '../../(tenant)/lib/nav-policy';
import { ageOf, OVER_MS, readCopy, readLogin, type TillLogin } from '../../(tenant)/lib/till-copy';

/** Jira GRW-800 — what the page kept for a till with no internet shows: decided from this device alone. */
export type Shown =
  | { is: 'signIn' }
  | { is: 'noCopy'; login: TillLogin }
  | { is: 'over'; login: TillLogin; days: number }
  | { is: 'elsewhere'; login: TillLogin; till: string }
  | { is: 'till'; login: TillLogin; till: string };

const TILLS = ['/pos', '/orders/new', '/products/sell'] as const;
/** Where the app's icon, a reload and the sign-in form lead: with somebody signed in here, to the till. */
const LEADS_TO_TILL = new Set<string>(['/', '/login', '/till-offline']);
const DAY_MS = 86_400_000;

export function tillFor({ session }: Pick<TillLogin, 'session'>, path: string): string | null {
  const open = TILLS.filter((href) => canSee(href, (session.role ?? null) as MemberRole | null, session.reportTabs, true, session.areas));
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
