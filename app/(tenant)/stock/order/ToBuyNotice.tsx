'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { MAX_PAGE_SIZE } from '@growza-app/shared';
import AppLink from '../../../shared/AppLink';
import { api } from '../../lib/api';
import { lostWords } from './order-line';
import { orderSaves } from './order-saves';
import { afterOpening, forgetUnsaved, keepUnsaved, keptUnder, lookAgain, UNSAVED_CHANGED, unsaved, type Unsaved } from './order-unsaved';
import { useSession } from '../../components/SessionProvider';

/**
 * Black-box QA, 2026-12-29 — a number typed in To buy whose save fails after To buy was left was told only when To buy was opened again,
 * and within ten minutes: most people never read it. It is said on the page they are on, once, with a link back (`order-unsaved.ts` keeps
 * the numbers, per person; sign-out clears them). To buy itself says its own, so nothing is said here while it is in view.
 * Loaded only for a person who may open To buy (`components/ToBuyNote`): a salon's pages carry no shop code.
 *
 * A number nobody has answered for is not said on trust: its row is read once, after the time a slow save is given (`lookAgain`).
 */
export function ToBuyNotice() {
  const t = useTranslations('products.reorder');
  const session = useSession();
  const business = keptUnder(session);
  const path = usePathname();
  const here = path === '/stock/order';
  const [said, setSaid] = useState<Unsaved[]>([]);
  // Each number is looked at once by a page, and once more when it has failed since.
  const looked = useRef(new Set<string>());

  useEffect(() => {
    if (!business) return;
    const pending = (id: string) => orderSaves.inFlight.has(id) || orderSaves.sent.has(id);
    const look = async () => {
      // To buy has said it, or it was typed again: not said here any more.
      const kept = unsaved(business);
      setSaid((cur) => (cur.every((one) => kept.some((k) => k.at === one.at)) ? cur : cur.filter((one) => kept.some((k) => k.at === one.at))));
      const mark = (one: Unsaved) => `${one.at}${one.id}${one.failed ?? ''}`;
      const ones = kept.filter((one) => !one.told && !pending(one.id) && !looked.current.has(mark(one)));
      if (here || orderSaves.screen || ones.length === 0) return;
      for (const one of ones) looked.current.add(mark(one));
      const { left, rows } = await lookAgain(business, ones, (ids) => api.reorder({ ids, page: 1, pageSize: MAX_PAGE_SIZE }));
      if (orderSaves.screen) {
        // To buy was opened meanwhile and says it; left before it could, they are looked at again.
        for (const one of ones) looked.current.delete(mark(one));
        return;
      }
      const { again, plain, failed, later } = afterOpening(left, rows, pending);
      const now = [...again, ...plain, ...failed];
      for (const one of left) {
        if (now.includes(one)) keepUnsaved(business, { ...one, told: true });
        else if (!later.includes(one) && !pending(one.id)) forgetUnsaved(business, one.id);
      }
      if (now.length > 0) setSaid((cur) => [...cur, ...now]);
    };
    // A moment later: the save that has just failed is still in the list of those on their way.
    const changed = () => void setTimeout(() => void look());
    changed();
    window.addEventListener(UNSAVED_CHANGED, changed);
    return () => window.removeEventListener(UNSAVED_CHANGED, changed);
  }, [business, path, here]);

  if (here || said.length === 0) return null;
  const branches = session?.branches ?? [];
  const lost = said.map((one) => ({ name: one.name, branch: branches.length > 1 ? branches.find((b) => b.id === one.branch)?.name : undefined, text: one.text }));
  return (
    <div className="srp-card to-buy-note">
      <p className="srp-error" role="alert">
        {lostWords(lost, t)}{' '}
        <AppLink className="ro-retry" href="/stock/order">
          {t('openToBuy')}
        </AppLink>
        <button
          type="button"
          className="ro-retry"
          onClick={() => {
            for (const one of said) forgetUnsaved(business, one.id, one.text);
            setSaid([]);
          }}
        >
          {t('lostOk')}
        </button>
      </p>
    </div>
  );
}
