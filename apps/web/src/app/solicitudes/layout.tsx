import { pipelineCopy } from '@transport/shared';
import { ArrowLeft, MessageSquarePlus } from 'lucide-react';
import { notFound } from 'next/navigation';

import { AppShell, type ShellNavGroup } from '@/components/app-shell';
import { isPipelineClient } from '@/lib/pipeline/queries';
import { homeFor } from '@/lib/routing';
import { requireAccess } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';

/** Change requests (P1): only active pipeline clients, whatever their role. */
export default async function SolicitudesLayout({ children }: { children: React.ReactNode }) {
  const viewer = await requireAccess('/solicitudes');
  const supabase = await createClient();
  if (!supabase || !(await isPipelineClient(supabase))) notFound();

  const groups: ShellNavGroup[] = [
    {
      items: [
        {
          href: '/solicitudes',
          label: pipelineCopy.nav,
          icon: <MessageSquarePlus aria-hidden />,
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
