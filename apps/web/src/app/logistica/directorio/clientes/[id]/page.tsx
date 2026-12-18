import Link from "next/link";
import { notFound } from "next/navigation";
import { logistics as copy } from "@transport/shared/copy";

import { requireLogisticsPermission } from "@/lib/logistics/context";
import { getDirectoryClientProfile } from "@/lib/logistics/directory";

export const dynamic = "force-dynamic";

const currency = new Intl.NumberFormat("es-MX", {
  style: "currency",
  currency: "MXN",
});

const dateFormat = new Intl.DateTimeFormat("es-MX", {
  dateStyle: "medium",
});

function formatMoney(value: number | null | undefined): string {
  return currency.format(value ?? 0);
}

function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : dateFormat.format(date);
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string | number;
  tone?: "warn";
}) {
  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-4">
      <p className="text-xs uppercase tracking-wide text-neutral-500">
        {label}
      </p>
      <p
        className={`mt-1 text-xl font-semibold ${
          tone === "warn" ? "text-red-600" : "text-neutral-900"
        }`}
      >
        {value}
      </p>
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

function Empty({ text }: { text: string }) {
  return <p className="text-sm text-neutral-500">{text}</p>;
}

export default async function LogisticsClientProfilePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireLogisticsPermission("directory");

  const { id } = await params;
  const profile = await getDirectoryClientProfile(id);
  if (!profile) notFound();

  const { stats } = profile;

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <Link
          href="/logistica/directorio"
          className="text-sm text-neutral-600 underline"
        >
          {copy.directory.backToDirectory}
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold text-neutral-900">
            {profile.name}
          </h1>
          <span
            className={`rounded-full px-2 py-0.5 text-xs font-medium ${
              profile.verified
                ? "bg-green-100 text-green-800"
                : "bg-amber-100 text-amber-800"
            }`}
          >
            {profile.verified
              ? copy.directory.verified
              : copy.directory.unverified}
          </span>
        </div>
        <p className="text-sm text-neutral-600">
          {[profile.city, profile.contactEmail, profile.phone]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>

      <Section title={copy.directory.statsTitle}>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label={copy.directory.totalTrips} value={stats.totalTrips} />
          <Stat label={copy.directory.activeTrips} value={stats.activeTrips} />
          <Stat
            label={copy.directory.completedTrips}
            value={stats.completedTrips}
          />
          <Stat
            label={copy.directory.incidents}
            value={stats.incidents}
            tone={stats.incidents > 0 ? "warn" : undefined}
          />
          <Stat
            label={copy.directory.billedTotal}
            value={formatMoney(stats.billedTotal)}
          />
          <Stat
            label={copy.directory.pendingPayments}
            value={formatMoney(stats.pendingPayments)}
          />
          <Stat
            label={copy.directory.overduePayments}
            value={formatMoney(stats.overduePayments)}
            tone={stats.overduePayments > 0 ? "warn" : undefined}
          />
        </div>
      </Section>

      <Section title={copy.directory.frequentRoutes}>
        {profile.frequentRoutes.length === 0 ? (
          <Empty text={copy.directory.emptyRoutes} />
        ) : (
          <ul className="divide-y divide-neutral-200 rounded-lg border border-neutral-200 bg-white">
            {profile.frequentRoutes.map((route) => (
              <li
                key={`${route.origin}-${route.destination}`}
                className="flex items-center justify-between px-4 py-2 text-sm"
              >
                <span>
                  {route.origin} → {route.destination}
                </span>
                <span className="text-neutral-500">{route.trips}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title={copy.directory.tripsTitle}>
        {profile.trips.length === 0 ? (
          <Empty text={copy.directory.emptyTrips} />
        ) : (
          <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-neutral-50 text-xs uppercase text-neutral-500">
                <tr>
                  <th className="px-4 py-2">{copy.directory.colRoute}</th>
                  <th className="px-4 py-2">{copy.directory.colCarrier}</th>
                  <th className="px-4 py-2">{copy.directory.colDate}</th>
                  <th className="px-4 py-2">{copy.directory.colStatus}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {profile.trips.map((trip) => (
                  <tr key={trip.id}>
                    <td className="px-4 py-2">
                      <Link
                        href={`/logistica/viajes?trip=${trip.id}`}
                        className="underline"
                      >
                        {trip.origin} → {trip.destination}
                      </Link>
                    </td>
                    <td className="px-4 py-2">{trip.carrierName ?? "—"}</td>
                    <td className="px-4 py-2">{formatDate(trip.date)}</td>
                    <td className="px-4 py-2">{trip.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section title={copy.directory.historyTitle}>
        {profile.history.length === 0 ? (
          <Empty text={copy.directory.emptyHistory} />
        ) : (
          <ul className="space-y-2">
            {profile.history.map((entry) => (
              <li
                key={entry.id}
                className="rounded-lg border border-neutral-200 bg-white px-4 py-2 text-sm"
              >
                <span className="text-neutral-500">{formatDate(entry.at)}</span>
                {" · "}
                {entry.description}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title={copy.directory.billingTitle}>
        {profile.invoices.length === 0 ? (
          <Empty text={copy.directory.emptyInvoices} />
        ) : (
          <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-neutral-50 text-xs uppercase text-neutral-500">
                <tr>
                  <th className="px-4 py-2">{copy.directory.colInvoice}</th>
                  <th className="px-4 py-2">{copy.directory.colAmount}</th>
                  <th className="px-4 py-2">{copy.directory.colDueDate}</th>
                  <th className="px-4 py-2">{copy.directory.colStatus}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {profile.invoices.map((invoice) => (
                  <tr key={invoice.id}>
                    <td className="px-4 py-2">{invoice.folio ?? invoice.id}</td>
                    <td className="px-4 py-2">{formatMoney(invoice.amount)}</td>
                    <td className="px-4 py-2">{formatDate(invoice.dueDate)}</td>
                    <td className="px-4 py-2">{invoice.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section title={copy.directory.documentsTitle}>
        {profile.documents.length === 0 ? (
          <Empty text={copy.directory.emptyDocuments} />
        ) : (
          <ul className="divide-y divide-neutral-200 rounded-lg border border-neutral-200 bg-white">
            {profile.documents.map((doc) => (
              <li
                key={doc.id}
                className="flex items-center justify-between px-4 py-2 text-sm"
              >
                <span>
                  {doc.url ? (
                    <a
                      href={doc.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline"
                    >
                      {doc.name}
                    </a>
                  ) : (
                    doc.name
                  )}
                  <span className="ml-2 text-neutral-500">{doc.kind}</span>
                </span>
                <span className="text-neutral-500">
                  {formatDate(doc.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}