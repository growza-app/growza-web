import '../(tenant)/globals.css';
import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { BrowserGate } from '../(tenant)/components/BrowserGate';
import { PwaRegister } from '../(tenant)/components/PwaRegister';
import { ViewportHeight } from '../(tenant)/components/ViewportHeight';
import { devanagari, notoSans } from '../fonts';
import { APP_ICONS } from '../icons.generated';
import { NumberWheelGuard } from '../shared/NumberWheelGuard';

/**
 * Jira GRW-800 (FR-1) — the page the service worker keeps for a till with no internet, in a root layout of its own: the dashboard's asks
 * `/me` on every render, and this one must be the same for everybody. It reads no cookie and calls no API; the worker asks for it with no
 * cookie at all. What it shows comes from this device (`TillShell`).
 */
export const metadata: Metadata = {
  // i18n-ok: brand name
  title: 'Growza',
  manifest: '/manifest.json',
  icons: { icon: '/icon.png', apple: APP_ICONS.appleTouch },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    // i18n-ok: brand name
    title: 'Growza',
  },
  robots: { index: false },
  // The worker keeps this page only when it is the one of the version it was told of (`public/sw.js`).
  other: { 'till-shell': process.env.APP_VERSION ?? 'dev' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#0f3d2e',
};

/** Drawn for each request: its scripts carry the nonce of the policy it is sent with, and are kept together with it. */
export const dynamic = 'force-dynamic';

export default async function OfflineLayout({ children }: { children: ReactNode }) {
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    <html lang="en" className={`${notoSans.variable} ${devanagari.variable}`}>
      <body>
        <BrowserGate nonce={nonce} />
        <PwaRegister />
        <NumberWheelGuard />
        <ViewportHeight />
        {children}
      </body>
    </html>
  );
}
