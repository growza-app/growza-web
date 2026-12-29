import type { StoredBill } from './offline-bill-check';

const TWO_HOURS_MS = 2 * 3_600_000;

const digits = (s: unknown): string | null => (typeof s === 'string' ? s.replace(/\D/g, '').slice(-10) || null : null);
const plain = (s: unknown): string | null => (typeof s === 'string' ? s.trim().replace(/\s+/g, ' ').toLowerCase() || null : null);

/** The first that both sides can say decides: who is on file, then the number, then the name. */
function sameCustomer(kept: StoredBill['body'], who: { id?: string; name?: string | null; phone?: string | null }): boolean {
  if (typeof kept.customerId === 'string' && who.id) return kept.customerId === who.id;
  const [a, b] = [digits(kept.customerPhone), digits(who.phone)];
  if (a && b) return a === b;
  const name = plain(kept.customerName);
  return name !== null && name === plain(who.name);
}

/** What the till says of it (`payFlow.sameSale`): a refused bill does not go by itself, so nobody may be told that it does. */
export const twinWords = (bill: StoredBill) =>
  bill.state === 'refused' ? ({ body: 'refusedBody', yes: 'refusedYes', kept: 'refusedKept' } as const) : ({ body: 'body', yes: 'yes', kept: 'kept' } as const);

/**
 * Jira GRW-798 (FR-9) — a bill this device still keeps for the same customer, of the same amount, taken in the last two hours: rung up again
 * because the first one looked lost, it is sold twice. The till asks before it takes the money. Never on a bill with no customer.
 */
export function waitingTwin(
  kept: readonly StoredBill[],
  sale: { id: string; branch: string | null; totalMinor: number; now?: number; who: { id?: string; name?: string | null; phone?: string | null } },
): StoredBill | null {
  const now = sale.now ?? Date.now();
  return (
    kept.find(
      (b) => b.id !== sale.id && !b.newer && b.branch === sale.branch && b.totalMinor === sale.totalMinor && Math.abs(now - Date.parse(b.takenAt)) <= TWO_HOURS_MS && sameCustomer(b.body, sale.who),
    ) ?? null
  );
}
