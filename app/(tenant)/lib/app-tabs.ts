import { forgetOnSignOut } from './till-people';

/**
 * Review of GRW-803 round 4 (C2) — is a page of the app open in another tab? Each signed-in page holds a shared Web Lock for as long as it
 * lives, and answers a ping on a BroadcastChannel (for a browser with no Web Locks). The sign-in page holds neither: it only asks.
 */
const NAME = 'growza-app-tab';
const PING_MS = 300;

let holders = 0;
/** Every lock this tab was given: let go together, so a quick unmount and mount (React's strict mode) leaves none behind. */
const releases = new Set<() => void>();
let channel: BroadcastChannel | null = null;
/**
 * Called by every signed-in page as it mounts; the function it gives back is called as it unmounts. Held while one is mounted, so this
 * tab, sent on to the sign-in page, does not count as another. Never throws.
 */
export function holdAppTab(): () => void {
  if (typeof window === 'undefined') return () => {};
  holders += 1;
  if (holders === 1) {
    try {
      void navigator.locks
        ?.request(NAME, { mode: 'shared' }, () => (holders === 0 ? undefined : new Promise<void>((done) => releases.add(done))))
        .catch(() => {});
    } catch {
      // The ping below still answers.
    }
    if (typeof BroadcastChannel !== 'undefined') {
      const here = new BroadcastChannel(NAME);
      here.onmessage = (e: MessageEvent<unknown>) => {
        if (e.data === 'ping') here.postMessage('here');
      };
      channel = here;
    }
  }
  let done = false;
  return () => {
    if (done) return;
    done = true;
    holders -= 1;
    if (holders > 0) return;
    for (const done of releases) done();
    releases.clear();
    channel?.close();
    channel = null;
  };
}

/** True when another tab of this app holds a signed-in page. */
export async function otherAppTabOpen(): Promise<boolean> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (locks) {
    try {
      const now = await locks.query();
      return (now.held ?? []).some((l) => l.name === NAME);
    } catch {
      // The ping.
    }
  }
  if (typeof BroadcastChannel === 'undefined') return false;
  const channel = new BroadcastChannel(NAME);
  try {
    return await new Promise<boolean>((done) => {
      const timer = setTimeout(() => done(false), PING_MS);
      channel.onmessage = (e: MessageEvent<unknown>) => {
        if (e.data !== 'here') return;
        clearTimeout(timer);
        done(true);
      };
      channel.postMessage('ping');
    });
  } finally {
    channel.close();
  }
}

/**
 * C2 — the customers this device keeps are closed unless somebody is signed in here. `/api/v1/me` answers 401: closed at once. It cannot be
 * asked (no internet, a 5xx; round 3, L3): closed only when no other tab of the app is open (round 4). A till still billing in tab 1 keeps
 * its keys, so its bills go out named and signed.
 */
export async function forgetIfNobody(forget: () => Promise<void> = forgetOnSignOut): Promise<'nobody' | 'someone' | 'unknown' | 'in_use'> {
  const status = await fetch('/api/v1/me', { credentials: 'same-origin', cache: 'no-store' }).then(
    (r) => r.status,
    () => 0,
  );
  if (status !== 401 && status !== 0 && status < 500) return 'someone';
  if (status !== 401 && (await otherAppTabOpen())) return 'in_use';
  await forget();
  return status === 401 ? 'nobody' : 'unknown';
}
