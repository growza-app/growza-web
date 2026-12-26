/**
 * Owner, 2026-12-26 — a count changed on the Sizes screen, then Back, and Stock still said "26 left" where the sizes now held 27.
 *
 * Back (the phone's header arrow is `router.back()`, and the browser's own) restores the Stock page from the router's cache,
 * rows and all, so the list opens on the totals it had when it was last shown — before a size save, a delivery, a sale at the
 * till, anything done on another screen since. Only the FIRST list of a page load is sure to hold the server's rows as they
 * are now; every later one reads them again when it opens. A full page load starts the count again.
 */
let shown = false;

/** True for the first Stock list of this page load, false for every one after it. */
export function firstShelfOfLoad(): boolean {
  const first = !shown;
  shown = true;
  return first;
}

/**
 * Owner, 26 Dec 2026 — "Back" from the Sizes page landed on the list with the product's sheet closed, so the owner had
 * to find the product again. The sheet's "Set up sizes" link leaves its product here; the next Stock list of this page
 * load takes it (once) and opens that product on its Stock tab. A note older than ten minutes is dropped: the owner
 * has gone somewhere else since.
 */
const SHEET_NOTE_MS = 10 * 60 * 1000;
let sheetNote: { id: string; at: number } | null = null;

export function rememberSheet(productId: string, now: number = Date.now()): void {
  sheetNote = { id: productId, at: now };
}

/** The product whose sheet to open again, at most once, or null. */
export function takeSheet(now: number = Date.now()): string | null {
  const note = sheetNote;
  sheetNote = null;
  return note && now - note.at <= SHEET_NOTE_MS ? note.id : null;
}
