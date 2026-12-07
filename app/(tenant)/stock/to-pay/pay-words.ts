import type { SupplierBill } from '../../lib/api-types';

/**
 * Jira GRW-780 — What I owe, as plain data: the headline a balance reads as, the words a bill's state reads as, the due date a
 * new delivery starts with, and the words a refused payment is answered with. Kept apart from the screens so the rules are tested
 * without a browser. Plain words only: "You owe", "Paid", "Part paid", "Due" — never "payable" or "ageing".
 */

/** "You owe ₹X" above 0, "Sharma owes you ₹X" below (credit), "You owe nothing" at 0. */
export function owedHeadline(balanceMinor: number): { key: 'youOwe' | 'owesYou' | 'owesNothing'; amountMinor: number } {
  if (balanceMinor > 0) return { key: 'youOwe', amountMinor: balanceMinor };
  if (balanceMinor < 0) return { key: 'owesYou', amountMinor: -balanceMinor };
  return { key: 'owesNothing', amountMinor: 0 };
}

/** A bill's line: Paid · "Part paid — ₹X left" · "Due 4 Dec" · "Overdue — due 4 Dec". Red only for overdue (UX-04). */
export function billState(b: Pick<SupplierBill, 'state' | 'owedMinor' | 'overdue'>): { key: 'statePaid' | 'statePart' | 'stateDue' | 'stateOverdue'; overdue: boolean } {
  if (b.state === 'paid') return { key: 'statePaid', overdue: false };
  if (b.state === 'part') return { key: 'statePart', overdue: b.overdue };
  return { key: b.overdue ? 'stateOverdue' : 'stateDue', overdue: b.overdue };
}

/** `YYYY-MM-DD` + whole days, as a calendar day (no timezone moves it). */
export function addDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** A new delivery's due date: the supplier's "pays in N days" after its date; none = on the day it came. */
export const defaultDue = (boughtOn: string, paysInDays: number | null | undefined): string => addDays(boughtOn, paysInDays ?? 0);

/**
 * "Paid now?" a new delivery starts with: a supplier paid on delivery (no days, or 0) was most likely paid at the door — Paid in
 * full; one that gives days was not — Not paid. The owner changes it either way.
 */
export const defaultPaid = (paysInDays: number | null | undefined): 'full' | 'none' => (paysInDays && paysInDays > 0 ? 'none' : 'full');

/** BR-01 — the words a refused payment is answered with, from the API's code and `owedMinor` (the screen's own words, Hindi too). */
export function refusedWords(code: string | undefined, owedMinor: number | undefined): { key: 'overOwed' | 'nothingOwed' | 'creditNoPay'; amountMinor: number } | null {
  if (code !== 'over_owed' && code !== 'nothing_owed') return null;
  const owed = owedMinor ?? 0;
  if (owed > 0) return { key: 'overOwed', amountMinor: owed };
  if (owed < 0) return { key: 'creditNoPay', amountMinor: -owed };
  return { key: 'nothingOwed', amountMinor: 0 };
}

/**
 * Jira GRW-780 (QA fix pass 2) — "From the till's cash": only cash can leave the till. The box is ticked by default; unticked, the
 * payment came from a pocket or a bank and the day's cash drawer does not count it. Card/UPI/bank send nothing (the API ignores it).
 */
export function payFromTill(mode: string, fromTill: boolean, day?: string, today?: string): { fromTill?: boolean } {
  const till = tillChoice(mode, fromTill, day, today);
  return till.send === undefined ? {} : { fromTill: till.send };
}

/**
 * QA round 3 (#3, #16) — the "Paid from the till's cash?" box, on the Pay sheet and on Stock came in's "Paid now". Cash only. Cash paid
 * on an earlier day never came out of today's till (owner default: a till payment is always dated today), so the box is not asked
 * and the payment goes as not from the till; the drawer and the Payments report then put it on the same day.
 */
export function tillChoice(mode: string, ticked: boolean, day?: string, today?: string): { ask: boolean; send: boolean | undefined; earlier: boolean } {
  if (mode !== 'cash') return { ask: false, send: undefined, earlier: false };
  if (day && today && day < today) return { ask: false, send: false, earlier: true };
  return { ask: true, send: ticked, earlier: false };
}
