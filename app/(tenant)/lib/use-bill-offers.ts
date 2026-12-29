'use client';

import { useEffect, useState } from 'react';
import { api, type BillOffersQuote } from './api';
import { rememberGst } from './gst-on-top';
import { quoteInUse } from './use-reward-quote';
import { useTooLong } from './use-too-long';

/**
 * Jira GRW-735 — what the owner's coupons and buy-get offers take off this bill, asked of the server as the bill
 * changes. Nothing is worked out here: the quote is the same arithmetic the payment runs, and the payment asks again.
 *
 * Like the points quote, an answer counts only for the bill it was asked about; while a changed bill is being asked
 * about, `checking` is true and the till holds the payment for that moment.
 */
export type OffersAsk =
  | { saleId: string; couponCode: string | null; discountMinor: number; redeemMinor?: number }
  | {
      location: string;
      products: Array<{ productId: string; qty: number; paidMinor: number }>;
      couponCode: string | null;
      discountMinor: number;
      customerId: string | null;
      /** L2 — a new guest's phone number, typed at the till (they have no id yet). */
      customerPhone?: string;
      /** Jira GRW-736 — what points take off, so GST added on top is worked out after them; and how the order is eaten. */
      redeemMinor?: number;
      orderType?: 'dine_in' | 'takeaway' | 'delivery';
    }
  | null;

const DEBOUNCE_MS = 250;

/** The offers' answer, with the bill it was given for. */
export type OffersAnswer = { key: string; quote: BillOffersQuote | null };

/** Asks the server. A new bill's answer says whether GST comes on top at its branch, and that is remembered; an open order has the rule it was made under. */
export async function askOffers(ask: NonNullable<OffersAsk>): Promise<BillOffersQuote> {
  const quote = await api.billOffersQuote({ ...ask, couponCode: ask.couponCode ?? undefined, ...('customerId' in ask ? { customerId: ask.customerId ?? undefined } : {}) });
  if ('location' in ask) rememberGst(ask.location, Boolean(quote.taxOnTop));
  return quote;
}

/** `again` — bump it to ask once more about the same bill (the bill was printed again, so its paper changed). */
export function useBillOffers(ask: OffersAsk, again = 0) {
  const key = ask ? `${again}:${JSON.stringify(ask)}` : null;
  const [given, setAnswer] = useState<OffersAnswer | null>(null);
  /** Review 2026-12-29 — a bill sent with a coupon may have used it up: the answer it was sent with stands for that same bill, as its points do. */
  const [asSent, setAsSent] = useState<OffersAnswer | null>(null);
  const answer = quoteInUse(key, asSent, given);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!key) {
      setAnswer(null);
      return;
    }
    let live = true;
    const body = JSON.parse(key.slice(key.indexOf(':') + 1)) as NonNullable<OffersAsk>;
    const timer = setTimeout(() => {
      askOffers(body)
        .then((quote) => live && setAnswer({ key, quote }))
        .catch(() => live && setAnswer({ key, quote: null }));
    }, DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [key, tries]);
  const fresh = answer !== null && answer.key === key ? answer.quote : null;
  const bogo = fresh?.bogo ?? [];
  const bogoMinor = bogo.reduce((s, o) => s + o.offMinor, 0);
  /** The coupon stands: typed, good on this bill, and not smaller than the counter's discount. */
  const couponKept = Boolean(fresh?.coupon) && fresh?.kept !== 'discount';
  const checking = key !== null && (answer === null || answer.key !== key);
  return {
    checking,
    /** Jira GRW-796 — the server has worked this very bill out. False with no internet: its GST on top and its offers are not known. */
    quoted: fresh !== null,
    /** QA 2026-12-29 — that answer is taking too long: the till stops waiting, says so, and asks again when told to. */
    late: useTooLong(checking ? `${tries}:${key}` : null),
    askAgain: () => {
      setAsSent(null);
      setTries((n) => n + 1);
    },
    /** The answer, to go on Hold with a bill that may be saved already; any other bill is asked about again. */
    hold: (sent: boolean): OffersAnswer | undefined => (sent && fresh ? answer! : undefined),
    /** And back; with nothing, for a new bill. */
    resume: (held?: OffersAnswer) => setAsSent(held ?? null),
    bogo,
    bogoMinor,
    coupon: fresh?.coupon ?? null,
    couponRefusal: fresh?.couponRefusal ?? null,
    kept: fresh?.kept ?? null,
    couponKept,
    /** Jira GRW-798 — by line, kept with a bill that cannot be sent now. */
    lineOffers: fresh?.lineOffers,
    /** What the offers the server will apply take off: the buy-get offers, and the coupon when it is kept. */
    offersMinor: bogoMinor + (couponKept ? (fresh?.coupon?.offMinor ?? 0) : 0),
    /**
     * Review of the overnight stack (item 1) — what the bill's lines come to after its buy-get offers, never the GST added
     * on top: what a coupon, the discount and the whole-bill-free rule are measured against, as the payment measures them.
     */
    billMinor: fresh?.billMinor ?? null,
    /** Jira GRW-736 — GST added on top: what the guest pays is the server's figure, with it. */
    taxOnTop: Boolean(fresh?.taxOnTop),
    /** And as last heard, while a changed bill is being asked about: the till can say GST is still to come on the figure it has. */
    taxOnTopLast: Boolean(answer?.quote?.taxOnTop),
    taxMinor: fresh?.taxMinor ?? 0,
    dueMinor: fresh?.dueMinor ?? null,
    /** QA of the overnight stack (item 7) — the printed bill asks for another amount than this payment: print it again. */
    printedOutOfDate: Boolean(fresh?.printedOutOfDate),
    /** Review, 2026-12-29 — an unpaid order that is ₹0 before anything typed at its payment, though its dishes have a price: the owner's, with a reason. */
    freeBill: Boolean(fresh?.freeBill),
  };
}
