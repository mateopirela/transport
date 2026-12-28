'use server';

import { webDataConfig } from '../data-backend';

/**
 * Which backend answers the Edge Functions, decided by the server's settings:
 *
 * - `{ backend: 'supabase' }` while data is not on AWS (production until the
 *   cutover): the component calls Supabase exactly as before.
 * - `{ backend: 'aws', url }` with the data API's public URL (DATA_URL), which
 *   serves the Lambdas at `/functions/v1/<name>` (AWS15).
 *
 * Never the user's token (AWS20): the calls that need the session go through
 * app/api/funciones.
 */
export type FunctionsBackend =
  { readonly backend: 'supabase' } | { readonly backend: 'aws'; readonly url: string };

export async function functionsBackend(): Promise<FunctionsBackend> {
  return webDataConfig();
}
