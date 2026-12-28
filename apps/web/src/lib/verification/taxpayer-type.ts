'use server';

import { authErrors, taxpayerTypeCopy, uuidField } from '@transport/shared';
import { revalidatePath } from 'next/cache';

import type { FormState } from '../forms';
import { adminCompanyPath, paths } from '../routing';
import { createClient } from '../supabase/server';
import { taxpayerTypeErrorMessage } from './errors';

/**
 * Admin: corrects the person type of a company (X4). The RPC is the
 * authority: it refuses anyone but an admin with the second factor, and a
 * moral without a legal representative; the checks here only give a clearer
 * message first. Audited in Postgres.
 */
export async function setCompanyTaxpayerTypeAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const companyId = uuidField.safeParse(formData.get('companyId'));
  const type = formData.get('taxpayerType');
  const representative = String(formData.get('legalRepresentativeName') ?? '').trim();
  if (!companyId.success || (type !== 'moral' && type !== 'fisica')) {
    return { error: taxpayerTypeCopy.errors.generic };
  }
  if (representative.length > 200) {
    return {
      fieldErrors: { legalRepresentativeName: taxpayerTypeCopy.errors.representative },
      values: { legalRepresentativeName: representative },
    };
  }
  const supabase = await createClient();
  if (!supabase) return { error: authErrors.notConfigured };
  const { data, error } = await supabase.rpc('admin_set_company_taxpayer_type', {
    p_company_id: companyId.data,
    p_taxpayer_type: type,
    p_legal_representative_name: representative || undefined,
  });
  if (error) {
    return {
      error: taxpayerTypeErrorMessage(error),
      values: representative ? { legalRepresentativeName: representative } : undefined,
    };
  }
  revalidatePath(adminCompanyPath(companyId.data));
  revalidatePath(paths.adminQueue);
  return { message: data ? taxpayerTypeCopy.done : taxpayerTypeCopy.unchanged };
}
