import { logisticsCopy } from '@transport/shared';
import type { Metadata } from 'next';

import { SoonTab } from '@/components/logistics/soon-tab';
import { requireSoonTab } from '@/lib/logistics/access';
import { paths } from '@/lib/routing';

export const metadata: Metadata = { title: logisticsCopy.tabs.finance };

/** The "finance" tab of Logística (L2): its block is not built yet; only the principal sees it. */
export default async function LogisticsSoonFinancePage() {
  await requireSoonTab(paths.logisticsFinance, 'finance');
  return <SoonTab tab="finance" />;
}
