import { api, ApiError } from './api';
import { isNoNameWord } from './name-or-number';
import { neverArrived } from './offline-till';
import { toNationalDigits, toStoredPhone } from './phone';

/**
 * Sell to somebody in the phone's own contacts (owner, 2026-12-12, option A).
 *
 * The browser's Contact Picker opens the phone book, the owner taps one person, and only that person's name and number
 * come back. It exists in Chrome and Samsung Internet on Android; iPhone Safari and every laptop browser have nothing,
 * so the button is drawn only where it can work. One person at a time, never the whole book: DPDP's minimal data.
 */

/** What one picked contact gives the till: a name if it had one, and ten digits (possibly not a usable mobile). */
export interface PhoneBookPick {
  name: string | null;
  digits: string;
}

type RawContact = { name?: string[]; tel?: string[] };

interface ContactsNavigator extends Navigator {
  contacts?: { select: (props: string[], opts?: { multiple?: boolean }) => Promise<RawContact[]> };
}

/** True where the phone book can be opened from a web page. */
export function hasPhoneBook(nav: Navigator | undefined = typeof navigator === 'undefined' ? undefined : navigator): boolean {
  const c = (nav as ContactsNavigator | undefined)?.contacts;
  return typeof c?.select === 'function';
}

/**
 * One contact, as the till needs it.
 *
 * A contact can hold several numbers — a landline first and the mobile second is common — so the first one that is a
 * usable Indian mobile wins, and only when none is does the first number come back as it is, for the field to say what
 * is wrong with it. `toNationalDigits` takes "+91" or a leading 0 off rather than keeping the last ten digits blindly.
 */
export function contactToPick(c: RawContact | undefined): PhoneBookPick | null {
  if (!c) return null;
  const name = (c.name ?? []).map((n) => n.trim()).find((n) => n.length > 0)?.slice(0, 80) ?? null;
  const numbers = (c.tel ?? []).map(toNationalDigits).filter((d) => d.length > 0);
  const digits = numbers.find((d) => toStoredPhone(d) !== null) ?? numbers[0] ?? '';
  if (!name && !digits) return null;
  return { name, digits };
}

/** Opens the phone book. Null when it is closed without a pick, refused, or not there at all. */
export async function pickFromPhoneBook(nav: Navigator | undefined = typeof navigator === 'undefined' ? undefined : navigator): Promise<PhoneBookPick | null> {
  if (!hasPhoneBook(nav)) return null;
  try {
    const picked = await (nav as ContactsNavigator).contacts!.select(['name', 'tel'], { multiple: false });
    return contactToPick(picked[0]);
  } catch {
    return null;
  }
}

/** The client the till ends up with — the same shape `ClientSheet` hands back. */
export interface PhoneBookClient {
  id: string | null;
  name: string | null;
  waPhone: string | null;
}

/**
 * What to do with a picked contact.
 *
 * - `picked`: done — already on the list (found by the exact number, so nobody is added twice), or added just now.
 * - `check`: open the add form with the contact already in it, because something needs the owner's eye: the number is
 *   not a usable mobile, the contact has no name, or saving was refused (the reason comes in `error`).
 *
 * Before this, the picker only filled the add form, and a contact who was already a client was refused on Save with
 * "That number is already saved for …" — a dead end for the person the owner was trying to sell to.
 */
export type PhoneBookOutcome = { picked: PhoneBookClient } | { check: { name: string | null; digits: string; error: string | null; /** This login may save a number and not a name (QA, 2026-12-29): the sheet says so in place of `error`. */ nameRefused?: boolean } };

export async function settlePhoneBookPick(contact: PhoneBookPick, location: string | null): Promise<PhoneBookOutcome> {
  // QA, 2026-12-29 — a contact kept as "No name" has no name.
  const pick = { ...contact, name: contact.name && isNoNameWord(contact.name) ? null : contact.name };
  const stored = toStoredPhone(pick.digits);
  const check = (error: string | null = null): PhoneBookOutcome => ({ check: { name: pick.name, digits: pick.digits, error } });
  /** Refused: with the server's words, and marked when it is the name this login may not save. */
  const refused = (e: unknown): PhoneBookOutcome => {
    const error = e instanceof ApiError ? e.message : null;
    if (!(e instanceof ApiError) || e.code !== 'capability_denied') return check(error);
    // With no name there is nothing to take off: the number alone can be saved from the form.
    return pick.name ? { check: { name: pick.name, digits: pick.digits, error, nameRefused: true } } : check();
  };
  if (!stored) return check();
  try {
    const onFile = await guestOnFile(pick.digits, stored, location);
    if (onFile) return { picked: onFile };
  } catch (e) {
    // No internet: the order carries the name and number, and the server finds or makes them when it is sent (GRW-716).
    if (neverArrived(e) && pick.name) return { picked: { id: null, name: pick.name, waPhone: stored } };
    if (!neverArrived(e)) return refused(e);
  }
  if (!pick.name) return check();
  try {
    const made = await api.createCustomer({ phone: stored, name: pick.name, ...(location ? { locationId: location } : {}) });
    return { picked: { id: made.id, name: made.name, waPhone: made.waPhone } };
  } catch (e) {
    if (neverArrived(e)) return { picked: { id: null, name: pick.name, waPhone: stored } };
    // QA 2026-12-12 — saved a moment ago (a second tap, a second till): the number is a guest now, so choose them.
    if (e instanceof ApiError && e.code === 'already_a_client') {
      const onFile = await guestOnFile(pick.digits, stored, location).catch(() => null);
      if (onFile) return { picked: onFile };
    }
    return refused(e);
  }
}

/** The guest already saved with exactly this number at this branch, or null. */
async function guestOnFile(digits: string, stored: string, location: string | null): Promise<PhoneBookClient | null> {
  const page = await api.customers({ search: digits, location, limit: 6 });
  const onFile = page.rows.find((r) => r.waPhone === stored);
  return onFile ? { id: onFile.id, name: onFile.name, waPhone: onFile.waPhone } : null;
}

/*
 * QA 2026-12-12 — one phone book at a time. A quick double tap opened the picker twice, and the second save was
 * refused with "That number is already saved for …" while the first had already put the guest on the bill. A busy
 * flag in React state is set too late for this (the second tap lands before the re-render), so the lock lives here,
 * set before the picker opens, and covers the pick AND the save.
 */
let phoneBookOpen = false;

/**
 * Open the phone book and settle the pick, once. Null when it is already open, closed without a pick, or not there.
 * `onPicked` runs between the two, so a screen can show it is busy while the save happens.
 */
export async function guestFromPhoneBook(
  location: string | null,
  onPicked?: () => void,
  nav: Navigator | undefined = typeof navigator === 'undefined' ? undefined : navigator,
): Promise<PhoneBookOutcome | null> {
  if (phoneBookOpen) return null;
  phoneBookOpen = true;
  try {
    const pick = await pickFromPhoneBook(nav);
    if (!pick) return null;
    onPicked?.();
    return await settlePhoneBookPick(pick, location);
  } finally {
    phoneBookOpen = false;
  }
}
