'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useBackCloses } from '../lib/back-closes';
import { leavingLink } from '../lib/leaving-link';
import { ConfirmDialog } from './ConfirmDialog';

/**
 * QA, 29 Dec 2026 — counts typed on Set up sizes were gone after Back, a bottom tab or a menu link, with no question. While `when` (the
 * page has something to save), leaving asks first, in the product sheet's own words.
 *
 * Back is caught as an open sheet catches it (`useBackCloses`): one history entry at this address, which Back takes off. A link is stopped
 * before the router sees it and, on Discard, clicked again, so whatever else that link does still happens.
 */
export function LeaveAsk({ when }: { when: boolean }) {
  const t = useTranslations('products.form');
  const router = useRouter();
  const [asked, setAsked] = useState<'back' | HTMLAnchorElement | null>(null);
  const [left, setLeft] = useState(false);
  const passing = useRef(false);
  /** Discard was chosen: the browser does not ask a second time. */
  const going = useRef(false);
  /** The pages behind this one, counted before an entry is added: with none, Back goes Home as the header's arrow does. */
  const [pages] = useState(() => (typeof window === 'undefined' ? 0 : window.history.length));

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
  const { leave } = useBackCloses(() => setAsked('back'), when && asked !== 'back' && !left);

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
    if (to === 'back') {
      setLeft(true);
      if (pages > 1) router.back();
      else router.push('/');
      return;
    }
    if (!to) return;
    await leave();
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
