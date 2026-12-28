import { logisticsCopy, type LogisticsTab } from '@transport/shared';
import { Clock } from 'lucide-react';

import { Empty } from '@/components/ui/empty';
import { PageHeader } from '@/components/ui/page-header';

/**
 * A tab of Logística whose block is not built yet (L2): a heading and one
 * line, shown only to the principal. It has no action and links nowhere.
 */
export function SoonTab({ tab }: { tab: LogisticsTab }) {
  const c = logisticsCopy;
  return (
    <>
      <PageHeader title={c.tabs[tab]} description={c.nav.soonOnlyYou} />
      <Empty
        icon={Clock}
        title={c.nav.soonTitle(c.tabs[tab])}
        description={c.nav.soonDescription}
      />
    </>
  );
}
