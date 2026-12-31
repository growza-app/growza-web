import type { BillData, BillItem } from './print/ticket';
import type { ReceiptHead } from './tills';

/**
 * Jira GRW-802 (FR-1, BR-5) — the receipt a till prints with no internet, complete: the business as its bills name it, each line with its
 * size on a line of its own and its HSN, and the GST by rate. Pure: PayFlow hands it what the till has, and it adds nothing of its own,
 * so the figures on the paper are the ones the guest paid.
 *
 * The GST bill number is not on it: the server gives it when the bill reaches us (D2 way A — the accountant has not confirmed D2 yet).
 */

/** One line of the bill, as the till rang it up. `size` is printed under the name, never in it (AC-1). */
export interface ReceiptLine {
  name: string;
  size: string | null;
  hsn: string | null;
  qty: number;
  eachMinor: number;
  amountMinor: number;
}

/** A line's GST as the till worked it out (Jira GRW-801). `rateBp` 500 is 5%. */
export interface ReceiptGst {
  rateBp: number | null;
  taxableMinor: number;
  taxMinor: number;
}

export interface ReceiptWords {
  /** "CGST @2.5%", or with `included` "CGST @2.5% (incl.)". */
  tax: (name: 'CGST' | 'SGST', rate: number, included: boolean) => string;
  /** "Taxable @5%". */
  taxable: (rate: number) => string;
}

/**
 * The head of the bill: from the till copy, or the session's business name when the copy is older than 802.
 * Merge review #2 — `registered` is the money copy's GST registration (GRW-801), the one source the WhatsApp bill and `gstShown` read
 * too: the paper never says GST where the screen does not, or leaves it out where the screen has it. `head.collectsTax` is not read.
 */
export function receiptHeadOf(
  head: ReceiptHead | null | undefined,
  fallbackName: string,
  registered: boolean,
): Pick<BillData, 'businessName' | 'legalName' | 'address' | 'phone' | 'gstin' | 'fssai' | 'footer'> & { collectsTax: boolean } {
  if (!head) return { businessName: fallbackName, collectsTax: registered };
  return {
    businessName: head.name || fallbackName,
    legalName: head.legalName && head.legalName !== head.name ? head.legalName : null,
    address: head.address,
    phone: head.phone,
    // As the online bill: a GSTIN when the business has one (a composition dealer's too, review #6); GST lines only where it collects GST.
    gstin: head.gstin,
    fssai: head.fssai,
    footer: head.footer,
    collectsTax: registered,
  };
}

/** AC-1 — "Linen shirt", then "  Size: M" on its own line, and the HSN beside the name as the online bill has it. */
export function receiptItems(lines: readonly ReceiptLine[], figure: (minor: number) => string): BillItem[] {
  return lines.map((l) => ({
    name: l.name,
    qty: l.qty,
    hsn: l.hsn,
    price: figure(l.eachMinor),
    amount: figure(l.amountMinor),
    ...(l.size ? { options: [l.size] } : {}),
  }));
}

/** The lines' GST put together by rate, lowest first. A line with no rate or no tax is not GST. */
export function gstByRate(lines: readonly ReceiptGst[] | undefined): Array<{ rateBp: number; taxableMinor: number; taxMinor: number }> {
  const by = new Map<number, { taxableMinor: number; taxMinor: number }>();
  for (const l of lines ?? []) {
    if (l.rateBp === null || l.rateBp <= 0 || l.taxMinor <= 0) continue;
    const had = by.get(l.rateBp) ?? { taxableMinor: 0, taxMinor: 0 };
    by.set(l.rateBp, { taxableMinor: had.taxableMinor + l.taxableMinor, taxMinor: had.taxMinor + l.taxMinor });
  }
  return [...by.entries()].sort(([a], [b]) => a - b).map(([rateBp, v]) => ({ rateBp, ...v }));
}

/**
 * The GST lines of the receipt. A counter sale is supplied where the shop is, so each rate is CGST and SGST, half each (the odd paisa
 * on SGST). `onTopMinor` is the GST the guest paid over the prices: the lines then add up to it, or there is one line of it as before,
 * since a figure that does not add up is worse than one that is not split. Inside the prices: a taxable line per rate, and "(incl.)".
 */
export function gstAdjustments(
  input: { collectsTax: boolean; lineGst: readonly ReceiptGst[] | undefined; onTopMinor: number; onTopLabel: string },
  words: ReceiptWords,
  figure: (minor: number) => string,
): { label: string; amount: string }[] {
  const single = input.onTopMinor > 0 ? [{ label: input.onTopLabel, amount: figure(input.onTopMinor) }] : [];
  if (!input.collectsTax) return single;
  const rates = gstByRate(input.lineGst);
  const total = rates.reduce((n, r) => n + r.taxMinor, 0);
  if (rates.length === 0 || (input.onTopMinor > 0 && total !== input.onTopMinor)) return single;
  const included = input.onTopMinor === 0;
  return rates.flatMap((r) => {
    const rate = r.rateBp / 100;
    const cgst = Math.floor(r.taxMinor / 2);
    return [
      ...(included ? [{ label: words.taxable(rate), amount: figure(r.taxableMinor) }] : []),
      { label: words.tax('CGST', rate / 2, included), amount: figure(cgst) },
      { label: words.tax('SGST', rate / 2, included), amount: figure(r.taxMinor - cgst) },
    ];
  });
}

/* ------------------------------------------------------------------ FR-7: a second print is a copy */

const PRINTED = 'growza.offlineReceiptsPrinted';
const KEEP = 200;

/** What names a receipt among the ones this device printed: its token and its time. No name, no phone, no figure. */
export function receiptKey(bill: Pick<BillData, 'offlineToken' | 'when'>): string | null {
  return bill.offlineToken ? `${bill.offlineToken}|${bill.when}` : null;
}

function readPrinted(): string[] {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(PRINTED);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((k): k is string => typeof k === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * FR-7 — a receipt printed again on this device is marked as a copy, so two papers for one sale cannot both pass as the guest's
 * receipt. The first print is the receipt; every later one says COPY. Reads only: the print is remembered by `rememberPrinted`, once
 * the printer took it (review #2), so a print that failed never turns the guest's only receipt into a copy.
 *
 * Known limit: what was printed is kept in this browser's storage. Cleared (or another phone), the next print is not known to be a copy.
 */
export function asPrinted(bill: BillData, copyWord: string): BillData {
  const key = receiptKey(bill);
  return key && readPrinted().includes(key) ? { ...bill, reprint: true, reprintWord: copyWord } : bill;
}

/** The receipt has come out of the printer: from now on it is printed. */
export function rememberPrinted(bill: Pick<BillData, 'offlineToken' | 'when'>): void {
  const key = receiptKey(bill);
  if (!key) return;
  const printed = readPrinted();
  if (printed.includes(key)) return;
  try {
    localStorage.setItem(PRINTED, JSON.stringify([...printed, key].slice(-KEEP)));
  } catch {
    // A full or blocked store: the next print is not known to be a copy. Printing never stops for it.
  }
}

/**
 * Blind QA (FR-7) — a receipt is remembered as printed (the next print says COPY) only when the printer said so: a Bluetooth printer
 * that took the paper. The print dialog cannot say: `window.print()` hands back the same whether it printed, was cancelled or was
 * blocked, and `afterprint` fires for all three. The till asks "Did it print?" then.
 */
export function surePrinted(outcome: 'printed' | 'dialog'): boolean {
  return outcome === 'printed';
}
