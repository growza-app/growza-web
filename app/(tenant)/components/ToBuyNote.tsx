'use client';

import dynamic from 'next/dynamic';
import { useMayOpen } from './SessionProvider';

/** Fetched only when it is drawn, so a business with no To buy never loads it. Not fetched (no network): nothing is said here, and To buy still says it. */
const ToBuyNotice = dynamic(() => import('../stock/order/ToBuyNotice').then((m) => m.ToBuyNotice).catch(() => () => null), { ssr: false });

/** A To buy number that may not be saved, said on whatever page is in view: only to a person who may open To buy. */
export function ToBuyNote() {
  return useMayOpen()('/stock/order') ? <ToBuyNotice /> : null;
}
