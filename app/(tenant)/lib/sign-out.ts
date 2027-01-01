import { stopHolding } from './held-bills';
import { forgetBackground } from './offline-bills';
import { SIGN_IN_PATH } from './session-policy';
import { oweSignOut, sendAndLeave } from './sign-out-owed';
import { endCopy } from './till-copy';
import { forgetOnSignOut } from './till-people';

/** Review, 2026-12-29 — what a screen still has on its way (To buy's numbers): waited for before the session ends, a few seconds at most. */
export const beforeSignOut = new Set<() => Promise<unknown>>();
const SAVES_WAIT_MS = 4000;

/**
 * Jira GRW-66 · GRW-160 — ending a session, in one place.
 *
 * Three surfaces offer it (the Settings row, the desktop sidebar, the mobile
 * More menu) because a session only one of them can end is a session a stylist
 * on a shared salon device cannot end at all. Three copies of this function is
 * how two of them would end up subtly different.
 *
 * A full page load, not `router.replace()`. Two reasons, and the first is the
 * one that bit: `router.refresh()` followed by `router.replace()` raced, and the
 * refresh won — the click cleared the cookie and left the owner looking at the
 * dashboard, apparently still signed in. The second is why this is the right
 * answer rather than a workaround: crossing a session boundary should drop every
 * client-side cached render, and `location.assign` does that by construction,
 * where `refresh()` only approximates it.
 */
export async function signOut(): Promise<void> {
  oweSignOut(); // until the server has it: with no internet the cookies stay
  /*
   * Jira GRW-803 (FR-5), review S6 — first, and waited for, never raced: each waiting bill's customer closed, the key to open them gone once
   * they are, today's customers and the open signing key too. Bounded by its own store limits; a sealed bill is one the worker does not send.
   */
  await forgetOnSignOut().catch(() => undefined);
  stopHolding(); // before the clear below: the page parks an unanswered bill as it closes
  const copyGone = endCopy(); // Jira GRW-800 — what a till opens from with no internet: at once, also with none now
  const forgotten = forgetBackground(); // and whether or not the server hears of it: see there
  // A field still being typed in saves as it is left, and that save needs the session (an iPhone keeps the focus on a tap).
  (document.activeElement as HTMLElement | null)?.blur?.();
  await Promise.race([Promise.allSettled([copyGone, forgotten, ...[...beforeSignOut].map((done) => done())]), new Promise((late) => setTimeout(late, SAVES_WAIT_MS))]);
  /**
   * Leave anyway.
   *
   * A failed request does not mean the session survived, and leaving somebody
   * signed in because the network blipped is the wrong way to be wrong about
   * logging out. If the cookie really did survive, the sign-in screen is
   * still the right place to be: it sends the sign-out that is owed.
   */
  await sendAndLeave();
  forgetKept();
  // A number still in a field of To buy is kept once more as the page closes: this listener, added last, runs after that.
  window.addEventListener('pagehide', forgetKept);
  window.location.assign(SIGN_IN_PATH);
}

/*
 * Security audit 2026-11-14 (#14) — what this tab kept about people goes with the session: the client remembered
 * on the booking grid (`wa-booking:rememberedCustomer`, a name and a number) and the bills held at the till
 * (`growza.heldBills.*`, naming guests). On a shared counter tablet the next person to sign in used the same tab.
 * Review, 2026-12-29 — and what To buy keeps: the numbers not saved yet, and this device's id (the next number typed makes a new one).
 * GRW-805 round 7 (S1) — and the bill the one-page form handed to the till (`growza.till.carry`, a guest's name and number).
 */
const KEPT_IN_THIS_TAB = ['wa-booking:', 'growza.heldBills.', 'growza.toBuyUnsaved.', 'growza.till.carry'];
function forgetKept(): void {
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (KEPT_IN_THIS_TAB.some((prefix) => key.startsWith(prefix))) sessionStorage.removeItem(key);
    }
    // QA 2026-12-29 — and the request id of a product file whose answer was lost (`growza.importSent.*`, an id and a time, kept
    // on the device so that it outlives the tab): the next person's import is their own.
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith('growza.importSent.')) localStorage.removeItem(key);
    }
  } catch {
    // Storage can be unavailable (a private window, blocked site data); leaving is still right.
  }
  try {
    localStorage.removeItem('growza:order-typed');
  } catch {
    // The same.
  }
}
