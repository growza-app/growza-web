import { getTranslations } from 'next-intl/server';
import { PageHeader } from '../../components/PageHeader';
import { screenTitle } from '../../lib/page-title';
import { guardScreen } from '../../lib/screen-guard';
import { ToPay } from './ToPay';

export const dynamic = 'force-dynamic';
export const metadata = screenTitle('What I owe');

/**
 * Jira GRW-780 (epic GRW-773, Buying) — What I owe: the suppliers this branch still has to pay, most first, overdue in red. The
 * owner and a manager, where the business buys for a shelf it counts (`areas.buying`); each row opens the supplier's page.
 */
export default async function Page() {
  await guardScreen('/stock/to-pay');
  const t = await getTranslations('buying.pay');
  return (
    <>
      <PageHeader title={t('title')} subtitle={t('subtitle')} subtitleAsInfo />
      <div className="page-body srp-page">
        <ToPay />
      </div>
    </>
  );
}
