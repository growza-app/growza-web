import type { ReorderRow } from '../../lib/api-types';
import { newRequestKey } from '../../lib/request-key';
import { beforeSignOut } from '../../lib/sign-out';

/** One save, as it went: `asked` was sent, `kept` is what the API holds now. */
export interface Answered {
  id: string;
  name: string;
  branch: string | undefined;
  text: string;
  asked: number | null;
}
export interface OrderScreen {
  /** `waited`: it was typed while another was on its way, maybe in a To buy that is gone. */
  saveOnce: (id: string, text: string, waited?: boolean) => Promise<void>;
  saved: (one: Answered, kept: number | null) => void;
  failed: (one: Answered, message: string) => void;
}

/**
 * Blind QA (3), 2026-12-29 — the saves of To buy outlive its screen. 417, then 418 while the 417 was on its way, then another screen:
 * the 418 waited in the screen that was gone, and closing the page then lost it. What is on its way and what waits behind it is kept
 * here, once for the page, not in the screen: still one save per row at a time when the person comes back before the first one lands
 * (the list is read after them, `readAfterSaves`), and closing the page sends what still waits (`whenLeaving`). A save that fails after
 * its screen was left is said the next time To buy is opened (`order-unsaved.ts`).
 * `landed`: how many saves have reached the server. A list read while one landed may not hold it, and is read once more.
 * `screen`: To buy as it is in view now, null while it is not. A save tells its answer to that one, not to the screen that sent it: the
 * row it shows changes there and then, with no read of the list.
 */
export const orderSaves = {
  inFlight: new Set<string>(),
  queued: new Map<string, string>(),
  /** The number last sent for a row, until it is answered (`asSent`). */
  sent: new Map<string, number | null>(),
  all: new Set<Promise<void>>(),
  rowNow: new Map<string, ReorderRow>(),
  landed: { current: 0 },
  screen: null as OrderScreen | null,
};

/** Signing out: a number sent after the session ended was refused, and the record of it was already wiped. */
beforeSignOut.add(async () => {
  while (orderSaves.all.size > 0) await Promise.allSettled([...orderSaves.all]);
});

/** Which device a number was typed on, and a number that only grows there: the API keeps the later of two from one device. */
export type TypedStamp = { on: string; no: number };
export const KEPT_AT = 'growza:order-typed';
let latest: TypedStamp | null = null;

function keptStamp(): TypedStamp | null {
  try {
    const kept = JSON.parse(window.localStorage.getItem(KEPT_AT) ?? 'null') as TypedStamp | null;
    return kept && typeof kept.on === 'string' && Number.isSafeInteger(kept.no) ? kept : null;
  } catch {
    return null;
  }
}

/**
 * The stamp of the number being sent now. The device's id and its last number are kept in the browser, so the order holds across a
 * reload and between two tabs. The number is the device's time, or one more than the last when its clock went back; it is compared only
 * with this device's own, so a wrong clock changes nothing. Where the browser keeps nothing, the order holds within the page.
 */
export function stampTyped(now: number = Date.now()): TypedStamp {
  const last = keptStamp() ?? latest;
  latest = { on: last?.on ?? newRequestKey(), no: Math.max(now, (last?.no ?? 0) + 1) };
  try {
    window.localStorage.setItem(KEPT_AT, JSON.stringify(latest));
  } catch {
    // Storage is off or full: `latest` is the order within this page.
  }
  return latest;
}

/**
 * This device starts over with a new id: at sign-out, and when the API kept another number than the newest one typed here (the
 * number kept in this browser has fallen behind, and every later one would be refused too).
 */
export function forgetDevice(): void {
  latest = null;
  try {
    window.localStorage.removeItem(KEPT_AT);
  } catch {
    // Nothing was kept there.
  }
}
