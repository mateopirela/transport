import {
  acceptsCsfQr,
  appIneQrCopy,
  csfCheckCopy,
  csfQrCopy,
  documentQrKind,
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
  type DocumentQrKind,
} from '@transport/shared';
import { randomUUID } from 'expo-crypto';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { z } from 'zod';

import { loadCsfCheckMode } from '../lib/csf-check-api';
import {
  pickDocument,
  resumeDocument,
  uploadDocument,
  type PickOutcome,
  type PickSource,
} from '../lib/document-upload';
import { ownerProgress, type CompanyContext } from '../lib/fleet-api';
import { fleetErrorMessage } from '../lib/fleet-errors';
import { validateForm } from '../lib/forms';
import type { Supabase } from '../lib/supabase';
import { isRetryableError } from '../lib/trip-queue';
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
  /** The QR the document may carry: the INE's (D16-E4) or the constancia's (X1). */
  qrKind: DocumentQrKind | null;
}

/** The official id or constancia whose QR the sheet offers to scan, once it was sent. */
interface QrTarget {
  documentId: string;
  name: string;
  scanned: boolean;
  kind: DocumentQrKind;
}

/** What a photo of these documents is for, kept while the picker is open (X9). */
const pickDetails = z.object({
  requirementId: z.string(),
  expiresOn: z.string().nullable(),
  /** Names the file, so sending it again never makes a second document. */
  fileId: z.uuid(),
});
type PickDetails = z.output<typeof pickDetails>;
const pickOwner = (owner: { type: DocumentOwnerType; id: string }) =>
  `document:${owner.type}:${owner.id}`;

/** What the app says about each QR. */
const QR_COPY = {
  ine: {
    hint: ineQrCopy.hint,
    scan: ineQrCopy.scan,
    scanAgain: ineQrCopy.scanAgain,
    saved: ineQrCopy.saved,
    scanned: appIneQrCopy.scanned,
    notScanned: appIneQrCopy.notScanned,
  },
  csf: {
    hint: csfQrCopy.hint,
    scan: csfQrCopy.scan,
    scanAgain: csfQrCopy.scanAgain,
    saved: csfQrCopy.saved,
    scanned: csfQrCopy.scanned,
    notScanned: csfQrCopy.notScanned,
  },
} satisfies Record<DocumentQrKind, Record<string, string>>;

/**
 * Required documents of one owner (company, unit or operator) as a group,
 * each with its state; tapping one that can be sent opens a sheet to
 * photograph or pick it (and write its expiry date) and send it. Once an
 * official id is sent, the sheet offers to scan the QR on the back of the INE
 * (D16-E4), and so does its row while the document waits for its review. The
 * sheet of the constancia says that the SAT is asked about it, while it is (M3).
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
  const [scanning, setScanning] = useState<{ documentId: string; kind: DocumentQrKind } | null>(
    null,
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { session, profile } = useSession();

  // X9: Android may have ended the app while the camera or the gallery was
  // open. The photo chosen then is sent when its list shows again, and once
  // more the next time if there was no connection.
  const onRecovered = useEffectEvent(async (picked: PickOutcome, details: PickDetails) => {
    if (picked.status === 'invalid') setProblem(documentFileIssueMessages[picked.issue]);
    if (picked.status !== 'picked') return true;
    try {
      await uploadDocument(client, {
        companyId: context.company.id,
        ownerType: owner.type,
        ownerId: owner.id,
        requirementId: details.requirementId,
        file: picked.file,
        expiresOn: details.expiresOn ?? undefined,
        fileId: details.fileId,
      });
    } catch (e) {
      setProblem(fleetErrorMessage(e, fleetErrorCopy.uploadFailed));
      return !isRetryableError(e);
    }
    setNotice(copy.uploaded);
    await onChanged().catch(() => undefined);
    return true;
  });
  const pendingOwner = readOnly ? null : pickOwner(owner);
  useEffect(() => {
    if (pendingOwner) void resumeDocument(pendingOwner, pickDetails, onRecovered);
  }, [pendingOwner]);

  const progress = ownerProgress(context, owner).filter(
    ({ requirement }) => !codes || codes(requirement.code),
  );
  // Read again with the documents: each time the screen is opened.
  const [asksSat, setAsksSat] = useState(false);
  const takesConstancia =
    !readOnly &&
    progress.some(
      ({ requirement, state }) => acceptsCsfQr(requirement.code) && state !== 'pending_review',
    );
  useEffect(() => {
    if (!takesConstancia) return undefined;
    let active = true;
    void loadCsfCheckMode(client).then((mode) => {
      if (active) setAsksSat(mode !== 'off');
    });
    return () => {
      active = false;
    };
  }, [client, context, takesConstancia]);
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
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
      <Group>
        {progress.map(({ requirement, document, state }) => {
          const uploadable = !readOnly && state !== 'pending_review';
          // The same people attach_ine_qr and attach_csf_qr let: the Gerente, or whoever sent it.
          const qrKind = documentQrKind(requirement.code);
          const qr =
            document && state === 'pending_review' && qrKind
              ? {
                  documentId: document.id,
                  name: requirement.name,
                  scanned: (qrKind === 'csf' ? document.csf_qr_url : document.ine_qr_url) !== null,
                  kind: qrKind,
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
                state === 'correction_requested' && document?.review_notes
                  ? copy.correctionReason(document.review_notes)
                  : null,
                state === 'approved' && document?.expires_at
                  ? copy.validUntil(formatDate(document.expires_at))
                  : null,
                qr ? (qr.scanned ? QR_COPY[qr.kind].scanned : QR_COPY[qr.kind].notScanned) : null,
              ]}
              pill={{ label: requirementStateLabels[state], tone: requirementStateTone(state) }}
              onPress={
                uploadable
                  ? () => {
                      setNotice(null);
                      setProblem(null);
                      setTarget({
                        requirementId: requirement.id,
                        name: requirement.name,
                        requiresExpiry: requirement.requires_expiry,
                        selfie: requirement.code === SELFIE_REQUIREMENT,
                        qrKind,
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
            kind={qrTarget.kind}
            scanned={qrTarget.scanned}
            onScan={() => {
              // The camera covers the screen; closing it comes back to the list.
              sheet.current?.close();
              setScanning({ documentId: qrTarget.documentId, kind: qrTarget.kind });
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
            notice={asksSat && target.qrKind === 'csf' ? csfCheckCopy.companyNotice : null}
            onUploaded={async (documentId) => {
              setNotice(copy.uploaded);
              if (target.qrKind) {
                // Its QR comes next, in the same sheet; "Ahora no" leaves it for later.
                setQrTarget({ documentId, name: target.name, scanned: false, kind: target.qrKind });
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
        documentId={scanning?.documentId ?? null}
        kind={scanning?.kind}
        onClose={() => setScanning(null)}
        onSaved={() => {
          const kind = scanning?.kind ?? 'ine';
          setScanning(null);
          setNotice(QR_COPY[kind].saved);
          void onChanged();
        }}
      />
    </>
  );
}

/** "Escanear QR", after sending an official id or a constancia, or from its row. Optional. */
function QrActions({
  kind,
  scanned,
  onScan,
  onLater,
}: {
  kind: DocumentQrKind;
  scanned: boolean;
  onScan: () => void;
  onLater: () => void;
}) {
  return (
    <>
      <Footnote>{QR_COPY[kind].hint}</Footnote>
      <Button
        label={scanned ? QR_COPY[kind].scanAgain : QR_COPY[kind].scan}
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
  notice,
  onUploaded,
}: {
  client: Supabase;
  companyId: string;
  owner: { type: DocumentOwnerType; id: string };
  target: Target;
  /** What the company has to know before it sends this document. */
  notice: string | null;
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
      const fileId = randomUUID();
      const picked = await pickDocument(source, {
        owner: pickOwner(owner),
        details: {
          requirementId: target.requirementId,
          expiresOn: expiry.data ?? null,
          fileId,
        } satisfies PickDetails,
      });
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
        fileId,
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
      {notice ? <Footnote>{notice}</Footnote> : null}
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
