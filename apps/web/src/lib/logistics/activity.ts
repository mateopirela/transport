import 'server-only';

/**
 * Consulta paginada del historial de actividades de Logística
 * (quién cambió precio, aceptó oferta, aprobó documentos o canceló un viaje).
 *
 * La autorización vive en la base de datos: el RPC `list_logistics_activity`
 * valida que quien llama sea JP o tenga el permiso de historial. Aquí solo se
 * normalizan filtros, se pagina y se tipa el resultado.
 */

export const ACTIVITY_PAGE_SIZE = 25;
export const ACTIVITY_MAX_PAGE_SIZE = 100;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTION_RE = /^[a-z0-9_.:-]{1,64}$/i;

export interface ActivityFilters {
  /** Empleado que realizó la acción. */
  employeeId?: string | null;
  /** Código de la acción (p. ej. `offer_accepted`, `trip_cancelled`). */
  action?: string | null;
  /** Viaje relacionado. */
  tripId?: string | null;
  /** Página basada en 1. */
  page?: number | null;
  pageSize?: number | null;
}

export interface NormalizedActivityFilters {
  employeeId: string | null;
  action: string | null;
  tripId: string | null;
  page: number;
  pageSize: number;
}

export interface ActivityEntry {
  id: string;
  occurredAt: string;
  actorId: string | null;
  actorName: string | null;
  action: string;
  tripId: string | null;
  details: Record<string, unknown>;
}

export interface ActivityPage {
  entries: ActivityEntry[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
}

/** Subconjunto mínimo del cliente de Supabase que necesita esta consulta. */
export interface ActivityRpcClient {
  rpc(
    fn: string,
    args: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: { message: string } | null }>;
}

function cleanUuid(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return UUID_RE.test(trimmed) ? trimmed : null;
}

function cleanAction(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return ACTION_RE.test(trimmed) ? trimmed : null;
}

function cleanInt(value: number | null | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.floor(value);
}

/** Normaliza filtros de entrada (p. ej. de searchParams): descarta valores inválidos y acota la paginación. */
export function normalizeActivityFilters(filters: ActivityFilters = {}): NormalizedActivityFilters {
  const page = Math.max(1, cleanInt(filters.page, 1));
  const pageSize = Math.min(
    ACTIVITY_MAX_PAGE_SIZE,
    Math.max(1, cleanInt(filters.pageSize, ACTIVITY_PAGE_SIZE)),
  );
  return {
    employeeId: cleanUuid(filters.employeeId),
    action: cleanAction(filters.action),
    tripId: cleanUuid(filters.tripId),
    page,
    pageSize,
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asStringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function parseRow(row: unknown): { entry: ActivityEntry; total: number } | null {
  const r = asRecord(row);
  const id = asStringOrNull(r.id);
  const occurredAt = asStringOrNull(r.occurred_at);
  const action = asStringOrNull(r.action);
  if (!id || !occurredAt || !action) return null;
  const rawTotal = Number(r.total_count);
  return {
    entry: {
      id,
      occurredAt,
      actorId: asStringOrNull(r.actor_id),
      actorName: asStringOrNull(r.actor_name),
      action,
      tripId: asStringOrNull(r.trip_id),
      details: asRecord(r.details),
    },
    total: Number.isFinite(rawTotal) ? rawTotal : 0,
  };
}

/**
 * Devuelve una página del historial de actividades. Lanza si el RPC falla
 * (incluido el rechazo por falta de permiso).
 */
export async function fetchActivityPage(
  client: ActivityRpcClient,
  filters: ActivityFilters = {},
): Promise<ActivityPage> {
  const f = normalizeActivityFilters(filters);

  const { data, error } = await client.rpc('list_logistics_activity', {
    p_actor_id: f.employeeId,
    p_action: f.action,
    p_trip_id: f.tripId,
    p_limit: f.pageSize,
    p_offset: (f.page - 1) * f.pageSize,
  });

  if (error) {
    throw new Error(`No se pudo cargar el historial de actividades: ${error.message}`);
  }

  const rows = Array.isArray(data) ? data : [];
  const parsed = rows.map(parseRow).filter((p): p is NonNullable<typeof p> => p !== null);
  const entries = parsed.map((p) => p.entry);
  const total = parsed.length > 0 ? parsed[0]!.total : 0;

  return {
    entries,
    page: f.page,
    pageSize: f.pageSize,
    total,
    hasMore: f.page * f.pageSize < total,
  };
}