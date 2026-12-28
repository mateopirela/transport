import {
  canAddTripDocuments,
  carrierTripsCopy,
  formatDateTime,
  tripDocumentFileIssue,
  TRIP_DOCUMENT_KINDS,
  tripDocumentKindLabels,
  toOptions,
  type CargoInsuranceState,
  type TripChecklistRow,
  type TripDocumentKind,
  type TripStatus,
} from '@transport/shared';
import { randomUUID } from 'expo-crypto';
import * as Linking from 'expo-linking';
import { useEffect, useEffectEvent, useState } from 'react';
import { z } from 'zod';

import { carrierTripErrorMessage } from '../lib/carrier-trip-errors';
import { tripDocumentUrl, uploadTripDocument, type TripDocument } from '../lib/carrier-trips-api';
import {
  pickDocument,
  resumeDocument,
  type PickOutcome,
  type PickSource,
} from '../lib/document-upload';
import type { Supabase } from '../lib/supabase';
import { isRetryableError } from '../lib/trip-queue';
import { ChoiceCell } from './choice-cell';
import type { IconName } from './icons';
import { TripChecklist } from './trip-checklist';
import { Cell, Footnote, Group, groupInset, Notice, SectionHeader, TextCell } from './ui';

const copy = carrierTripsCopy.documents;

/** Who asks for a photo while the picker is open (X9, lib/pending-pick.ts). */
/** `fileId` names the file, so sending it again never makes a second document. */
const pickDetails = z.object({ kind: z.enum(TRIP_DOCUMENT_KINDS), fileId: z.uuid() });
type PickDetails = z.output<typeof pickDetails>;
const pickOwner = (tripId: string) => `trip-document:${tripId}`;

const SOURCES: { source: PickSource; label: string; icon: IconName }[] = [
  { source: 'pdf', label: copy.uploadPdf, icon: 'document' },
  { source: 'camera', label: copy.uploadCamera, icon: 'camera' },
  { source: 'library', label: copy.uploadLibrary, icon: 'image' },
];

/**
 * Documents of the trip (B20, D22): the checklist of what the trip needs by
 * stage, the files uploaded so far and the upload of the kinds the carrier
 * side registers (service order, Carta Porte, invoice, others). The shipper
 * uploads the service order from the web; the operator reads them. D09: they
 * are only stored, never issued or validated.
 */
export function TripDocumentsSection({
  client,
  tripId,
  status,
  documents,
  checklist,
  uploadableKinds,
  cargoInsurance = null,
  onChanged,
}: {
  client: Supabase;
  tripId: string;
  status: TripStatus;
  documents: readonly TripDocument[];
  checklist: readonly TripChecklistRow[];
  /** Kinds the carrier may upload (trip_document_requirements), in order. */
  uploadableKinds: readonly TripDocumentKind[];
  /** The cargo insurance of the trip (I1), for its row of the checklist. */
  cargoInsurance?: CargoInsuranceState | null;
  onChanged: () => Promise<void>;
}) {
  const [kind, setKind] = useState<TripDocumentKind | undefined>(uploadableKinds[0]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'info' | 'danger'; text: string } | null>(null);

  async function upload(source: PickSource) {
    if (!kind) return;
    setMessage(null);
    let picked: PickOutcome;
    const details: PickDetails = { kind, fileId: randomUUID() };
    try {
      // The trip-documents bucket rules (15 MB, PDF or image), not the company documents' ones.
      picked = await pickDocument(
        source,
        { owner: pickOwner(tripId), details },
        tripDocumentFileIssue,
      );
    } catch {
      setMessage({ tone: 'danger', text: copy.pickFailed });
      return;
    }
    await send(picked, details);
  }

  /** Sends what was picked as a trip document, or says why not; false when it may go later. */
  async function send(picked: PickOutcome, { kind, fileId }: PickDetails): Promise<boolean> {
    if (picked.status === 'cancelled') return true;
    if (picked.status === 'denied') {
      setMessage({ tone: 'danger', text: copy.cameraDenied });
      return true;
    }
    if (picked.status === 'invalid') {
      setMessage({ tone: 'danger', text: copy.fileIssues[picked.issue] });
      return true;
    }
    setBusy(true);
    try {
      await uploadTripDocument(client, { tripId, kind, file: picked.file, fileId });
    } catch (e) {
      setMessage({ tone: 'danger', text: carrierTripErrorMessage(e) });
      setBusy(false);
      return !isRetryableError(e);
    }
    setMessage({ tone: 'info', text: copy.uploaded });
    await onChanged().catch(() => undefined);
    setBusy(false);
    return true;
  }

  // X9: Android may have ended the app while the camera or the gallery was open.
  const onRecovered = useEffectEvent(send);
  useEffect(() => {
    void resumeDocument(pickOwner(tripId), pickDetails, onRecovered, tripDocumentFileIssue);
  }, [tripId]);

  async function open(document: TripDocument) {
    try {
      await Linking.openURL(await tripDocumentUrl(client, document.storage_path));
    } catch {
      setMessage({ tone: 'danger', text: copy.openFailed });
    }
  }

  const canAdd = canAddTripDocuments(status) && uploadableKinds.length > 0;
  return (
    <>
      <SectionHeader title={copy.title} />
      <Footnote>{copy.help}</Footnote>
      <TripChecklist rows={checklist} cargoInsurance={cargoInsurance} />
      <SectionHeader title={copy.files} />
      {documents.length === 0 ? (
        <Group>
          <TextCell tone="dim">{copy.empty}</TextCell>
        </Group>
      ) : (
        <Group inset={groupInset.icon}>
          {documents.map((d) => (
            <Cell
              key={d.id}
              role="link"
              icon="document"
              title={tripDocumentKindLabels[d.kind]}
              subtitle={`${d.file_name} · ${copy.uploadedAt(formatDateTime(d.created_at))}`}
              onPress={() => void open(d)}
            />
          ))}
        </Group>
      )}
      {canAdd ? (
        <Group inset={groupInset.icon}>
          <ChoiceCell
            label={copy.kind}
            options={toOptions(uploadableKinds, tripDocumentKindLabels)}
            value={kind}
            onChange={(next) => {
              if (next) setKind(next);
            }}
          />
          {SOURCES.map(({ source, label, icon }) => (
            <Cell
              key={source}
              icon={icon}
              title={busy ? copy.uploading : label}
              disabled={busy || !kind}
              onPress={() => void upload(source)}
            />
          ))}
        </Group>
      ) : canAddTripDocuments(status) ? null : (
        <Group>
          <TextCell tone="dim">{copy.cancelled}</TextCell>
        </Group>
      )}
      {message ? (
        <Notice tone={message.tone === 'info' ? 'done' : 'danger'}>{message.text}</Notice>
      ) : null}
    </>
  );
}
