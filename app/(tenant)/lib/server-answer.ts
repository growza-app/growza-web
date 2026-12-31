/**
 * Jira GRW-803, review round 3 (#5) — the server answered a request of this page, just now. Not `navigator.onLine`, which is true on Wi-Fi with
 * no internet, and not a page load: an answer that came back. The person picked at the till with a PIN gives it back to the one signed in only
 * on this (`TillPerson.tsx`).
 *
 * No imports: `api.ts` calls it on every answer, and `till-people.ts` imports `api.ts`.
 */
let last = 0;
const listeners = new Set<() => void>();

export function serverAnswered(now = Date.now()): void {
  last = now;
  for (const l of listeners) l();
}
/** When the server last answered this page; 0: not yet. */
export const lastServerAnswer = (): number => last;
export function onServerAnswer(l: () => void): () => void {
  listeners.add(l);
  return () => void listeners.delete(l);
}
