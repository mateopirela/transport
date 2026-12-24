import { createClient } from "@/lib/supabase/server";
import { requireLogisticsOwner } from "@/lib/logistics/access";
import { logisticsOwnerCopy } from "@transport/shared";

export const dynamic = "force-dynamic";

type IncidentRow = {
  id: string;
  status?: string | null;
  kind?: string | null;
  description?: string | null;
  created_at?: string | null;
  trip_id?: string | null;
};

function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("es-MX", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export default async function LogisticsIncidentsPage() {
  // Only the Logistics owner (JP) may manage incidents from /logistica.
  await requireLogisticsOwner();

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("incidents")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(100);

  const copy = logisticsOwnerCopy.incidents;
  const incidents = (data ?? []) as unknown as IncidentRow[];

  return (
    <section className="space-y-4">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold">{copy.title}</h1>
        <p className="text-sm text-muted-foreground">{copy.description}</p>
      </header>

      {error ? (
        <p role="alert" className="text-sm text-red-600">
          {copy.loadError}
        </p>
      ) : incidents.length === 0 ? (
        <p className="text-sm text-muted-foreground">{copy.empty}</p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted/50">
              <tr>
                <th className="px-3 py-2 font-medium">{copy.columns.date}</th>
                <th className="px-3 py-2 font-medium">{copy.columns.kind}</th>
                <th className="px-3 py-2 font-medium">
                  {copy.columns.description}
                </th>
                <th className="px-3 py-2 font-medium">{copy.columns.status}</th>
              </tr>
            </thead>
            <tbody>
              {incidents.map((incident) => (
                <tr key={incident.id} className="border-t">
                  <td className="px-3 py-2 whitespace-nowrap">
                    {formatDate(incident.created_at)}
                  </td>
                  <td className="px-3 py-2">{incident.kind ?? "—"}</td>
                  <td className="px-3 py-2">{incident.description ?? "—"}</td>
                  <td className="px-3 py-2">{incident.status ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}