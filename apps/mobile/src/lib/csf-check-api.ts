import { CSF_CHECK_SETTING, csfCheckMode, type CsfCheckMode } from '@transport/shared';

import type { Supabase } from './supabase';

/**
 * Whether the constancia is checked against the SAT (M3). It ships `off`, and
 * so it reads when it cannot be read: the upload works without the notice, as
 * on the web (CsfCheckNotice).
 */
export async function loadCsfCheckMode(client: Supabase): Promise<CsfCheckMode> {
  try {
    const { data, error } = await client
      .from('platform_settings')
      .select('value')
      .eq('key', CSF_CHECK_SETTING)
      .maybeSingle();
    return error ? 'off' : csfCheckMode(data?.value);
  } catch {
    return 'off';
  }
}
