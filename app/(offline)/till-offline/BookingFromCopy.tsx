'use client';

import { useEffect, useState } from 'react';
import { NewBookingClient } from '../../(tenant)/appointments/new/NewBookingClient';
import { useBranch } from '../../(tenant)/components/BranchProvider';
import { useSession } from '../../(tenant)/components/SessionProvider';
import type { Appointment } from '../../(tenant)/lib/api-types';
import { visitOf } from '../../(tenant)/lib/till-bookings';
import { readBookings } from '../../(tenant)/lib/till-copy';

/**
 * Jira GRW-806 (FR-4) — Record payment with no internet. A walk-in as before; with `?visit=<id>`, the booking of today's list this phone kept,
 * paid as online: its services as booked, anything added, products, the way it was paid. A booking not on the list, or not open on it, is
 * said so, as online, and never paid as a walk-in by mistake.
 */
export function BookingFromCopy({ timezone }: { timezone: string }) {
  const session = useSession();
  const branch = useBranch();
  const [asked] = useState(() => new URLSearchParams(window.location.search).get('visit'));
  const [visit, setVisit] = useState<{ appointment: Appointment; legs: Appointment[] } | null | undefined>(asked ? undefined : null);
  const at = branch.ready ? (session?.heldTo ?? branch.choice ?? branch.one ?? null) : null;
  useEffect(() => {
    if (!asked || !at) return;
    let gone = false;
    void readBookings(at)
      .then((copy) => !gone && setVisit(copy ? visitOf(copy.bookings, asked) : null))
      .catch(() => !gone && setVisit(null));
    return () => {
      gone = true;
    };
  }, [asked, at]);
  if (visit === undefined) return <div className="pf" aria-busy="true" />;
  return <NewBookingClient mode="now" purpose="payment" timezone={timezone} {...(asked ? (visit ? { visit } : { visitGone: true }) : {})} />;
}
