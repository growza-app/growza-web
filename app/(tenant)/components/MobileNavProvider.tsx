'use client';

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { signOutOwed } from '../lib/sign-out-owed';

/**
 * Jira GRW-300 — the mobile hamburger drawer's open/closed state.
 *
 * The toggle button and the drawer it opens are different subtrees:
 * `MobileChrome` (which renders the toggle — it's already mounted globally,
 * sibling to `.content`) and `Sidebar` (which becomes the drawer panel on
 * mobile — a sibling of `.content`, not a descendant of it) never otherwise
 * share a parent closer than the layout itself, and the layout is a server
 * component with nowhere to hold `useState`. A context is the bridge, same
 * role `LabelsProvider` plays for `ctx.labels`.
 */
const MobileNavContext = createContext<{ open: boolean; toggle: () => void; close: () => void } | null>(null);

export function MobileNavProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  /*
   * Owner, 2026-10-15 — the drawer must be shut whenever a screen is shown again.
   *
   * A drawer link is a full page load, and a phone keeps the page it left in its back-forward cache, frozen the way
   * it was: drawer open, scroll locked. Back brought that page straight back, so the ☰ then CLOSED an already-open
   * drawer on its first tap and looked dead ("it gets stuck"). `pageshow` with `persisted` is the one signal a
   * restored page gets. A client-side navigation keeps this provider mounted, so a changed path shuts it too.
   *
   * Owner, 2026-10-15 (second report: menu → Free times → Back → menu "stuck") — shutting the drawer was not
   * enough on a phone: the restored page itself could stop answering, and it showed the figures it had when it
   * was left. A restored page is reloaded.
   */
  useEffect(() => {
    const restored = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      setOpen(false);
      // Jira GRW-800 (FR-6) — with no internet there is nothing newer to show, and the till would be loaded again under the cashier.
      // Not after signing out: Back must not show the till of whoever left.
      if (navigator.onLine === false && !signOutOwed()) return;
      // A page brought back from the cache is also a page of old figures, and on some phones one that no longer
      // answers touches. This is a live tool: it is shown again from the server, not from a snapshot.
      window.location.reload();
    };
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, []);
  useEffect(() => {
    setOpen(false);
  }, [pathname]);
  const value = useMemo(
    () => ({
      open,
      toggle: () => setOpen((v) => !v),
      close: () => setOpen(false),
    }),
    [open],
  );
  return <MobileNavContext.Provider value={value}>{children}</MobileNavContext.Provider>;
}

/** Absent a provider (should not happen below the layout), the drawer just never opens rather than crashing the page. */
export function useMobileNav(): { open: boolean; toggle: () => void; close: () => void } {
  return useContext(MobileNavContext) ?? { open: false, toggle: () => {}, close: () => {} };
}
