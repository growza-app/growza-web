import type { ReorderRow } from '../../lib/api-types';

/** The days `soldRecent` counts (the API's RECENT_DAYS; the words say "the last 30 days"). */
const RECENT_DAYS = 30;

/**
 * Owner, 2026-12-27 — a row read "Sold 43 in the last 30 days · 50 on the shelf" and the owner could not tell why to order. How
 * many days the shelf lasts at the last 30 days' pace, rounded down: 50 ÷ (43 ÷ 30) = 34. 'out' with nothing on the shelf; null
 * where there is no pace to go by, and where the row already says "None left" (basis `none`). The API sends no days of cover,
 * so it is worked out here from the row's own two numbers.
 */
export function shelfDaysLeft(r: Pick<ReorderRow, 'stock' | 'soldRecent' | 'basis'>): number | 'out' | null {
  if (r.stock <= 0) return r.basis === 'none' ? null : 'out';
  const sold = r.soldRecent ?? 0;
  if (sold <= 0) return null;
  return Math.floor((r.stock * RECENT_DAYS) / sold);
}
