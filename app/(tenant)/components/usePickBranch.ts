'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useBranch } from './BranchProvider';
import { branchInAddress } from '../lib/branch-routes';
import { ALL_BRANCHES_PARAM } from '../lib/branch-url-sync';

/**
 * Picking a branch from a screen: it becomes everyone's branch, and where the screen is drawn from `?branch=` the
 * address follows, so the page redraws for it.
 *
 * Develop QA 2026-12-27 — the address is what such a screen reads (`BranchProvider`), so a pick that changed only the
 * shared choice did nothing there: Reports › Expenses' "Show Sector 17" stayed on the branch in the address. The
 * header's picker, "Choose a branch here" and that button all pick through this.
 */
export function usePickBranch(): (id: string | null) => void {
  const branch = useBranch();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  return (id) => {
    branch.setBranch(id);
    if (!branchInAddress(pathname)) return;
    const next = new URLSearchParams(params.toString());
    next.set('branch', id ?? ALL_BRANCHES_PARAM);
    router.replace(`${pathname}?${next.toString()}`);
  };
}
