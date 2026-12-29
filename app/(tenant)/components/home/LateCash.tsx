'use client';

import { useLocale, useTranslations } from 'next-intl';
import { formatMoney } from '../../lib/format';

/** Jira GRW-799 (BR-2) — under how a past day was paid: what bills that came after closing added to its cash. Nothing when none did. */
export function LateCash({ minor }: { minor: number | undefined }) {
  return (minor ?? 0) > 0 ? <Said minor={minor!} /> : null;
}
function Said({ minor }: { minor: number }) {
  const t = useTranslations('moneyReports.payments');
  const locale = useLocale();
  return (
    <p className="hm-late">
      {t('mode.cash')} {t('lateCash', { value: formatMoney(minor, 'INR', locale) })}
    </p>
  );
}
