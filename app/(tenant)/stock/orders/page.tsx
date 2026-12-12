import { getTranslations } from 'next-intl/server';
import { PageHeader } from '../../components/PageHeader';
import { screenTitle } from '../../lib/page-title';
import { guardScreen } from '../../lib/screen-guard';
import { ShopOrders } from './ShopOrders';

export const dynamic = 'force-dynamic';
export const metadata = screenTitle('Orders');

/**
 * Jira GRW-778 (epic GRW-773, Buying) — a shop's orders to its suppliers, under Stock: what it asked for, from whom, and whether
 * it was sent. Made from To buy ("Make orders"); the owner and a manager (and a role with Change on Stock), where the business buys
 * for a shelf it counts (`areas.buying`). `?made=N` says how many orders To buy just made.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ made?: string }> }) {
  await guardScreen('/stock/orders');
  const params = await searchParams;
  const t = await getTranslations('buying.orders');
  const made = Number(params.made);
  return (
    <>
      <PageHeader title={t('title')} subtitle={t('subtitle')} subtitleAsInfo />
      <div className="page-body srp-page">
        <ShopOrders made={Number.isInteger(made) && made > 0 ? made : 0} />
      </div>
    </>
  );
}
