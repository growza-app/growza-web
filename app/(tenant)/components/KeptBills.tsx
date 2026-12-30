'use client';

import { useEffect, useMemo } from 'react';
import { rememberGstOf } from '../lib/gst-on-top';
import { useSendKept } from '../lib/offline-till';
import { OfflineTillBar } from './OfflineTillBar';
import { useMayBill, useSession } from './SessionProvider';

/** Jira GRW-797 (FR-1) — in the shell, once: the bills this device keeps are sent from every signed-in page, and the page says what waits. */
export function KeptBills() {
  return useMayBill() ? <Sending /> : <Listed />;
}

/** Jira GRW-799 (FR-7) — a sign-in that takes no payments sends nothing, and is told what waits here all the same. */
function Listed() {
  const session = useSession();
  const branches = useMemo(() => (session?.branches ?? []).map((b) => b.id), [session?.branches]);
  return <OfflineTillBar shell branch={null} branches={branches} sends={false} />;
}

function Sending() {
  const session = useSession();
  const branches = useMemo(() => (session?.branches ?? []).map((b) => b.id), [session?.branches]);
  useSendKept({ tenantId: session?.tenantId ?? null, branches, userId: session?.userId ?? null, heldTo: session?.heldTo ?? null });
  // Before the till's first quote, which may never come.
  useEffect(() => rememberGstOf(session?.branches), [session?.branches]);
  return <OfflineTillBar shell branch={null} branches={branches} />;
}
