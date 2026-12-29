import { getTranslations } from 'next-intl/server';
import { PageHeader } from '../../components/PageHeader';
import { screenTitle } from '../../lib/page-title';
import { guardScreen } from '../../lib/screen-guard';
import { NeedsCheckingClient } from './NeedsCheckingClient';

export const dynamic = 'force-dynamic';
export const metadata = screenTitle('Needs checking');

/** Jira GRW-798 — bills taken with no internet that do not fit, for the owner and a manager: whoever may take a return, as the API has it. */
export default async function NeedsCheckingPage() {
  await guardScreen('/reports/needs-checking');
  const t = await getTranslations('needsChecking');
  return (
    <>
      <PageHeader title={t('title')} />
      <div className="page-body srp-page">
        <NeedsCheckingClient />
      </div>
    </>
  );
}
