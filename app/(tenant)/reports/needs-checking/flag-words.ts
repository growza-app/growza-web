import type { FlagToCheck } from '../../lib/api-types';

/** What a flag says, as a message and its figures. Plain, so it is tested without a screen. */
export interface FlagWords {
  key: 'item_removed' | 'item_removed_other' | 'item_size_removed' | 'item_no_size' | 'item_off_sale' | 'item_other_branch' | 'item_addon' | 'items_changed' | 'tax_in_price' | 'offer_unknown' | 'offer_moved' | 'price_differs' | 'tax_differs' | 'offer_ended' | 'offer_ended_none' | 'coupon_over_limit' | 'large_amount' | 'large_amount_confirmed' | 'branch_closed' | 'free_bill' | 'late' | 'late_counted' | 'clock_wrong' | 'clock_before_till' | 'customer_missing' | 'short_stock' | 'expired_sold' | 'expired_held' | 'expired_or_held' | 'till_lost' | 'tax_shown_unregistered' | 'total_differs_less' | 'total_differs_more' | 'month_closed' | 'month_closed_saved' | 'month_closed_year' | 'month_closed_year_numbered' | 'month_closed_held' | 'month_closed_kept' | 'month_closed_kept_numbered' | 'month_closed_today' | 'month_closed_today_numbered' | 'clock_before_seen' | 'seller_unproven' | 'seller_unproven_named' | 'seller_changed' | 'seller_changed_named' | 'seller_not_on_team' | 'seller_cannot_bill' | 'seller_other_branch' | 'right_free_bill' | 'right_sell_expired' | 'right_both' | 'hand_counted' | 'unknown_product' | 'unknown_product_known' | 'unknown_product_odd_note' | 'late_counted_none' | 'late_count_unclear' | 'expired_on_arrival' | 'time_unproven' | 'recipe_changed'
    // Jira GRW-808 (security review S2, S3) — the cashier said the kitchen did not get the slip; an ingredient was already in a count.
    | 'kitchen_not_got' | 'kitchen_not_got_unproven' | 'already_counted'
    // Jira GRW-805 — a salon's visit kept offline.
    | 'item_service_removed' | 'item_service_deleted' | 'package_ended' | 'staff_off' | 'staff_other_branch' | 'staff_not_here' | 'staff_unknown' | 'closed_day' | 'booking_same_time'
    // Jira GRW-806 — a booking paid offline, and what had become of it by the time the payment came.
    | 'booking_moved' | 'booking_moved_later' | 'booking_moved_later_nameless' | 'booking_moved_later_part' | 'booking_moved_later_part_nameless' | 'booking_moved_time' | 'booking_moved_stylist' | 'booking_was_cancelled' | 'booking_was_cancelled_guest' | 'booking_was_no_show' | 'booking_was_closed_known' | 'booking_was_cancelled_unproven' | 'booking_was_reclaimed' | 'cancel_apart' | 'booking_prepaid_cancelled' | 'prepaid_short' | 'prepaid_over' | 'booking_credited' | 'paid_twice' | 'paid_twice_nameless' | 'paid_twice_elsewhere' | 'paid_twice_elsewhere_nameless' | 'booking_removed'
    // Jira GRW-807 — a restaurant's table run from one till with no internet.
    | 'both_changed' | 'second_bill' | 'taken_off_after_paid' | 'paid_twice_table' | 'right_take_off' | 'right_free_table' | 'right_below_price' | 'unknown'
    // Jira GRW-809 — a pickup or delivery-app order kept with no internet.
    | 'app_order_twice' | 'paid_twice_order' | 'paid_when_cancelled' | 'right_cancel_cooked'
    // Jira GRW-809 (R5, S4, R4, Q11) — another till held it; cancelled after its kitchen slip; a clock behind the order; dishes with no table.
    | 'held_elsewhere' | 'held_elsewhere_unnamed' | 'cancelled_after_slip' | 'cancelled_after_cooked' | 'slip_at' | 'clock_before_order' | 'second_bill_order';
  values?: Record<string, string | number>;
  /** What it is about, when it is about products. */
  names: string[];
  /** The count of this one is wrong by this bill, or was never right. */
  count?: { name: string };
  /** Review round 2 (N2) — more said of the same flag, each a sentence of its own, with the same values. */
  also?: FlagWords['key'][];
  /** Jira GRW-806 round 9 — each payment line credited to someone it was never booked with: one `booking_credited` sentence each. */
  credited?: Array<{ creditedTo: string; creditedFrom: string }>;
}

const list = (v: unknown): Array<Record<string, unknown>> => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null) : []);
/** Why a line did not fit; the flag's own words are for a product that was deleted. */
const ITEM: Record<string, FlagWords['key']> = { size_removed: 'item_size_removed', no_size: 'item_no_size', off_sale: 'item_off_sale', other_branch: 'item_other_branch', addon: 'item_addon', service_removed: 'item_service_removed', service_deleted: 'item_service_deleted' };
const text = (v: unknown): string => (typeof v === 'string' ? v : '');

type Say = {
  money: (minor: number) => string;
  when: (iso: string) => string;
  /** Jira GRW-802 — "March 2026" from "2026-03", and "1 Apr 2026" from "2026-04-01". Absent: as the flag has them. */
  month?: (yearMonth: string) => string;
  day?: (isoDate: string) => string;
  /** Jira GRW-807 (blind QA) — a dish's reason picked from the chips, in the reader's words; typed words as typed. Absent: as kept. */
  reason?: (reason: string) => string;
};

export function flagWords(flag: Pick<FlagToCheck, 'code' | 'detail'>, say: Say): FlagWords {
  const words = wordsOf(flag, say);
  // Jira GRW-806 round 9 (security) — any flag whose money was credited to someone the booking was never with: who, and who it was with.
  // Staff names only.
  // Staff names only. One sentence per line credited, each pair as it was (the same pair twice is said once).
  const pairs = list(flag.detail.credited).map((c) => ({ creditedTo: text(c.toStylist) || '—', creditedFrom: text(c.fromStylist) || '—' }));
  const credited = pairs.filter((p, i) => pairs.findIndex((q) => q.creditedTo === p.creditedTo && q.creditedFrom === p.creditedFrom) === i);
  return credited.length === 0 ? words : { ...words, credited };
}

function wordsOf({ code, detail: d }: Pick<FlagToCheck, 'code' | 'detail'>, say: Say): FlagWords {
  const money = (v: unknown) => say.money(Number(v) || 0);
  const names = list(d.items).map((i) => text(i.name)).filter(Boolean);
  const pieces = (of: 'qty' | 'held') => list(d.items).reduce((n, i) => n + (Number(i[of]) || 0), 0);
  switch (code) {
    case 'item_removed': {
      const items = list(d.items);
      // Review of GRW-805 (CR1) — a service deleted outright since, not only switched off: saved from the till's line.
      const whys = new Set(items.map((i) => (text(i.why) === 'service_removed' && i.deleted === true ? 'service_deleted' : text(i.why) || 'removed')));
      if (whys.size > 1) return { key: 'items_changed', names };
      const was = items.length === 1 ? text(items[0]!.was) : '';
      if (was) return { key: 'item_removed_other', names, values: { was } };
      const key = ITEM[[...whys][0] ?? ''] ?? code;
      return { key, names, ...(key === 'item_no_size' ? { count: { name: names[0]! } } : {}) };
    }
    case 'price_differs': {
      // Jira GRW-807 — a table's round: each dish at the till's price and at today's (`lines`), not one product's pair.
      const lines = list(d.lines);
      if (lines.length > 0) {
        const sum = (k: string) => lines.reduce((n, l) => n + (Number(l[k]) || 0), 0);
        return { key: code, names: lines.map((l) => text(l.name)).filter(Boolean), values: { sold: money(sum('tillMinor')), list: money(sum('serverMinor')) } };
      }
      return { key: code, names, values: { sold: money(d.soldMinor), list: money(d.listMinor) } };
    }
    case 'tax_differs':
      if (d.inPriceNow === true) return { key: 'tax_in_price', names: [] };
      // Security review of GRW-801 (#1) — the till's paper said "GST included" from its copy; our settings of then say no GST in the prices.
      if (d.gstShown === true) return { key: 'tax_shown_unregistered', names: [] };
      // Security review of Jira GRW-801 (#5b) — the lines whose GST is not ours are named.
      return { key: code, names: [...list(d.lines), ...list(d.rates)].map((l) => text(l.name)).filter((n, i, all) => n && all.indexOf(n) === i), values: { took: money(d.tookMinor), now: money(d.serverMinor) } };
    case 'offer_ended':
      // Jira GRW-805 — a salon's package that ended before the bill came: saved at what was paid.
      if (typeof d.packages === 'number') return { key: 'package_ended', names: [] };
      if (d.unknown === true || d.moved === true) return { key: d.unknown === true ? 'offer_unknown' : 'offer_moved', names: [], values: { off: money(d.offMinor) } };
      return text(d.code) ? { key: code, names: [], values: { code: text(d.code), off: money(d.offMinor) } } : { key: 'offer_ended_none', names: [], values: { off: money(d.offMinor) } };
    case 'coupon_over_limit':
      return { key: code, names: [], values: { code: text(d.code), off: money(d.offMinor) } };
    case 'short_stock':
      return { key: code, names, values: { n: pieces('qty'), products: names.length }, ...(names[0] ? { count: { name: names[0] } } : {}) };
    case 'expired_sold': {
      const [n, held] = [pieces('qty'), pieces('held')];
      return { key: held === 0 ? code : held === n ? 'expired_held' : 'expired_or_held', names, values: { n } };
    }
    case 'large_amount':
      // (#5a) — the till asked, and the yes came with the bill: still the owner's to check.
      return { key: d.confirmed === true ? 'large_amount_confirmed' : code, names: [] };
    case 'total_differs': {
      // Security review of GRW-801 (#2) — the whole bill by our rules of then: what was taken, ours, and the gap either way.
      // Jira GRW-807 — a table's payment says what was taken (`takenMinor`) against the bill's total; the gap is worked out here.
      const took = d.takenMinor !== undefined ? Number(d.takenMinor) || 0 : Number(d.tookMinor) || 0;
      const gap = d.takenMinor !== undefined ? took - (Number(d.serverMinor) || 0) : Number(d.gapMinor) || 0;
      return { key: gap < 0 ? 'total_differs_less' : 'total_differs_more', names: [], values: { took: money(took), server: money(d.serverMinor), gap: money(Math.abs(gap)) } };
    }
    case 'branch_closed':
    case 'customer_missing':
    case 'till_lost':
      return { key: code, names: [] };
    case 'month_closed':
      // Jira GRW-802 (BR-4) — numbered after the month it was sold in had ended: the accountant files it with that month.
    {
      // Review #4 — raised as the bill was saved (no number yet, or none at all), and a year that had ended is said as such.
      const values = { month: say.month?.(text(d.soldMonth)) ?? text(d.soldMonth), on: say.day?.(text(d.numberedOn)) ?? text(d.numberedOn), number: text(d.number) };
      // Re-review #3 — with its number when it has one. Re-review #1 — of an ended year and still waiting: the owner chooses its date.
      const numbered = Boolean(text(d.number));
      // Re-review — the owner decided: say what was decided (and the number once given), not that it waits.
      if (d.dated === 'kept' || d.dated === 'today') {
        const decided = d.dated === 'kept' ? 'month_closed_kept' : 'month_closed_today';
        return { key: numbered ? `${decided}_numbered` : decided, names: [], values };
      }
      const key = d.pastYear === true ? (numbered ? 'month_closed_year_numbered' : d.held === true ? 'month_closed_held' : 'month_closed_year') : numbered ? code : 'month_closed_saved';
      return { key, names: [], values };
    }
    case 'free_bill':
      return { key: code, names: [], values: { list: money(d.listMinor) } };
    case 'clock_wrong':
      if (d.beforeOrder === true) return { key: 'clock_before_order', names: [] };
      // Review #4 — before the till last said it held nothing: a time that cannot be right, whoever set it.
      if (text(d.heldNoneAt)) return { key: 'clock_before_seen', names: [], values: { received: say.when(text(d.receivedAt)), seen: say.when(text(d.heldNoneAt)) } };
      return { key: Date.parse(text(d.takenAt)) < Date.parse(text(d.receivedAt)) ? 'clock_before_till' : code, names: [], values: { received: say.when(text(d.receivedAt)) } };
    case 'late': {
      const counted = list(d.counted).map((c) => text(c.name)).filter(Boolean);
      // Review round 2 — sold before counts were marked, its stock changed by hand since: nobody can say whether that was a count.
      const unclear = d.countUnclear === true ? list(d.unclear).map((c) => text(c.name)).filter(Boolean) : [];
      const also: FlagWords['key'][] = counted.length > 0 && unclear.length > 0 ? ['late_count_unclear'] : [];
      // Jira GRW-804 (review C6) — `noneTaken`: a bill of after 0275, which did not take the piece again. A flag of before it keeps its words.
      if (counted.length > 0) return { key: d.noneTaken === true ? 'late_counted_none' : 'late_counted', names: [...counted, ...unclear.filter((n) => !counted.includes(n))], count: { name: counted[0]! }, ...(also.length > 0 ? { also } : {}) };
      if (unclear.length > 0) return { key: 'late_count_unclear', names: unclear, count: { name: unclear[0]! } };
      return { key: code, names: [], values: { received: say.when(text(d.receivedAt)) } };
    }
    // Jira GRW-803 — who took the money. Saved under the login that sent it when the till could not prove the name it gave.
    case 'seller_unproven':
      return text(d.said) ? { key: 'seller_unproven_named', names: [], values: { name: text(d.said) } } : { key: code, names: [] };
    // Review of GRW-803 (S1 b) — proven, and still shown: one login took it, another sent it.
    case 'seller_changed':
      return text(d.said) ? { key: 'seller_changed_named', names: [], values: { name: text(d.said) } } : { key: code, names: [] };
    case 'seller_not_allowed':
      return { key: d.why === 'cannot_bill' ? 'seller_cannot_bill' : d.why === 'other_branch' ? 'seller_other_branch' : 'seller_not_on_team', names: [] };
    case 'right_missing': {
      const rights = Array.isArray(d.rights) ? d.rights : [];
      // Jira GRW-807 review (#6, S1) — a table's dish taken off, a table freed, or dishes below the menu price, by somebody who may not.
      // Jira GRW-809 (S4a) — with when its slip was printed.
      if (rights.length === 1 && rights[0] === 'cancel_cooked' && text(d.slipAt)) return { key: 'right_cancel_cooked', names: [], values: { slipAt: say.when(text(d.slipAt)) }, also: ['slip_at'] };
      const table = { take_off: 'right_take_off', free: 'right_free_table', below_price: 'right_below_price', cancel_cooked: 'right_cancel_cooked' } as const;
      const first = rights[0] as keyof typeof table;
      if (rights.length === 1 && first in table) return { key: table[first], names: [] };
      return { key: rights.length > 1 ? 'right_both' : rights[0] === 'sell_expired' ? 'right_sell_expired' : 'right_free_bill', names: [] };
    }
    // Jira GRW-808 (FR-8) — a dish sold with no internet whose recipe changed before the bill came: its ingredients went by today's recipe.
    case 'recipe_changed':
      return { key: code, names };
    // Jira GRW-808 (security review S2) — the cashier told the till the kitchen did not get the slip: who said it, and the dishes cooked from the screen.
    case 'kitchen_not_got': {
      const who = (Array.isArray(d.saidBy) ? d.saidBy : []).map(text).filter(Boolean).join(', ');
      // Live security review SEC-3 — the till named somebody with no signature of theirs: the sender is named, and said not to be proven.
      return { key: d.unproven === true ? 'kitchen_not_got_unproven' : code, names, values: { who: who || '—' } };
    }
    // Jira GRW-808 (security review S3) — an ingredient counted after the sale: the use is in the reports and moved no stock.
    case 'already_counted':
      return { key: code, names };
    // Jira GRW-804 (FR-2) — "Is the piece in your hand?" answered yes at 0 left: the count is to be checked.
    case 'hand_counted':
      return { key: code, names, values: { n: pieces('qty') }, ...(names[0] ? { count: { name: names[0] } } : {}) };
    // Jira GRW-804 (FR-5) — a quick item: what was typed, with the code, so the owner can add the product or give it the code.
    case 'unknown_product': {
      const all = list(d.items);
      const items = all.map((i) => `${text(i.name)} (${text(i.barcode) || '—'}${Array.isArray(i.odd) && i.odd.includes('barcode_cut') ? '…' : ''}, ${money(i.unitMinor)})`);
      /*
       * Review S1; round 2 (N2) — every product of the branch that carries one of the codes, with its price, so a ₹1,200 bat sold as a ₹10
       * "quick item" is seen. Review S3 — a price under ₹0.01 or a GST rate not on the list is said as well, never instead.
       */
      const known = all.map((i) => i.known).filter((k): k is Record<string, unknown> => typeof k === 'object' && k !== null).map((k) => `${text(k.name)} (${money(k.listMinor)})`);
      const odd = all.some((i) => Array.isArray(i.odd) && (i.odd.includes('price') || i.odd.includes('rate')));
      const values = { items: items.join('; '), n: items.length, known: known.join('; '), knownCount: known.length };
      return { key: known.length > 0 ? 'unknown_product_known' : code, names: [], values, ...(odd ? { also: ['unknown_product_odd_note' as const] } : {}) };
    }
    // Review S2 — in date by the till's day, past its date by the day the bill came: only the till's clock says it was sold in date.
    case 'expired_on_arrival': {
      const on = list(d.items).map((i) => text(i.on)).filter(Boolean).sort().at(-1) ?? '';
      return { key: code, names, values: { n: pieces('qty'), on: say.day?.(on) ?? on }, ...(names[0] ? { count: { name: names[0] } } : {}) };
    }
    // Review S2 — sold within a day before a count, by the till's clock alone: the count took it as gone, and only the clock says it was.
    case 'time_unproven': {
      const at = list(d.items).map((i) => text(i.countedAt)).filter(Boolean).sort()[0] ?? '';
      return { key: code, names, values: { n: pieces('qty'), counted: at ? say.when(at) : '' }, ...(names[0] ? { count: { name: names[0] } } : {}) };
    }
    // Jira GRW-805 (BR-2) — the stylist was switched off before the sale, or works at another branch now: the visit stays on their name.
    // Review S2 — or was not at this branch when it was sold: saved with nobody.
    case 'staff_off': {
      const key = d.why === 'other_branch' ? 'staff_other_branch' : d.why === 'not_here' ? 'staff_not_here' : d.why === 'unknown' ? 'staff_unknown' : 'staff_off';
      return { key, names: [], values: { name: text(d.name) } };
    }
    // BR-6 — the branch was marked closed that day.
    case 'closed_day':
      return { key: code, names: [] };
    // FR-7 — the guest had a booking at that time: it may be this visit.
    case 'booking_same_time':
      return { key: code, names: [], values: { at: text(d.startAt) ? say.when(text(d.startAt)) : '' } };
    // Jira GRW-806 (FR-7) — moved to another time or stylist meanwhile: paid on the booking as it is now.
    case 'booking_moved': {
      // Review R1, G1 — moved to a later day: that booking (or that part of the visit) was not paid and stays booked; the owner checks it. The
      // guest's name is not in the flag (DPDP): the screen reads it live (`wordsOf`), so these say it without a name until then.
      if (d.later === true) {
        const to = text(d.toStartAt) ? say.when(text(d.toStartAt)) : '';
        const service = list(d.legs).map((l) => text(l.service)).filter(Boolean).join(', ');
        // Review F2 — that later booking was cancelled (or missed) since: what was paid for it here is the owner's to refund or keep.
        const gone = list(d.cancelled);
        const prepaid = gone.length > 0
          ? {
              also: ['booking_prepaid_cancelled' as const],
              paid: money(gone.reduce((n, c) => n + (Number(c.prepaidMinor) || 0), 0)),
              gone: gone.map((c) => text(c.service)).filter(Boolean).join(', '),
              goneAs: gone.every((c) => c.status === 'no_show') ? 'no_show' : 'cancelled',
            }
          : null;
        // Review P1 — paid for less here than it was booked at: the rest is taken on its day. Said, as the owner may want to know why.
        const short = list(d.legs).filter((l) => l.short === true);
        const shortValues: Record<string, string> = short.length > 0
          ? {
              shortService: short.map((l) => text(l.service)).filter(Boolean).join(', '),
              shortPaid: money(short.reduce((n, l) => n + (Number(l.paidMinor) || 0), 0)),
              shortLeft: money(short.reduce((n, l) => n + Math.max(0, (Number(l.bookedMinor) || 0) - (Number(l.paidMinor) || 0)), 0)),
            }
          : {};
        // Review E4 — paid for more here than it costs (paid over its price, or its service made cheaper since): the rest is the owner's call.
        const over = [...list(d.legs).filter((l) => Number(l.overMinor) > 0), ...list(d.over)];
        const overValues: Record<string, string> = over.length > 0
          ? { overService: [...new Set(over.map((l) => text(l.service)).filter(Boolean))].join(', '), overPaid: money(over.reduce((n, l) => n + (Number(l.overMinor) || 0), 0)) }
          : {};
        const values = { to, ...(d.part === true ? { service } : {}), ...(prepaid ? { paid: prepaid.paid, gone: prepaid.gone, goneAs: prepaid.goneAs } : {}), ...shortValues, ...overValues };
        const alsoKeys: FlagWords['key'][] = [...(prepaid ? prepaid.also : []), ...(short.length > 0 ? (['prepaid_short'] as const) : []), ...(over.length > 0 ? (['prepaid_over'] as const) : [])];
        const also = alsoKeys.length > 0 ? { also: alsoKeys } : {};
        return d.part === true ? { key: 'booking_moved_later_part_nameless', names: [], values, ...also } : { key: 'booking_moved_later_nameless', names: [], values, ...also };
      }
      const time = text(d.fromStartAt) !== text(d.toStartAt);
      const who = d.fromStylist !== undefined || d.toStylist !== undefined;
      const values = { from: text(d.fromStartAt) ? say.when(text(d.fromStartAt)) : '', to: text(d.toStartAt) ? say.when(text(d.toStartAt)) : '', fromStylist: text(d.fromStylist), toStylist: text(d.toStylist) };
      return { key: time && who ? 'booking_moved' : who ? 'booking_moved_stylist' : 'booking_moved_time', names: [], values };
    }
    // Cancelled or a no-show meanwhile: done and paid now. Who closed it, and when; the bill says who took the money.
    case 'booking_was_cancelled': {
      const at = text(d.at) ? say.when(text(d.at)) : '';
      // Security S2 — closed before this till last read the list, so it was not reopened: the money is a new walk-in visit.
      if (d.known === true) return { key: 'booking_was_closed_known', names: [], values: { at, by: text(d.by) || '—' } };
      // Review F1 — its chair was given to a walk-in (a no-show): never taken back from that walk-in; the money is a new walk-in visit.
      if (d.reclaimed === true) return { key: 'booking_was_reclaimed', names: [], values: { at, by: text(d.by) || '—' } };
      // Review K1 — the phone never loaded the day's list before the cancel: nothing shows it held the booking open.
      if (d.unproven === true) return { key: 'booking_was_cancelled_unproven', names: [], values: { at, by: text(d.by) } };
      // Security N1b — the cancel and the payment close together (under two minutes): said in its own line.
      const apart = typeof d.secondsApart === 'number' && d.secondsApart >= 0 && d.secondsApart < 120 ? { also: ['cancel_apart' as const] } : {};
      const values = { at, by: text(d.by), ...(apart.also ? { n: d.secondsApart as number } : {}) };
      if (d.status === 'no_show') return { key: 'booking_was_no_show', names: [], values, ...apart };
      return { key: d.byGuest === true ? 'booking_was_cancelled_guest' : 'booking_was_cancelled', names: [], values, ...apart };
    }
    // AC-4 — paid already on another device: this payment is not on the booking. Both, for the owner to give back or keep.
    // Jira GRW-809 (M9) — the same delivery-app number kept on a second till: one sale, and the second is only said.
    case 'app_order_twice': {
      const again = list(d.again)[0] ?? {};
      const channel = text(d.channel);
      return { key: code, names: [], values: { app: channel ? channel[0]!.toUpperCase() + channel.slice(1) : '', ref: text(d.ref), again: money(again.totalMinor), token: text(again.token), n: list(d.again).length } };
    }
    // Jira GRW-809 (M7) — money taken for an order that had been cancelled.
    case 'paid_when_cancelled':
      return { key: code, names: [], values: { again: money(d.takenMinor) } };
    case 'paid_twice': {
      // Jira GRW-809 (M5) — a pickup order paid on another device first: only this second payment is said.
      if (typeof d.takenMinor === 'number' && d.first === undefined && typeof d.of !== 'string') return { key: 'paid_twice_order', names: [], values: { again: money(d.takenMinor) } };
      // Jira GRW-807 — a table's bill paid on another device first: this payment is on a second bill of its own.
      if (typeof d.of === 'string') return { key: 'paid_twice_table', names: [], values: { table: text(d.table), again: money(d.takenMinor) } };
      const first = (typeof d.first === 'object' && d.first !== null ? d.first : {}) as Record<string, unknown>;
      const again = list(d.again)[0] ?? {};
      // Security F1 — paid first at another branch: that bill is that branch's, so only this payment is said; never a ₹0 first payment.
      if (d.firstElsewhere === true) return { key: 'paid_twice_elsewhere', names: [], values: { again: money(again.totalMinor), againWay: text(again.paymentMode), n: list(d.again).length } };
      return { key: code, names: [], values: { first: money(first.totalMinor), firstWay: text(first.paymentMode), again: money(again.totalMinor), againWay: text(again.paymentMode), n: list(d.again).length } };
    }
    // The booking was gone: the payment is a walk-in visit with the same services.
    case 'booking_removed':
      return { key: code, names: [], values: { at: text(d.startAt) ? say.when(text(d.startAt)) : '' } };
    // Jira GRW-807 (FR-5, FR-9, M7) — the table, by its name; never a guest's.
    case 'both_changed':
      return { key: code, names: [], values: { table: text(d.table) } };
    case 'second_bill':
      // Jira GRW-809 — a pickup order's second bill has no table.
      if (!text(d.table)) return { key: 'second_bill_order', names: [] };
      return { key: code, names: [], values: { table: text(d.table) } };
    case 'held_elsewhere':
      return text(d.heldBy) ? { key: code, names: [], values: { till: text(d.heldBy) } } : { key: 'held_elsewhere_unnamed', names: [] };
    case 'cancelled_after_slip':
      // Owner, 2027-01-02 — a cooked order the counter cancelled is said as cooked; its slip's time when it had one.
      if (d.cooked === true) return text(d.slipAt) ? { key: 'cancelled_after_cooked', names: [], values: { slipAt: say.when(text(d.slipAt)) }, also: ['slip_at'] } : { key: 'cancelled_after_cooked', names: [] };
      return { key: code, names: [], values: { slipAt: text(d.slipAt) ? say.when(text(d.slipAt)) : '' } };
    case 'taken_off_after_paid':
      // Blind QA — the sentence names the dish itself (never a second time before it), and a picked reason in the reader's words.
      return { key: code, names: [], values: { name: text(d.name), qty: typeof d.qty === 'number' ? d.qty : 1, reason: say.reason ? say.reason(text(d.reason)) : text(d.reason) } };
    default:
      // A newer server knows a flag this screen does not: the bill is still shown, and still looked at.
      return { key: 'unknown', names: [] };
  }
}

/** Why a bill was not saved, by the server's word for it. */
export function notSavedWords(reason: string): 'sums' | 'item' | 'unreadable' | 'prepaid' | 'other' {
  if (reason === 'total' || reason === 'lines' || reason === 'paid') return 'sums';
  return reason === 'item' || reason === 'unreadable' || reason === 'prepaid' ? reason : 'other';
}

/**
 * Jira GRW-806 (review, round 9) — one item of the list: a bill, at one branch. A visit paid twice at two branches is two items (F1-r), so
 * the bill's id alone does not name one.
 */
export const billKeyOf = (b: { saleId: string; locationId: string }): string => `${b.saleId}|${b.locationId}`;

/** The next page added to what is shown: an item already shown (the list moved meanwhile) is not shown twice. */
export function withPage<T extends { saleId: string; locationId: string }>(now: readonly T[], page: readonly T[]): T[] {
  const shown = new Set(now.map(billKeyOf));
  return [...now, ...page.filter((b) => !shown.has(billKeyOf(b)))];
}

/** A flag marked: that flag alone, on whichever item holds it; another branch's item of the same bill stays as it is. */
export function withMarked<T extends { flags: Array<{ id: string; checkedAt: string | null; checkedBy: string | null }> }>(bills: readonly T[], flagId: string, by: { checkedAt: string | null; checkedBy: string | null }): T[] {
  return bills.map((b) => (b.flags.some((f) => f.id === flagId) ? { ...b, flags: b.flags.map((f) => (f.id === flagId ? { ...f, checkedAt: by.checkedAt, checkedBy: by.checkedBy } : f)) } : b));
}
