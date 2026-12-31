'use client';

import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import type { Lang } from '../lib/lang';
import { canSee, gridCanChange, gridMayUse, mayExportCustomers, mayUse, seesCost, type MemberRole, type UiAction } from '../lib/nav-policy';
import { cooksOnly, DIARY_AREAS, servesTablesOnly, type Areas } from '../lib/areas';
import type { MeBranch } from '../lib/api-types';
import { holdAppTab } from '../lib/app-tabs';

/**
 * Jira GRW-63 · GRW-203 — who is signed in, for any client component.
 *
 * The layout already resolves this from `/me` on every request. Without a
 * bridge, a component low in the tree either drills four levels of props or
 * re-fetches `/me` for itself — and the account menu did the second, which is a
 * request per page for a panel most visits never open.
 *
 * Exactly the same reasoning as `LabelsProvider` beside it.
 */
export interface SessionInfo {
  /** The letter on the avatar — the business's initial. */
  initial: string;
  /** Null for a degraded session with no member; treated as owner (BR-03). */
  role: string | null;
  /** What they sign in with (GRW-198). Null where none was recorded. */
  phone: string | null;
  businessName: string | null;
  /** `me.tenant.id` — for what this browser keeps per business (Reports' "Messaged" record). Absent or null when unknown. */
  tenantId?: string | null;
  /** Emerald v3 — the branch named under the business in the laptop header; null for an owner of several (they have the picker). */
  locationName?: string | null;
  /** `me.member.userId` — the person signed in, for what this browser keeps per person. Absent or null when unknown. */
  userId?: string | null;
  /** The person's own name, for the avatar and the account menu. Null until they (or the invite) set one. */
  name?: string | null;
  /** Owner, 2026-11-26 — the picture they picked (`AVATAR_KEYS`); null: the face drawn from their number. */
  avatar?: string | null;
  /** Jira GRW-235 — open branches, main first; one or none means there is no branch to choose. */
  branches?: MeBranch[];
  /** QA 2026-12-12 — the one branch a non-owner works at, marked "Your branch" in the picker; null for the owner or none. */
  homeBranchId?: string | null;
  /** Jira GRW-800 — `me.rights`: a mark of what they may do now. Another one is another login for what the till keeps. */
  rights?: string;
  /** Jira GRW-797 — `me.member.locationId`: the one branch this member works at, open or closed; null or absent: every branch. */
  heldTo?: string | null;
  /**
   * Jira GRW-671 — what a shared WhatsApp message needs that `/me` already carried: the vertical's tone and the
   * business's own phone (the number its WhatsApp booking link opens). Absent reads as neutral, no phone.
   */
  share?: { tone: 'casual' | 'neutral'; businessPhone: string | null };
  /** Jira GRW-306 — the language the page was rendered in, for the language switch in the account menu. */
  lang?: Lang;
  /**
   * Jira GRW-556 — false only while the business is still being set up. Absent reads as live: a session that cannot
   * say is never shut out of the product.
   */
  live?: boolean;
  /**
   * Jira GRW-556 (follow-up) — false only for a business suspended for non-payment, which signs in read-only: every
   * control that writes is left undrawn except the bill. Absent reads as writable, for the same reason `live` does.
   */
  writable?: boolean;
  /**
   * Jira GRW-556 (follow-up) — `me.capabilities.walkIn`. The API has always sent it and nothing read it, so a paused
   * business drew the walk-in queue's "Give" and the token board's "Arrived" and the API answered every tap with a
   * refusal (`requireFeature('booking.walk_in')`). Absent reads as on: only an explicit `false` hides a control.
   */
  walkIn?: boolean;
  /**
   * Jira GRW-608 — which areas of the app this business has (bookings, services, the shop's Orders and Stock), from
   * `me.capabilities.bookings`, `.services` and `me.surface`. Absent reads as the salon's full set: a session that cannot
   * say is never shut out of a screen it had.
   */
  areas?: Areas;
  /**
   * Jira GRW-598 — `me.capabilities.sizes`: sizes are a switch (the `sizes` flag), off for every business until the
   * platform turns them on for one. Absent reads as OFF, the honest direction: an unknown answer must not draw a button
   * that opens a screen the server would refuse.
   */
  sizes?: boolean;
  /** Jira GRW-712 — `me.capabilities.addons`: items carry add-ons. Absent reads as off. */
  addons?: boolean;
  /** Jira GRW-737 — `me.capabilities.recipes`: kitchen stock and recipes may exist here (a restaurant). Absent reads as off. */
  recipes?: boolean;
  /**
   * `me.whatsapp.booking` — whether clients book and cancel through WhatsApp at this business. Settings that only
   * bind a client booking by WhatsApp are left undrawn while it is off (owner, 2026-10-10). Absent reads as OFF, the
   * honest direction: an unknown answer must not offer a setting that would do nothing.
   */
  whatsappLive?: boolean;
  /** Jira GRW-563 — marks waiting for a Yes / No at the branches this person sees. Absent reads as none. */
  pendingAttendance?: number;
  /** Jira GRW-563 — whether a stylist's own branch offers phone check-in. Absent reads as not offered. */
  selfCheckIn?: boolean;
  /**
   * The business's timezone, from the `/api/v1/me` the layout already read for this page. The bell and the
   * Notifications screen used to ask for `/me` again from the browser just to learn it — a whole tenant summary (five
   * queries) on every page load, for one string the server already held.
   */
  timezone?: string;
  /** The Reports tabs the owner opened to this person (`me.reportTabs`), so a link asks the same question the screen's guard does. */
  reportTabs?: string[];
}

const SessionContext = createContext<SessionInfo | null>(null);

export function SessionProvider({ session, children }: { session: SessionInfo; children: ReactNode }) {
  // Review of GRW-803 round 4 (C2) — a signed-in page is open in this tab: the sign-in page in another tab, with no internet, closes nothing.
  useEffect(() => holdAppTab(), []);
  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>;
}

/** Null only outside the provider — every tenant screen renders inside it. */
export function useSession(): SessionInfo | null {
  return useContext(SessionContext);
}

/**
 * Jira GRW-709 — may the person signed in OPEN this address? The question `guardScreen` asks before drawing a screen,
 * asked before drawing a link to it, so a link a page draws never lands the person on Home instead (the every-role
 * sweep found seven that did). Live is not asked: a screen that opens later says so itself.
 */
export function useMayOpen(): (href: string) => boolean {
  const session = useSession();
  return (href) => canSee(href, (session?.role ?? null) as MemberRole | null, session?.reportTabs, true, session?.areas);
}

/**
 * Jira GRW-773 fix pass (D9) — is the person signed in sent what things cost? The API's `viewerSeesCost`, from the session. A control
 * that writes a price (Stock came in, Change on a delivery) is not drawn without it: every price box would start blank.
 */
export function useSeesCost(): boolean {
  const session = useSession();
  return seesCost((session?.role ?? null) as MemberRole | null, session?.reportTabs, session?.areas);
}

/**
 * Retail QA, 29 Dec 2026 — may the person signed in take the whole customer list as a file? The API's own rule, from the
 * session (`mayExportCustomers`): the owner, a manager, a role the owner has opened Reports to. Export is not drawn without it.
 */
export function useMayExportCustomers(): boolean {
  const session = useSession();
  return mayExportCustomers((session?.role ?? null) as MemberRole | null, session?.areas);
}

/**
 * Jira GRW-409 · GRW-319 — may the person signed in use this control?
 *
 * `mayUse` from @growza-app/shared, which asks the API's own `mayReach` about
 * every route the control calls. The one question a component asks before
 * drawing a control a limited role might not have — not `role === 'owner'`.
 */
export function useMayUse(action: UiAction): boolean {
  const session = useSession();
  // Jira GRW-76 — the screen's own read-only-ness counts too: a control that writes is not drawn on a screen its role holds at See.
  const writable = useWritable();
  if (session?.walkIn === false && WALK_IN_ONLY.includes(action)) return false;
  /*
   * Jira GRW-74 — BOTH gates, as migration 0063 asks ("a request must pass BOTH"), so holding a role can only ever
   * narrow what the fixed role already reached, never widen it.
   *
   * The grid is asked about the CONTROL, not about the screen it happens to be drawn on. `useWritable` above answers
   * for the screen, and Home has no page in that table — Home is every page at once. So until this line a role
   * holding Bookings at See got `/appointments` read-only, as intended, and then New booking, Record payment and the
   * token board's give and arrive on Home, every one of which the API refuses (review, 2026-10-22).
   */
  const grid = session?.areas?.pages;
  return mayUse(session?.role, action, writable) && (!grid || gridMayUse(action, grid));
}

/**
 * The controls whose every route needs the walk-in capability (`requireFeature('booking.walk_in')`: the queue's give,
 * a token). "New visit" and "Record payment" are not here — each also books or settles something that is not a walk-in.
 */
const WALK_IN_ONLY: readonly UiAction[] = ['queue.give', 'token.arrive'];

/** Jira GRW-712 — do this business's items carry add-ons? False when unknown. */
export function useAddonsOn(): boolean {
  return useSession()?.addons ?? false;
}

/** Jira GRW-737 — may this business keep kitchen stock (raw materials, recipes)? False when unknown. */
export function useRecipesOn(): boolean {
  return useSession()?.recipes ?? false;
}

/** Jira GRW-598 — are sizes switched on for this business? False when unknown, and for every salon today. */
export function useSizesOn(): boolean {
  return useSession()?.sizes ?? false;
}

/** Jira GRW-556 (follow-up) — may the business change anything? False only while it is suspended for non-payment. Not the screen's: the till's "+" belongs to Bookings, wherever it is drawn. */
export function useBusinessWritable(): boolean {
  return useSession()?.writable ?? true;
}

/** Jira GRW-76 — may THIS control write here? The business is not suspended (`useBusinessWritable`) AND the screen is not held at See for this role. */
export function useWritable(): boolean {
  const screenWritable = useContext(ScreenWritableContext);
  return (useSession()?.writable ?? true) && screenWritable;
}

/**
 * Jira GRW-76 — may THIS person change things on the screen they are looking at? A role holder whose page is held at See is read-only there: the
 * controls that write are left undrawn, the way a suspended business's are. Provided once, by the layout, from the address — which is why it is a
 * context and not a call to `usePathname` inside `useWritable`: that hook is read by two dozen components, and a screen with no router (a test, a
 * preview) must still draw. Absent (no provider) reads as writable.
 */
const ScreenWritableContext = createContext<boolean>(true);

export function ScreenAccess({ children }: { children: ReactNode }) {
  const pages = useSession()?.areas?.pages;
  const pathname = usePathname();
  return <ScreenWritableContext.Provider value={!pages || gridCanChange(pathname, pages)}>{children}</ScreenWritableContext.Provider>;
}

/**
 * Jira GRW-797 (BR-3) — may the person signed in ring up a counter bill at all? Asked on every page, so not of the screen in view, as
 * `useMayUse` is. A waiter and a cook have no till of their own.
 */
export function useMayBill(): boolean {
  const session = useSession();
  const grid = session?.areas?.pages;
  return Boolean(session?.writable) && mayUse(session?.role, 'visit.recordPayment', true) && !servesTablesOnly(grid) && !cooksOnly(grid) && (!grid || gridMayUse('visit.recordPayment', grid));
}

/** Do clients book through WhatsApp here? False when unknown — see `whatsappLive` above. */
export function useWhatsappLive(): boolean {
  return useSession()?.whatsappLive ?? false;
}

/** Jira GRW-608 — which areas this business has. The salon's full set when unknown (the nav errs open). */
export function useAreas(): Areas {
  return useSession()?.areas ?? DIARY_AREAS;
}

/** Jira GRW-556 — is the business live? False only while it is being set up, when only the setup screens are offered. */
export function useLive(): boolean {
  return useSession()?.live ?? true;
}

/** Jira GRW-563 — how many self-marked days wait for a decision; 0 when unknown. */
export function usePendingAttendance(): number {
  return useSession()?.pendingAttendance ?? 0;
}

/** Jira GRW-563 — does this stylist's branch offer "I'm in" from her phone? False when unknown. */
export function useSelfCheckIn(): boolean {
  return useSession()?.selfCheckIn ?? false;
}
