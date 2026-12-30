'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { backCloser, onSheetEntry, pageBehind, watchEntries } from '../lib/back-closes';
import { leavingLink } from '../lib/leaving-link';
import { leaveAnswered, setLeaveQuestion } from '../lib/no-internet';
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
 *
 * Jira GRW-800 (FR-6) — `till`: a till with no internet, whether or not something is on the bill, for the page it would leave to cannot be
 * shown. Its own words; a button of ours that goes elsewhere asks too (`leaveTill`); and closing or reloading the tab asks nothing, for the
 * till opens again with its bill.
 */
export function LeaveAsk({ when, till = false }: { when: boolean; till?: boolean }) {
  const t = useTranslations('products.form');
  const tTill = useTranslations('payFlow.offline');
  const router = useRouter();
  const [asked, setAsked] = useState<'back' | HTMLAnchorElement | { go: () => void } | null>(null);
  const passing = useRef(false);
  /** Discard was chosen, or it is a till: the browser does not ask a second time. */
  const going = useRef(till);
  const guard = useRef<ReturnType<typeof backCloser> | null>(null);

  useEffect(() => watchEntries(window.history, window), []);
  useEffect(() => {
    const stale = !looked && !till && onSheetEntry(window.history);
    looked = true;
    // Reloaded with typed changes: they are gone, and a Back that only took this entry off would do nothing.
    if (stale) window.history.back();
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
  // Each draw, so also the one a refresh of the page makes.
  useEffect(() => guard.current?.mark());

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

  useEffect(() => {
    if (!when || !till) return;
    return setLeaveQuestion((go) => setAsked({ go }));
  }, [when, till]);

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
    // Answered: a router that asks for every way out (`TillShell`) must not ask again, when the bill may be on Hold already.
    if (till) leaveAnswered();
    await guard.current?.leave();
    if (to === 'back') {
      if (pageBehind()) router.back();
      else router.push('/');
      return;
    }
    if ('go' in to) return to.go();
    // The menu the link was in may have closed meanwhile.
    if (!to.isConnected) return router.push(to.href);
    passing.current = true;
    to.click();
    passing.current = false;
  };

  if (!when || asked === null) return null;
  if (till) {
    // On the page itself: with the Queue or a table's payment open, the box this till stands in is hidden, and the question with it.
    return createPortal(
      <ConfirmDialog
        title={tTill('leaveTitle')}
        body={tTill('leaveBody')}
        confirmLabel={tTill('leaveGo')}
        cancelLabel={tTill('leaveStay')}
        onConfirm={() => void go()}
        onCancel={() => setAsked(null)}
      />,
      document.body,
    );
  }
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
