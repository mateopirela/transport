import { brokeredCopy } from '@transport/shared';
import { Package } from 'lucide-react';

import { AppShell, type ShellNavGroup } from '@/components/app-shell';
import { paths } from '@/lib/routing';
import { requireAccess } from '@/lib/session';

const c = brokeredCopy.logistics;

const GROUPS: readonly ShellNavGroup[] = [
  { items: [{ href: paths.logistics, label: c.nav, icon: <Package aria-hidden /> }] },
];

/** Logística (W2, D39-E1): only its own accounts, with the second factor (also checked by the proxy). */
export default async function LogisticsLayout({ children }: { children: React.ReactNode }) {
  const viewer = await requireAccess(paths.logistics);
  return (
    <AppShell area={c.area} groups={GROUPS} viewer={viewer}>
      {children}
    </AppShell>
  );
}
