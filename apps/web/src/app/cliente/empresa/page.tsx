import {
  CARGO_INSURANCE_POLICY_CODE,
  companyAddressCopy,
  shipperCompanyCopy,
  isSentBack,
} from '@transport/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { CompanyAddressForm } from '@/components/company-address-form';
import { DocumentUpload } from '@/components/document-upload';
import { PendingIneQr } from '@/components/ine-qr-reader';
import { PageSection } from '@/components/page-section';
import { PageHeader } from '@/components/ui/page-header';
import { RequirementList } from '@/components/verification';
import { shipperContext } from '@/lib/loads/queries';
import { paths } from '@/lib/routing';
import { registerShipperDocument } from '@/lib/verification/actions';
import { documentQrScanned, readableDocumentQr } from '@/lib/verification/document';
import { fiscalPartsOf } from '@/lib/verification/fiscal';
import { loadCompanyVerification } from '@/lib/verification/queries';

const c = shipperCompanyCopy;

export const metadata: Metadata = { title: c.title };

/**
 * "Documentos de la empresa" of an approved shipper (I1, D35-E1): every
 * company document with its state, and an upload for what is missing,
 * rejected or expired. The annual cargo insurance policy may be renewed while
 * the current one is still approved (the admin approves the new one and it
 * replaces the old, D10).
 */
export default async function ShipperCompanyPage() {
  const { supabase, companyId } = await shipperContext(paths.shipperCompany, 'company.manage');
  const verification = await loadCompanyVerification(supabase, companyId);
  if (!verification) notFound();
  const progress = verification.owners[0]?.progress ?? [];

  return (
    <>
      <PageHeader title={c.title} description={c.description} />
      <RequirementList
        progress={progress}
        action={({ requirement, document, state }) => {
          const qr = readableDocumentQr(requirement.code, document);
          if (document && qr) {
            return (
              <PendingIneQr
                kind={qr}
                documentId={document.id}
                scanned={documentQrScanned(qr, document)}
              />
            );
          }
          const renewable =
            requirement.code === CARGO_INSURANCE_POLICY_CODE && state === 'approved';
          if (state !== 'missing' && !isSentBack(state) && state !== 'expired' && !renewable) {
            return null;
          }
          return (
            <DocumentUpload
              companyId={companyId}
              ownerType="company"
              ownerId={companyId}
              requirementId={requirement.id}
              requirementCode={requirement.code}
              requiresExpiry={requirement.requires_expiry}
              replacing={state !== 'missing'}
              registerAction={registerShipperDocument}
            />
          );
        }}
      />
      {/* D57: an approved company adds or changes it too. */}
      <PageSection title={companyAddressCopy.label} className="mt-12">
        <CompanyAddressForm
          address={verification.company.address}
          fiscal={fiscalPartsOf(verification.company)}
        />
      </PageSection>
    </>
  );
}
