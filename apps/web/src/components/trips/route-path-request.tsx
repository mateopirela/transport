'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

import { browserFunctionsCaller } from '@/lib/functions/browser';

const ROAD_RETRY_MS = 10_000;
const ROAD_RETRIES = 3;

/**
 * Asks, once per screen, for the road trace of a trip whose assigned route is
 * not drawn for its truck yet (T5, W5): the Edge Function `trip-route-path`
 * draws it on the server with HERE, or else with Google Routes, and stores
 * it. When there is a new one, the page is refreshed to draw it. Renders
 * nothing; failures are silent (the trace it has stays, and the next visit
 * asks again). `missing`: the route has no corridor and is nothing until it
 * has its road (X8), which another screen may be getting, so the page looks
 * again a few times.
 */
export function RoutePathRequest({
  tripId,
  missing = false,
}: {
  tripId: string;
  missing?: boolean;
}) {
  const router = useRouter();
  useEffect(() => {
    if (!missing) return undefined;
    let left = ROAD_RETRIES;
    const timer = setInterval(() => {
      router.refresh();
      left -= 1;
      if (left === 0) clearInterval(timer);
    }, ROAD_RETRY_MS);
    return () => clearInterval(timer);
  }, [missing, router]);
  useEffect(() => {
    let cancelled = false;
    // Supabase, or the Lambda through this site's server when data is on AWS (AWS20).
    void browserFunctionsCaller()
      .then((supabase) =>
        supabase?.functions.invoke<{ source?: string }>('trip-route-path', { body: { tripId } }),
      )
      .then((result) => {
        const data = result?.data;
        if (!cancelled && data?.source === 'road') router.refresh();
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [tripId, router]);
  return null;
}
