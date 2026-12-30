/**
 * Restaurant QA 2026-10-24 — a bill put on hold survives a reload and a trip to another screen.
 *
 * Held bills lived only in the till's memory: a table's order held while the next guest paid was gone the moment
 * anyone opened Orders, or the page reloaded. They now wait in the tab's session storage, one list per branch and
 * per person signed in, so a held bill is still there when the till is opened again in that tab. Session storage,
 * not local storage: a held bill names a guest, and it should not outlive the tab on a shared counter computer.
 * A bill held more than a day ago is dropped — nobody comes back for yesterday's table.
 */
const PREFIX = 'growza.heldBills.';
export const HELD_BILLS_TTL_MS = 24 * 60 * 60 * 1000;
export const HELD_BILLS_MAX = 20;

type Stamped<T> = T & { id: string; heldAt: number };

const store = (): Storage | null => {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
};

/** When a bill is put on hold. Here, not in the till: the till's keys come from counters, never the clock. */
export const heldStamp = (): number => Date.now();

/** Null when there is no branch to keep them under: nothing is kept, as before. */
export function heldBillsKey(locationId: string | null, who: string | null): string | null {
  return locationId ? `${PREFIX}${locationId}.${who ?? 'anyone'}` : null;
}

export function loadHeldBills<T extends { id: string }>(key: string | null, now: number = Date.now(), s: Storage | null = store()): Stamped<T>[] {
  if (!key || !s) return [];
  try {
    const raw = JSON.parse(s.getItem(key) ?? '[]') as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (b): b is Stamped<T> => !!b && typeof b.id === 'string' && typeof b.heldAt === 'number' && Array.isArray(b.lines) && now - b.heldAt <= HELD_BILLS_TTL_MS,
    );
  } catch {
    return [];
  }
}

/** Security 2026-12-29 — signing out: from here on this page keeps no bill. Its `pagehide` wrote one back, client's name and all, after the clear. */
let signingOut = false;
export const stopHolding = (): void => {
  signingOut = true;
};

/** Writes the list as it is now; an empty list leaves nothing behind. */
export function saveHeldBills<T extends { id: string; heldAt: number }>(key: string | null, bills: readonly T[], s: Storage | null = store()): void {
  if (!key || !s || signingOut || (draftsOver && key.startsWith(DRAFT))) return;
  try {
    if (bills.length === 0) s.removeItem(key);
    else s.setItem(key, JSON.stringify(bills.slice(0, HELD_BILLS_MAX)));
  } catch {
    // The browser would not keep it: the bills still work for as long as the till is open.
  }
}

/*
 * Jira GRW-800 (FR-7) — the bill on the till now, kept beside the held ones on every change: a reload, or a phone that let the page go,
 * brings it back. Session storage as they are, and gone with them at sign-out.
 */
const DRAFT = `${PREFIX}draft.`;
export const draftKeyOf = (heldKey: string | null): string | null => heldKey && `${DRAFT}${heldKey.slice(PREFIX.length)}`;
/** A draft names a customer: it does not outlive its sign-in, however that ended. `who` is signed in now; null: nobody, and this page writes none again. */
let draftsOver = false;
export function dropDrafts(who: string | null): void {
  if (who === null) draftsOver = true;
  try {
    const kept = store();
    const keys = Array.from({ length: kept?.length ?? 0 }, (_, i) => kept!.key(i)!);
    for (const key of keys) if (key.startsWith(DRAFT) && (who === null || !key.endsWith(`.${who}`))) kept!.removeItem(key);
  } catch {
    // Storage is blocked: no draft was kept.
  }
}

/** This page took the place of one with a bill on it: a reload, Back, a tab the phone had closed, or the till opened with no internet. */
export function pageCameBack(): boolean {
  const how = (performance.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined)?.type;
  return how === 'reload' || how === 'back_forward' || Boolean((document as { wasDiscarded?: boolean }).wasDiscarded) || document.querySelector('meta[name="till-shell"]') !== null;
}
