import Link from "next/link";
import { logisticsCopy } from "@transport/shared";
import { requireLogisticsFeature } from "@/lib/logistics/context";
import { AvailableTrucks } from "@/components/logistics/available-trucks";

export const dynamic = "force-dynamic";

type LoadRow = {
  id: string;
  status: string;
  origin_city: string | null;
  destination_city: string | null;
  pickup_date: string | null;
  created_at: string;
};

type AvailableTruckRow = {
  id: string;
  plate: string | null;
  truck_type: string | null;
  carrier_name: string | null;
  city: string | null;
};

const copy = logisticsCopy.loads;

export default async function LogisticsLoadsPage() {
  const ctx = await requireLogisticsFeature("loads.view");
  const supabase = ctx.supabase;

  const [loadsResult, trucksResult] = await Promise.all([
    supabase
      .from("loads")
      .select("id, status, origin_city, destination_city, pickup_date, created_at")
      .order("created_at", { ascending: false })
      .limit(100),
    // Read-only view: only units marked as available. No fleet administration here.
    supabase
      .from("logistics_available_trucks")
      .select("id, plate, truck_type, carrier_name, city")
      .limit(100),
  ]);

  const loads = (loadsResult.data ?? []) as LoadRow[];
  const trucks = (trucksResult.data ?? []) as AvailableTruckRow[];
  const loadsFailed = Boolean(loadsResult.error);
  const trucksFailed = Boolean(trucksResult.error);

  return (
    <div className="space-y-8">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold">{copy.title}</h1>
        <p className="text-sm text-muted-foreground">{copy.subtitle}</p>
      </header>

      <div
        role="note"
        className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
      >
        {copy.marginNotice}
      </div>

      <section aria-labelledby="loads-list-heading" className="space-y-3">
        <h2 id="loads-list-heading" className="text-lg font-medium">
          {copy.listHeading}
        </h2>

        {loadsFailed ? (
          <p role="alert" className="text-sm text-red-600">
            {copy.loadError}
          </p>
        ) : loads.length === 0 ? (
          <p className="text-sm text-muted-foreground">{copy.empty}</p>
        ) : (
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-left text-sm">
              <thead className="bg-muted/50 text-xs uppercase">
                <tr>
                  <th className="px-3 py-2">{copy.columns.route}</th>
                  <th className="px-3 py-2">{copy.columns.pickupDate}</th>
                  <th className="px-3 py-2">{copy.columns.status}</th>
                  <th className="px-3 py-2">
                    <span className="sr-only">{copy.columns.actions}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {loads.map((load) => (
                  <tr key={load.id} className="border-t">
                    <td className="px-3 py-2">
                      {load.origin_city ?? "—"} → {load.destination_city ?? "—"}
                    </td>
                    <td className="px-3 py-2">
                      {load.pickup_date
                        ? new Date(load.pickup_date).toLocaleDateString("es-MX")
                        : "—"}
                    </td>
                    <td className="px-3 py-2">{load.status}</td>
                    <td className="px-3 py-2 text-right">
                      <Link
                        href={`/logistica/cargas/${load.id}`}
                        className="text-primary underline-offset-4 hover:underline"
                      >
                        {copy.viewDetail}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="available-trucks-heading" className="space-y-3">
        <h2 id="available-trucks-heading" className="text-lg font-medium">
          {copy.availableTrucksHeading}
        </h2>
        <p className="text-sm text-muted-foreground">{copy.availableTrucksHint}</p>
        {trucksFailed ? (
          <p role="alert" className="text-sm text-red-600">
            {copy.availableTrucksError}
          </p>
        ) : (
          <AvailableTrucks trucks={trucks} />
        )}
      </section>
    </div>
  );
}