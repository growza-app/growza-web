import { getTranslations } from 'next-intl/server';
import { PageHeader } from '../../components/PageHeader';
import { screenTitle } from '../../lib/page-title';
import { guardScreen } from '../../lib/screen-guard';
import { ShopSuppliers } from './ShopSuppliers';

export const dynamic = 'force-dynamic';
export const metadata = screenTitle('Suppliers');

/**
 * Jira GRW-775 (epic GRW-773, Buying) — a shop's suppliers, under Stock. Owner and manager (and a role with Change on Stock): the
 * address is offered only where the business buys for a shelf it counts (`areas.buying`). The buying screens after this one live
 * beside it, under `/stock/…`.
 */
export default async function Page() {
  await guardScreen('/stock/suppliers');
  const t = await getTranslations('buying.suppliers');
  return (
    <>
      <PageHeader title={t('title')} subtitle={t('subtitle')} subtitleAsInfo />
      <div className="page-body srp-page">
        <ShopSuppliers />
      </div>
    </>
  );
}
