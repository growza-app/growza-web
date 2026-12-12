import { redirect } from 'next/navigation';
import { screenTitle } from '../../lib/page-title';
import { guardScreen } from '../../lib/screen-guard';

export const dynamic = 'force-dynamic';
export const metadata = screenTitle('Expenses');

/**
 * Jira GRW-789 — Expenses is a tab of Reports in every kind of business (salon, restaurant, shop). This address is the
 * one the route table guards and a link can carry; it opens that tab.
 */
export default async function Page() {
  await guardScreen('/reports/expenses');
  redirect('/reports?view=expenses');
}
