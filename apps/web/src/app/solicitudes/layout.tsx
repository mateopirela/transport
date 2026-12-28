import { pipelineCopy } from '@transport/shared';
import { ArrowLeft, MessageSquarePlus, Sparkles } from 'lucide-react';

import { AppShell, type ShellNavGroup } from '@/components/app-shell';
import { homeFor } from '@/lib/routing';
import { requireAccess } from '@/lib/session';

/** Change requests (P2): every signed-in account, whatever its role. */
export default async function SolicitudesLayout({ children }: { children: React.ReactNode }) {
  const viewer = await requireAccess('/solicitudes');

  const groups: ShellNavGroup[] = [
    {
      items: [
        {
          href: '/solicitudes',
          label: pipelineCopy.nav,
          icon: <MessageSquarePlus aria-hidden />,
        },
        {
          href: '/solicitudes/novedades',
          label: pipelineCopy.changelog.nav,
          icon: <Sparkles aria-hidden />,
        },
        { href: homeFor(viewer), label: pipelineCopy.backHome, icon: <ArrowLeft aria-hidden /> },
      ],
    },
  ];
  return (
    <AppShell area={pipelineCopy.area} groups={groups} viewer={viewer}>
      {children}
    </AppShell>
  );
}
