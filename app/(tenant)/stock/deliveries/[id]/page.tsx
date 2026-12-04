import { getTranslations } from 'next-intl/server';
import { PageHeader } from '../../../components/PageHeader';
import { screenTitle } from '../../../lib/page-title';
import { guardScreen } from '../../../lib/screen-guard';
import { DeliveryView } from '../DeliveryView';

export const dynamic = 'force-dynamic';
export const metadata = screenTitle('Delivery');

/** Jira GRW-776 — one delivery's own page. `?photo=failed`: it was just saved and its photo did not go up ("Photo not added — try again"). */
export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ photo?: string }> }) {
  await guardScreen('/stock/deliveries');
  const { id } = await params;
  const query = await searchParams;
  const t = await getTranslations('buying.deliveries');
  return (
    <>
      <PageHeader title={t('title')} />
      <div className="page-body srp-page">
        <DeliveryView id={id} photoFailed={query.photo === 'failed'} />
      </div>
    </>
  );
}
