import { acceptsCsfQr, csfCheckCopy } from '@transport/shared';

import { loadCsfCheckSetting } from '@/lib/admin/queries';
import { createClient } from '@/lib/supabase/server';

/**
 * Tells the company, next to the upload of its constancia, that the SAT is
 * asked about it (M3). Only while the switch is on: off, nothing is asked.
 * If the setting cannot be read the upload still works, without the notice.
 */
export async function CsfCheckNotice({ requirementCode }: { requirementCode: string }) {
  if (!acceptsCsfQr(requirementCode)) return null;
  const supabase = await createClient();
  const mode = supabase ? await loadCsfCheckSetting(supabase).catch(() => 'off') : 'off';
  if (mode === 'off') return null;
  return (
    <p className="text-footnote text-text-dim" data-testid="csf-check-notice">
      {csfCheckCopy.companyNotice}
    </p>
  );
}
