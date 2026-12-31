import { lastChange, oweSignOut, sendSignOut, signOutOwed } from './sign-out-owed';

/** `signedOut`: the server refused, or somebody signed out here meanwhile. `notYet`: it could not say (no answer, an error, the sign-in service down), so nobody is signed out by it. */
export type Renewal = 'renewed' | 'signedOut' | 'notYet';

/** Shorter than a tick of `LiveRefresh`, which then asks anew. */
const GIVE_UP_MS = 20_000;

let asked: Promise<Renewal> | null = null;

/**
 * Renews the session cookie. The one request everybody shares while it is under way: `SessionRefresh`, `LiveRefresh`, a page load that
 * met a 401 (`resumeSession`), and a request that did (`renewForRequest`: the bell, a save).
 */
export function renewSession(ask: typeof fetch = (...args) => fetch(...args)): Promise<Renewal> {
  asked ??= renew(ask).finally(() => {
    asked = null;
  });
  return asked;
}

async function renew(ask: typeof fetch): Promise<Renewal> {
  // Jira GRW-800 — another tab signs out: a new session now would sign the person in again.
  if (signOutOwed()) return 'signedOut';
  const before = lastChange();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GIVE_UP_MS);
  try {
    const res = await ask('/api/v1/auth/refresh', { method: 'POST', cache: 'no-store', signal: controller.signal });
    if (res.ok) {
      const last = lastChange();
      if (!signOutOwed() && last === before) return 'renewed';
      // Signed out while this was on its way, and the answer has just put a session back: that one is ended too. Not when somebody has signed
      // in since: the session may be theirs.
      if (!last?.startsWith('in ')) {
        oweSignOut();
        await sendSignOut();
      }
      return 'signedOut';
    }
    if (res.status !== 401 && res.status !== 403) return 'notYet';
    const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
    return body?.error === 'provider_unavailable' ? 'notYet' : 'signedOut';
  } catch {
    return 'notYet';
  } finally {
    clearTimeout(timer);
  }
}
