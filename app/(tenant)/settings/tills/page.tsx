import { screenTitle } from '../../lib/page-title';
import { guardScreen } from '../../lib/screen-guard';
import { TillsClient } from './TillsClient';

export const dynamic = 'force-dynamic';
export const metadata = screenTitle('Tills');

/** Jira GRW-799 (FR-3) — each till, when it was last seen and what it still holds: the owner's, and a manager's for their branch. */
export default async function TillsPage() {
  await guardScreen('/settings/tills');
  return <TillsClient />;
}
