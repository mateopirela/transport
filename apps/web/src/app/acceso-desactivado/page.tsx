import { clientTeamCopy } from '@transport/shared';
import type { Metadata } from 'next';

import { AppShell } from '@/components/app-shell';
import { PageHeader } from '@/components/ui/page-header';
import { paths } from '@/lib/routing';
import { requireAccess } from '@/lib/session';

const c = clientTeamCopy.disabled;

export const metadata: Metadata = { title: c.title };

/** An employee whose client company deactivated their account (N8): nothing else opens. */
export default async function DisabledAccessPage() {
  const viewer = await requireAccess(paths.disabledAccess);
  return (
    <AppShell viewer={viewer}>
      <PageHeader title={c.title} description={c.description} />
    </AppShell>
  );
}
