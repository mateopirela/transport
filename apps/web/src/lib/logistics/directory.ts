import 'server-only';

import {
  DIRECTORY_PAGE_SIZE,
  parseDirectoryProfile,
  parseDirectoryStats,
  type CompanyType,
  type DirectoryFilters,
  type DirectoryProfile,
  type DirectoryStats,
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

/** The file of one company; null when it does not exist (the RPC says P0002). */
export async function getDirectoryProfile(
  supabase: Supabase,
  companyId: string,
): Promise<DirectoryProfile | null> {
  const { data, error } = await supabase.rpc('logistics_directory_company', {
    p_company_id: companyId,
  });
  if (error) {
    if (error.code === 'P0002') return null;
    throw new Error(`logistics_directory_company failed: ${error.message}`);
  }
  return parseDirectoryProfile(data);
}
