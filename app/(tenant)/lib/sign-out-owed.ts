/**
 * Jira GRW-800, review of 2026-12-30 — a sign-out the server has not heard of. With no internet the cookies stay, for no script can take
 * them off, and whoever opened the app when the internet was back was in as the one who had signed out.
 *
 * The mark is a cookie, for the server that draws the pages must see it before it draws one: `middleware.ts` then sends every page of the
 * app to the sign-in page, which sends the sign-out (`ForgetTillCopy`). It comes off when the server has it, or when somebody signs in.
 */
export const SIGN_OUT_OWED = 'growza_sign_out_owed';
const DAYS = 400;
/**
 * A sign-out ends every session of the person, so a sign-in after it waits for the answer. Longer than the server works on one: it stops at
 * 10 seconds (`/auth/refresh/sign-out`), and ends only what was there when it was asked. With no answer by then the sign-in goes on.
 */
const ANSWER_MS = 15_000;
/** The way out does not wait for that: the sign-in page sends it again. */
const LEAVE_MS = 4_000;

const write = (value: string, seconds: number): void => {
  if (typeof document === 'undefined') return;
  document.cookie = `${SIGN_OUT_OWED}=${value}; path=/; max-age=${seconds}; samesite=lax${globalThis.location?.protocol === 'https:' ? '; secure' : ''}`;
};
export const signOutOwed = (): boolean => typeof document !== 'undefined' && (document.cookie ?? '').split('; ').includes(`${SIGN_OUT_OWED}=1`);
/** The last sign-in or sign-out on this device: `out …` or `in …`. What was asked before it is of another session (`renew-session.ts`). */
const LAST = 'growza.session.last';
export const lastChange = (): string | null => {
  try {
    return localStorage.getItem(LAST);
  } catch {
    return null; // storage is blocked: the server refuses a late renewal as well
  }
};
const changed = (to: 'in' | 'out'): void => {
  try {
    localStorage.setItem(LAST, `${to} ${crypto.randomUUID()}`);
  } catch {
    // The same.
  }
};
export const oweSignOut = (): void => {
  write('1', DAYS * 86_400);
  changed('out');
};
/** The server has it. */
export const signOutSettled = (): void => write('', 0);
/** Somebody signed in: their cookies took the place of the ones that were left. */
export const signedIn = (): void => {
  signOutSettled();
  changed('in');
};

let sending: Promise<void> | null = null;
/** Ends the session of the cookies this browser has. Never throws; not answered, it stays owed. */
export function sendSignOut(): Promise<void> {
  // This path, for the refresh cookie is sent to no other, and it alone is left when the session of an hour is over.
  sending ??= fetch('/api/v1/auth/refresh/sign-out', { method: 'POST', signal: AbortSignal.timeout(ANSWER_MS) })
    .then((res) => {
      if (res.ok) signOutSettled();
    })
    .catch(() => undefined)
    .finally(() => {
      sending = null;
    });
  return sending;
}
/** Before a sign-in too: one on its way is waited for, also when the mark is off by now. */
export const sendOwedSignOut = (): Promise<void> => sending ?? (signOutOwed() ? sendSignOut() : Promise.resolve());
/** On the way out: sent, and left behind when it is slow. */
export const sendAndLeave = (): Promise<void> => Promise.race([sendSignOut(), new Promise<void>((late) => setTimeout(late, LEAVE_MS))]);
