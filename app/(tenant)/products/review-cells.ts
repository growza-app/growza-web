/**
 * Black-box QA 2026-12-29 — the box of a row the person is typing in stays as it is until they leave it.
 *
 * A row is open while it has a problem. "abc" cleared and "1250" typed: after "1" the row had no problem, so its box was gone,
 * the row was ₹1 and Import was green. The row whose field has the focus is HELD now: open, in the list whatever the filter, and
 * with the same fields in the same order (a field that moves or goes takes the keyboard with it). It is let go when the person
 * types in another row, taps the row's line, changes the filter, or skips it.
 */
export interface HeldRow {
  /** The row's place in the list of rows. */
  at: number;
  /** The fields that were drawn when it was held, in their order. */
  keys: readonly string[];
  /** Only the fields the problem is about were drawn ("Show all fields" gives the rest). */
  compact: boolean;
  /** The name could be typed: it stays so when a half-typed name happens to be a product's ("Sock" on the way to "Sock Long"). */
  renames: boolean;
}

/** The fields an open row draws. `about`: the ones its problem is about, which come first (none: no problem with a field). */
export function drawnCells<F extends { key: string }>(
  every: readonly F[],
  all: readonly F[],
  about: (f: F) => boolean,
  { held, onlyBad, showAll }: { held: HeldRow | null; onlyBad: boolean; showAll: boolean },
): { drawn: F[]; compact: boolean } {
  if (held) {
    const kept = held.keys.flatMap((k) => every.find((f) => f.key === k) ?? []);
    const more = all.filter((f) => !held.keys.includes(f.key));
    const compact = held.compact && !showAll && more.some((f) => !about(f));
    return { drawn: [...kept, ...(compact ? more.filter(about) : more)], compact };
  }
  const bad = all.filter(about);
  const compact = onlyBad && !showAll && bad.length > 0 && bad.length < all.length;
  return { drawn: compact ? bad : [...bad, ...all.filter((f) => !about(f))], compact };
}
