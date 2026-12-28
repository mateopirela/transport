'use server';

import { authErrors, logisticsOwnerCopy, uuidField } from '@transport/shared';
import { revalidatePath } from 'next/cache';

import type { FormState } from '../forms';
import { logisticsLoadPath, paths } from '../routing';
import { createClient } from '../supabase/server';
import { assignResponsibleErrorMessage } from './responsible-errors';

const e = logisticsOwnerCopy.responsible.errors;

/** Gives a brokered load to a person of Logística, or to nobody (an empty choice). */
export async function assignResponsibleAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const loadId = uuidField.safeParse(formData.get('loadId'));
  if (!loadId.success) return { error: e.generic };
  // A form that does not send the field is not a choice of "nobody": only an empty value clears.
  if (!formData.has('responsibleId')) return { error: e.generic };
  const raw = String(formData.get('responsibleId') ?? '');
  const responsible = raw === '' ? null : uuidField.safeParse(raw);
  if (responsible && !responsible.success) return { error: e.generic };

  const supabase = await createClient();
  if (!supabase) return { error: authErrors.notConfigured };
  // No person: the argument is left out and the RPC clears the assignment.
  const { error } = await supabase.rpc('assign_load_responsible', {
    p_load_id: loadId.data,
    ...(responsible ? { p_responsible_id: responsible.data } : {}),
  });
  if (error) return { error: assignResponsibleErrorMessage(error) };
  revalidatePath(logisticsLoadPath(loadId.data));
  revalidatePath(paths.logistics, 'layout');
  return {
    message: responsible
      ? logisticsOwnerCopy.responsible.saved
      : logisticsOwnerCopy.responsible.cleared,
  };
}
