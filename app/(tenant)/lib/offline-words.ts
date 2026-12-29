type Taken = { sentLate?: boolean; timeDoubt?: 'ahead' | 'before_till' | null };

/** What an order's page says of a bill taken offline (`orders`). A time nobody can believe is not "more than a day later". */
export function offlineNote(o: Taken): 'detail.offline' | 'detail.offlineLate' | 'detail.offlineAhead' | 'detail.offlineBeforeTill' {
  if (!o.sentLate) return 'detail.offline';
  return o.timeDoubt === 'ahead' ? 'detail.offlineAhead' : o.timeDoubt === 'before_till' ? 'detail.offlineBeforeTill' : 'detail.offlineLate';
}
/** The mark on its row in the list; none for one that came in time. */
export const offlineChip = (o: Taken): 'list.sentLate' | 'list.checkTime' | null => (!o.sentLate ? null : o.timeDoubt ? 'list.checkTime' : 'list.sentLate');
