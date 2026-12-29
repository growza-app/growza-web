import { displayPhone } from './phone';

/**
 * Owner, 2026-12-29 — what to show for a customer: the name, or the number where there is no name.
 *
 * A shop (and a kitchen) may take a phone number with no name, so a customer can be a number alone. Wherever that
 * customer is shown — the till, Customers, Orders, the printed bill — the number is shown as `+91 98765 43210`: never
 * a made-up name and never an empty line. `fallback` ("No name") is for somebody with neither, or a number this
 * person may not see.
 */
export function nameOrNumber(name: string | null | undefined, phone: string | null | undefined, fallback: string): string {
  return name?.trim() || (phone?.trim() ? displayPhone(phone) : '') || fallback;
}

/** Is this text a phone number and nothing else? The API puts the number where a name is missing on some lists. */
export function isNumberAlone(text: string | null | undefined): boolean {
  return /^\+?[\d\s-]+$/.test(text?.trim() ?? '') && text!.replace(/\D/g, '').length >= 10;
}

/**
 * Security, 2026-12-29 — a client on a list of Reports, whose `name` is the number where there is no name, and null to a login
 * that may not open Customers: what to write, and what stands in the round mark beside it.
 */
export function listedClient(c: { name: string | null; initial: string }, noName: string): { text: string; initial: string; nobody: boolean } {
  if (!c.name?.trim()) return { text: noName, initial: '–', nobody: true };
  return isNumberAlone(c.name) ? { text: displayPhone(c.name), initial: '#', nobody: false } : { text: c.name, initial: c.initial, nobody: false };
}

/** The number to write beside a name — null where the name shown IS the number, so it is not written twice. */
export function numberBeside(name: string | null | undefined, phone: string | null | undefined): string | null {
  return name?.trim() && !isNumberAlone(name) ? phone?.trim() || null : null;
}

/**
 * QA, 2026-12-29 — a message that opens "Hi {name}," to a customer who is a number alone: "Hi,", never "Hi +91 98450…".
 * `words` is the message as it is written for a name; nothing else in it changes.
 */
export function greetByName(name: string | null | undefined, words: (name: string) => string): string {
  return name?.trim() && !isNumberAlone(name) ? words(name) : words('').replace(/\s+,/, ',').trim();
}

/**
 * Owner, 2026-12-29 — a line of the walk-in queue or the token board. The queue keeps "Walk-in" for a client on file with
 * no name; when that client is a number alone, and this login may see it, the API sends the number as `customerNumber`
 * and it stands in the name's place.
 */
export function queueName(x: { customerName: string | null; customerNumber?: string }): string {
  return x.customerNumber ? displayPhone(x.customerNumber) : (x.customerName ?? '');
}

/**
 * QA, 2026-12-29 — the words the app itself shows for a customer with no name. Typed into a name box they mean the same,
 * and they were saved as somebody's name ("No name" on a printed bill). The whole text has to be the word; case, spaces,
 * dashes and brackets do not matter, so "Walkin Sharma" is a name. The API keeps the same list (`src/platform/no-name.ts`).
 */
const NO_NAME_WORDS = ['No name', 'Unnamed', 'Walk-in', 'Walk-in guest', 'Walk-in customer', 'Counter guest', 'नाम नहीं', 'कोई नाम नहीं', 'बिना नाम', 'वॉक-इन', 'वॉक-इन ग्राहक', 'काउंटर अतिथि'];
/** What may stand between the words, or around them: spaces, dashes, dots, brackets, invisible characters, or nothing. */
const GAP = '[\\s\\p{Pd}\\p{Cf}\\u2212._()[\\]]*';
/** Word by word, not with the gaps taken out: "Nona Me" is a name, and only without its space would it read as "noname". */
const NO_NAME = new RegExp(`^${GAP}(?:${NO_NAME_WORDS.map((w) => w.normalize('NFC').split(/[\s-]+/).join(GAP)).join('|')})${GAP}$`, 'iu');

export function isNoNameWord(text: string): boolean {
  return NO_NAME.test(text.normalize('NFC'));
}

/** What was typed in a name box, trimmed: empty for an empty box and for a word that means there is no name. */
export function realName(typed: string): string {
  return isNoNameWord(typed) ? '' : typed.trim();
}

/**
 * What Save puts on the bill from the "Add new customer" fields; null while there is not enough to save.
 *
 * `numberAloneSaves` — a number with no name is a customer here. `nobodyAllowed` — the bill may have nobody on it, so the
 * word "Walk-in" with no number is an answer (nobody), where an empty form is not one. `stored` is the number as it would be saved.
 */
export function whoIsAdded(form: { name: string; stored: string | null; numberAloneSaves: boolean; nobodyAllowed: boolean }): 'named' | 'number' | 'nobody' | null {
  if (realName(form.name)) return 'named';
  if (form.stored) return form.numberAloneSaves ? 'number' : null;
  return form.nobodyAllowed && isNoNameWord(form.name) ? 'nobody' : null;
}
