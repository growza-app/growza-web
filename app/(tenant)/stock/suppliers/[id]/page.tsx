import { getTranslations } from 'next-intl/server';
import { PageHeader } from '../../../components/PageHeader';
import { screenTitle } from '../../../lib/page-title';
import { guardScreen } from '../../../lib/screen-guard';
import { SupplierAccountView } from './SupplierAccountView';

export const dynamic = 'force-dynamic';
export const metadata = screenTitle('Supplier');

/** Jira GRW-780 — one supplier's page: You owe, its bills (Paid · Part paid · Due), its payments, and Pay at the bottom. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // Jira GRW-773 fix pass (D9) — the account is bills and payments: asked by its own address, which needs the cost to open.
  await guardScreen(`/stock/suppliers/${encodeURIComponent(id)}`);
  const t = await getTranslations('buying.pay');
  return (
    <>
      <PageHeader title={t('title')} />
      <div className="page-body srp-page">
        <SupplierAccountView id={id} />
      </div>
    </>
  );
}
