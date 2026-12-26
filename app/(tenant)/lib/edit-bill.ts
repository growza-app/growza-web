/**
 * Owner, 2026-12-26 — the discount box on "Edit bill": rupees or a percentage of what is left of the bill. Indian and
 * Devanagari digits, "1,200", "₹200" and "10%" all read; a percentage is worked out to the nearest rupee, as the till's
 * own discount is. Never more than the bill.
 */
export type DiscountKind = 'rupees' | 'percent';
export type DiscountRead = { ok: true; minor: number } | { ok: false; problem: 'number' | 'over' };

const DEVANAGARI = '०१२३४५६७८९';

export function readDiscount(text: string, kind: DiscountKind, totalMinor: number): DiscountRead {
  const plain = text
    .replace(/[०-९]/g, (d) => String(DEVANAGARI.indexOf(d)))
    .replace(/[₹,%\s]/g, '');
  if (plain === '') return { ok: true, minor: 0 };
  if (!/^\d+(\.\d{1,2})?$/.test(plain)) return { ok: false, problem: 'number' };
  const n = Number(plain);
  const minor = kind === 'rupees' ? Math.round(n * 100) : Math.round((totalMinor * n) / 100 / 100) * 100;
  if (kind === 'percent' && n > 100) return { ok: false, problem: 'over' };
  if (minor > totalMinor) return kind === 'percent' ? { ok: true, minor: totalMinor } : { ok: false, problem: 'over' };
  return { ok: true, minor };
}

/** How a change made to a paid bill reads in the order's Money block. */
export interface BillEditLine {
  discountMinor: number | null;
  refundMode: string | null;
  paidByBefore: string | null;
  paidByAfter: string | null;
}
/** Who made an edit: their name, else their role's word (an owner who never set a name), else a dash. */
export const editedBy = (e: { by: string | null; byRole: string | null }, roleWord: (role: 'owner' | 'manager') => string) =>
  e.by ?? (e.byRole === 'owner' || e.byRole === 'manager' ? roleWord(e.byRole) : '—');

export const isDiscountEdit = (e: BillEditLine) => (e.discountMinor ?? 0) > 0;
export const isPaidByEdit = (e: BillEditLine) => e.paidByBefore !== e.paidByAfter && e.paidByAfter !== null;
