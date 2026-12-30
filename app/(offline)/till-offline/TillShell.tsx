'use client';

import { NextIntlClientProvider, useTranslations } from 'next-intl';
import { AppRouterContext, type AppRouterInstance } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { CLIENT_MESSAGES } from '../../../i18n/client-messages';
import { pickNamespaces, withFallback, type Messages } from '../../../i18n/messages';
import { inVerticalWords } from '../../../i18n/vertical-words';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';
import { BranchProvider } from '../../(tenant)/components/BranchProvider';
import { GrowzaMark } from '../../(tenant)/components/GrowzaMark';
import { KeepTillCopy } from '../../(tenant)/components/KeepTillCopy';
import { KeptBills } from '../../(tenant)/components/KeptBills';
import { LabelsProvider } from '../../(tenant)/components/LabelsProvider';
import { MobileChrome } from '../../(tenant)/components/MobileChrome';
import { MobileNavProvider } from '../../(tenant)/components/MobileNavProvider';
import { ScreenAccess, SessionProvider } from '../../(tenant)/components/SessionProvider';
import { SessionRefresh } from '../../(tenant)/components/SessionRefresh';
import { Sidebar } from '../../(tenant)/components/Sidebar';
import { api, ApiError } from '../../(tenant)/lib/api';
import { areasOf, servesTablesOnly } from '../../(tenant)/lib/areas';
import { homeCopy } from '../../(tenant)/lib/home-copy';
import { toLang, type Lang } from '../../(tenant)/lib/lang';
import type { MemberRole } from '../../(tenant)/lib/nav-policy';
import { leaveTill } from '../../(tenant)/lib/no-internet';
import { whenNoBill } from '../../(tenant)/lib/open-bill';
import { SIGN_IN_PATH } from '../../(tenant)/lib/session-policy';
import { forgetCopy, sameSignIn, type TillLogin } from '../../(tenant)/lib/till-copy';
import { nounsIn } from '../../(tenant)/lib/vertical-nouns';
import { PosClient } from '../../(tenant)/pos/PosClient';
import { mayTakeReturns, posModeOf } from '../../(tenant)/pos/pos-helpers';
import { SellProductClient } from '../../(tenant)/products/sell/SellProductClient';
import { whatToShow, type Shown } from './shell-state';

/**
 * Jira GRW-800 (FR-1) — the till with no internet. The server's part of this page is the mark alone; who is signed in here, and what they
 * sell, is read from this device once the page runs, and drawn with the till's own screens. When the internet returns the till is the
 * normal one where it stands (FR-9): it is loaded anew only at the next page.
 */
export function TillShell() {
  const [shown, setShown] = useState<Shown | null>(null);
  useEffect(() => {
    void whatToShow(window.location.pathname).then(setShown);
  }, []);
  if (!shown) {
    return (
      <main className="account-status" aria-busy="true">
        <div className="account-status-card">
          <GrowzaMark size={44} />
        </div>
      </main>
    );
  }
  return <Drawn shown={shown} />;
}

const cookieLang = (): Lang => toLang(/(?:^|; )growza_lang=(\w+)/.exec(document.cookie)?.[1]);

function Drawn({ shown }: { shown: Shown }) {
  const login = shown.is === 'signIn' ? null : shown.login;
  const lang = login?.session.lang ?? cookieLang();
  const messages = useMemo(() => {
    // As `i18n/request.ts` makes them on the server.
    const all = withFallback(inVerticalWords(en as Messages, login?.labels), lang === 'hi' ? (hi as Messages) : {});
    return { all, client: pickNamespaces(all, CLIENT_MESSAGES) };
  }, [login, lang]);
  const nouns = useMemo(() => nounsIn(login?.labels ?? {}, messages.all.verticalNouns as Record<string, string> | undefined), [login, messages]);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  return (
    <NextIntlClientProvider locale={lang} messages={messages.client}>
      {shown.is === 'signIn' ? (
        <Notice shown={shown} />
      ) : (
        <SignedIn login={shown.login} labels={nouns}>
          {shown.is === 'till' ? <Till login={shown.login} labels={nouns} path={shown.till} lang={lang} /> : <Notice shown={shown} />}
        </SignedIn>
      )}
    </NextIntlClientProvider>
  );
}

/** The providers of the dashboard's own layout, from what this device keeps. */
function SignedIn({ login, labels, children }: { login: TillLogin; labels: Record<string, string>; children: ReactNode }) {
  const { session, workBranchName } = login;
  const branches = session.branches ?? [];
  return (
    <SessionProvider session={session}>
      <ScreenAccess>
        <BranchProvider branches={branches} role={session.role} memberLocationId={session.heldTo ?? null} workBranchName={workBranchName}>
          <LabelsProvider labels={labels}>
            <SameSignIn login={login} />
            {children}
          </LabelsProvider>
        </BranchProvider>
      </ScreenAccess>
    </SessionProvider>
  );
}

const ASK_MS = 60_000;
/**
 * BR-1, BR-3 — the server's first word after an outage: is this sign-in still good, with the same rights? If not, the copy goes at once, and
 * the page once no bill is open. The bills taken meanwhile are sent, and flagged, by the rules of their own.
 */
function SameSignIn({ login }: { login: TillLogin }) {
  useEffect(() => {
    let known = false;
    let off: () => void = () => undefined;
    const over = (to: string) => {
      known = true;
      void forgetCopy();
      off = whenNoBill(() => window.location.replace(to));
    };
    const ask = async () => {
      if (known || navigator.onLine === false) return;
      try {
        const me = await api.meNow();
        if (sameSignIn(login, me)) known = true;
        else over(window.location.href);
      } catch (e) {
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) over(e.status === 401 ? SIGN_IN_PATH : window.location.href);
      }
    };
    const again = () => {
      known = false;
      void ask();
    };
    void ask();
    const timer = setInterval(() => void ask(), ASK_MS);
    window.addEventListener('online', again);
    return () => {
      off();
      clearInterval(timer);
      window.removeEventListener('online', again);
    };
  }, [login]);
  return null;
}

/**
 * Another page is another root layout, so the browser loads it anew: said here, for a redraw by the router would do the same to the till
 * and its bill. Without internet the till asks first (FR-6).
 */
function useTillRouter(): AppRouterInstance {
  const router = useContext(AppRouterContext);
  return useMemo(() => {
    const go = (href: string) => leaveTill(() => window.location.assign(href));
    return { ...router!, refresh: () => undefined, prefetch: () => undefined, push: go, replace: go };
  }, [router]);
}

function Till({ login, labels, path, lang }: { login: TillLogin; labels: Record<string, string>; path: string; lang: Lang }) {
  const router = useTillRouter();
  const { session } = login;
  const role = (session.role ?? null) as MemberRole | null;
  const areas = session.areas ?? areasOf(null);
  const timezone = session.timezone ?? 'Asia/Kolkata';
  const [mode] = useState(() => new URLSearchParams(window.location.search).get('mode') ?? undefined);
  useEffect(() => {
    // Opened by the app's icon: the till has its own address, for the menu, and for a reload.
    if (window.location.pathname !== path) window.history.replaceState(null, '', path);
  }, [path]);
  const takeOrder = homeCopy(lang, login.labels).shop.takeOrder;
  const mayReturn = mayTakeReturns(role, session.reportTabs, areas.pages ?? false);
  return (
    <AppRouterContext.Provider value={router}>
      <SessionRefresh />
      <MobileNavProvider>
        <div className="shell">
          <Sidebar
            tenantName={session.businessName ?? 'Growza'}
            labels={labels}
            role={role}
            reportTabs={session.reportTabs}
            whatsappLive={session.whatsappLive ?? false}
            whatsappDemo={login.whatsappDemo}
            products={login.products}
            lang={lang}
            locationName={session.locationName ?? null}
            branchCount={login.branchCount}
            phone={session.phone}
            name={session.name ?? null}
            avatar={session.avatar ?? null}
          />
          <div className="content">
            <div className="content-banners">
              <KeptBills />
              <KeepTillCopy />
            </div>
            <main className="content-main">
              {path === '/pos' ? (
                <div className="page-body pos-page">
                  <PosClient
                    timezone={timezone}
                    todayISO={new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date())}
                    returnWindowDays={login.returnWindowDays}
                    canReturn={mayReturn && !servesTablesOnly(areas.pages)}
                    returnBranch={login.returnBranch}
                    heading={areas.shop ? takeOrder : undefined}
                    initialMode={posModeOf(mode, mayReturn)}
                    waiter={servesTablesOnly(areas.pages)}
                  />
                </div>
              ) : (
                <div className="page-body">
                  <SellProductClient timezone={timezone} {...(path === '/orders/new' ? { backTo: '/orders' as const, heading: takeOrder } : {})} />
                </div>
              )}
            </main>
            <MobileChrome labels={labels} timezone={timezone} role={role} reportTabs={session.reportTabs} lang={lang} />
          </div>
        </div>
      </MobileNavProvider>
    </AppRouterContext.Provider>
  );
}

/** Everything that is not the till: one sentence, one way on, and the bills that wait here (AC-6). */
function Notice({ shown }: { shown: Exclude<Shown, { is: 'till' }> }) {
  const t = useTranslations('payFlow.offline');
  useEffect(() => {
    // The internet is back: the page that was asked for.
    const back = () => window.location.reload();
    window.addEventListener('online', back);
    return () => window.removeEventListener('online', back);
  }, []);
  const said = {
    signIn: () => ({ title: t('signInFirst'), body: t('signInFirstBody') }),
    noCopy: () => ({ title: t('cannotOpen'), body: t('noCopy') }),
    over: () => ({ title: t('cannotOpen'), body: t('pricesOver', { n: shown.is === 'over' ? shown.days : 0 }) }),
    elsewhere: () => ({ title: t('pageTitle'), body: t('pageBody') }),
  }[shown.is]();
  return (
    <main className="account-status">
      <div className="account-status-card">
        <GrowzaMark size={44} />
        <h1>{said.title}</h1>
        <p role="alert">{said.body}</p>
        {shown.is === 'signIn' ? null : <KeptBills />}
        <div className="account-status-contacts">
          {shown.is === 'elsewhere' ? (
            <a className="account-status-contact" href={shown.till}>
              {t('openTill')}
            </a>
          ) : (
            <button type="button" className="account-status-contact" onClick={() => window.location.reload()}>
              {t('tryAgain')}
            </button>
          )}
        </div>
      </div>
    </main>
  );
}
