import type { VisitProductLine } from '../lib/api-types';
import type { KotKind } from '../lib/print/ticket';
import { pendingSlips, slipJobsOf, type OfflineSlipJob } from '../lib/print/offline-slips';
import { noteStepSlips, type PickupStep } from '../lib/pickup-store';
import { copyForTill } from '../lib/till-copy';

/** Jira GRW-809 — dishes added to an order with no internet: how the queue shows them, and the kitchen's slips for them. */
export interface AddedDish {
  productId: string;
  variantId?: string;
  qty: number;
  paidMinor: number;
}

export async function addedDishes(
  branch: string,
  products: readonly AddedDish[],
  at: { letter: string; day: string; when: string; destination: string; token: string; takenBy: string | null; tenantId: string | null; actionId: string },
): Promise<{ added: VisitProductLine[]; slips: PickupStep['slips']; jobs: OfflineSlipJob[] }> {
  const copy = await copyForTill(branch).catch(() => null);
  const added: VisitProductLine[] = products.map((p) => {
    const product = copy?.products.find((x) => x.id === p.productId);
    return {
      productId: p.productId,
      variantId: p.variantId ?? null,
      name: product?.name ?? '',
      priceMinor: String(Math.round(p.paidMinor / Math.max(1, p.qty))),
      qty: p.qty,
      paidMinor: String(p.paidMinor),
      kind: 'item',
    };
  });
  const lines = products.map((p, i) => ({ ref: i, categoryId: copy?.products.find((x) => x.id === p.productId)?.categoryId ?? null, name: added[i]!.name, qty: p.qty }));
  const kind: KotKind = 'add';
  const jobs = slipJobsOf(
    lines,
    copy?.kitchen ?? null,
    { letter: at.letter, branch, day: at.day, when: at.when, destination: at.destination, offlineToken: at.token, takenBy: at.takenBy, kind },
    (slips) => void noteStepSlips(at.tenantId, branch, at.actionId, slips),
  );
  return { added, slips: pendingSlips(lines, copy?.kitchen ?? null), jobs };
}
