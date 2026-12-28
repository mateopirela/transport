'use server';

import { authErrors, uuidField, waveWWebCopy } from '@transport/shared';
import { revalidatePath } from 'next/cache';

import type { FormState } from '../forms';
import { paths } from '../routing';
import { createClient } from '../supabase/server';
import { logisticsRoleErrorMessage } from './logistics-role';

/**
 * Gives or takes the role of Logística (W3, D39-E1). admin_set_logistics
 * checks the admin (aal2) and the account, and writes the audit log.
 */
export async function setLogisticsRoleAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const userId = uuidField.safeParse(formData.get('userId'));
  const on = formData.get('on');
  if (!userId.success || (on !== 'true' && on !== 'false')) {
    return { error: waveWWebCopy.logisticsRole.errors.generic };
  }
  const supabase = await createClient();
  if (!supabase) return { error: authErrors.notConfigured };
  const { error } = await supabase.rpc('admin_set_logistics', {
    p_user_id: userId.data,
    p_on: on === 'true',
  });
  if (error) return { error: logisticsRoleErrorMessage(error) };
  revalidatePath(paths.admin, 'layout');
  return {};
}
