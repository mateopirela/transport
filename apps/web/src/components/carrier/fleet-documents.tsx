import { carrierWebCopy, isSentBack } from '@transport/shared';

import { DocumentUpload } from '@/components/document-upload';
import { PendingIneQr } from '@/components/ine-qr-reader';
import { RequirementList } from '@/components/verification';
import type { FleetProgress } from '@/lib/carrier/fleet';
import { registerFleetDocument } from '@/lib/carrier/fleet-actions';
import { carrierDocumentFilePath } from '@/lib/routing';
import { documentQrScanned, readableDocumentQr } from '@/lib/verification/document';

const c = carrierWebCopy.fleet.documents;

/**
 * Documents of a unit or an operator (G10b; B18 on the app): every
 * requirement of the D16 catalog with its state, the latest file and the B12
 * upload form for the ones missing, rejected or expired. A pending one waits
 * for the admin.
 */
export function FleetDocuments({
  companyId,
  owner,
  progress,
}: {
  companyId: string;
  owner: { type: 'vehicle' | 'operator'; id: string };
  progress: FleetProgress;
}) {
  return (
    <RequirementList
      progress={progress}
      action={({ requirement, document, state }) => (
        <div className="space-y-3">
          {document && (
            <a
              href={carrierDocumentFilePath(document.id)}
              target="_blank"
              rel="noreferrer"
              className="text-subhead text-accent-text underline-offset-4 hover:underline"
            >
              {c.file}
            </a>
          )}
          {document && readableDocumentQr(requirement.code, document) === 'ine' && (
            <PendingIneQr documentId={document.id} scanned={documentQrScanned('ine', document)} />
          )}
          {(state === 'missing' || isSentBack(state) || state === 'expired') && (
            <DocumentUpload
              companyId={companyId}
              ownerType={owner.type}
              ownerId={owner.id}
              requirementId={requirement.id}
              requirementCode={requirement.code}
              requiresExpiry={requirement.requires_expiry}
              replacing={state !== 'missing'}
              registerAction={registerFleetDocument}
            />
          )}
        </div>
      )}
    />
  );
}
