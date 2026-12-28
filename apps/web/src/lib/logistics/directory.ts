import 'server-only';

import {
  DIRECTORY_FILE_PAGE_SIZE,
  DIRECTORY_PAGE_SIZE,
  pageOffset,
  parseDirectoryDocumentsPage,
  parseDirectoryProfile,
  parseDirectoryStats,
  parseDirectoryUnitsPage,
  type CompanyType,
  type DirectoryDocument,
  type DirectoryFilters,
  type DirectoryProfile,
  type DirectoryStats,
  type DirectoryUnit,
  type PageOf,
  type VerificationStatus,
} from '@transport/shared';

import type { Supabase } from '../viewer';

export interface DirectoryRow {
  id: string;
  legalName: string;
  rfc: string;
  type: CompanyType;
  status: VerificationStatus;
  stats: DirectoryStats;
}

/**
 * One page of the Directorio (L8). It comes from an RPC that returns only the
 * columns of the confidentiality matrix and writes the consult to audit_log;
 * Logística reads no table (companies, documents, trips) directly.
 */
export async function listDirectory(
  supabase: Supabase,
  filters: DirectoryFilters,
): Promise<{ rows: DirectoryRow[]; total: number }> {
  const { data, error } = await supabase.rpc('logistics_directory_list', {
    p_kind: filters.kind ?? undefined,
    p_status: filters.status ?? undefined,
    p_search: filters.search || undefined,
    p_expired_only: filters.expiredOnly,
    p_limit: DIRECTORY_PAGE_SIZE,
    p_offset: (filters.page - 1) * DIRECTORY_PAGE_SIZE,
  });
  if (error) throw new Error(`logistics_directory_list failed: ${error.message}`);
  return {
    rows: data.map((row) => ({
      id: row.id,
      legalName: row.legal_name,
      rfc: row.rfc,
      type: row.type,
      status: row.status,
      stats: parseDirectoryStats(row),
    })),
    total: Number(data[0]?.total_count ?? 0),
  };
}

/**
 * The file of one company without its fleet and documents (those are read a
 * page at a time below); null when it does not exist (the RPC says P0002).
 */
export async function getDirectoryProfile(
  supabase: Supabase,
  companyId: string,
): Promise<DirectoryProfile | null> {
  const { data, error } = await supabase.rpc('logistics_directory_company_summary', {
    p_company_id: companyId,
  });
  if (error) {
    if (error.code === 'P0002') return null;
    throw new Error(`logistics_directory_company_summary failed: ${error.message}`);
  }
  return parseDirectoryProfile(data);
}

/** One page of the fleet of a company (1-based), in the order of the RPC: plate, then id. */
export async function listDirectoryUnits(
  supabase: Supabase,
  companyId: string,
  page: number,
): Promise<PageOf<DirectoryUnit>> {
  const { data, error } = await supabase.rpc('logistics_directory_company_vehicles', {
    p_company_id: companyId,
    p_limit: DIRECTORY_FILE_PAGE_SIZE,
    p_offset: pageOffset(page, DIRECTORY_FILE_PAGE_SIZE),
  });
  if (error) throw new Error(`logistics_directory_company_vehicles failed: ${error.message}`);
  const result = parseDirectoryUnitsPage(data);
  if (!result) throw new Error('logistics_directory_company_vehicles returned an unexpected shape');
  return result;
}

/** One page of the documents of a company (1-based), without their files. */
export async function listDirectoryDocuments(
  supabase: Supabase,
  companyId: string,
  page: number,
): Promise<PageOf<DirectoryDocument>> {
  const { data, error } = await supabase.rpc('logistics_directory_company_documents', {
    p_company_id: companyId,
    p_limit: DIRECTORY_FILE_PAGE_SIZE,
    p_offset: pageOffset(page, DIRECTORY_FILE_PAGE_SIZE),
  });
  if (error) throw new Error(`logistics_directory_company_documents failed: ${error.message}`);
  const result = parseDirectoryDocumentsPage(data);
  if (!result) {
    throw new Error('logistics_directory_company_documents returned an unexpected shape');
  }
  return result;
}
