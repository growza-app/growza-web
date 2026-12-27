import type { ReorderRow } from '../../lib/api-types';

/** The days `soldRecent` counts (the API's RECENT_DAYS; the words say "the last 30 days"). */
const RECENT_DAYS = 30;
/** Past a year the line is noise, not a reason to order (code review, 2026-12-27). */
const MAX_DAYS = 365;

/**
 * Owner, 2026-12-27 — a row read "Sold 43 in the last 30 days · 50 on the shelf" and the owner could not tell why to order. How
 * many days the shelf lasts at the last 30 days' pace, rounded down: 50 ÷ (43 ÷ 30) = 34. 'out' with nothing on the shelf.
 *
 * The days only on a row whose number came from the last 30 days (basis `recent`): that row shows the 30 days' count the line
 * is worked from. A `last_year` row shows last year's count, and a seasonal size would read "Runs out in about 500 days" beside
 * an Order suggestion — it gets 'out' when its shelf is empty, nothing else. A `none` row (or one from an older API with no
 * basis) already says "None left": null. null too with no pace to go by, and past a year. The API sends no days of cover, so
 * it is worked out here from the row's own two numbers.
 */
export function shelfDaysLeft(r: Pick<ReorderRow, 'stock' | 'soldRecent' | 'basis'>): number | 'out' | null {
  // Nothing on the shelf is out of stock whatever the number came from; a `none` row (or no basis) already says "None left".
  if (r.stock <= 0) return r.basis === 'recent' || r.basis === 'last_year' ? 'out' : null;
  if (r.basis !== 'recent') return null;
  const sold = r.soldRecent ?? 0;
  if (sold <= 0) return null;
  const days = Math.floor((r.stock * RECENT_DAYS) / sold);
  return days > MAX_DAYS ? null : days;
}
