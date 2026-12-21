import {
  formatDateTime,
  incidentKindLabels,
  logisticsTripsCopy,
  tripEventTypeLabels,
  type IncidentKind,
  type TripEventType,
} from '@transport/shared';

import { cn } from '@/lib/utils';

const c = logisticsTripsCopy.detail;

export interface TimelineEvent {
  id: string;
  event_type: TripEventType;
  occurred_at: string;
  estimated_unload_end_at: string | null;
  incident_id: string | null;
  notes: string | null;
  received_by_name: string | null;
}

/** The timeline of a trip (D11), oldest first; the latest event is where the trip is now. */
export function TripTimeline({
  events,
  incidents,
}: {
  events: readonly TimelineEvent[];
  incidents: ReadonlyMap<string, { kind: IncidentKind; description: string }>;
}) {
  if (events.length === 0) {
    return (
      <p className="border bg-cell px-4 py-3.5 text-subhead text-text-dim">{c.timelineEmpty}</p>
    );
  }
  return (
    <ol className="border bg-cell px-5 py-4">
      {events.map((event, index) => {
        const incident = event.incident_id ? incidents.get(event.incident_id) : null;
        const current = index === events.length - 1;
        return (
          <li key={event.id} className="relative pb-5 pl-6 last:pb-0">
            {!current && (
              <span
                aria-hidden
                className="absolute top-4 -bottom-0.5 left-0.75 w-px bg-separator"
              />
            )}
            <span
              aria-hidden
              className={cn(
                'absolute top-1.5 left-0 size-2 rounded-full',
                current ? 'bg-accent' : 'bg-control',
              )}
            />
            <div className="space-y-0.5">
              <p
                className={cn('text-subhead text-text', current ? 'font-semibold' : 'font-medium')}
              >
                {tripEventTypeLabels[event.event_type]}
              </p>
              <time className="block text-meta text-text-dim" dateTime={event.occurred_at}>
                {formatDateTime(event.occurred_at)}
              </time>
              {event.estimated_unload_end_at && (
                <p className="text-footnote text-text">
                  {c.estimate(formatDateTime(event.estimated_unload_end_at))}
                </p>
              )}
              {incident && event.event_type === 'incident_reported' && (
                <p className="text-footnote text-text-dim">
                  {c.incidentLine(incidentKindLabels[incident.kind], incident.description)}
                </p>
              )}
              {event.received_by_name && (
                <p className="text-footnote text-text">{c.receivedBy(event.received_by_name)}</p>
              )}
              {event.notes && <p className="text-footnote text-text-dim">{event.notes}</p>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
