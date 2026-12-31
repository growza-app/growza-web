'use client';

import { useEffect, useState, type ComponentProps } from 'react';
import { PayFlow } from '../../appointments/new/PayFlow';
import { LeaveAsk } from '../../components/LeaveAsk';
import { useNoInternet } from '../../lib/no-internet';

/**
 * Dedicated counter sale / retail POS screen for products (`/products/sell`).
 *
 * Shares `PayFlow`'s payment & receipt engine without services, staff or waiting tokens:
 * Client + Product Categories on the left, Product shelf (with barcode scanner & stock filter)
 * in the middle, and The Bill + payment methods on the right.
 */
export function SellProductClient({
  timezone,
  backTo,
  heading,
  nextTokenNo,
  hideHead,
  leaveRef,
  homeRef,
  onSaleCompleted,
  onOpenQueue,
  onPayTable,
  reloadKey,
  addingTo,
  inactive,
}: {
  timezone: string;
  backTo?: '/products' | '/sales' | '/orders';
  /** Jira GRW-616 — the till's name under another address (a shop's "Take an order"). Absent is "Sell product". */
  heading?: string;
  /** Next sequential daily token number for today at this branch, so the receipt and done screen show it. */
  nextTokenNo?: number | null;
  hideHead?: boolean;
  leaveRef?: { current: (() => void) | null };
  /** Owner, 2026-11-26 — passed through to the till: how many lines "Back to Home" would drop. */
  homeRef?: { current: (() => number) | null };
  /** Called when a sale is recorded on POS so the live token queue updates immediately. */
  onSaleCompleted?: (saleId: string) => void;
  /** Called when the desk taps "View Queue" on the pending-payment confirmation banner. */
  onOpenQueue?: () => void;
  /** Owner, 17 Nov 2026 — a table's Take payment opens the POS's own payment screen (see PayFlow). */
  onPayTable?: ComponentProps<typeof PayFlow>['onPayTable'];
  /** Incremented after a return or exchange on POS so the product shelf refreshes its live stock counts without unmounting the till. */
  reloadKey?: number;
  /** Owner, 9 Nov 2026 — the Queue's "Add items": picks go onto that waiting order instead of a new sale. */
  addingTo?: ComponentProps<typeof PayFlow>['addingTo'];
  /** Mounted but hidden: no keyboard shortcuts, no scanner (see PayFlow's `inactive`). */
  inactive?: boolean;
}) {
  const [ready, setReady] = useState(false);
  const [wide, setWide] = useState(false);
  // Jira GRW-800 (FR-6) — only the till works without internet: leaving it asks first.
  const cut = useNoInternet();

  useEffect(() => {
    /*
     * Followed, not read once (prod QA, 2026-10-24): the till decided its layout at load, so a tablet turned on its side,
     * iPad split view or a laptop window narrowed kept drawing the wide till below 1101px — where none of its styles apply:
     * "Categories" twice, bare buttons, and a search icon the width of the screen.
     */
    const mq = window.matchMedia('(min-width: 1101px)');
    const update = () => setWide(mq.matches);
    update();
    setReady(true);
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  if (!ready) return <div className="pf" aria-busy="true" />;

  return (
    <>
    <LeaveAsk when={cut} till />
    <PayFlow
      tokenGone={false}
      providerId={null}
      timezone={timezone}
      backTo={backTo}
      wide={wide}
      productsOnly
      heading={heading}
      nextTokenNo={nextTokenNo}
      hideHead={hideHead}
      leaveRef={leaveRef}
      homeRef={homeRef}
      onSaleCompleted={onSaleCompleted}
      onOpenQueue={onOpenQueue}
      onPayTable={onPayTable}
      reloadKey={reloadKey}
      addingTo={addingTo}
      inactive={inactive}
    />
    </>
  );
}
