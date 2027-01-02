'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { api } from '../lib/api';
import { useKeptSent } from '../lib/use-kept-sent';
import AppLink from '../../shared/AppLink';
import { useBranch } from './BranchProvider';
import { IconAlert } from './icons';
import { useMayOpen } from './SessionProvider';

const LIST = '/reports/needs-checking';

/** Jira GRW-798 (FR-6) — on every Home, above it: how many bills somebody has to look at (taken offline, or an online cancel after its slip). Nothing when there is none, or it cannot be read. */
export function NeedsCheckingLine() {
  return useMayOpen()(LIST) ? <Counted /> : null;
}

function Counted() {
  const { ready, multi, choice } = useBranch();
  const [count, setCount] = useState(0);
  const branch = multi ? choice : null;
  const read = useCallback(() => {
    if (ready) void api.needsChecking(branch).then((r) => setCount(r.count), () => setCount(0));
  }, [ready, branch]);
  useEffect(read, [read]);
  useKeptSent(read);
  return <Line count={count} />;
}

export function Line({ count }: { count: number }) {
  const t = useTranslations('needsChecking');
  if (count === 0) return null;
  return (
    <AppLink className="nc-home" href={LIST}>
      <span className="otb-icon" aria-hidden="true">
        <IconAlert />
      </span>
      <span className="nc-home-words">{t('home', { n: count })}</span>
      <span className="nc-home-go">{t('homeGo')}</span>
    </AppLink>
  );
}
