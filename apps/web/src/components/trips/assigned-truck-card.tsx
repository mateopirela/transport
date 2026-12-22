import {
  assignedTruckCopy as c,
  assignedTruckLines,
  type AssignedTruck,
  type VerificationStatus,
} from '@transport/shared';

import { VerificationBadge } from '@/components/offers/offer-board';
import { ValueRow } from '@/components/ui/cell';
import { Empty } from '@/components/ui/empty';
import { Group } from '@/components/ui/group';

/**
 * The truck assigned to the client's trip (N5): type, size, plates, carrier,
 * operator, camera and GPS (client_assigned_truck). What the carrier did not
 * record says so, and camera and GPS say whose word they are. Without a truck
 * it says that there is none yet, under the carrier that took the trip.
 */
export function AssignedTruckCard({
  truck,
  carrier = null,
  cancelled = false,
}: {
  truck: AssignedTruck | null;
  /** The carrier of the trip and its verification, known before there is a truck. */
  carrier?: { name: string; status: VerificationStatus } | null;
  cancelled?: boolean;
}) {
  if (!truck) {
    return (
      <Group label={c.title} data-testid="assigned-truck">
        {carrier && (
          <ValueRow label={c.carrier}>
            <CarrierValue name={carrier.name} status={carrier.status} />
          </ValueRow>
        )}
        <Empty
          variant="plain"
          title={cancelled ? c.noneCancelled : c.none}
          description={cancelled ? undefined : c.noneHint}
        />
      </Group>
    );
  }
  const lines = assignedTruckLines(truck);
  const incomplete = lines.some((line) => line.value === null);
  return (
    <Group
      label={c.title}
      footer={incomplete ? `${c.missingHint} ${c.declared}` : c.declared}
      data-testid="assigned-truck"
    >
      {lines.map(({ key, label, value }) => (
        <ValueRow key={key} label={label}>
          {value === null ? (
            <span className="font-normal text-text-dim">{c.missing}</span>
          ) : key === 'carrier' && carrier ? (
            <CarrierValue name={value} status={carrier.status} />
          ) : (
            value
          )}
        </ValueRow>
      ))}
    </Group>
  );
}

function CarrierValue({ name, status }: { name: string; status: VerificationStatus }) {
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-2">
      {name}
      <VerificationBadge status={status} />
    </span>
  );
}
