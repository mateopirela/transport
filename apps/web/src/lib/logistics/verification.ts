import 'server-only';

import {
  COMPANY_INVITATION_KINDS,
  parseVerificationCompany,
  parseVerificationQueue,
  type CompanyInvitationKind,
  type CompanyInvitationRow,
  type VerificationCompanyFile,
  type VerificationQueue,
} from '@transport/shared';

import type { Supabase } from '../viewer';

/**
 * The queue of the manual review (L9): one RPC that checks the caller in
 * Postgres (the principal or `directory.verify`) and writes the consult to the
 * audit log. Logística reads no table of documents or companies.
 */
export async function getVerificationQueue(supabase: Supabase): Promise<VerificationQueue> {
  const { data, error } = await supabase.rpc('logistics_verification_queue');
  if (error) throw new Error(`logistics_verification_queue failed: ${error.message}`);
  const queue = parseVerificationQueue(data);
  if (!queue) throw new Error('logistics_verification_queue returned an unexpected shape');
  return queue;
}

/** The file of a company for the reviewer; null when it does not exist (the RPC says P0002). */
export async function getVerificationCompany(
  supabase: Supabase,
  companyId: string,
): Promise<VerificationCompanyFile | null> {
  const { data, error } = await supabase.rpc('logistics_verification_company', {
    p_company_id: companyId,
  });
  if (error) {
    if (error.code === 'P0002') return null;
    throw new Error(`logistics_verification_company failed: ${error.message}`);
  }
  return parseVerificationCompany(data);
}

/** The links sent to clients and carriers, the latest 100 (never the token). */
export async function listCompanyInvitations(supabase: Supabase): Promise<CompanyInvitationRow[]> {
  const { data, error } = await supabase.rpc('logistics_company_invitations');
  if (error) throw new Error(`logistics_company_invitations failed: ${error.message}`);
  return data.flatMap((row): CompanyInvitationRow[] =>
    (COMPANY_INVITATION_KINDS as readonly string[]).includes(row.kind)
      ? [
          {
            id: row.id,
            kind: row.kind as CompanyInvitationKind,
            inviteeName: row.invitee_name,
            createdAt: row.created_at,
            expiresAt: row.expires_at,
            acceptedAt: row.accepted_at,
            revokedAt: row.revoked_at,
            createdByName: row.created_by_name,
            acceptedCompanyId: row.accepted_company_id,
            acceptedCompanyName: row.accepted_company_name,
          },
        ]
      : [],
  );
}
