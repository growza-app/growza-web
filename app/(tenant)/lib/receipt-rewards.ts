import type { VisitRewards } from './api-types';
import { formatDate } from './format';
import type { ReceiptRewards } from './receipt-text';

/**
 * What the API says a bill did to the guest's points, as the bill prints it (Jira GRW-648).
 *
 * One mapping for every bill that prints points. It was written out inline at each till, and QA 2026-12-12 needed a
 * third copy: a number typed on the bill AFTER payment earns the bill's points, and the bill has to be built again to
 * say so. The date is formatted here, where the branch's zone and the reader's language are: the builder does no dates.
 */
export function receiptRewardsFrom(r: VisitRewards, timezone: string, locale: string): ReceiptRewards {
  return {
    earnedPoints: r.earnedPoints,
    redeemedPoints: r.redeemedPoints,
    redeemedMinor: r.discountMinor,
    ...(r.balanceAfter !== null ? { balancePoints: r.balanceAfter } : {}),
    // Absent from an API a deploy behind: the sentence then says the points, as it always did.
    ...(r.pointValueMinor ? { pointValueMinor: r.pointValueMinor } : {}),
    // What the till would honour next time, so the line cannot promise more (QA 2026-10-28).
    ...(r.spendableAfter !== undefined ? { spendableAfter: r.spendableAfter } : {}),
    ...(r.minRedeemPoints !== undefined ? { minRedeemPoints: r.minRedeemPoints } : {}),
    // The date on that promise (QA 2026-10-27, loophole L4): a number with no date is a promise not made.
    ...(r.expiring ? { expiringPoints: r.expiring.points, expiringOn: formatDate(r.expiring.atISO, timezone, locale) } : {}),
  };
}
