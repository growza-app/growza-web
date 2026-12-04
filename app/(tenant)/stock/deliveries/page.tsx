import { getTranslations } from 'next-intl/server';
import { PageHeader } from '../../components/PageHeader';
import { screenTitle } from '../../lib/page-title';
import { guardScreen } from '../../lib/screen-guard';
import { ShopDeliveries } from './ShopDeliveries';

export const dynamic = 'force-dynamic';
export const metadata = screenTitle('Deliveries');

/**
 * Jira GRW-776 (epic GRW-773, Buying) — a shop's deliveries, under Stock: what came in, from whom, on which bill. The owner and a
 * manager (and a role with Change on Stock), where the business buys for a shelf it counts (`areas.buying`). `?new=1` opens
 * "Stock came in" straight away (the shelf's menu).
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ new?: string }> }) {
  await guardScreen('/stock/deliveries');
  const params = await searchParams;
  const t = await getTranslations('buying.deliveries');
  return (
    <>
      <PageHeader title={t('title')} subtitle={t('subtitle')} subtitleAsInfo />
      <div className="page-body srp-page">
        <ShopDeliveries startNew={params.new === '1'} />
      </div>
    </>
  );
}
