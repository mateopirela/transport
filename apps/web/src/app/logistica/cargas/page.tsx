import Link from "next/link";
import { copy } from "@transport/shared";
import { requireLogisticsPermission } from "@/lib/logistics/context";
import {
  LOAD_STATUS_FILTERS,
  listLoadResponsibles,
  listLogisticsLoads,
  type LoadStatusFilter,
} from "@/lib/logistics/loads";

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined): string {
  const v = Array.isArray(value) ? value[0] : value;
  return (v ?? "").trim();
}

function isStatusFilter(value: string): value is LoadStatusFilter {
  return (LOAD_STATUS_FILTERS as readonly string[]).includes(value);
}

function buildHref(params: Record<string, string>): string {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) qs.set(key, value);
  }
  const query = qs.toString();
  return query ? `/logistica/cargas?${query}` : "/logistica/cargas";
}

export default async function LogisticsLoadsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  await requireLogisticsPermission("loads");

  const sp = await searchParams;
  const rawStatus = first(sp.estado);
  const status: LoadStatusFilter | "" = isStatusFilter(rawStatus) ? rawStatus : "";
  const filters = {
    status: status || undefined,
    client: first(sp.cliente) || undefined,
    responsibleId: first(sp.responsable) || undefined,
    origin: first(sp.origen) || undefined,
    destination: first(sp.destino) || undefined,
    dateFrom: first(sp.desde) || undefined,
    dateTo: first(sp.hasta) || undefined,
  };

  const [loads, responsibles] = await Promise.all([
    listLogisticsLoads(filters),
    listLoadResponsibles(),
  ]);

  const t = copy.logistics.loads;

  const baseParams: Record<string, string> = {
    cliente: filters.client ?? "",
    responsable: filters.responsibleId ?? "",
    origen: filters.origin ?? "",
    destino: filters.destination ?? "",
    desde: filters.dateFrom ?? "",
    hasta: filters.dateTo ?? "",
  };

  const inputClass = "w-full rounded-md border border-neutral-300 px-3 py-2 text-sm";

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold">{t.title}</h1>
        <p className="text-sm text-neutral-600">{t.subtitle}</p>
      </header>

      <nav aria-label={t.statusNavLabel} className="flex flex-wrap gap-2">
        <Link
          href={buildHref(baseParams)}
          aria-current={status === "" ? "page" : undefined}
          className={`rounded-full border px-3 py-1 text-sm ${
            status === "" ? "bg-neutral-900 text-white" : "bg-white text-neutral-700"
          }`}
        >
          {t.statusAll}
        </Link>
        {LOAD_STATUS_FILTERS.map((s) => (
          <Link
            key={s}
            href={buildHref({ ...baseParams, estado: s })}
            aria-current={status === s ? "page" : undefined}
            className={`rounded-full border px-3 py-1 text-sm ${
              status === s ? "bg-neutral-900 text-white" : "bg-white text-neutral-700"
            }`}
          >
            {t.statusLabels[s]}
          </Link>
        ))}
      </nav>

      <form
        method="get"
        action="/logistica/cargas"
        className="grid gap-3 rounded-lg border border-neutral-200 p-4 sm:grid-cols-2 lg:grid-cols-3"
      >
        {status ? <input type="hidden" name="estado" value={status} /> : null}

        <label className="space-y-1 text-sm">
          <span>{t.filters.client}</span>
          <input
            type="text"
            name="cliente"
            defaultValue={filters.client ?? ""}
            className={inputClass}
          />
        </label>

        <label className="space-y-1 text-sm">
          <span>{t.filters.responsible}</span>
          <select
            name="responsable"
            defaultValue={filters.responsibleId ?? ""}
            className={inputClass}
          >
            <option value="">{t.filters.anyResponsible}</option>
            {responsibles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1 text-sm">
          <span>{t.filters.origin}</span>
          <input
            type="text"
            name="origen"
            defaultValue={filters.origin ?? ""}
            className={inputClass}
          />
        </label>

        <label className="space-y-1 text-sm">
          <span>{t.filters.destination}</span>
          <input
            type="text"
            name="destino"
            defaultValue={filters.destination ?? ""}
            className={inputClass}
          />
        </label>

        <label className="space-y-1 text-sm">
          <span>{t.filters.dateFrom}</span>
          <input
            type="date"
            name="desde"
            defaultValue={filters.dateFrom ?? ""}
            className={inputClass}
          />
        </label>

        <label className="space-y-1 text-sm">
          <span>{t.filters.dateTo}</span>
          <input
            type="date"
            name="hasta"
            defaultValue={filters.dateTo ?? ""}
            className={inputClass}
          />
        </label>

        <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-3">
          <button
            type="submit"
            className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white"
          >
            {t.filters.apply}
          </button>
          <Link
            href={buildHref({ estado: status })}
            className="rounded-md border border-neutral-300 px-4 py-2 text-sm"
          >
            {t.filters.clear}
          </Link>
        </div>
      </form>

      {loads.length === 0 ? (
        <p className="rounded-lg border border-dashed border-neutral-300 p-8 text-center text-sm text-neutral-600">
          {t.empty}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-neutral-200">
          <table className="min-w-full divide-y divide-neutral-200 text-sm">
            <thead className="bg-neutral-50 text-left text-xs uppercase text-neutral-600">
              <tr>
                <th className="px-4 py-2">{t.columns.route}</th>
                <th className="px-4 py-2">{t.columns.client}</th>
                <th className="px-4 py-2">{t.columns.pickupDate}</th>
                <th className="px-4 py-2">{t.columns.status}</th>
                <th className="px-4 py-2">{t.columns.responsible}</th>
                <th className="px-4 py-2">
                  <span className="sr-only">{t.columns.actions}</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {loads.map((load) => (
                <tr key={load.id}>
                  <td className="px-4 py-2">
                    {load.origin} → {load.destination}
                  </td>
                  <td className="px-4 py-2">{load.clientName ?? "—"}</td>
                  <td className="px-4 py-2">{load.pickupDate ?? "—"}</td>
                  <td className="px-4 py-2">{t.statusLabels[load.statusGroup] ?? load.status}</td>
                  <td className="px-4 py-2">{load.responsibleName ?? t.unassigned}</td>
                  <td className="px-4 py-2 text-right">
                    <Link
                      href={`/logistica/cargas/${load.id}`}
                      className="font-medium text-blue-700 hover:underline"
                    >
                      {t.view}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}