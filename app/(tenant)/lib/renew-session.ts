/** `signedOut`: the server refused. `notYet`: it could not say (no answer, an error, the sign-in service down), so nobody is signed out by it. */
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
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GIVE_UP_MS);
  try {
    const res = await ask('/api/v1/auth/refresh', { method: 'POST', cache: 'no-store', signal: controller.signal });
    if (res.ok) return 'renewed';
    if (res.status !== 401 && res.status !== 403) return 'notYet';
    const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
    return body?.error === 'provider_unavailable' ? 'notYet' : 'signedOut';
  } catch {
    return 'notYet';
  } finally {
    clearTimeout(timer);
  }
}
