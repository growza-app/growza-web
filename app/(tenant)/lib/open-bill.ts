/** Jira GRW-800 (FR-6, BR-5) — is a bill open on the till in this tab? While one is, nothing redraws the page by itself: a new version of the app replaces it whole. */
const open = new Set<symbol>();
const waiting = new Set<() => void>();

/** Each till marks its own, for "Add items" opens a second one over the till that sells. Returns how to take this mark off. */
export function markBillOnTill(): () => void {
  const mine = Symbol('bill');
  open.add(mine);
  return () => {
    if (open.delete(mine) && open.size === 0) goNow();
  };
}
function goNow(): void {
  const due = [...waiting];
  waiting.clear();
  for (const go of due) go();
}
/** Now, or once the bill is paid and its screen closed, held or cleared. Returns how to call it off. */
export function whenNoBill(go: () => void): () => void {
  if (open.size === 0) {
    go();
    return () => undefined;
  }
  waiting.add(go);
  return () => void waiting.delete(go);
}
/** The page read again, when nothing on the till can be lost by it: with no internet the browser would load it anew. */
export const refreshWhenFree = (router: { refresh: () => void }): (() => void) => whenNoBill(() => (navigator.onLine === false ? undefined : router.refresh()));
