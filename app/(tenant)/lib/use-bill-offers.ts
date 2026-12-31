'use client';

import { useEffect, useState } from 'react';
import type { TillMoneyRules } from '@growza-app/shared';
import { api, type BillOffersQuote } from './api';
import { rememberGst } from './gst-on-top';
import { localQuote, sameQuote, takenOf, type LocalQuote } from './offline-money';
import { moneyRulesFor, onCopy } from './till-copy';
import { quoteInUse } from './use-reward-quote';
import { useTooLong } from './use-too-long';

/**
 * Jira GRW-735 — what the owner's coupons and buy-get offers take off this bill, asked of the server as the bill
 * changes. The payment asks again.
 *
 * Jira GRW-801 — and worked out here too, from the till's copy of the money rules with the same shared arithmetic (`offline-money.ts`):
 * shown at once while the server is asked, and the server's answer wins when it comes (a difference is logged, FR-3). With no answer the
 * till's own figure is the answer (FR-4); without a copy of the rules it has none (FR-9).
 *
 * Like the points quote, an answer counts only for the bill it was asked about; while a changed bill is being asked
 * about, `checking` is true and the till holds the payment for that moment.
 */
export type OffersAsk =
  | { saleId: string; couponCode: string | null; discountMinor: number; redeemMinor?: number }
  | {
      location: string;
      products: Array<{ productId: string; qty: number; paidMinor: number; drawnMinor?: number }>;
      couponCode: string | null;
      discountMinor: number;
      customerId: string | null;
      /** L2 — a new guest's phone number, typed at the till (they have no id yet). */
      customerPhone?: string;
      /** Jira GRW-736 — what points take off, so GST added on top is worked out after them; and how the order is eaten. */
      redeemMinor?: number;
      orderType?: 'dine_in' | 'takeaway' | 'delivery';
      /** Jira GRW-801 — each product line's own GST rate, for the till's own figure. Never sent. */
      rates?: Array<number | null>;
      /** Security review of GRW-801 (#4) — each product line at its catalogue price, for the till's own figure. Never sent. */
      lists?: number[];
    }
  | null;

const DEBOUNCE_MS = 250;

/** The offers' answer, with the bill it was given for. */
export type OffersAnswer = { key: string; quote: BillOffersQuote | null };

/** Asks the server. A new bill's answer says whether GST comes on top at its branch, and that is remembered; an open order has the rule it was made under. */
export async function askOffers(ask: NonNullable<OffersAsk>): Promise<BillOffersQuote> {
  const { rates: _rates, lists: _lists, ...asked } = ask as NonNullable<OffersAsk> & { rates?: unknown; lists?: unknown };
  const quote = await api.billOffersQuote({ ...asked, couponCode: ask.couponCode ?? undefined, ...('customerId' in ask ? { customerId: ask.customerId ?? undefined } : {}) });
  if ('location' in ask) rememberGst(ask.location, Boolean(quote.taxOnTop));
  return quote;
}

/** Jira GRW-801 — the money rules of the branch's copy on this device, kept up to date with it. Null: none (FR-9). */
export function useMoneyRules(branch: string | null): TillMoneyRules | null {
  const [rules, setRules] = useState<{ branch: string; rules: TillMoneyRules | null } | null>(null);
  useEffect(() => {
    if (!branch) return;
    let live = true;
    const read = () => void moneyRulesFor(branch).then((r) => live && setRules({ branch, rules: r }));
    read();
    const stop = onCopy(read);
    return () => {
      live = false;
      stop();
    };
  }, [branch]);
  return rules && rules.branch === branch ? rules.rules : null;
}

/** The till's own figure for a bill not rung up yet, or null: an unpaid bill on file, no rules, or no rate for each line. */
function localFor(ask: OffersAsk, rules: TillMoneyRules | null): LocalQuote | null {
  if (!ask || !rules || !('location' in ask) || !ask.rates || ask.rates.length !== ask.products.length) return null;
  return localQuote(rules, { products: ask.products, rates: ask.rates, ...(ask.lists && ask.lists.length === ask.products.length ? { lists: ask.lists } : {}), couponCode: ask.couponCode, discountMinor: ask.discountMinor, redeemMinor: ask.redeemMinor, orderType: ask.orderType }, new Date());
}

/** `again` — bump it to ask once more about the same bill (the bill was printed again, so its paper changed). */
export function useBillOffers(ask: OffersAsk, again = 0) {
  const rules = useMoneyRules(ask && 'location' in ask ? ask.location : null);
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
  const answered = answer !== null && answer.key === key ? answer.quote : null;
  // Jira GRW-801 — the till's own figure for this very bill, worked out again as it changes (well under a millisecond for 30 lines).
  const local = localFor(ask, rules);
  useEffect(() => {
    if (!answered || !local || 'saleId' in (ask ?? {}) || sameQuote(answered, local)) return;
    // FR-3 — the server's figure is the one taken; the difference is said where it can be looked into.
    console.warn('[GRW-801] the till and the server work this bill out differently; the server\'s figure stands', {
      server: { dueMinor: answered.dueMinor, taxMinor: answered.taxMinor ?? 0, bogo: answered.bogo, coupon: answered.coupon?.offMinor ?? 0 },
      till: { dueMinor: local.dueMinor, taxMinor: local.taxMinor ?? 0, bogo: local.bogo, coupon: local.coupon?.offMinor ?? 0 },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answered]);
  /** What is shown and taken: the server's answer for this bill; until it comes, or when it cannot, the till's own. */
  const fresh: (BillOffersQuote & Partial<LocalQuote>) | null = answered ?? local;
  const bogo = fresh?.bogo ?? [];
  const bogoMinor = bogo.reduce((s, o) => s + o.offMinor, 0);
  /** The coupon stands: typed, good on this bill, and not smaller than the counter's discount. */
  const couponKept = Boolean(fresh?.coupon) && fresh?.kept !== 'discount';
  const checking = key !== null && (answer === null || answer.key !== key);
  return {
    checking,
    /** Jira GRW-796 — the server has worked this very bill out. False with no internet. */
    quoted: answered !== null,
    /** Jira GRW-801 — the till has worked this bill out itself, from its copy of the rules: with no answer, its figures are the bill's. */
    worked: local !== null,
    /** Its figures are the ones in use: no answer from the server for this bill. */
    ownFigures: answered === null && local !== null,
    /** FR-7 — why a typed code is not taken by the till's own figure (it needs the internet, it ended, the bill is too small). */
    couponNo: answered === null ? (local?.couponNo ?? null) : null,
    /** FR-4 — each line's GST and the rules' version, kept with a bill taken on the till's own figures. */
    lineGst: answered === null ? local?.lineGst : undefined,
    /**
     * Review of GRW-801 (#2) — the money taken for another bill, as the till's copy of the rules works it out (the server's arithmetic):
     * what a typed Total is worked back with. Null with no copy.
     */
    dueAt: (other: OffersAsk): number | null => {
      const own = localFor(other, rules);
      return own ? takenOf(own, other && 'redeemMinor' in other ? (other.redeemMinor ?? 0) : 0) : null;
    },
    /** Review of GRW-801 (#1) — the copy says the business is GST-registered: a bill kept offline may say the GST its prices hold. Read loosely: a copy written before says nothing. */
    registered: (rules?.gst as { registered?: boolean } | undefined)?.registered === true,
    rulesVersion: answered === null ? local?.rulesVersion : undefined,
    /** QA 2026-12-29 — that answer is taking too long: the till stops waiting, says so, and asks again when told to. */
    late: useTooLong(checking ? `${tries}:${key}` : null),
    askAgain: () => {
      setAsSent(null);
      setTries((n) => n + 1);
    },
    /** The answer, to go on Hold with a bill that may be saved already; any other bill is asked about again. */
    hold: (sent: boolean): OffersAnswer | undefined => (sent && answered ? answer! : undefined),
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
