'use client';

import { MessageSquarePlus } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';

import { Sheet, SheetClose, SheetContent, SheetTrigger } from '@/components/ui/sheet';
import { pipelineCopy } from '@/lib/pipeline/copy';
import { BOTTOM_ACTIONS_ATTRIBUTE, ORB_INSET, orbBottom } from '@/lib/pipeline/orb-position';

import { RequestForm } from './request-form';

const c = pipelineCopy.orb;

/**
 * The button's distance from the bottom of the window: above any bar of
 * actions that would sit under it (X2). Measured again when the page
 * scrolls, resizes or changes, at most once a frame.
 */
function useOrbBottom() {
  const [bottom, setBottom] = useState(ORB_INSET);
  useEffect(() => {
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const bars = Array.from(document.querySelectorAll(`[${BOTTOM_ACTIONS_ATTRIBUTE}]`), (el) =>
          el.getBoundingClientRect(),
        );
        const { clientWidth: width, clientHeight: height } = document.documentElement;
        setBottom(orbBottom(bars, { width, height }));
      });
    };
    measure();
    window.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    const resizes = new ResizeObserver(measure);
    resizes.observe(document.body);
    const changes = new MutationObserver(measure);
    changes.observe(document.body, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
      resizes.disconnect();
      changes.disconnect();
    };
  }, []);
  return bottom;
}

/** Floating button that sends a change request about the current screen. */
export function PipelineOrb() {
  const pathname = usePathname();
  const bottom = useOrbBottom();
  return (
    <Sheet>
      <SheetTrigger
        aria-label={c.open}
        style={{ bottom }}
        className="fixed right-6 z-40 flex size-14 items-center justify-center rounded-full border border-separator bg-text text-bg transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text active:scale-95"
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
