import {
  acceptsIneQr,
  appIneQrCopy,
  documentExpirySchema,
  onboardingStepsCopy,
  SELFIE_REQUIREMENT,
  documentFileIssueMessages,
  fleetCopy,
  fleetErrorCopy,
  formatDate,
  ineQrCopy,
  isManager,
  requirementStateLabels,
  requirementStateTone,
  type DocumentOwnerType,
} from '@transport/shared';
import { useRef, useState } from 'react';

import { pickDocument, uploadDocument, type PickSource } from '../lib/document-upload';
import { ownerProgress, type CompanyContext } from '../lib/fleet-api';
import { fleetErrorMessage } from '../lib/fleet-errors';
import { validateForm } from '../lib/forms';
import type { Supabase } from '../lib/supabase';
import { useSession } from '../providers/session';
import type { IconName } from './icons';
import { IneQrScanner } from './ine-qr-scanner';
import { Sheet, type SheetHandle } from './sheet';
import { StatusRow } from './status-row';
import {
  Button,
  Cell,
  ErrorText,
  FieldCell,
  Footnote,
  Group,
  groupInset,
  Notice,
  TextCell,
} from './ui';

const copy = fleetCopy.documents;

const SOURCES: [PickSource, string, IconName][] = [
  ['camera', copy.takePhoto, 'camera'],
  ['library', copy.choosePhoto, 'image'],
  ['pdf', copy.chooseFile, 'document'],
];

/**
 * The selfie (D44) is a photo of the person: the front camera first, a photo
 * of the library as a fallback (a phone without a working camera), never a PDF.
 */
const SELFIE_SOURCES: [PickSource, string, IconName][] = [
  ['selfie', onboardingStepsCopy.operator.takeSelfie, 'camera'],
  ['library', copy.choosePhoto, 'image'],
];

/** The requirement a sheet sends a file for. */
interface Target {
  requirementId: string;
  name: string;
  requiresExpiry: boolean;
  selfie: boolean;
  /** An official id, which may carry the QR of the INE (D16-E4). */
  ineQr: boolean;
}

/** The official id whose QR the sheet offers to scan, once it was sent. */
interface QrTarget {
  documentId: string;
  name: string;
  scanned: boolean;
}

/**
 * Required documents of one owner (company, unit or operator) as a group,
 * each with its state; tapping one that can be sent opens a sheet to
 * photograph or pick it (and write its expiry date) and send it. Once an
 * official id is sent, the sheet offers to scan the QR on the back of the INE
 * (D16-E4), and so does its row while the document waits for its review.
 */
export function DocumentList({
  client,
  context,
  owner,
  onChanged,
  readOnly = false,
  codes,
}: {
  client: Supabase;
  context: CompanyContext;
  owner: { type: DocumentOwnerType; id: string };
  onChanged: () => Promise<void>;
  /** Shows the state only, without the upload actions. */
  readOnly?: boolean;
  /** Only these requirements (a step of the sign-up, R3); all of the owner's by default. */
  codes?: (code: string) => boolean;
}) {
  const sheet = useRef<SheetHandle>(null);
  const [target, setTarget] = useState<Target | null>(null);
  const [qrTarget, setQrTarget] = useState<QrTarget | null>(null);
  const [scanning, setScanning] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { session, profile } = useSession();
  const progress = ownerProgress(context, owner).filter(
    ({ requirement }) => !codes || codes(requirement.code),
  );
  if (progress.length === 0) {
    return (
      <Group>
        <TextCell tone="dim">{copy.empty}</TextCell>
      </Group>
    );
  }

  function openQr(target: QrTarget) {
    setNotice(null);
    setQrTarget(target);
    sheet.current?.open();
  }

  return (
    <>
      {notice ? <Notice>{notice}</Notice> : null}
      <Group>
        {progress.map(({ requirement, document, state }) => {
          const uploadable = !readOnly && state !== 'pending_review';
          // The same people attach_ine_qr lets: the Gerente, or whoever sent it.
          const qr =
            document && state === 'pending_review' && acceptsIneQr(requirement.code)
              ? {
                  documentId: document.id,
                  name: requirement.name,
                  scanned: document.ine_qr_url !== null,
                }
              : null;
          const canScan =
            !readOnly &&
            (isManager(profile?.role) ||
              (session !== null && document?.submitted_by === session.user.id));
          return (
            <StatusRow
              key={requirement.id}
              title={requirement.name}
              lines={[
                requirement.is_required ? copy.required : copy.optional,
                state === 'rejected' && document?.review_notes
                  ? copy.rejectionReason(document.review_notes)
                  : null,
                state === 'approved' && document?.expires_at
                  ? copy.validUntil(formatDate(document.expires_at))
                  : null,
                qr ? (qr.scanned ? appIneQrCopy.scanned : appIneQrCopy.notScanned) : null,
              ]}
              pill={{ label: requirementStateLabels[state], tone: requirementStateTone(state) }}
              onPress={
                uploadable
                  ? () => {
                      setNotice(null);
                      setTarget({
                        requirementId: requirement.id,
                        name: requirement.name,
                        requiresExpiry: requirement.requires_expiry,
                        selfie: requirement.code === SELFIE_REQUIREMENT,
                        ineQr: acceptsIneQr(requirement.code),
                      });
                      sheet.current?.open();
                    }
                  : qr && canScan
                    ? () => openQr(qr)
                    : undefined
              }
            />
          );
        })}
      </Group>
      <Sheet
        ref={sheet}
        title={target?.name ?? qrTarget?.name}
        onClose={() => {
          setTarget(null);
          setQrTarget(null);
        }}
      >
        {qrTarget ? (
          <QrActions
            scanned={qrTarget.scanned}
            onScan={() => {
              // The camera covers the screen; closing it comes back to the list.
              sheet.current?.close();
              setScanning(qrTarget.documentId);
            }}
            onLater={() => sheet.current?.close()}
          />
        ) : target ? (
          <UploadActions
            key={target.requirementId}
            client={client}
            companyId={context.company.id}
            owner={owner}
            target={target}
            onUploaded={async (documentId) => {
              setNotice(copy.uploaded);
              if (target.ineQr) {
                // Its QR comes next, in the same sheet; "Ahora no" leaves it for later.
                setQrTarget({ documentId, name: target.name, scanned: false });
                setTarget(null);
              } else {
                sheet.current?.close();
              }
              await onChanged();
            }}
          />
        ) : null}
      </Sheet>
      <IneQrScanner
        client={client}
        documentId={scanning}
        onClose={() => setScanning(null)}
        onSaved={() => {
          setScanning(null);
          setNotice(ineQrCopy.saved);
          void onChanged();
        }}
      />
    </>
  );
}

/** "Escanear QR del reverso", after sending an official id or from its row. Optional. */
function QrActions({
  scanned,
  onScan,
  onLater,
}: {
  scanned: boolean;
  onScan: () => void;
  onLater: () => void;
}) {
  return (
    <>
      <Footnote>{ineQrCopy.hint}</Footnote>
      <Button
        label={scanned ? ineQrCopy.scanAgain : ineQrCopy.scan}
        icon="camera"
        onPress={onScan}
      />
      <Button label={appIneQrCopy.later} variant="plain" onPress={onLater} />
    </>
  );
}

function UploadActions({
  client,
  companyId,
  owner,
  target,
  onUploaded,
}: {
  client: Supabase;
  companyId: string;
  owner: { type: DocumentOwnerType; id: string };
  target: Target;
  onUploaded: (documentId: string) => Promise<void>;
}) {
  const [expiresOn, setExpiresOn] = useState('');
  const [busy, setBusy] = useState<PickSource | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function upload(source: PickSource) {
    setError(null);
    const expiry = validateForm(documentExpirySchema, expiresOn);
    if (!expiry.ok) {
      setError(Object.values(expiry.errors)[0] ?? copy.expiryRequired);
      return;
    }
    if (target.requiresExpiry && !expiry.data) {
      setError(copy.expiryRequired);
      return;
    }
    setBusy(source);
    try {
      const picked = await pickDocument(source);
      if (picked.status === 'denied') setError(copy.cameraDenied);
      if (picked.status === 'invalid') setError(documentFileIssueMessages[picked.issue]);
      if (picked.status !== 'picked') return;
      const documentId = await uploadDocument(client, {
        companyId,
        ownerType: owner.type,
        ownerId: owner.id,
        requirementId: target.requirementId,
        file: picked.file,
        expiresOn: expiry.data,
      });
      await onUploaded(documentId);
    } catch (e) {
      setError(fleetErrorMessage(e, fleetErrorCopy.uploadFailed));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      {target.requiresExpiry ? (
        <Group>
          <FieldCell
            inSheet
            label={copy.expiresOnLabel}
            placeholder="2027-12-31"
            value={expiresOn}
            onChangeText={setExpiresOn}
            keyboardType="numbers-and-punctuation"
            autoCorrect={false}
          />
        </Group>
      ) : null}
      <Group inset={groupInset.icon}>
        {(target.selfie ? SELFIE_SOURCES : SOURCES).map(([source, label, icon]) => (
          <Cell
            key={source}
            icon={icon}
            title={busy === source ? copy.uploading : label}
            disabled={busy !== null}
            onPress={() => void upload(source)}
          />
        ))}
      </Group>
      {error ? <ErrorText>{error}</ErrorText> : null}
    </>
  );
}
