'use client';

import { useMemo } from 'react';
import { useSendKept } from '../lib/offline-till';
import { OfflineTillBar } from './OfflineTillBar';
import { useMayBill, useSession } from './SessionProvider';

/** Jira GRW-797 (FR-1) — in the shell, once: the bills this device keeps are sent from every signed-in page, and the page says what waits. */
export function KeptBills() {
  return useMayBill() ? <Sending /> : null;
}

function Sending() {
  const session = useSession();
  const branches = useMemo(() => (session?.branches ?? []).map((b) => b.id), [session?.branches]);
  useSendKept({ tenantId: session?.tenantId ?? null, branches, userId: session?.userId ?? null, heldTo: session?.heldTo ?? null });
  return <OfflineTillBar shell branch={null} branches={branches} />;
}
