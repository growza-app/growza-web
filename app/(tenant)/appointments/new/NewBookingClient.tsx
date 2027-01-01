'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useBranch } from '../../components/BranchProvider';
import { NewVisitSheet, type VisitMode, type VisitPurpose } from '../../components/NewVisitSheet';
import { tillOpen } from '../../lib/till-copy';
import type { QueueEntry } from '../../lib/home-types';
import { billKeyOf, carryLeftHref, nextCustomerHref } from '../../lib/pay-token';
import type { Appointment } from '../../lib/api-types';
import { PayFlow } from './PayFlow';

/** Jira GRW-297 — `onClose` on a page presentation navigates back rather than unmounting an overlay. */
export function NewBookingClient({
  mode,
  purpose = 'visit',
  token,
  tokenGone = false,
  backTo,
  timezone,
  full = false,
  providerId = null,
  visit,
  visitGone = false,
}: {
  mode: VisitMode;
  purpose?: VisitPurpose;
  /** A waiting token being paid. */
  token?: QueueEntry;
  /** The address named a token that is no longer waiting: the page says so above the form. */
  tokenGone?: boolean;
  /** Where Close goes when it is not this purpose's usual screen (a token paid from Bookings). */
  backTo?: '/appointments';
  timezone: string;
  /** `?full=1` — the one-page form on a phone, for a sale the three-tap flow cannot write (a package, a price per line). */
  full?: boolean;
  /** The signed-in person's own chair, if they have one — the stylist the three-tap flow starts on. */
  providerId?: string | null;
  /** A booking being settled: its client, stylist and services are the answer to ①, and it is COMPLETED, not sold. */
  visit?: { appointment: Appointment; legs: Appointment[] };
  /** The address named a booking that is no longer settleable: the screen says so instead of taking the money twice. */
  visitGone?: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  /*
   * Owner, 2026-10-09 — Record payment on a phone is `PayFlow`, three screens; at a desk it is the one-page form.
   * The server cannot know the width, and the form fetches the menu the moment it mounts, so neither is drawn
   * until the browser has answered — one blank frame, not a form that flashes up and is replaced.
   */
  const [layout, setLayout] = useState<'unknown' | 'phone' | 'desk'>('unknown');
  /*
   * Jira GRW-572 — a desk WIDE enough for the till in three panels (≥1101px, the desktop tier in 00-base.css):
   * who is paying on the left, the menu as tiles in the middle, the bill and the payment on the right. It is
   * `PayFlow` with room, not a third form: the same lines, the same total, the same two writes. Between 861 and
   * 1100 the one-page form stays, as it does for a walk-in booked for later at any width.
   */
  const [wide, setWide] = useState(false);
  const quick = purpose === 'payment' && !full;
  /*
   * Jira GRW-801 (FR-2) — Record payment is a till at every width, the one-page form too: its copy of the products and the
   * money rules is made when it opens and renewed while it is open (`KeepTillCopy`). A new booking takes no money: no copy.
   */
  const branch = useBranch();
  // GRW-805 round 7 (C4) — the one-page form's bill goes with this address (`till-carry.ts`).
  const carry = searchParams.get('carry') === '1';
  // Round 8 — and the form's branch, which the till opens at for it. Round 9 — this page's only: the copy kept is that branch's too.
  const carryAt = carry ? searchParams.get('location') : null;
  const carryBranch = carryAt && branch.branches.some((b) => b.id === carryAt) ? carryAt : null;
  const tillBranch = purpose === 'payment' && branch.ready ? (token?.locationId ?? visit?.appointment.locationId ?? carryBranch ?? branch.choice ?? branch.one ?? null) : null;
  useEffect(() => (tillBranch ? tillOpen(tillBranch) : undefined), [tillBranch]);
  useEffect(() => {
    // Both in one effect, so React paints them together: no one-page form flashing up before the wide till.
    // Jira GRW-572 — asked for every purpose now: New booking has a wide layout of its own (`desk` below).
    // Followed, not read once (prod QA, 2026-10-24): a width that changes after load — a tablet turned, split view, a
    // narrowed window — kept the layout chosen at load, and the wide one has no styles below 1101px.
    const wideMq = window.matchMedia('(min-width: 1101px)');
    const phoneMq = window.matchMedia('(max-width: 860px)');
    const update = () => {
      setWide(wideMq.matches);
      setLayout(phoneMq.matches ? 'phone' : 'desk');
    };
    update();
    wideMq.addEventListener('change', update);
    phoneMq.addEventListener('change', update);
    return () => {
      wideMq.removeEventListener('change', update);
      phoneMq.removeEventListener('change', update);
    };
  }, []);

  /*
   * Settling a BOOKING is `PayFlow` at every width (owner, 2026-10-11).
   *
   * The width rule above is about ringing up a WALK-IN: a desk has room for the one-page form, a phone does
   * not. Settling a booking asks nothing that form is better at — the client, the stylist and the services
   * are already decided, and the till is an amount and a payment mode. Teaching the one-page form to settle
   * a booking would mean a second copy of the `checkout` branch inside a four-thousand-line component, which
   * is the drift this whole change exists to undo. So the booking takes the three-step flow and a desk gets
   * the same screen the phone does for this one job; ringing up a walk-in at a desk is untouched.
   *
   * This beats `?full=1` on purpose. That flag asks for the one-page form, and the one-page form writes a
   * counter SALE — which for a booking leaves it `confirmed` for ever beside a duplicate visit. An address
   * that asked for both would have to resolve one way, and this is the way that cannot write the wrong row.
   * What it costs: a per-line amount. The three-step flow takes one total and spreads it across the lines by
   * their list prices, so settling a two-service booking at a discount on ONE of them is approximated in
   * per-service reporting. Worth knowing before somebody reports it as a bug.
   */
  /*
   * `visitGone` counts too: the address ASKED to settle a booking, and the answer — that it is not open any
   * more — belongs on the screen that was asked for. Without it a stale link fell back to the one-page form
   * at desk width, which has nowhere to say so and looks like an ordinary sale waiting to be rung up.
   */
  const settlingBooking = purpose === 'payment' && (Boolean(visit) || visitGone);

  /*
   * Next customer on the payment done screen (owner, 2026-10-10 — the one-page form ends on the same screen as the
   * three-tap flow). A fresh form is a fresh mount; a token that was just paid is gone, so the address drops it.
   */
  const [run, setRun] = useState(0);
  /*
   * Release review, 2026-10-16 — a different token or booking is a different bill. `PayFlow` fills itself from its token
   * or booking ONCE (a ref guards it), and the desk's "Still to pay" list moves between them with `router.push`, which
   * keeps this component mounted: paying booking B with booking A's lines on the bill cancelled B's own service.
   * Keyed on what the bill is for, the whole sale starts again when that changes.
   *
   * Keyed on the ADDRESS, not on the resolved `token` / `visit`. Paying calls `router.refresh()`, the server re-reads, and
   * a token that was just paid is no longer waiting — it comes back undefined. A key built from it changed on that
   * refresh, remounted `PayFlow`, and swapped the Paid screen for an empty till and "no longer waiting" (2026-10-16,
   * found on the owner's first payment after the release). The address does not change on a refresh; Next customer
   * drops it on purpose, and that is the fresh bill.
   */
  const billKey = billKeyOf(searchParams);
  const initialTab = searchParams.get('tab') === 'products' ? 'products' : undefined;
  const another = () => {
    setRun((n) => n + 1);
    // `tokenGone` too: the refresh after a payment has already dropped `token`, but the address still names it.
    if (token || tokenGone) router.replace(nextCustomerHref({ full, from: backTo ? 'bookings' : undefined }));
    // GRW-805 round 10 — nor the one-page form's hand-over and branch (the till's own Next customer does the same).
    else if (carry) router.replace(carryLeftHref(searchParams.toString()));
  };

  if (quick && !settlingBooking && layout === 'unknown') return <div className="pf" aria-busy="true" />;
  // Jira GRW-572 — New booking waits the same one frame, so a desk never sees the column before the panels.
  if (!quick && purpose !== 'payment' && layout === 'unknown') return <div className="walk-in-page" aria-busy="true" />;
  if (settlingBooking || (quick && layout === 'phone')) {
    return <PayFlow key={billKey} token={token} tokenGone={tokenGone} visit={visit} visitGone={visitGone} providerId={providerId} timezone={timezone} backTo={backTo} wide={wide && layout === 'desk'} initialTab={initialTab} carry={carry} carryAt={carryAt} />;
  }
  /*
   * Jira GRW-805 (round 4, Q1) — the one-page form has no products: its "Add products to this bill" opens this till, with the menu on the
   * products, at every width. Between 861 and 1100px the one-page form stays the default (owner, 2026-10-09); this address is the way to
   * products there, as the Sell product screen is a till at that width too.
   */
  if (quick && layout === 'desk' && !wide && initialTab === 'products') {
    return <PayFlow key={billKey} token={token} tokenGone={tokenGone} providerId={providerId} timezone={timezone} backTo={backTo} initialTab={initialTab} carry={carry} carryAt={carryAt} />;
  }
  if (quick && layout === 'desk' && wide) {
    return <PayFlow key={billKey} token={token} tokenGone={tokenGone} providerId={providerId} timezone={timezone} backTo={backTo} initialTab={initialTab} carry={carry} carryAt={carryAt} wide />;
  }
  return (
    <NewVisitSheet
      key={run}
      onAnother={purpose === 'payment' ? another : undefined}
      presentation="page"
      mode={mode}
      purpose={purpose}
      token={token}
      tokenGone={tokenGone}
      timezone={timezone}
      desk={purpose !== 'payment' && wide && layout === 'desk'}
      onClose={() => router.push(backTo ?? (purpose === 'payment' ? '/' : '/appointments'))}
    />
  );
}
