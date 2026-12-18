import Link from "next/link";
import { copy } from "@transport/shared";
import {
  listDirectoryCarriers,
  listDirectoryClients,
} from "@/lib/logistics/directory";
import { requireLogisticsPermission } from "@/lib/logistics/context";

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

const PAGE_SIZE = 20;

function first(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

function parsePage(value: string): number {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

const mxn = new Intl.NumberFormat("es-MX", {
  style: "currency",
  currency: "MXN",
});

// Amounts coming from the directory aggregates are integer cents.
function formatCents(cents: number | null | undefined): string {
  return mxn.format((cents ?? 0) / 100);
}

function buildHref(
  tab: string,
  params: Record<string, string>,
  page: number,
): string {
  const qs = new URLSearchParams();
  qs.set("tab", tab);
  for (const [key, value] of Object.entries(params)) {
    if (value) qs.set(key, value);
  }
  if (page > 1) qs.set("page", String(page));
  return `/logistica/directorio?${qs.toString()}`;
}

export default async function DirectorioPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  await requireLogisticsPermission("directory");

  const sp = await searchParams;
  const tab = first(sp.tab) === "transportistas" ? "transportistas" : "clientes";
  const page = parsePage(first(sp.page));

  const text = copy.logistics.directory;

  const filters = {
    name: first(sp.name),
    location: first(sp.location),
    verification: first(sp.verification),
    trips: first(sp.trips),
    unitType: first(sp.unitType),
    availability: first(sp.availability),
  };

  const tabClass = (active: boolean) =>
    `rounded-md px-4 py-2 text-sm font-medium ${
      active
        ? "bg-primary text-primary-foreground"
        : "border border-border text-foreground hover:bg-muted"
    }`;

  const inputClass =
    "h-9 rounded-md border border-border bg-background px-3 text-sm";

  const clients =
    tab === "clientes"
      ? await listDirectoryClients({
          name: filters.name,
          location: filters.location,
          verification: filters.verification,
          trips: filters.trips,
          page,
          pageSize: PAGE_SIZE,
        })
      : null;

  const carriers =
    tab === "transportistas"
      ? await listDirectoryCarriers({
          name: filters.name,
          location: filters.location,
          verification: filters.verification,
          trips: filters.trips,
          unitType: filters.unitType,
          availability: filters.availability,
          page,
          pageSize: PAGE_SIZE,
        })
      : null;

  const total = clients?.total ?? carriers?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const activeParams: Record<string, string> =
    tab === "clientes"
      ? {
          name: filters.name,
          location: filters.location,
          verification: filters.verification,
          trips: filters.trips,
        }
      : {
          name: filters.name,
          location: filters.location,
          verification: filters.verification,
          trips: filters.trips,
          unitType: filters.unitType,
          availability: filters.availability,
        };

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold">{text.title}</h1>
        <p className="text-sm text-muted-foreground">{text.subtitle}</p>
      </header>

      <nav className="flex gap-2" aria-label={text.title}>
        <Link
          href="/logistica/directorio?tab=clientes"
          className={tabClass(tab === "clientes")}
          aria-current={tab === "clientes" ? "page" : undefined}
        >
          {text.tabs.clients}
        </Link>
        <Link
          href="/logistica/directorio?tab=transportistas"
          className={tabClass(tab === "transportistas")}
          aria-current={tab === "transportistas" ? "page" : undefined}
        >
          {text.tabs.carriers}
        </Link>
      </nav>

      <form
        method="get"
        action="/logistica/directorio"
        className="flex flex-wrap items-end gap-3"
      >
        <input type="hidden" name="tab" value={tab} />
        <label className="flex flex-col gap-1 text-sm">
          <span>{text.filters.name}</span>
          <input
            name="name"
            defaultValue={filters.name}
            className={inputClass}
            type="search"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span>{text.filters.location}</span>
          <input
            name="location"
            defaultValue={filters.location}
            className={inputClass}
            type="search"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span>{text.filters.verification}</span>
          <select
            name="verification"
            defaultValue={filters.verification}
            className={inputClass}
          >
            <option value="">{text.filters.all}</option>
            <option value="verified">{text.filters.verified}</option>
            <option value="pending">{text.filters.unverified}</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span>{text.filters.trips}</span>
          <select
            name="trips"
            defaultValue={filters.trips}
            className={inputClass}
          >
            <option value="">{text.filters.all}</option>
            <option value="active">{text.filters.withActiveTrips}</option>
            <option value="none">{text.filters.withoutTrips}</option>
          </select>
        </label>
        {tab === "transportistas" ? (
          <>
            <label className="flex flex-col gap-1 text-sm">
              <span>{text.filters.unitType}</span>
              <input
                name="unitType"
                defaultValue={filters.unitType}
                className={inputClass}
                type="search"
              />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span>{text.filters.availability}</span>
              <select
                name="availability"
                defaultValue={filters.availability}
                className={inputClass}
              >
                <option value="">{text.filters.all}</option>
                <option value="available">{text.filters.available}</option>
                <option value="busy">{text.filters.busy}</option>
              </select>
            </label>
          </>
        ) : null}
        <button
          type="submit"
          className="h-9 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"
        >
          {text.filters.apply}
        </button>
        <Link
          href={`/logistica/directorio?tab=${tab}`}
          className="h-9 rounded-md border border-border px-4 text-sm leading-9"
        >
          {text.filters.clear}
        </Link>
      </form>

      {tab === "clientes" && clients ? (
        clients.rows.length === 0 ? (
          <p className="rounded-md border border-dashed border-border p-6 text-sm text-muted-foreground">
            {text.empty.clients}
          </p>
        ) : (
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full text-left text-sm">
              <thead className="bg-muted text-xs uppercase">
                <tr>
                  <th className="px-3 py-2">{text.clients.columns.name}</th>
                  <th className="px-3 py-2">
                    {text.clients.columns.verification}
                  </th>
                  <th className="px-3 py-2">{text.clients.columns.trips}</th>
                  <th className="px-3 py-2">{text.clients.columns.active}</th>
                  <th className="px-3 py-2">
                    {text.clients.columns.completed}
                  </th>
                  <th className="px-3 py-2">{text.clients.columns.routes}</th>
                  <th className="px-3 py-2">{text.clients.columns.billed}</th>
                  <th className="px-3 py-2">{text.clients.columns.pending}</th>
                  <th className="px-3 py-2">{text.clients.columns.overdue}</th>
                  <th className="px-3 py-2">
                    {text.clients.columns.incidents}
                  </th>
                </tr>
              </thead>
              <tbody>
                {clients.rows.map((row) => (
                  <tr key={row.id} className="border-t border-border">
                    <td className="px-3 py-2 font-medium">
                      <Link
                        href={`/logistica/directorio/clientes/${row.id}`}
                        className="underline-offset-2 hover:underline"
                      >
                        {row.name}
                      </Link>
                    </td>
                    <td className="px-3 py-2">
                      {row.verified
                        ? text.status.verified
                        : text.status.unverified}
                    </td>
                    <td className="px-3 py-2">{row.trips_total}</td>
                    <td className="px-3 py-2">{row.trips_active}</td>
                    <td className="px-3 py-2">{row.trips_completed}</td>
                    <td className="px-3 py-2">
                      {row.frequent_routes && row.frequent_routes.length > 0
                        ? row.frequent_routes.join(", ")
                        : "—"}
                    </td>
                    <td className="px-3 py-2">
                      {formatCents(row.billed_total_cents)}
                    </td>
                    <td className="px-3 py-2">
                      {formatCents(row.pending_cents)}
                    </td>
                    <td className="px-3 py-2">
                      {formatCents(row.overdue_cents)}
                    </td>
                    <td className="px-3 py-2">{row.incidents}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : null}

      {tab === "transportistas" && carriers ? (
        carriers.rows.length === 0 ? (
          <p className="rounded-md border border-dashed border-border p-6 text-sm text-muted-foreground">
            {text.empty.carriers}
          </p>
        ) : (
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full text-left text-sm">
              <thead className="bg-muted text-xs uppercase">
                <tr>
                  <th className="px-3 py-2">{text.carriers.columns.name}</th>
                  <th className="px-3 py-2">
                    {text.carriers.columns.verification}
                  </th>
                  <th className="px-3 py-2">{text.carriers.columns.fleet}</th>
                  <th className="px-3 py-2">
                    {text.carriers.columns.available}
                  </th>
                  <th className="px-3 py-2">{text.carriers.columns.active}</th>
                  <th className="px-3 py-2">
                    {text.carriers.columns.compliance}
                  </th>
                  <th className="px-3 py-2">
                    {text.carriers.columns.expiredDocs}
                  </th>
                  <th className="px-3 py-2">
                    {text.carriers.columns.pendingDocs}
                  </th>
                  <th className="px-3 py-2">
                    {text.carriers.columns.expiredInsurance}
                  </th>
                </tr>
              </thead>
              <tbody>
                {carriers.rows.map((row) => (
                  <tr key={row.id} className="border-t border-border">
                    <td className="px-3 py-2 font-medium">
                      <Link
                        href={`/logistica/directorio/transportistas/${row.id}`}
                        className="underline-offset-2 hover:underline"
                      >
                        {row.name}
                      </Link>
                    </td>
                    <td className="px-3 py-2">
                      {row.verified
                        ? text.status.verified
                        : text.status.unverified}
                    </td>
                    <td className="px-3 py-2">
                      {row.fleet_by_type && row.fleet_by_type.length > 0
                        ? row.fleet_by_type
                            .map((f) => `${f.type}: ${f.count}`)
                            .join(", ")
                        : "—"}
                    </td>
                    <td className="px-3 py-2">{row.units_available}</td>
                    <td className="px-3 py-2">{row.units_active}</td>
                    <td className="px-3 py-2">
                      {row.delivery_compliance_pct === null ||
                      row.delivery_compliance_pct === undefined
                        ? "—"
                        : `${Math.round(row.delivery_compliance_pct)}%`}
                    </td>
                    <td className="px-3 py-2">{row.documents_expired}</td>
                    <td className="px-3 py-2">{row.documents_pending}</td>
                    <td className="px-3 py-2">{row.insurance_expired}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : null}

      {total > 0 ? (
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground">
            {text.pagination.summary(page, totalPages, total)}
          </span>
          <div className="flex gap-2">
            {page > 1 ? (
              <Link
                href={buildHref(tab, activeParams, page - 1)}
                className="rounded-md border border-border px-3 py-1.5"
              >
                {text.pagination.previous}
              </Link>
            ) : null}
            {page < totalPages ? (
              <Link
                href={buildHref(tab, activeParams, page + 1)}
                className="rounded-md border border-border px-3 py-1.5"
              >
                {text.pagination.next}
              </Link>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}