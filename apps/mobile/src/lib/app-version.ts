import {
  isAppVersionOutdated,
  parseAppRequirements,
  type AppPlatform,
  type AppRequirements,
} from '@transport/shared';

import type { Supabase } from './supabase';

// The minimum version of the app (AWS17, docs/release.md §7.14), without
// React Native so it is tested on its own.

/** A check is abandoned after this long: the app never waits for it. */
export const VERSION_CHECK_TIMEOUT_MS = 10_000;
/** Open or back in the foreground, the app asks again this often. */
export const VERSION_CHECK_INTERVAL_MS = 10 * 60_000;

/** An app that must be updated before anything else. */
export interface RequiredUpdate {
  version: string;
  minVersion: string;
  updateUrl: string | null;
}

/**
 * Asks the server for the minimum version. `undefined` when there is no
 * answer (offline, a server without the RPC yet, an odd payload): the app
 * keeps what it knew, so an operator without signal is never locked out of
 * the trip by a failed request.
 */
export async function checkRequiredUpdate(
  client: Pick<Supabase, 'rpc'>,
  platform: AppPlatform,
  version: string | null | undefined,
): Promise<RequiredUpdate | null | undefined> {
  let requirements: AppRequirements | null;
  // Not AbortSignal.timeout: React Native does not have it.
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, VERSION_CHECK_TIMEOUT_MS);
  try {
    const { data, error } = await client
      .rpc('mobile_app_requirements', { p_platform: platform })
      .abortSignal(controller.signal);
    requirements = error ? null : parseAppRequirements(data);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
  if (!requirements) return undefined;
  const { minVersion, updateUrl } = requirements;
  return version && minVersion && isAppVersionOutdated(version, minVersion)
    ? { version, minVersion, updateUrl }
    : null;
}
