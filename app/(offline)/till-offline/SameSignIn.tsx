'use client';

import { useEffect } from 'react';
import { api, ApiError } from '../../(tenant)/lib/api';
import { watch } from '../../(tenant)/lib/offline-bills';
import { whenNoBill } from '../../(tenant)/lib/open-bill';
import { SIGN_IN_PATH } from '../../(tenant)/lib/session-policy';
import { signOutOwed } from '../../(tenant)/lib/sign-out-owed';
import { forgetCopy, sameSignIn, type TillLogin } from '../../(tenant)/lib/till-copy';

const ASK_MS = 60_000;
/**
 * BR-1, BR-3 — the server's first word after an outage: is this sign-in still good, with the same rights? If not, the copy goes at once, and
 * the page once no bill is open. The bills taken meanwhile are sent, and flagged, by the rules of their own.
 */
export function SameSignIn({ login }: { login: TillLogin }) {
  useEffect(() => {
    let known = false;
    /** Another tab signed out: what this page keeps is off for good, whoever signs in there. */
    let ended = false;
    watch((told) => {
      if (told !== 'signed_out') return;
      ended = true;
      known = false;
    });
    let off: () => void = () => undefined;
    const over = (to: string) => {
      known = true;
      // Ended: it is gone already, and one that is there now is the next person's.
      if (!ended) void forgetCopy();
      off = whenNoBill(() => window.location.replace(to));
    };
    const ask = async () => {
      // A sign-out the server has not heard of: its answer would still be of the session that is ending.
      if (known || navigator.onLine === false || signOutOwed()) return;
      try {
        const me = await api.meNow();
        if (signOutOwed()) return;
        if (!ended && sameSignIn(login, me)) known = true;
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
