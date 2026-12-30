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
 * 10 seconds (`/auth/logout`), and ends only what was there when it was asked. With no answer by then the sign-in goes on.
 */
const ANSWER_MS = 15_000;
/** The way out does not wait for that: the sign-in page sends it again. */
const LEAVE_MS = 4_000;

const write = (value: string, seconds: number): void => {
  if (typeof document === 'undefined') return;
  document.cookie = `${SIGN_OUT_OWED}=${value}; path=/; max-age=${seconds}; samesite=lax${globalThis.location?.protocol === 'https:' ? '; secure' : ''}`;
};
export const signOutOwed = (): boolean => typeof document !== 'undefined' && (document.cookie ?? '').split('; ').includes(`${SIGN_OUT_OWED}=1`);
export const oweSignOut = (): void => write('1', DAYS * 86_400);
/** The server has it, or somebody signed in: their cookies took the place of the ones that were left. */
export const signOutSettled = (): void => write('', 0);

let sending: Promise<void> | null = null;
/** Ends the session of the cookies this browser has. Never throws; not answered, it stays owed. */
export function sendSignOut(): Promise<void> {
  sending ??= fetch('/api/v1/auth/logout', { method: 'POST', signal: AbortSignal.timeout(ANSWER_MS) })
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
