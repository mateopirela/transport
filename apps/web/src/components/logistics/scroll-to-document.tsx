'use client';

import { useEffect } from 'react';

/**
 * Scrolls to the document a queue link pointed to (M2b). The browser's own jump
 * to `#doc-<id>` runs before the page has hydrated and the app router puts the
 * page back at the top, so the jump is repeated once the page is ready. Renders
 * nothing.
 */
export function ScrollToDocument({ documentId }: { documentId: string }) {
  useEffect(() => {
    const target = document.getElementById(`doc-${documentId}`);
    if (!target) return;
    const frame = requestAnimationFrame(() => target.scrollIntoView({ block: 'start' }));
    return () => cancelAnimationFrame(frame);
  }, [documentId]);
  return null;
}
