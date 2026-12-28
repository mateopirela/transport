import 'server-only';

import {
  applicableRequirements,
  requirementProgress,
  type DocumentOwnerType,
  type Requirement,
  type RequirementProgress,
  type Tables,
} from '@transport/shared';

import type { Supabase } from '../viewer';
import type { WebDocument } from './document';
import { selectAll } from './paging';

const REQUIREMENT_COLUMNS =
  'id, code, name, description, owner_type, company_type, taxpayer_type, is_required, optional_for, requires_expiry, sort_order, archived_at';
const DOCUMENT_COLUMNS =
  'id, requirement_id, owner_type, owner_id, status, review_notes, expires_at, created_at, archived_at, file_name, ine_qr_url, csf_qr_url';

export type Progress = RequirementProgress<Requirement, WebDocument>[];

export interface OwnerVerification {
  ownerType: DocumentOwnerType;
  ownerId: string;
  label: string;
  progress: Progress;
}

/** A pending document that no current requirement or active owner shows. */
export interface UnlistedDocument {
  document: WebDocument;
  requirementName: string;
  requirementCode: string | null;
  ownerType: DocumentOwnerType;
  ownerLabel: string;
  requiresExpiry: boolean;
}

/**
 * The columns of `companies` a signed-in user may read: every one but
 * `commission_bps`, the carrier's commission override, which only admins read
 * (admin_company_commission_bps; I3).
 */
export const COMPANY_COLUMNS =
  'id, type, legal_name, rfc, taxpayer_type, status, status_reason, contact_name, contact_email, contact_phone, created_by, created_at, updated_at, archived_at, is_owner_operator, fiscal_street, fiscal_exterior_number, fiscal_interior_number, fiscal_neighborhood, fiscal_postal_code, fiscal_municipality, fiscal_state, legal_representative_name, address, payment_terms_days' as const;

export type ReadableCompany = Omit<Tables<'companies'>, 'commission_bps'>;

export interface CompanyVerification {
  company: ReadableCompany;
  /** The company's own documents first, then each active vehicle and operator. */
  owners: OwnerVerification[];
  /**
   * Pending documents whose requirement or owner was archived (or no longer
   * applies). They stay in the review queue, so the admin can still decide.
   */
  unlisted: UnlistedDocument[];
  /** The whole catalog, archived entries too (X4: what a change of person type asks). */
  catalog: Requirement[];
}

/**
 * Loads a company with the state of every applicable requirement for the
 * company and (for carriers) its active vehicles and operators. Everything
 * goes through RLS: a member only sees their own company, an admin any.
 * Query errors throw (error boundary) instead of looking like missing data.
 */
export async function loadCompanyVerification(
  supabase: Supabase,
  companyId: string,
): Promise<CompanyVerification | null> {
  const { data: company, error } = await supabase
    .from('companies')
    .select(COMPANY_COLUMNS)
    .eq('id', companyId)
    .maybeSingle();
  if (error) throw new Error(`Could not load company: ${error.message}`);
  if (!company) return null;

  const isCarrier = company.type === 'carrier';
  const [catalog, docs, vehicles, operators] = await Promise.all([
    // Archived entries too: they name pending documents of retired requirements.
    selectAll((from, to) =>
      supabase
        .from('document_requirements')
        .select(REQUIREMENT_COLUMNS)
        .order('id')
        .range(from, to),
    ),
    selectAll((from, to) =>
      supabase
        .from('documents')
        .select(DOCUMENT_COLUMNS)
        .eq('company_id', companyId)
        .is('archived_at', null)
        .order('id')
        .range(from, to),
    ),
    isCarrier
      ? selectAll((from, to) =>
          supabase
            .from('vehicles')
            .select('id, plate, fleet_number, archived_at')
            .eq('company_id', companyId)
            .order('id')
            .range(from, to),
        )
      : [],
    isCarrier
      ? selectAll((from, to) =>
          supabase
            .from('operators')
            .select('id, full_name, archived_at')
            .eq('company_id', companyId)
            .order('id')
            .range(from, to),
        )
      : [],
  ]);

  const labels = new Map<string, string>([
    [company.id, company.legal_name],
    ...vehicles.map(
      (v) => [v.id, v.fleet_number ? `${v.plate} · ${v.fleet_number}` : v.plate] as const,
    ),
    ...operators.map((o) => [o.id, o.full_name] as const),
  ]);
  const owner = (ownerType: DocumentOwnerType, ownerId: string): OwnerVerification => ({
    ownerType,
    ownerId,
    label: labels.get(ownerId) ?? ownerId,
    progress: requirementProgress(applicableRequirements(catalog, ownerType, company), docs, {
      type: ownerType,
      id: ownerId,
    }),
  });
  const byLabel = (a: { id: string }, b: { id: string }) =>
    (labels.get(a.id) ?? '').localeCompare(labels.get(b.id) ?? '', 'es');

  const owners = [
    owner('company', company.id),
    ...vehicles
      .filter((v) => v.archived_at === null)
      .sort(byLabel)
      .map((v) => owner('vehicle', v.id)),
    ...operators
      .filter((o) => o.archived_at === null)
      .sort(byLabel)
      .map((o) => owner('operator', o.id)),
  ];

  const listed = new Set(
    owners.flatMap((o) => o.progress.flatMap((p) => (p.document ? [p.document.id] : []))),
  );
  const requirements = new Map(catalog.map((r) => [r.id, r]));
  const unlisted = docs
    .filter((d) => d.status === 'pending_review' && !listed.has(d.id))
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .map((document) => ({
      document,
      requirementName: requirements.get(document.requirement_id)?.name ?? '—',
      requirementCode: requirements.get(document.requirement_id)?.code ?? null,
      ownerType: document.owner_type,
      ownerLabel: labels.get(document.owner_id) ?? '—',
      requiresExpiry: requirements.get(document.requirement_id)?.requires_expiry ?? false,
    }));

  return { company, owners, unlisted, catalog };
}
