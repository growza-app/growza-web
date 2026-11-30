/**
 * Jira GRW-770 — "Make barcodes, then print labels" on an import's Done screen hands the Print labels page the products
 * that file made. A few thousand ids do not fit in an address, so they ride in this tab's sessionStorage, read once.
 * Storage may be missing (a private window, blocked site data): then the labels page simply opens with nothing chosen.
 */
const KEY = 'growza.labels.imported';

export function leaveImportedIds(ids: readonly string[]): void {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(ids));
  } catch {
    // Nothing to hand over: the page opens with no labels chosen, which the owner can fill.
  }
}

/** The ids the last import in this tab left, then forgotten. Empty when none, or storage is not there. */
export function takeImportedIds(): string[] {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    window.sessionStorage.removeItem(KEY);
    const ids: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}
