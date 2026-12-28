import {
  explainPhoneVerificationError,
  parseAccountPhoneStatus,
  PENDING_COMPANY_KEY,
  type RedeemableKind,
} from '@transport/shared';

import type { AuthBackend } from './auth';
import type { Supabase } from './supabase';

/** The JSON answer of the Edge Function, attached to the error for the mapping (errors.ts). */
export interface EdgeFunctionError {
  name: 'EdgeFunctionError';
  status: number | null;
  code: string | null;
}

async function edgeFunctionError(error: unknown): Promise<EdgeFunctionError> {
  const context = (error as { context?: unknown } | null)?.context;
  let status: number | null = null;
  let code: string | null = null;
  if (context instanceof Response) {
    status = context.status;
    const body = (await context.json().catch(() => ({}))) as { error?: unknown };
    if (typeof body.error === 'string') code = body.error;
  }
  return { name: 'EdgeFunctionError', status, code };
}

export function createSupabaseAuthBackend(client: Supabase): AuthBackend {
  return {
    signIn: (email, password) => client.auth.signInWithPassword({ email, password }),

    async signUp({ email, password, redirectTo, metadata }) {
      const { data, error } = await client.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: redirectTo, data: metadata },
      });
      return { error, hasSession: Boolean(data.session) };
    },

    async signOut() {
      // Revoke the refresh token server-side; if that fails (e.g. offline),
      // still drop the local session so the device is signed out.
      const { error } = await client.auth.signOut();
      if (!error) return { error: null };
      return client.auth.signOut({ scope: 'local' });
    },

    exchangeCode: (code) => client.auth.exchangeCodeForSession(code),

    acceptCoordinatorInvitation: (token) =>
      client.rpc('accept_coordinator_invitation', { p_token: token }),

    // No session yet: the anon key reaches the function (verify_jwt is off)
    // and Postgres validates the token.
    async redeemInvitation(body) {
      const { data, error } = await client.functions.invoke<{ kind: RedeemableKind }>(
        'redeem-invitation',
        { body },
      );
      if (error) return { error: await edgeFunctionError(error), kind: null };
      return { error: null, kind: data?.kind ?? null };
    },

    registerCompany: (payload) => client.rpc('register_company', { p_payload: payload }),

    clearPendingCompany: () => client.auth.updateUser({ data: { [PENDING_COMPANY_KEY]: null } }),

    acceptTerms: (version) => client.rpc('accept_terms', { p_terms_version: version }),

    updatePhone: (userId, phone) => client.from('profiles').update({ phone }).eq('id', userId),

    sendPhoneCode: (phone) => client.auth.updateUser({ phone }),

    async phoneConfirmed() {
      const { data } = await client.rpc('account_phone_status');
      return parseAccountPhoneStatus(data)?.verified ?? null;
    },

    async verifyPhoneCode(phone, token) {
      const { error } = await client.auth.verifyOtp({ phone, token, type: 'phone_change' });
      if (!error) return { error: null };
      // X7: another account may already sign in with that phone.
      return {
        error: await explainPhoneVerificationError(error, () => client.rpc('phone_login_taken')),
      };
    },
  };
}
