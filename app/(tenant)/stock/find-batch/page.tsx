import { getTranslations } from 'next-intl/server';
import { PageHeader } from '../../components/PageHeader';
import { screenTitle } from '../../lib/page-title';
import { guardScreen } from '../../lib/screen-guard';
import { FindBatch } from './FindBatch';

export const dynamic = 'force-dynamic';
export const metadata = screenTitle('Find a batch');

/**
 * Jira GRW-788 (epic GRW-774, Expiry dates and batches) — Find a batch: where a batch number is on the shelf, where it came from,
 * and every bill and customer that got it; Hold keeps it off the till. The owner and a manager, where the business counts a shelf of
 * products (`areas.buying`); the API refuses anyone else (AC-02).
 */
export default async function Page() {
  await guardScreen('/stock/find-batch');
  const t = await getTranslations('buying.findBatch');
  return (
    <>
      <PageHeader title={t('title')} subtitle={t('subtitle')} subtitleAsInfo />
      <div className="page-body srp-page">
        <FindBatch />
      </div>
    </>
  );
}
