import { getTranslations } from 'next-intl/server';
import { PageHeader } from '../../components/PageHeader';
import { screenTitle } from '../../lib/page-title';
import { guardScreen } from '../../lib/screen-guard';
import { PricesClient } from './PricesClient';

export const dynamic = 'force-dynamic';
export const metadata = screenTitle('Change prices');

/** Owner, 2026-11-29 — a sports shop's ask (prices changed by margin and demand). The Stock page's, like every write to the shelf. */
export default async function Page() {
  await guardScreen('/stock/prices');
  const t = await getTranslations('products.prices');
  return (
    <>
      <PageHeader title={t('title')} subtitle={t('subtitle')} subtitleAsInfo />
      <div className="page-body srp-page">
        <PricesClient />
      </div>
    </>
  );
}
