import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 100;

type AuditRow = {
  id: string;
  created_at: string;
  actor_id: string | null;
  action: string | null;
  entity_type: string | null;
  entity_id: string | null;
  metadata: Record<string, unknown> | null;
};

const TEXT = {
  title: "Auditoría de la plataforma",
  description:
    "Registro de las acciones administrativas realizadas en la plataforma. Solo el dueño de Logística puede consultarlo.",
  denied: "No tienes acceso a la auditoría de la plataforma.",
  loadError: "No se pudo cargar el registro de auditoría. Intenta de nuevo.",
  empty: "Todavía no hay eventos registrados.",
  columns: {
    date: "Fecha",
    actor: "Usuario",
    action: "Acción",
    entity: "Entidad",
    detail: "Detalle",
  },
  system: "Sistema",
} as const;

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("es-MX", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "America/Monterrey",
  }).format(date);
}

function formatDetail(metadata: AuditRow["metadata"]): string {
  if (!metadata || Object.keys(metadata).length === 0) return "—";
  const text = JSON.stringify(metadata);
  return text.length > 160 ? `${text.slice(0, 157)}...` : text;
}

export default async function LogisticsAuditPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  // El acceso lo decide la base de datos: la política RLS de audit_log solo
  // devuelve filas al admin o al dueño de Logística.
  const { data, error } = await supabase
    .from("audit_log")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(PAGE_SIZE)
    .returns<AuditRow[]>();

  if (error) {
    return (
      <section className="space-y-4">
        <h1 className="text-2xl font-semibold">{TEXT.title}</h1>
        <p role="alert" className="text-sm text-red-600">
          {TEXT.loadError}
        </p>
      </section>
    );
  }

  const rows = data ?? [];

  return (
    <section className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold">{TEXT.title}</h1>
        <p className="text-sm text-gray-600">{TEXT.description}</p>
      </header>

      {rows.length === 0 ? (
        <p className="text-sm text-gray-600">{TEXT.empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b">
                <th className="px-3 py-2 font-medium">{TEXT.columns.date}</th>
                <th className="px-3 py-2 font-medium">{TEXT.columns.actor}</th>
                <th className="px-3 py-2 font-medium">{TEXT.columns.action}</th>
                <th className="px-3 py-2 font-medium">{TEXT.columns.entity}</th>
                <th className="px-3 py-2 font-medium">{TEXT.columns.detail}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-b align-top">
                  <td className="whitespace-nowrap px-3 py-2">{formatDate(row.created_at)}</td>
                  <td className="px-3 py-2 font-mono text-xs">
                    {row.actor_id ?? TEXT.system}
                  </td>
                  <td className="px-3 py-2">{row.action ?? "—"}</td>
                  <td className="px-3 py-2">
                    {row.entity_type ?? "—"}
                    {row.entity_id ? (
                      <span className="block font-mono text-xs text-gray-500">
                        {row.entity_id}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 font-mono text-xs text-gray-600">
                    {formatDetail(row.metadata)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}