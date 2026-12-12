import { getTranslations } from 'next-intl/server';
import { PageHeader } from '../../../components/PageHeader';
import { screenTitle } from '../../../lib/page-title';
import { guardScreen } from '../../../lib/screen-guard';
import { OrderView } from '../OrderView';

export const dynamic = 'force-dynamic';
export const metadata = screenTitle('Order');

/** Jira GRW-778 — one order's own page: edit it, send it on WhatsApp, copy it, print it, or cancel it. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  await guardScreen('/stock/orders');
  const { id } = await params;
  const t = await getTranslations('buying.orders');
  return (
    <>
      <PageHeader title={t('title')} />
      <div className="page-body srp-page">
        <OrderView id={id} />
      </div>
    </>
  );
}
