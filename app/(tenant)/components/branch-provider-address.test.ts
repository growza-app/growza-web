import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Develop QA 2026-12-27 · code review — the branch the dashboard reads, rendered rather than read off the source.
 *
 * `BranchProvider` is rendered with the router's address mocked, and a probe inside it says what `useBranch()` answers:
 * Reports at `?branch=all` with Sector 17 remembered drew Sector 17's sales under "All branches" because the cards read the
 * remembered choice and the picker read the address. `usePickBranch` is called the way the header's picker calls it, and the
 * mocked router says whether the address was moved.
 *
 * The environment is node (no DOM), so the page is rendered to a string. The provider's one effect — reading the branch the
 * browser remembers — is run once, during that render (`useEffect` below), so "remembered" is part of what is tested.
 */
const nav = vi.hoisted(() => ({ pathname: '/reports', search: '', replace: vi.fn<(url: string) => void>() }));

vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search),
  useRouter: () => ({ replace: nav.replace, push: vi.fn(), refresh: vi.fn() }),
}));

const effects = vi.hoisted(() => ({ ran: false }));
vi.mock('react', async (importOriginal) => {
  const real = await importOriginal<typeof import('react')>();
  // The first effect of a render runs once, as the browser's mount would (the provider has exactly one).
  const useEffect: typeof real.useEffect = (run) => {
    if (effects.ran) return;
    effects.ran = true;
    run();
  };
  return { ...real, default: { ...real, useEffect }, useEffect };
});

const { BranchProvider, useBranch } = await import('./BranchProvider');
const { usePickBranch } = await import('./usePickBranch');

const BRANCHES = [
  { id: 'b17', name: 'Sector 17' },
  { id: 'b35', name: 'Sector 35' },
];

let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  effects.ran = false;
  nav.replace.mockReset();
  (globalThis as { window?: unknown }).window = {
    sessionStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
  };
});
afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
});

/** What `useBranch()` answers inside the provider, at this address, with this branch remembered. */
function seen(
  at: string,
  { remembered = null, role = 'owner', memberLocationId = null, mounted = true }: { remembered?: string | null; role?: string; memberLocationId?: string | null; mounted?: boolean } = {},
) {
  // A fresh mount each time: its effect runs, unless this is the server's render (`mounted: false`).
  effects.ran = !mounted;
  const [pathname, search = ''] = at.split('?');
  nav.pathname = pathname!;
  nav.search = search;
  store.clear();
  if (remembered) store.set('growza_branch_choice', remembered);
  let answer: ReturnType<typeof useBranch> | null = null;
  const Probe = () => {
    answer = useBranch();
    return null;
  };
  renderToStaticMarkup(createElement(BranchProvider, { branches: BRANCHES, role, memberLocationId, children: createElement(Probe) as ReactNode }));
  return answer!;
}

describe('the branch BranchProvider gives every screen', () => {
  it('the remembered branch is read in (the effect ran), where the address says nothing', () => {
    expect(seen('/orders', { remembered: 'b17' })).toMatchObject({ ready: true, choice: 'b17' });
    expect(seen('/reports?view=overview', { remembered: 'b17' }).choice).toBe('b17');
  });

  it('?branch=all on Reports is all branches, though Sector 17 is remembered — the bug', () => {
    expect(seen('/reports?view=overview&branch=all', { remembered: 'b17' })).toMatchObject({ ready: true, choice: null, one: 'b17' });
  });

  it('an open branch in the address is that branch, over the one remembered', () => {
    expect(seen('/reports?branch=b35', { remembered: 'b17' }).choice).toBe('b35');
    expect(seen('/inventory/reports?branch=b35', { remembered: 'b17' }).choice).toBe('b35');
  });

  it('an unknown or closed id in the address is ignored: the remembered branch stands', () => {
    expect(seen('/reports?branch=gone', { remembered: 'b17' }).choice).toBe('b17');
    expect(seen('/reports?branch=gone').choice).toBeNull();
  });

  it('a screen that follows the shared choice is not moved by a ?branch= it happens to carry', () => {
    expect(seen('/orders?branch=all', { remembered: 'b17' }).choice).toBe('b17');
    expect(seen('/stock/report?branch=b35', { remembered: 'b17' }).choice).toBe('b17');
  });

  it('a receptionist held to Sector 35 stays there whatever the address says', () => {
    const desk = { role: 'receptionist', memberLocationId: 'b35' };
    expect(seen('/reports?branch=all', desk)).toMatchObject({ pinned: true, choice: 'b35' });
    expect(seen('/reports?branch=b17', desk).choice).toBe('b35');
  });

  it('the server render (before the browser remembers anything) already reads the address', () => {
    // No remembered branch and the effect not yet run: the address alone decides, so server and browser draw the same branch.
    expect(seen('/reports?branch=b35', { mounted: false })).toMatchObject({ ready: false, choice: 'b35' });
    expect(seen('/reports?branch=all', { mounted: false })).toMatchObject({ ready: false, choice: null });
  });
});

/** The function `usePickBranch` hands a screen at this address. */
function pickerAt(at: string) {
  effects.ran = false;
  const [pathname, search = ''] = at.split('?');
  nav.pathname = pathname!;
  nav.search = search;
  let pick: ((id: string | null) => void) | null = null;
  const Probe = () => {
    pick = usePickBranch();
    return null;
  };
  renderToStaticMarkup(createElement(BranchProvider, { branches: BRANCHES, role: 'owner', memberLocationId: null, children: createElement(Probe) as ReactNode }));
  return pick!;
}

describe('a pick from a screen', () => {
  it('on a screen drawn from its address, moves the address and keeps the rest of it', () => {
    pickerAt('/reports?view=overview&branch=b17')(null);
    expect(nav.replace).toHaveBeenLastCalledWith('/reports?view=overview&branch=all');
    pickerAt('/reports?view=products')('b35');
    expect(nav.replace).toHaveBeenLastCalledWith('/reports?view=products&branch=b35');
  });

  it('on Inventory too (code review 2026-12-27: it was missing from the list)', () => {
    pickerAt('/inventory?branch=b17')('b35');
    expect(nav.replace).toHaveBeenLastCalledWith('/inventory?branch=b35');
    pickerAt('/inventory/suppliers?branch=b17')('b35');
    expect(nav.replace).toHaveBeenLastCalledWith('/inventory/suppliers?branch=b35');
  });

  it('on a screen that follows the shared choice, leaves the address alone', () => {
    for (const at of ['/orders', '/', '/appointments?location=b17', '/stock/report']) pickerAt(at)('b35');
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('remembers the pick for every other screen', () => {
    pickerAt('/orders')('b35');
    expect(store.get('growza_branch_choice')).toBe('b35');
  });
});
