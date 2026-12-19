import { logisticsCopy } from '@transport/shared';
import type { Metadata } from 'next';

import { SoonTab } from '@/components/logistics/soon-tab';
import { requireSoonTab } from '@/lib/logistics/access';
import { paths } from '@/lib/routing';

export const metadata: Metadata = { title: logisticsCopy.tabs.directory };

/** The "directory" tab of Logística (L2): its block is not built yet; only the principal sees it. */
export default async function LogisticsSoonDirectoryPage() {
  await requireSoonTab(paths.logisticsDirectory, 'directory');
  return <SoonTab tab="directory" />;
}
