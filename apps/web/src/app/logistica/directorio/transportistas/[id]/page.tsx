import Link from "next/link";
import { notFound } from "next/navigation";

import { logisticsCopy } from "@transport/shared";

import { requireLogisticsPermission } from "@/lib/logistics/context";
import { getCarrierDirectoryDetail } from "@/lib/logistics/directory";

export const dynamic = "force-dynamic";

const dateFormatter = new Intl.DateTimeFormat("es-MX", {
  dateStyle: "medium",
  timeZone: "America/Monterrey",
});

const dateTimeFormatter = new Intl.DateTimeFormat("es-MX", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "America/Monterrey",
});

function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : dateFormatter.format(date);
}

function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : dateTimeFormatter.format(date);
}

function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return `${Math.round(value * 100)}%`;
}

function isExpired(value: string | null | undefined): boolean {
  if (!value) return false;
  const date = new Date(value);
  return !Number.isNaN(date.getTime()) && date.getTime() < Date.now();
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-4">
      <dt className="text-sm text-neutral-500">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold text-neutral-900">{value}</dd>
    </div>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold text-neutral-900">{title}</h2>
      {children}
    </section>
  );
}

function EmptyState({ message }: { message: string }) {
  return (
    <p className="rounded-lg border border-dashed border-neutral-300 p-4 text-sm text-neutral-500">
      {message}
    </p>
  );
}

export default async function CarrierDirectoryDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  await requireLogisticsPermission("directory");

  const carrier = await getCarrierDirectoryDetail(id);
  if (!carrier) notFound();

  const copy = logisticsCopy.directory.carrierDetail;

  const fleet = carrier.fleet ?? [];
  const units = carrier.units ?? [];
  const documents = carrier.documents ?? [];
  const insurance = carrier.insurance ?? [];
  const trips = carrier.trips ?? [];
  const compliance = carrier.compliance;

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <Link
          href="/logistica/directorio"
          className="text-sm text-neutral-500 hover:text-neutral-900"
        >
          {copy.back}
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold text-neutral-900">
            {carrier.name}
          </h1>
          <span
            className={
              carrier.verified
                ? "rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-800"
                : "rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800"
            }
          >
            {carrier.verified ? copy.verified : copy.notVerified}
          </span>
        </div>
        {carrier.location ? (
          <p className="text-sm text-neutral-500">{carrier.location}</p>
        ) : null}
      </div>

      <dl className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <Stat label={copy.totalUnits} value={carrier.total_units ?? units.length} />
        <Stat label={copy.availableUnits} value={carrier.available_units ?? 0} />
        <Stat label={copy.activeUnits} value={carrier.active_units ?? 0} />
        <Stat
          label={copy.deliveryCompliance}
          value={formatPercent(compliance?.on_time_rate)}
        />
      </dl>

      <Section title={copy.fleetTitle}>
        {fleet.length === 0 ? (
          <EmptyState message={copy.fleetEmpty} />
        ) : (
          <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-neutral-50 text-neutral-500">
                <tr>
                  <th className="px-4 py-2 font-medium">{copy.unitType}</th>
                  <th className="px-4 py-2 font-medium">{copy.total}</th>
                  <th className="px-4 py-2 font-medium">{copy.available}</th>
                  <th className="px-4 py-2 font-medium">{copy.active}</th>
                </tr>
              </thead>
              <tbody>
                {fleet.map((row) => (
                  <tr key={row.unit_type} className="border-t border-neutral-100">
                    <td className="px-4 py-2">{row.unit_type}</td>
                    <td className="px-4 py-2">{row.total}</td>
                    <td className="px-4 py-2">{row.available}</td>
                    <td className="px-4 py-2">{row.active}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section title={copy.authorizedUnitsTitle}>
        <p className="text-sm text-neutral-500">{copy.locationNotice}</p>
        {units.length === 0 ? (
          <EmptyState message={copy.authorizedUnitsEmpty} />
        ) : (
          <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-neutral-50 text-neutral-500">
                <tr>
                  <th className="px-4 py-2 font-medium">{copy.plate}</th>
                  <th className="px-4 py-2 font-medium">{copy.unitType}</th>
                  <th className="px-4 py-2 font-medium">{copy.status}</th>
                  <th className="px-4 py-2 font-medium">{copy.location}</th>
                  <th className="px-4 py-2 font-medium">{copy.lastUpdate}</th>
                </tr>
              </thead>
              <tbody>
                {units.map((unit) => (
                  <tr key={unit.id} className="border-t border-neutral-100">
                    <td className="px-4 py-2 font-medium">{unit.plate}</td>
                    <td className="px-4 py-2">{unit.unit_type}</td>
                    <td className="px-4 py-2">{unit.status}</td>
                    <td className="px-4 py-2">
                      {unit.location
                        ? `${unit.location.lat.toFixed(4)}, ${unit.location.lng.toFixed(4)}`
                        : copy.noAuthorizedLocation}
                    </td>
                    <td className="px-4 py-2">
                      {formatDateTime(unit.location?.recorded_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section title={copy.complianceTitle}>
        <dl className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <Stat
            label={copy.tripsCompleted}
            value={compliance?.completed_trips ?? 0}
          />
          <Stat
            label={copy.tripsOnTime}
            value={compliance?.on_time_trips ?? 0}
          />
          <Stat label={copy.tripsLate} value={compliance?.late_trips ?? 0} />
          <Stat label={copy.incidents} value={compliance?.incidents ?? 0} />
        </dl>
      </Section>

      <Section title={copy.documentsTitle}>
        {documents.length === 0 ? (
          <EmptyState message={copy.documentsEmpty} />
        ) : (
          <ul className="divide-y divide-neutral-100 rounded-lg border border-neutral-200 bg-white">
            {documents.map((doc) => {
              const expired = isExpired(doc.expires_at);
              return (
                <li
                  key={doc.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm"
                >
                  <span className="font-medium">{doc.kind}</span>
                  <span className="text-neutral-500">
                    {doc.status} · {copy.expires} {formatDate(doc.expires_at)}
                  </span>
                  {expired ? (
                    <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-800">
                      {copy.expired}
                    </span>
                  ) : doc.status === "pending" ? (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                      {copy.pending}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      <Section title={copy.insuranceTitle}>
        {insurance.length === 0 ? (
          <EmptyState message={copy.insuranceEmpty} />
        ) : (
          <ul className="divide-y divide-neutral-100 rounded-lg border border-neutral-200 bg-white">
            {insurance.map((policy) => {
              const expired = isExpired(policy.expires_at);
              return (
                <li
                  key={policy.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm"
                >
                  <span className="font-medium">{policy.kind}</span>
                  <span className="text-neutral-500">
                    {policy.status} · {copy.expires}{" "}
                    {formatDate(policy.expires_at)}
                  </span>
                  {expired ? (
                    <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-800">
                      {copy.expired}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      <Section title={copy.tripsTitle}>
        {trips.length === 0 ? (
          <EmptyState message={copy.tripsEmpty} />
        ) : (
          <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-neutral-50 text-neutral-500">
                <tr>
                  <th className="px-4 py-2 font-medium">{copy.route}</th>
                  <th className="px-4 py-2 font-medium">{copy.status}</th>
                  <th className="px-4 py-2 font-medium">{copy.date}</th>
                  <th className="px-4 py-2 font-medium" />
                </tr>
              </thead>
              <tbody>
                {trips.map((trip) => (
                  <tr key={trip.id} className="border-t border-neutral-100">
                    <td className="px-4 py-2">
                      {trip.origin} → {trip.destination}
                    </td>
                    <td className="px-4 py-2">{trip.status}</td>
                    <td className="px-4 py-2">
                      {formatDate(trip.pickup_at)}
                    </td>
                    <td className="px-4 py-2 text-right">
                      <Link
                        href={`/logistica/viajes?trip=${trip.id}`}
                        className="text-blue-700 hover:underline"
                      >
                        {copy.viewTrip}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </div>
  );
}