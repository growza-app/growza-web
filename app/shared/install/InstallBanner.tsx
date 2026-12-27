'use client';

import './install-banner.css';
import { APP_ICONS } from '../../icons.generated';
import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { installBannerCopy } from './install-copy';
import {
  formInUse,
  installModeFor,
  mayOfferOn,
  parseDismissedAt,
  platformOf,
  readFormState,
  SHOW_DELAY_MS,
  SOMETHING_OPEN_SELECTOR,
  storageKeys,
  type InstallApp,
  type InstallMode,
} from './install-logic';

/**
 * Jira GRW-265 · GRW-270 — "Install app", offered by the app itself.
 *
 * Chrome's own install offer is up to Chrome and may never appear; iPhone
 * Safari has none. So every sign-in and dashboard page renders this card, laid
 * out like the browser's install dialog: 2.5 s after the page has loaded it
 * shows the app, Cancel, and Install where the browser can install — or short
 * steps where it cannot. Never inside the installed app; Cancel snoozes a week.
 *
 * Jira GRW-679 (UX-03) — rendered on every page, SHOWN only where nothing is in
 * progress: on the dashboard that is Home, with no sheet open (`mayOfferOn`).
 */

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

declare global {
  interface Window {
    __growzaInstall?: { prompt: BeforeInstallPromptEvent | null; installed: boolean };
  }
}

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null; // storage blocked (private mode): behave as a first visit
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* storage blocked: the banner simply cannot remember */
  }
}

function runningInstalled(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/**
 * How far above the viewport bottom the salon dashboard's bottom nav and +
 * button reach. Descendants count, not only the bar: the raised "New booking"
 * circle sits inside `.bottom-nav` but rises above its box.
 */
export function chromeOffset(): number {
  let top = window.innerHeight;
  for (const element of document.querySelectorAll('.bottom-nav, .bottom-nav *, .fab')) {
    const rect = element.getBoundingClientRect();
    if (rect.height > 0 && rect.width > 0 && rect.bottom > 0) top = Math.min(top, rect.top);
  }
  return Math.max(0, Math.round(window.innerHeight - top));
}

export function InstallBanner({ app }: { app: InstallApp }) {
  const [mode, setMode] = useState<InstallMode | null>(null);
  const [offset, setOffset] = useState(0);
  const [host, setHost] = useState('');
  const due = useRef(false);
  const pathname = usePathname() ?? '/';

  useEffect(() => {
    const keys = storageKeys(app);
    setHost(window.location.host);
    // Jira GRW-679 (UX-03) — a new page starts again: whatever was showing belonged to the page that was left.
    due.current = false;
    setMode(null);

    if (runningInstalled()) {
      // Remembered on this device, so the same browser later knows it is
      // installed even outside the app (Android shares storage with Chrome).
      write(keys.installed, '1');
      return;
    }
    // Only where nothing is in progress (see `mayOfferOn`). Checked after the "installed" note above, so a device
    // that opens the installed app on any page is still remembered as installed.
    if (!mayOfferOn(app, pathname)) return;

    const decide = () =>
      installModeFor({
        userAgent: navigator.userAgent,
        maxTouchPoints: navigator.maxTouchPoints ?? 0,
        standalone: false,
        hasPrompt: Boolean(window.__growzaInstall?.prompt),
        installed: read(keys.installed) === '1' || Boolean(window.__growzaInstall?.installed),
        dismissedAt: parseDismissedAt(read(keys.dismissedAt)),
        now: Date.now(),
      });

    let timer: ReturnType<typeof setTimeout> | undefined;
    const start = () => {
      timer = setTimeout(() => {
        // Not on top of a sheet or a dialog that opened in those 2.5 s — and not forgotten either (review
        // 2026-11-05). This used to return and leave nothing pending, so an owner who opened the + menu in
        // that window was never offered the app for as long as they stayed on the page. Look again in
        // another 2.5 s, until whatever is open has closed; the effect's cleanup clears whichever is pending.
        if (document.querySelector(SOMETHING_OPEN_SELECTOR)) {
          start();
          return;
        }
        // 2026-12-27 — nor over a form being filled in: on the iPhone it took the keyboard from the phone number
        // and covered Sign in. Wait until no field has focus or holds anything (see `formInUse`). iPhone only
        // (review 2026-12-27): Android and desktop keep the offer exactly as it was.
        if (platformOf(navigator.userAgent, navigator.maxTouchPoints ?? 0) === 'ios' && formInUse(readFormState(document))) {
          start();
          return;
        }
        due.current = true;
        setMode(decide());
      }, SHOW_DELAY_MS);
    };
    // Mounted after hydration, usually after `load` — waiting for an event
    // that already fired would never show the banner at all.
    if (document.readyState === 'complete') start();
    else window.addEventListener('load', start, { once: true });

    // A prompt that arrives after the banner is up turns the steps into an Install button.
    const onPrompt = () => {
      if (due.current) setMode(decide());
    };
    const onInstalled = () => {
      write(keys.installed, '1');
      setMode(null);
    };
    window.addEventListener('growza:installprompt', onPrompt);
    window.addEventListener('growza:appinstalled', onInstalled);

    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('load', start);
      window.removeEventListener('growza:installprompt', onPrompt);
      window.removeEventListener('growza:appinstalled', onInstalled);
    };
  }, [app, pathname]);

  useEffect(() => {
    if (!mode) return;
    const measure = () => setOffset(chromeOffset());
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [mode]);

  if (!mode) return null;

  // The page's own language (both layouts set <html lang>), so the banner needs no provider — admin has none.
  const copy = installBannerCopy(app, mode, document.documentElement.lang === 'hi' ? 'hi' : 'en');

  const cancel = () => {
    write(storageKeys(app).dismissedAt, String(Date.now()));
    setMode(null);
  };

  const install = async () => {
    const prompt = window.__growzaInstall?.prompt;
    if (!prompt) return;
    await prompt.prompt();
    const { outcome } = await prompt.userChoice;
    // A prompt can only be used once, whatever the answer.
    if (window.__growzaInstall) window.__growzaInstall.prompt = null;
    if (outcome === 'accepted') {
      write(storageKeys(app).installed, '1');
      setMode(null);
    } else {
      cancel();
    }
  };

  return (
    <section
      className="install-banner"
      role="dialog"
      aria-modal="false"
      aria-labelledby={`install-banner-title-${app}`}
      style={offset > 0 ? { bottom: `${offset + 12}px` } : undefined}
      data-mode={mode}
    >
      <p id={`install-banner-title-${app}`} className="install-banner-title">
        {copy.title}
      </p>
      <div className="install-banner-app">
        <img className="install-banner-icon" src={APP_ICONS.icon192} alt="" width={48} height={48} />
        <div className="install-banner-app-text">
          <p className="install-banner-name">{copy.appName}</p>
          <p className="install-banner-host">{host}</p>
        </div>
      </div>
      {copy.steps.length > 0 ? (
        <ol className="install-banner-steps">
          {copy.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      ) : null}
      <div className="install-banner-actions">
        <button type="button" className="install-banner-cancel" onClick={cancel}>
          {copy.cancel}
        </button>
        {copy.install ? (
          <button type="button" className="install-banner-install" onClick={install}>
            {copy.install}
          </button>
        ) : null}
      </div>
    </section>
  );
}
