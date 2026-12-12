import type { DeliveryLine, SendBack } from '../../lib/api-types';
import { intlLocale } from '../../lib/format';

/**
 * Jira GRW-781 — goods going back to the supplier, as plain words: the WhatsApp message the owner sends with their own tap (a manual
 * `wa.me` link, the kitchen's `waLink`; Growza sends nothing), and the limits the sheet checks before it asks the API. Pure, so the
 * words are tested without a browser.
 *
 * The message carries no price: only the bill, and each line's name, size and how many, then why — "Sent back: 2 × Nike Dri-FIT
 * shirt size 32 — damaged" (Scope).
 */

export interface SendBackTextWords {
  /** "Sent back" */
  sentBack: string;
  /** "Bill {bill}" */
  bill: (bill: string) => string;
  /** "size {size}" */
  size: (size: string) => string;
  /** The reason's own word: "damaged", "wrong item", "expired", or the owner's words for Other. */
  reason: string;
}

/** "2 × Nike Dri-FIT shirt size 32" */
export function sentLine(line: Pick<SendBack['lines'][number], 'name' | 'sizeLabel' | 'qty'>, words: Pick<SendBackTextWords, 'size'>): string {
  return `${line.qty} × ${line.name}${line.sizeLabel ? ` ${words.size(line.sizeLabel)}` : ''}`;
}

/**
 * One line sent back: "Sent back: 2 × Nike Dri-FIT shirt size 32 — damaged" (the card's words). Several: the bill, then one line each,
 * then the reason once.
 */
export function sendBackText(
  sent: { billNo: string | null; lines: ReadonlyArray<Pick<SendBack['lines'][number], 'name' | 'sizeLabel' | 'qty'>> },
  words: SendBackTextWords,
): string {
  const bill = sent.billNo ? ` (${words.bill(sent.billNo)})` : '';
  if (sent.lines.length === 1) return `${words.sentBack}${bill}: ${sentLine(sent.lines[0]!, words)} — ${words.reason}`;
  return [`${words.sentBack}${bill}:`, ...sent.lines.map((l) => sentLine(l, words)), `— ${words.reason}`].join('\n');
}

/** FR-02 — how many of a line may still go back: what it brought, less what already went back. */
export function sendBackLimit(line: Pick<DeliveryLine, 'qty' | 'sentBack'>): number {
  return Math.max(0, line.qty - (line.sentBack ?? 0));
}

/** A count typed on the sheet: blank = 0 (not sent back), else a whole number. Null when it is not one. */
export function sendBackQty(text: string): number | null {
  const t = text.trim();
  if (t === '') return 0;
  if (!/^\d{1,7}$/.test(t)) return null;
  return Number(t);
}

export type SendBackCheck =
  | { ok: true; lines: Array<{ lineId: string; qty: number }> }
  | { ok: false; problem: 'nothing_chosen' }
  | { ok: false; problem: 'bad_qty'; lineId: string }
  | { ok: false; problem: 'over_brought'; lineId: string; limit: number }
  | { ok: false; problem: 'over_shelf'; lineId: string; onShelf: number };

/**
 * The sheet's own check before it asks (the API checks again under its locks): each typed count a whole number, at most what that
 * line may still send back, at most what is on the shelf, and at least one line chosen.
 */
export function checkSendBack(lines: ReadonlyArray<Pick<DeliveryLine, 'id' | 'qty' | 'sentBack' | 'stock'>>, typed: Readonly<Record<string, string>>): SendBackCheck {
  const out: Array<{ lineId: string; qty: number }> = [];
  for (const l of lines) {
    const qty = sendBackQty(typed[l.id] ?? '');
    if (qty === null) return { ok: false, problem: 'bad_qty', lineId: l.id };
    if (qty === 0) continue;
    const limit = sendBackLimit(l);
    if (qty > limit) return { ok: false, problem: 'over_brought', lineId: l.id, limit };
    if (qty > l.stock) return { ok: false, problem: 'over_shelf', lineId: l.id, onShelf: Math.max(0, l.stock) };
    out.push({ lineId: l.id, qty });
  }
  return out.length === 0 ? { ok: false, problem: 'nothing_chosen' } : { ok: true, lines: out };
}

/**
 * Fix pass — when a send-back was made, "5 Dec, 3:40 pm", in the BUSINESS's zone (the zone its "today" for Undo is counted in), never the
 * phone's: an owner abroad or a phone set to UTC saw it 5½ hours off.
 */
export function sendBackWhen(iso: string, timeZone: string | undefined, locale: string): string {
  return new Intl.DateTimeFormat(intlLocale(locale), { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone }).format(new Date(iso));
}
