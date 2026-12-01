'use client';

import { MessageSquarePlus } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { Sheet, SheetClose, SheetContent, SheetTrigger } from '@/components/ui/sheet';
import { pipelineCopy } from '@/lib/pipeline/copy';

import { RequestForm } from './request-form';

const c = pipelineCopy.orb;

/** Floating button that sends a change request about the current screen. */
export function PipelineOrb() {
  const pathname = usePathname();
  return (
    <Sheet>
      <SheetTrigger
        aria-label={c.open}
        className="fixed right-6 bottom-6 z-40 flex size-14 items-center justify-center rounded-full border border-separator bg-text text-bg transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text active:scale-95"
      >
        <MessageSquarePlus aria-hidden className="size-6" />
      </SheetTrigger>
      <SheetContent title={c.open} description={c.description}>
        {/* Remounts on every open, so a sent request leaves an empty form. */}
        <RequestForm fromPage={pathname} />
        <SheetClose asChild>
          <Link
            href="/solicitudes"
            className="inline-block rounded-sm text-subhead font-semibold text-accent-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text"
          >
            {c.viewAll}
          </Link>
        </SheetClose>
      </SheetContent>
    </Sheet>
  );
}
