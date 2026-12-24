import { redirect } from "next/navigation";

import { RoadCreateForm, RoadList } from "@/components/admin/road-forms";
import { getLogisticsContext } from "@/lib/logistics/context";
import { createClient } from "@/lib/supabase/server";
import { logisticsOwnerCopy } from "@transport/shared";

export const dynamic = "force-dynamic";

export default async function LogisticaCarreterasPage() {
  const ctx = await getLogisticsContext();

  // Only the Logistics owner (JP) manages roads from this section. The same
  // restriction is enforced in the database by the admin RPCs.
  if (!ctx || !ctx.isOwner) {
    redirect("/logistica");
  }

  const supabase = await createClient();
  const { data: roads, error } = await supabase
    .from("roads")
    .select("*")
    .order("name", { ascending: true });

  const copy = logisticsOwnerCopy.roads;

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{copy.title}</h1>
        <p className="text-sm text-muted-foreground">{copy.description}</p>
      </header>

      {error ? (
        <p role="alert" className="text-sm text-red-600">
          {copy.loadError}
        </p>
      ) : null}

      <section aria-labelledby="road-create-heading" className="flex flex-col gap-3">
        <h2 id="road-create-heading" className="text-lg font-medium">
          {copy.createTitle}
        </h2>
        <RoadCreateForm />
      </section>

      <section aria-labelledby="road-list-heading" className="flex flex-col gap-3">
        <h2 id="road-list-heading" className="text-lg font-medium">
          {copy.listTitle}
        </h2>
        <RoadList roads={roads ?? []} />
      </section>
    </main>
  );
}