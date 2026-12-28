import type { NextRequest } from 'next/server';

import { tripFileRedirect } from '@/lib/trips/file-route';

/**
 * Evidence photos and trip documents of Logística (L7). The bucket policies
 * decide: only the principal and the employees with `trips.view` read those of
 * a brokered trip; anyone else gets a 404.
 */
export async function GET(request: NextRequest) {
  return tripFileRedirect(request);
}
