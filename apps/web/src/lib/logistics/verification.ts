import 'server-only';

import {
  COMPANY_INVITATION_KINDS,
  VERIFICATION_FILE_PAGE_SIZE,
  VERIFICATION_PAGE_SIZE,
  pageOffset,
  parseAutomaticApprovals,
  parseVerificationCompaniesPage,
  parseVerificationCompany,
  parseVerificationDocumentsFilePage,
  parseVerificationDocumentsPage,
  type AutomaticApprovals,
  type CompanyInvitationKind,
  type CompanyInvitationRow,
  type PageOf,
  type QueueCompany,
  type QueueDocument,
  type VerificationCompanyFile,
  type VerificationDocumentsPage,
  type VerificationFileParams,
  type VerificationQueuePages,
} from '@transport/shared';

import type { Supabase } from '../viewer';

export interface VerificationQueuePage {
  documents: PageOf<QueueDocument>;
  companies: PageOf<QueueCompany>;
}

/**
 * One page of each list of the manual review (L9, M2): two RPCs that check the
 * caller in Postgres (the principal or `directory.verify`) and write the
 * consult to the audit log once, not once per page. Logística reads no table of
 * documents or companies. The database pages by group and age; each page is
 * ranked here with every signal.
 */
export async function getVerificationQueuePage(
  supabase: Supabase,
  pages: VerificationQueuePages,
): Promise<VerificationQueuePage> {
  const [documents, companies] = await Promise.all([
    supabase.rpc('logistics_verification_queue_documents', {
      p_limit: VERIFICATION_PAGE_SIZE,
      p_offset: pageOffset(pages.documents, VERIFICATION_PAGE_SIZE),
    }),
    supabase.rpc('logistics_verification_queue_companies', {
      p_limit: VERIFICATION_PAGE_SIZE,
      p_offset: pageOffset(pages.companies, VERIFICATION_PAGE_SIZE),
    }),
  ]);
  if (documents.error) {
    throw new Error(`logistics_verification_queue_documents failed: ${documents.error.message}`);
  }
  if (companies.error) {
    throw new Error(`logistics_verification_queue_companies failed: ${companies.error.message}`);
  }
  const parsedDocuments = parseVerificationDocumentsPage(documents.data);
  const parsedCompanies = parseVerificationCompaniesPage(companies.data);
  if (!parsedDocuments || !parsedCompanies) {
    throw new Error('the verification queue returned an unexpected shape');
  }
  return { documents: parsedDocuments, companies: parsedCompanies };
}

/** Approvals shown per page of "Aprobadas solas". */
export const AUTOMATIC_APPROVALS_PAGE_SIZE = 10;

/**
 * What was approved on its own (M3) and what the switch says. Same caller as
 * the queue (the RPC checks it) and audited with it.
 */
export async function getAutomaticApprovals(
  supabase: Supabase,
  page: number,
): Promise<AutomaticApprovals> {
  const { data, error } = await supabase.rpc('logistics_automatic_approvals', {
    p_limit: AUTOMATIC_APPROVALS_PAGE_SIZE,
    p_offset: pageOffset(page, AUTOMATIC_APPROVALS_PAGE_SIZE),
  });
  if (error) throw new Error(`logistics_automatic_approvals failed: ${error.message}`);
  const approvals = parseAutomaticApprovals(data);
  if (!approvals) throw new Error('logistics_automatic_approvals returned an unexpected shape');
  return approvals;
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

/**
 * One page of the documents of the file of a company (M2b): every document, not
 * the first 300. With `documentId` the database picks the page that holds it
 * (the page of the answer says which); otherwise the page of the URL. The RPC
 * checks the caller (the principal or `directory.verify`) and audits the
 * consult once per 10 minutes.
 */
export async function getVerificationDocumentsPage(
  supabase: Supabase,
  companyId: string,
  params: VerificationFileParams,
): Promise<VerificationDocumentsPage | null> {
  const { data, error } = await supabase.rpc('logistics_verification_company_documents', {
    p_company_id: companyId,
    p_limit: VERIFICATION_FILE_PAGE_SIZE,
    p_offset: pageOffset(params.page, VERIFICATION_FILE_PAGE_SIZE),
    p_document_id: params.documentId ?? undefined,
  });
  if (error) {
    if (error.code === 'P0002') return null;
    throw new Error(`logistics_verification_company_documents failed: ${error.message}`);
  }
  const page = parseVerificationDocumentsFilePage(data);
  if (!page)
    throw new Error('logistics_verification_company_documents returned an unexpected shape');
  return page;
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
