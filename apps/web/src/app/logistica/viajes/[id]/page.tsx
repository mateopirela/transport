import {
  canLogisticsCancelTrip,
  cancellationText,
  cancelLeavesUnitPending,
  chatSenderLabel,
  evidenceStageLabels,
  formatDateTime,
  formatTime,
  incidentKindLabels,
  incidentStatusLabels,
  logisticsTripsCopy,
  toChatMessage,
  tripClosure,
  tripDocumentKindLabels,
  tripProgressCopy,
  unitTypeLabels,
  type IncidentKind,
} from '@transport/shared';
import { ChevronLeft, CircleAlert, FileText } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { Notice } from '@/components/auth-forms';
import { TripChatForm } from '@/components/logistics/trip-chat-form';
import { TripCoverageCard } from '@/components/logistics/trip-coverage-card';
import { TripTimeline } from '@/components/logistics/trip-timeline';
import { PageSection } from '@/components/page-section';
import { AutoRefresh } from '@/components/trips/auto-refresh';
import { TripCancelForm } from '@/components/trips/trip-cancel-form';
import { TripChecklist } from '@/components/trips/trip-checklist';
import { TripMap } from '@/components/trips/trip-map';
import { TripStatusBadge } from '@/components/trips/trip-status-badge';
import { buttonVariants } from '@/components/ui/button';
import { ValueRow } from '@/components/ui/cell';
import { DetailLayout, DetailRail, RailSection } from '@/components/ui/detail-layout';
import { Group } from '@/components/ui/group';
import { PageHeader } from '@/components/ui/page-header';
import { Pill } from '@/components/ui/pill';
import { Tag } from '@/components/ui/tag';
import { groupRow } from '@/components/ui/variants';
import { logisticsContext } from '@/lib/logistics/context';
import { cancelLogisticsTripAction } from '@/lib/logistics/trip-actions';
import { getLogisticsTrip, getLogisticsTripChat } from '@/lib/logistics/trips';
import {
  logisticsChatAttachmentHref,
  logisticsLoadPath,
  logisticsTripFileHref,
  logisticsTripPath,
  paths,
} from '@/lib/routing';
import { incidentStatusTone } from '@/lib/status-tones';
import { mapState, signalTime, tripRefreshMs, type MapState } from '@/lib/trips/tracking';
import { cn } from '@/lib/utils';

const c = logisticsTripsCopy;
const d = c.detail;

export const metadata: Metadata = { title: c.title };

function mapMessage(state: MapState, now: Date): string {
  switch (state.kind) {
    case 'notStarted':
      return d.mapNotStarted;
    case 'finished':
      return d.mapFinished;
    case 'waiting':
      return d.mapWaiting;
    case 'live':
      return d.mapLive(signalTime(state.lastAt, now));
    case 'noSignal':
      return d.mapNoSignal(signalTime(state.since, now));
  }
}

function EmptyLine({ children }: { children: React.ReactNode }) {
  return <p className="border bg-cell px-4 py-3.5 text-subhead text-text-dim">{children}</p>;
}

/**
 * One trip of a brokered load for Logística (L7): who carries it, the map, the
 * timeline, the incidents, the evidence and documents, the closing list and
 * the chat of the contracted trip. In the rail, what decides the page: its
 * state, how it closes and the cancellation (only before it is in transit,
 * L-D3). Postgres decides who reads and writes each part (the principal, or
 * the employee's `trips.view`, `trips.cancel` and `trips.chats`).
 */
export default async function LogisticsTripPage({ params }: PageProps<'/logistica/viajes/[id]'>) {
  const { id } = await params;
  const { supabase, viewer, access } = await logisticsContext(logisticsTripPath(id), ['trips']);
  const data = await getLogisticsTrip(supabase, id);
  if (!data) notFound();
  const { trip, events, incidents, evidence, documents, locations, checklist, conversationId } =
    data;
  const { coverage } = data;

  const canCancel = access.principal || access.permissions.includes('trips.cancel');
  const canChat = access.principal || access.permissions.includes('trips.chats');
  const openIncidents = incidents.filter((incident) => incident.status === 'open').length;
  const messages =
    canChat && conversationId
      ? (await getLogisticsTripChat(supabase, conversationId)).map(toChatMessage)
      : [];

  const now = new Date();
  const last = locations.at(-1);
  const state = mapState(
    { status: trip.status, started_at: trip.startedAt },
    last?.recorded_at ?? null,
    now,
  );
  const refreshMs = tripRefreshMs(state);
  const closure = tripClosure(checklist, trip.costsRegistered);
  const incidentsById = new Map(
    incidents.map((incident) => [
      incident.id,
      { kind: incident.kind as IncidentKind, description: incident.description },
    ]),
  );
  const cancellation =
    trip.status === 'cancelled'
      ? cancellationText(trip.cancellationReasonCode, trip.cancellationReason)
      : null;
  const finished = trip.status === 'closed' || trip.status === 'cancelled';

  return (
    <>
      {refreshMs !== null && <AutoRefresh intervalMs={refreshMs} />}
      <Link
        href={paths.logisticsTrips}
        className={cn(buttonVariants({ variant: 'link' }), 'mb-4 gap-1 text-subhead')}
      >
        <ChevronLeft aria-hidden className="size-4" />
        {d.back}
      </Link>
      <PageHeader
        title={`${trip.origin.city} → ${trip.destination.city}`}
        status={
          <span className="inline-flex flex-wrap items-center gap-2">
            <TripStatusBadge status={trip.status} />
            {openIncidents > 0 && <Tag tone="problem">{c.openIncidents(openIncidents)}</Tag>}
            {trip.delayed && <Tag tone="pending">{c.delayedTag}</Tag>}
          </span>
        }
        description={`${trip.shipperName} · ${trip.carrierName}`}
        action={
          access.principal || access.permissions.includes('loads.view') ? (
            <Link
              href={logisticsLoadPath(trip.loadId)}
              className={buttonVariants({ variant: 'secondary' })}
            >
              {d.load}
            </Link>
          ) : undefined
        }
      />
      {cancellation && (
        <Notice tone="info" className="mb-8">
          {d.cancelledNotice(cancellation)}
        </Notice>
      )}

      <DetailLayout
        rail={
          <div className="space-y-4">
            <DetailRail>
              <RailSection label={tripProgressCopy.label}>
                <TripStatusBadge status={trip.status} />
              </RailSection>
              <RailSection label={c.closure.title}>
                <div className="space-y-2">
                  <Pill tone={closure.ready ? 'done' : 'pending'} role="status">
                    {closure.ready ? c.closure.ready : c.closure.notReady}
                  </Pill>
                  <p className="text-footnote text-text-dim">
                    {closure.pendingEvidence === 0
                      ? c.closure.evidenceDone
                      : c.closure.evidencePending(closure.pendingEvidence)}
                  </p>
                  <p className="text-footnote text-text-dim">
                    {closure.costsRegistered ? c.closure.costsDone : c.closure.costsPending}
                  </p>
                </div>
              </RailSection>
            </DetailRail>
            {canCancel && canLogisticsCancelTrip(trip.status) && (
              <TripCancelForm
                tripId={trip.id}
                action={cancelLogisticsTripAction}
                onTheWay={cancelLeavesUnitPending(trip.status, trip.plate !== null)}
              />
            )}
            {canCancel && !finished && !canLogisticsCancelTrip(trip.status) && (
              <p className="text-footnote text-text-dim">{c.incidents.inTransitHelp}</p>
            )}
          </div>
        }
      >
        <Group label={d.assignment}>
          <ValueRow label={d.client}>{trip.shipperName}</ValueRow>
          <ValueRow label={d.carrier}>{trip.carrierName}</ValueRow>
          <ValueRow label={d.unit}>
            {trip.plate
              ? d.unitValue(trip.unitType ? unitTypeLabels[trip.unitType] : '', trip.plate)
              : d.notAssigned}
          </ValueRow>
          <ValueRow label={d.operator}>{trip.operatorName ?? d.notAssigned}</ValueRow>
          <ValueRow label={d.pickup}>
            {d.window(formatDateTime(trip.pickupStart), formatDateTime(trip.pickupEnd))}
          </ValueRow>
          <ValueRow label={d.delivery}>
            {d.window(formatDateTime(trip.deliveryStart), formatDateTime(trip.deliveryEnd))}
          </ValueRow>
        </Group>

        {coverage && (
          <TripCoverageCard
            tripId={trip.id}
            coverage={coverage}
            policyPath={
              documents.find((doc) => doc.id === coverage.document_id)?.storage_path ?? null
            }
          />
        )}

        <PageSection title={d.mapTitle}>
          <TripMap
            origin={{ lat: trip.origin.lat, lng: trip.origin.lng, label: d.origin }}
            destination={{
              lat: trip.destination.lat,
              lng: trip.destination.lng,
              label: d.destination,
            }}
            trail={locations.map((p) => ({ lat: p.latitude, lng: p.longitude }))}
          />
          <p
            className={cn(
              'flex items-center gap-1.5 text-subhead',
              state.kind === 'noSignal' ? 'text-red-text' : 'text-text',
            )}
            role="status"
          >
            {state.kind === 'noSignal' && <CircleAlert aria-hidden className="size-4 shrink-0" />}
            {mapMessage(state, now)}
          </p>
        </PageSection>

        <div className="grid gap-8 xl:grid-cols-2 xl:items-start">
          <PageSection title={d.timeline}>
            <TripTimeline events={events} incidents={incidentsById} />
          </PageSection>

          <PageSection title={c.incidents.title} description={c.incidents.description}>
            {incidents.length === 0 ? (
              <EmptyLine>{c.incidents.empty}</EmptyLine>
            ) : (
              <Group>
                <ul>
                  {incidents.map((incident) => (
                    <li key={incident.id} className={cn(groupRow, 'space-y-1 px-4 py-3')}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-subhead font-semibold text-text">
                          {incidentKindLabels[incident.kind]}
                        </p>
                        <Pill tone={incidentStatusTone(incident.status)}>
                          {incidentStatusLabels[incident.status]}
                        </Pill>
                      </div>
                      <p className="text-footnote text-text-dim">{incident.description}</p>
                      <p className="text-meta text-text-dim">
                        {c.incidents.occurredAt(formatDateTime(incident.occurred_at))}
                      </p>
                      {incident.resolution && (
                        <p className="text-footnote text-text">
                          {c.incidents.resolution(incident.resolution)}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              </Group>
            )}
          </PageSection>
        </div>

        <PageSection title={c.closure.title} description={c.closure.description}>
          <TripChecklist rows={checklist} />
        </PageSection>

        <PageSection title={d.evidence}>
          {evidence.length === 0 ? (
            <EmptyLine>{d.evidenceEmpty}</EmptyLine>
          ) : (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {evidence.map((photo) => (
                <li key={photo.id} className="overflow-hidden border bg-cell">
                  <a
                    href={logisticsTripFileHref('evidencia', photo.storage_path)}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={d.evidenceOpen}
                    className="block aspect-4/3 bg-surface-high focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-text"
                  >
                    {/* The viewer route redirects to a short-lived signed URL of the private
                        bucket, so the src stays stable across refreshes; next/image cannot cache it. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={logisticsTripFileHref('evidencia', photo.storage_path)}
                      alt={evidenceStageLabels[photo.stage]}
                      className="h-full w-full object-cover"
                      loading="lazy"
                    />
                  </a>
                  <p className="space-y-0.5 px-3 py-2.5">
                    <span className="block text-subhead font-semibold text-text">
                      {evidenceStageLabels[photo.stage]}
                    </span>
                    <span className="block text-meta text-text-dim">
                      {d.capturedAt(formatDateTime(photo.captured_at))}
                    </span>
                  </p>
                </li>
              ))}
            </ul>
          )}
        </PageSection>

        <PageSection title={d.documents}>
          {documents.length === 0 ? (
            <EmptyLine>{d.documentsEmpty}</EmptyLine>
          ) : (
            <Group>
              <ul>
                {documents.map((doc) => (
                  <li key={doc.id} className={groupRow}>
                    <a
                      href={logisticsTripFileHref('documentos', doc.storage_path)}
                      target="_blank"
                      rel="noreferrer"
                      className="flex min-h-table-row items-center gap-3 px-4 py-2.5 transition-colors hover:bg-bg focus-visible:bg-bg focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-text"
                    >
                      <FileText aria-hidden className="size-4.5 shrink-0 text-text-dim" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-subhead font-medium text-accent-text">
                          {tripDocumentKindLabels[doc.kind]} · {doc.file_name}
                        </span>
                        <span className="block text-meta text-text-dim">
                          {d.uploadedAt(formatDateTime(doc.created_at))}
                        </span>
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </Group>
          )}
        </PageSection>

        {canChat && (
          <PageSection title={c.chat.title} description={c.chat.description}>
            {conversationId === null ? (
              <EmptyLine>{c.chat.noAccess}</EmptyLine>
            ) : (
              <div className="space-y-4">
                {messages.length === 0 ? (
                  <EmptyLine>{c.chat.empty}</EmptyLine>
                ) : (
                  <ol className="space-y-3 border bg-cell px-4 py-4">
                    {messages.map((message) => (
                      <li key={message.id} className="space-y-0.5">
                        <p className="text-footnote text-text-dim">
                          <span className="font-semibold text-text">
                            {chatSenderLabel(message, viewer.userId)}
                          </span>{' '}
                          <time dateTime={message.created_at}>
                            {formatTime(message.created_at)}
                          </time>
                        </p>
                        {message.body && (
                          <p className="text-subhead whitespace-pre-wrap text-text">
                            {message.body}
                          </p>
                        )}
                        {message.attachments.map((file) => (
                          <a
                            key={file.path}
                            href={logisticsChatAttachmentHref(file.path)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="block text-footnote text-accent-text underline-offset-4 hover:underline"
                          >
                            {file.name ?? file.path}
                          </a>
                        ))}
                      </li>
                    ))}
                  </ol>
                )}
                {openIncidents > 0 ? (
                  <TripChatForm tripId={trip.id} />
                ) : (
                  <p className="text-footnote text-text-dim">{c.chat.readOnly}</p>
                )}
              </div>
            )}
          </PageSection>
        )}
      </DetailLayout>
    </>
  );
}
