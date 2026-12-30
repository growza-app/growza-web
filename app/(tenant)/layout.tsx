import { areasOf, DIARY_AREAS, type Areas } from './lib/areas';
import './globals.css';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { headers } from 'next/headers';
import { api } from './lib/api';
import type { Me, MeBranch } from './lib/api-types';
import { Sidebar } from './components/Sidebar';
import { MobileChrome } from './components/MobileChrome';
import { MobileNavProvider } from './components/MobileNavProvider';
import { PwaRegister } from './components/PwaRegister';
import { LanguageSync } from './components/LanguageSync';
import { ViewportHeight } from './components/ViewportHeight';
import { InstallBanner } from '../shared/install/InstallBanner';
import { NewIconNote } from '../shared/install/NewIconNote';
import { InstallPromptCapture } from '../shared/install/InstallPromptCapture';
import { NumberWheelGuard } from '../shared/NumberWheelGuard';
import { BrowserGate } from './components/BrowserGate';
import { LiveRefresh } from './components/LiveRefresh';
import { SessionRefresh } from './components/SessionRefresh';
import { ScreenAccess, SessionProvider } from './components/SessionProvider';
import { NamePrompt } from './components/NamePrompt';
import { SessionResume } from './components/SessionResume';
import { BranchProvider } from './components/BranchProvider';
import { LabelsProvider } from './components/LabelsProvider';
import { nounsIn } from './lib/vertical-nouns';
import { mayUse, type MemberRole } from './lib/nav-policy';
import { BillingBanner } from './components/BillingBanner';
import { HomeOnly } from './components/HomeOnly';
import { PaymentReceived } from './components/PaymentReceived';
import { SetupBanner } from './components/SetupBanner';
import { KeptBills } from './components/KeptBills';
import { ForgetTillCopy, KeepTillCopy } from './components/KeepTillCopy';
import { NeedsCheckingLine } from './components/NeedsCheckingLine';
import { ToBuyNote } from './components/ToBuyNote';
import { isLive } from './lib/go-live';
import { isWritable } from './lib/read-only';
import { ImpersonationBanner } from './components/ImpersonationBanner';
import { accountStatusRefusal, shouldSignInAgain } from './lib/session-policy';
import { AccountStatusScreen } from './components/AccountStatusScreen';
import { serverLang } from './lib/lang';
import { DEFAULT_PRODUCT_RETURN_WINDOW_DAYS } from './sales/sales-helpers';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages } from 'next-intl/server';
import { pickNamespaces, type Messages } from '../../i18n/messages';
import { CLIENT_MESSAGES } from '../../i18n/client-messages';
import { devanagari, notoSans } from '../fonts';
import { APP_ICONS } from '../icons.generated';

/**
 * Jira GRW-222 — the Home redesign's typeface, and the Devanagari one Hindi needs.
 *
 * Served from this origin, so an owner's phone never asks Google and nothing breaks when the PWA is
 * offline. The files are in the repository (`app/fonts`) rather than downloaded at build time — see the
 * note there for the deploy that could not be built. Exposed as CSS variables so 00-base.css keeps
 * owning the stack and its system-font fallback.
 */
// Owner, 2026-11-30 — Noto Sans with its Devanagari twin; Figtree and Jakarta are no longer loaded here.
const fontClass = `${notoSans.variable} ${devanagari.variable}`;

/**
 * Jira GRW-192 — the tab says which screen, and whose business.
 *
 * Every screen used to render `<title>Booking Dashboard</title>`. Thirteen
 * tabs, one name: the tab strip, the bookmark dialog and the history list
 * could not tell them apart. It cost real time during the GRW-216 device
 * sweep, where a correct navigation looked like a failed one because the title
 * never changed, and the harness had to start recording `location.pathname` on
 * every row before its results could be trusted.
 *
 * `template` is what each page's own `title` drops into, so a page declares
 * "Bookings" and the tab reads "Bookings · Glow Salon". The business name is
 * there because the first cohort is white-glove: Growza staff will have
 * several salons open at once, and "Bookings" three times over is the same
 * problem one level up.
 *
 * `default` covers a route declaring no title of its own, and is deliberately
 * the business name rather than a screen name — inheriting some OTHER screen's
 * name is exactly the confusion being removed, so an undeclared route says
 * less rather than something wrong. `title-coverage.test.ts` fails when a
 * route relies on it.
 *
 * The `/me` call here is free: React memoises identical fetches within a
 * render pass, so it is the same request the shell below already makes.
 * Counted in the API log rather than assumed — one `/api/v1/me` per page load,
 * not two.
 */
export async function generateMetadata(): Promise<Metadata> {
  let business = 'Growza';
  try {
    const me = await api.me();
    business = me.tenant?.name ?? business;
  } catch {
    // A title is never worth a broken page. The shell below already renders
    // degraded when `/me` is unreachable; this matches it.
  }

  return {
    title: { template: `%s · ${business}`, default: business },
    // i18n-ok: the page's meta description (search / install prompt), not read on a screen by an owner
    description: 'Manage bookings, staff, services, and offers.',
    manifest: '/manifest.json',
    icons: { icon: '/icon.png', apple: APP_ICONS.appleTouch },
    appleWebApp: {
      capable: true,
      /*
       * 2026-12-27 — 'default', not 'black-translucent'. In the installed iPhone app, black-translucent draws the page
       * under the status bar, but iOS still reports the screen as shorter by the status bar's height (iPhone 16 Pro
       * Max, iOS 18.6: innerHeight and 100dvh 894 on a 956pt screen, 100lvh 956). Everything at the bottom — the tab
       * bar, the Till's total bar, every sheet and its dim layer — then stopped 62pt above the screen's edge, and the
       * Till's top row sat under the clock and the Dynamic Island, where a tap goes to iOS, not the page. 'default'
       * starts the page below the status bar, so the reported height is the real one. iPhone only: Android ignores
       * this tag.
       */
      statusBarStyle: 'default',
      // i18n-ok: brand name
      title: 'Growza',
    },
  };
}

  /**
   * Jira GRW-17 — `viewport-fit: cover` is what makes `env(safe-area-inset-*)`
   * mean anything.
   *
   * Without it those insets resolve to 0 in every browser, so the ten
   * safe-area rules already written across this stylesheet — the tab bar's
   * padding, the FAB's offset, the sheet footers — have never once taken
   * effect. They were correct and dead. This is the line that switches them on.
   *
   * It also opts the page into drawing UNDER the notch and the home indicator,
   * which is the point: the app is installable (`display: standalone` in
   * manifest.json), and a PWA that stops at the safe area has black bars.
   * Drawing edge-to-edge and padding with the insets is the native look.
   */
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  // No maximumScale: pinch-zoom is how a low-vision owner reads the small print (WCAG 1.4.4, Jira GRW-306).
  themeColor: '#0f3d2e',
};

export const dynamic = 'force-dynamic';

export default async function RootLayout({ children }: { children: ReactNode }) {
  let labels: Record<string, string> = {};
  let tenantName = 'Booking';
  /** The business's id, for what a browser keeps per business (Reports' "Messaged" record). Null when /me could not say. */
  let tenantId: string | null = null;
  let timezone = 'Asia/Kolkata';
  /** Jira GRW-413 — `autopayHalted` comes with it: the warning then names the two actions that recover the account. */
  let billing: { status: string; message: string | null; autopayHalted?: boolean } | null = null;
  /** GRW-145/163 — whether the billing banner may offer "Pay now". */
  let canPayOnline = false;
  /** Jira GRW-556 (follow-up) — may this role open Billing (the owner), whether or not there is a Pay now button. */
  let canOpenBilling = false;
  /** Jira GRW-556 (follow-up) — a payment recorded in the last two hours; Home says it arrived. */
  let paymentReceived: Me['paymentReceived'] = null;
  /** Jira GRW-516 — what a business still being set up is waiting on; null once it is live. */
  let setup: Me['setup'] = null;
  /** Jira GRW-556 — false while the business is being set up; only then are the setup screens all that is offered. */
  let live = true;
  /** Jira GRW-556 (follow-up) — false only while suspended for non-payment: signed in, read-only, the bill still payable. */
  let writable = true;
  /** Jira GRW-556 (follow-up) — `me.capabilities.walkIn`; only an explicit false hides the queue's and the token board's controls. */
  let walkIn = true;
  /** Jira GRW-598 — `me.capabilities.sizes`; only an explicit true draws the Sizes button. */
  let sizes = false;
  let addons = false;
  let recipes = false;
  /**
   * GRW-165 — whether WhatsApp is live for this business.
   *
   * Starts FALSE, and stays false when the API cannot be reached. A screen
   * that cannot tell must say "coming soon" rather than imply a message will
   * be sent — the safe direction here is the pessimistic one, because the
   * optimistic one is a promise nothing keeps.
   */
  let whatsappLive = false;
  /** Jira GRW-266 · GRW-271 — the Try WhatsApp demo exists only off production. False when the API cannot say. */
  let whatsappDemo = false;
  /** Owner, 2026-10-14 — `me.capabilities.products`; only an explicit false takes the shelf off the nav. */
  let products = true;
  /** Jira GRW-608 — which areas of the app this business has; the salon's full set until `/me` says otherwise. */
  let areas: Areas = DIARY_AREAS;
  /** Jira GRW-66 · GRW-157 — absent means owner (BR-03): a degraded session must not hide the product from the person who owns it. */
  let role: MemberRole | null = null;
  /**
   * GRW-197 — the Reports tabs this caller may open, already resolved for
   * their own role by `/me`. Undefined until it answers; a limited role with
   * no grant is offered no Reports link, matching an API that would refuse
   * every report route for them.
   */
  let reportTabs: string[] | undefined;
  let rights: string | undefined;
  /** GRW-203 — the number they sign in with, for the account menu. */
  let memberPhone: string | null = null;
  let memberName: string | null = null;
  /** Owner, 2026-11-26 — the picture this person picked; null: the face drawn from their number. */
  let memberAvatar: string | null = null;
  let memberUserId: string | null = null;
  /** Jira GRW-800 — what `/pos` reads of `/me` for itself, for the till that opens with no internet. */
  let returnWindowDays = DEFAULT_PRODUCT_RETURN_WINDOW_DAYS;
  let returnBranch: string | null = null;
  /** Jira GRW-90 · GRW-137 — null on every ordinary session. */
  let impersonation: { businessName: string; role: string } | null = null;
  /** GRW-164 — set when the API says this account may not operate. */
  let accountStatus: { reason: string; message: string; support?: { phone?: string } } | null = null;
  /** `/me` answered 401: either a session cookie that has run out, or nobody signed in. `SessionResume` tells them apart. */
  let lapsed = false;
  /** Jira GRW-222 — the primary branch's name for the sidebar, when there is one. */
  let locationName: string | null = null;
  // Jira GRW-395 — where a member held to a branch works, at a business with several (null otherwise): the header says it.
  let workBranchName: string | null = null;
  let branchCount = 1;
  // `paymentQrUrl` and `googleReviewUrl` ride along to the till through BranchProvider.
  let branches: MeBranch[] = [];
  // Jira GRW-671 — how a shared WhatsApp message is worded; neutral and no phone until /me says otherwise.
  let share: { tone: 'casual' | 'neutral'; businessPhone: string | null } = { tone: 'neutral', businessPhone: null };
  /** Jira GRW-377 — the member's own branch; fixes a receptionist or stylist to it everywhere. */
  let memberLocationId: string | null = null;
  /** QA 2026-12-12 — the branch a non-owner works at: the desk's `locationId`, anyone else's `returnBranchId`. Null for the owner. */
  let homeBranchId: string | null = null;
  /** Jira GRW-563 — the owner's approval queue, and whether a stylist is offered phone check-in. */
  let pendingAttendance = 0;
  let selfCheckIn = false;
  /** Jira GRW-310 — what LiveRefresh treats as "unchanged" until it sees a different one. */
  let liveVersionAtRender: string | null = null;
  /** Jira GRW-329 — the language on the person's account; the cookie is a cache of it. */
  let storedLang: string | null = null;
  const lang = await serverLang();
  // Jira GRW-674 (SEC-04) — the nonce `middleware.ts` put in this request's script policy, for the inline scripts below.
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  const messages = await getMessages();

  try {
    // Jira GRW-310 — read alongside `/me`, before the page's own data, so LiveRefresh compares
    // against the version this render was drawn from. A change landing after this read shows up
    // as a difference on the next tick; one landing before it is already on the page.
    const [me, version] = await Promise.all([api.me(), api.liveVersion().catch(() => null)]);
    liveVersionAtRender = version;
    labels = me.labels;
    storedLang = me.member?.lang ?? null;
    homeBranchId = me.member && me.member.role !== 'owner' ? (me.member.locationId ?? me.member.returnBranchId ?? null) : null;
    tenantName = me.tenant?.name ?? tenantName;
    tenantId = me.tenant?.id ?? null;
    timezone = me.tenant?.timezone ?? timezone;
    billing = me.billing ?? null;
    setup = me.setup ?? null;
    live = isLive(me.tenant?.status);
    writable = isWritable(me.tenant?.status);
    walkIn = me.capabilities?.walkIn !== false;
    sizes = me.capabilities?.sizes === true;
    addons = me.capabilities?.addons === true;
    recipes = me.capabilities?.recipes === true;
    whatsappLive = me.whatsapp?.booking ?? false;
    whatsappDemo = me.whatsapp?.demo ?? false;
    products = me.capabilities?.products !== false;
    areas = areasOf(me);
    pendingAttendance = me.attendance?.pending ?? 0;
    selfCheckIn = me.attendance?.selfCheckIn ?? false;
    role = (me.member?.role as MemberRole | undefined) ?? null;
    // Jira GRW-409 — the banner's words are for everyone at the salon; "Pay now" only for a role the payment-link
    // route serves. A receptionist tapping it got "forbidden" in the middle of a warning about the account.
    canPayOnline = (me.payments?.online ?? false) && mayUse(role, 'billing.payNow');
    canOpenBilling = mayUse(role, 'billing.payNow');
    paymentReceived = me.paymentReceived ?? null;
    reportTabs = me.reportTabs;
    rights = me.rights;
    memberPhone = me.member?.phone ?? null;
    memberName = me.member?.name?.trim() || null;
    memberAvatar = me.member?.avatar ?? null;
    memberUserId = me.member?.userId ?? null;
    returnWindowDays = me.tenant?.productReturnWindowDays ?? returnWindowDays;
    returnBranch = me.member?.returnBranchId ?? null;
    branches = me.branches ?? [];
    share = { tone: me.share?.tone === 'casual' ? 'casual' : 'neutral', businessPhone: me.tenant?.phone ?? null };
    memberLocationId = me.member?.locationId ?? null;
    impersonation = me.impersonation ?? null;
    // Jira GRW-237 — a receptionist with a branch is named at that branch.
    locationName = me.member?.locationName ?? me.tenant?.locationName ?? null;
    workBranchName = me.member?.locationName ?? null;
    // Jira GRW-225 — an owner of several branches watches all of them (multi-branch
    // is owner-only); naming the primary under the business read as "you are in
    // Koramangala" while Home showed every branch.
    branchCount = me.tenant?.branchCount ?? 1;
  } catch (error) {
    /**
     * Jira GRW-66 · GRW-160 — a 401 is the one failure that means something
     * we can act on. Everything else still falls through to the degraded
     * render below (BR-03).
     *
     * It no longer redirects to /login, it records the fact and renders `SessionResume`. A session cookie that has
     * simply run out and a person who is genuinely signed out are the same 401 from here, and only the second needs
     * the form — the 30-day refresh cookie can usually mint a new session for the first, and nothing on a page load
     * had ever asked it to. `SessionResume` asks, and sends them to `SIGN_IN_PATH` when the answer is no.
     *
     * A flag rather than an early `return`, because `redirect()` used to end this block by throwing and a bare
     * `return` here would skip `accountStatusRefusal` below.
     */
    if (shouldSignInAgain(error)) lapsed = true;
    /**
     * GRW-164 — a suspended, closed or half-provisioned account.
     *
     * NOT a redirect to /login: signing in again is precisely what will not
     * help, and sending them there to discover that is the failure this
     * replaces. Rendered instead of the shell, so no navigation and no data
     * appear behind it.
     */
    accountStatus = accountStatusRefusal(error);
    // API down — pages render their own error state, and `billing` stays
    // null so no banner claims anything it cannot know (GRW-122).
  }

  if (lapsed) {
    return (
      <html lang={lang} className={fontClass}>
        <body>
          <SessionResume />
        </body>
      </html>
    );
  }

  if (accountStatus) {
    return (
      <html lang={lang} className={fontClass}>
        <body>
          <BrowserGate nonce={nonce} />
          <ForgetTillCopy />
          <AccountStatusScreen message={accountStatus.message} support={accountStatus.support} />
        </body>
      </html>
    );
  }

  /*
   * The vertical's nouns in the reader's language (salon QA 2026-11-07), for the components below AND the nav: the
   * sidebar and bottom bar had the English labels and so fell back to the generic Hindi word — "सेवाएँ / स्टाफ़" at a
   * clinic whose English nav says Consultations / Doctors (QA 2026-11-14, F17).
   */
  const localLabels = nounsIn(labels, (messages as Messages).verticalNouns as Record<string, string> | undefined);

  return (
    <html lang={lang} className={fontClass}>
      <body>
        {/* GRW-197 — first in the body, so it runs before the app bundle has a
            chance to fail to parse. */}
        <BrowserGate nonce={nonce} />
        <InstallPromptCapture nonce={nonce} />
        <PwaRegister />
        <NumberWheelGuard />
        <ViewportHeight />
        <LanguageSync stored={storedLang} rendered={lang} />
        <LiveRefresh initialVersion={liveVersionAtRender} />
        <SessionRefresh />
        {/* Above the shell, not inside it: this is the most important thing on
            the screen and it must not scroll away with the content or sit
            below the billing banner. */}
        {impersonation ? <ImpersonationBanner businessName={impersonation.businessName} role={impersonation.role} /> : null}
        {/* Jira GRW-319 — only the groups client components read; the rest stays on the server. */}
        <NextIntlClientProvider locale={lang} messages={pickNamespaces(messages as Messages, CLIENT_MESSAGES)}>
        <SessionProvider
          session={{
            initial: Array.from(memberName ?? tenantName ?? 'S')[0]!.toUpperCase(),
            role: role ?? null,
            phone: memberPhone,
            name: memberName,
            avatar: memberAvatar,
            userId: memberUserId,
            businessName: tenantName ?? null,
            tenantId,
            locationName: role === 'owner' && branchCount > 1 ? null : locationName,
            branches,
            homeBranchId,
            heldTo: memberLocationId,
            share,
            lang,
            sizes,
            addons,
            recipes,
            live,
            writable,
            walkIn,
            areas,
            whatsappLive,
            pendingAttendance,
            selfCheckIn,
            timezone,
            reportTabs,
            rights,
          }}
        >
        <ScreenAccess>
        <BranchProvider branches={branches} role={role ?? null} memberLocationId={memberLocationId} workBranchName={workBranchName}>
        <LabelsProvider labels={localLabels}>
        {impersonation ? null : <NamePrompt />}
        {impersonation ? null : (
          <KeepTillCopy login={{ labels, workBranchName, branchCount: role === 'owner' ? branchCount : 1, whatsappDemo, products, returnWindowDays, returnBranch }} />
        )}
        <MobileNavProvider>
          <div className={impersonation ? 'shell shell-impersonating' : 'shell'}>
            <Sidebar tenantName={tenantName} labels={localLabels} role={role} reportTabs={reportTabs} whatsappLive={whatsappLive} whatsappDemo={whatsappDemo} products={products} lang={lang} locationName={locationName} branchCount={role === 'owner' ? branchCount : 1} phone={memberPhone} name={memberName} avatar={memberAvatar} />
            <div className="content">
              {/*
                * Jira GRW-300 — its own grid item, not a bare `BillingBanner`
                * sibling. `.content`'s grid places each direct/
                * `display:contents`-unwrapped child into its own row by DOM
                * order; a banner as its own top-level item pushed the page's
                * own header (`.topbar`/`.hm-head`, next in DOM order) out of
                * row 2 and into an implicit row after `.bottom-nav` —
                * invisible, scrolled past the fold. Kept as a wrapper (not
                * just pinning `BillingBanner` itself) because a second
                * account-status banner is exactly the kind of thing that
                * gets added here again later — Jira GRW-301 just removed the
                * one that used to make this two.
                */}
              <div className="content-banners">
                {/* Jira GRW-556 (follow-up) — Home only: it repeated, a third of a phone screen, above every other screen. */}
                <HomeOnly>
                  <BillingBanner billing={billing} canPayOnline={canPayOnline} canOpenBilling={canOpenBilling} lang={lang} />
                  {paymentReceived && !billing ? <PaymentReceived payment={paymentReceived} lang={lang} /> : null}
                </HomeOnly>
                {/*
                  * Owner, 2026-10-26 — the `attention` banner is Home's, the `setup` one is everywhere's.
                  *
                  * A business that has not opened yet IS its checklist: the bottom bar is the setup, so the list
                  * belongs above whatever screen the owner is on. A live one is trading, and a banner that follows
                  * them onto the very screen they went to fix is the repetition GRW-556 took off Home's siblings.
                  */}
                {setup?.mode === 'attention' ? (
                  <HomeOnly>
                    <SetupBanner setup={setup} lang={lang} />
                  </HomeOnly>
                ) : (
                  <SetupBanner setup={setup} lang={lang} />
                )}
                <ToBuyNote />
                {live ? (
                  <HomeOnly>
                    <NeedsCheckingLine />
                  </HomeOnly>
                ) : null}
                {/* Jira GRW-797 (BR-3) — a support session only looks: the server would refuse each bill, and the till would show them as refused. */}
                {impersonation ? null : <KeptBills />}
              </div>
              {/*
                * Jira GRW-192 — one `<main>`, in the shell, for every screen.
                *
                * The ticket said `/search` was the odd one out. It was not: only
                * Home had a `<main>` at all, so twelve screens offered no "skip to
                * main content" target and nothing scoped to the landmark could
                * find the page. Putting it here fixes all of them at once and
                * cannot be forgotten by the next route — which is the same
                * argument GRW-203 made about the account button being an
                * opt-in prop.
                *
                * It sits INSIDE `.content` rather than replacing it because the
                * banner above and the mobile nav below are not main content. It
                * passes the grid sizing through (see `.content-main`) so the
                * middle row still behaves exactly as it did when `{children}`
                * was the grid item directly.
                */}
              <main className="content-main">{children}</main>
              <MobileChrome labels={localLabels} timezone={timezone} role={role} reportTabs={reportTabs} lang={lang} />
            </div>
          </div>
        </MobileNavProvider>
        </LabelsProvider>
        </BranchProvider>
        </ScreenAccess>
        </SessionProvider>
        </NextIntlClientProvider>
        <InstallBanner app="salon" />
        <NewIconNote app="salon" />
      </body>
    </html>
  );
}
