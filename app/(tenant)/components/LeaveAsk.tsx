'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { backCloser, onSheetEntry, pageBehind } from '../lib/back-closes';
import { leavingLink } from '../lib/leaving-link';
import { ConfirmDialog } from './ConfirmDialog';

/** Once for each load of the page: is this the entry it had added before a reload? */
let looked = false;

/**
 * QA, 29 Dec 2026 — counts typed on Set up sizes were gone after Back, a bottom tab or a menu link, with no question. While `when` (the
 * page has something to save), leaving asks first, in the product sheet's own words.
 *
 * Back is caught as an open sheet catches it (`backCloser`): one history entry at this address. It stays while the question is open, so
 * Back then is Keep editing (review, 29 Dec 2026: a second Back left, and the counts were gone). A link is stopped
 * before the router sees it and, on Discard, clicked again, so whatever else that link does still happens.
 */
export function LeaveAsk({ when }: { when: boolean }) {
  const t = useTranslations('products.form');
  const router = useRouter();
  const [asked, setAsked] = useState<'back' | HTMLAnchorElement | null>(null);
  const passing = useRef(false);
  /** Discard was chosen: the browser does not ask a second time. */
  const going = useRef(false);
  /** The pages up to this one, counted before an entry is added, for a browser that cannot say what is behind: with none, Discard goes Home. */
  const pages = useRef(0);
  const guard = useRef<ReturnType<typeof backCloser> | null>(null);

  useEffect(() => {
    const stale = !looked && onSheetEntry(window.history);
    looked = true;
    pages.current = window.history.length - (stale ? 1 : 0);
    // Reloaded with typed changes: they are gone, and a Back that only took this entry off would do nothing.
    if (stale) window.history.back();
  }, []);

  // The added entry comes off after a save: the page must not jump to where it was when the first number was typed.
  useEffect(() => {
    if (!when) return;
    window.history.scrollRestoration = 'manual';
    return () => {
      setTimeout(() => {
        window.history.scrollRestoration = 'auto';
      }, 500);
    };
  }, [when]);
  useEffect(() => {
    if (!when) return;
    const back = () => setAsked((open) => (open ? null : 'back'));
    const held = backCloser(window.history, window, () => void back(), true);
    guard.current = held;
    return () => {
      held.dispose();
      // Saved meanwhile: the question is answered, and must not come back with the next digit.
      setAsked(null);
    };
  }, [when]);

  useEffect(() => {
    if (!when) return;
    const onClick = (e: MouseEvent) => {
      const link = passing.current ? null : leavingLink(e, window.location.href);
      if (!link) return;
      e.preventDefault();
      e.stopPropagation();
      setAsked(link);
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [when]);

  // Closing or reloading the tab: only the browser may ask, in its own words.
  useEffect(() => {
    if (!when) return;
    const onUnload = (e: BeforeUnloadEvent) => {
      if (going.current) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [when]);

  const go = async () => {
    const to = asked;
    going.current = true;
    setAsked(null);
    if (!to) return;
    await guard.current?.leave();
    if (to === 'back') {
      if (pageBehind(pages.current)) router.back();
      else router.push('/');
      return;
    }
    // The menu the link was in may have closed meanwhile.
    if (!to.isConnected) return router.push(to.href);
    passing.current = true;
    to.click();
    passing.current = false;
  };

  if (!when || asked === null) return null;
  return (
    <ConfirmDialog
      title={t('discardChangesTitle')}
      body={t('discardChangesBody')}
      confirmLabel={t('discardConfirm')}
      cancelLabel={t('discardKeep')}
      tone="danger"
      onConfirm={() => void go()}
      onCancel={() => setAsked(null)}
    />
  );
}
