import type { ReactElement } from 'react';

export interface AvailableTruck {
  id: string;
  plate: string;
  truckType: string;
  carrierName: string;
  capacityKg?: number | null;
  location?: string | null;
}

export interface AvailableTrucksCopy {
  title: string;
  description: string;
  empty: string;
  columns: {
    plate: string;
    type: string;
    carrier: string;
    capacity: string;
    location: string;
  };
  capacityUnit: string;
  unknownValue: string;
}

export interface AvailableTrucksProps {
  trucks: readonly AvailableTruck[];
  copy: AvailableTrucksCopy;
}

function formatCapacity(
  capacityKg: number | null | undefined,
  unit: string,
  fallback: string,
): string {
  if (capacityKg === null || capacityKg === undefined) {
    return fallback;
  }
  return `${new Intl.NumberFormat('es-MX').format(capacityKg)} ${unit}`;
}

/**
 * Read-only list of trucks marked as available. It intentionally exposes no
 * fleet administration actions: Logística can only look at availability.
 */
export function AvailableTrucks({ trucks, copy }: AvailableTrucksProps): ReactElement {
  return (
    <section aria-labelledby="available-trucks-title" className="space-y-3">
      <header className="space-y-1">
        <h2 id="available-trucks-title" className="text-lg font-semibold">
          {copy.title}
        </h2>
        <p className="text-sm text-muted-foreground">{copy.description}</p>
      </header>

      {trucks.length === 0 ? (
        <p className="rounded-md border p-4 text-sm text-muted-foreground">{copy.empty}</p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted/50">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  {copy.columns.plate}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {copy.columns.type}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {copy.columns.carrier}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {copy.columns.capacity}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {copy.columns.location}
                </th>
              </tr>
            </thead>
            <tbody>
              {trucks.map((truck) => (
                <tr key={truck.id} className="border-t">
                  <td className="px-3 py-2 font-mono">{truck.plate}</td>
                  <td className="px-3 py-2">{truck.truckType}</td>
                  <td className="px-3 py-2">{truck.carrierName}</td>
                  <td className="px-3 py-2">
                    {formatCapacity(truck.capacityKg, copy.capacityUnit, copy.unknownValue)}
                  </td>
                  <td className="px-3 py-2">{truck.location ?? copy.unknownValue}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}