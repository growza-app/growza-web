import { getTranslations } from 'next-intl/server';
import { PageHeader } from '../../components/PageHeader';
import { screenTitle } from '../../lib/page-title';
import { guardScreen } from '../../lib/screen-guard';
import { LabelsClient } from './LabelsClient';

export const dynamic = 'force-dynamic';
export const metadata = screenTitle('Print labels');

/** Owner, 2026-11-29 — a sports shop's ask (barcodes for the products it uploads). The Stock page's, like every write to the shelf. */
export default async function Page() {
  await guardScreen('/stock/labels');
  const t = await getTranslations('products.labels');
  return (
    <>
      <PageHeader title={t('title')} subtitle={t('subtitle')} subtitleAsInfo />
      <div className="page-body srp-page">
        <LabelsClient />
      </div>
    </>
  );
}
