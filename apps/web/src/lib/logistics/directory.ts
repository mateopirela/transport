import { createClient } from "@/lib/supabase/server";

import { requireLogisticsPermission } from "./context";

export const DIRECTORY_PAGE_SIZE = 20;
export const DIRECTORY_MAX_PAGE_SIZE = 100;

export type DirectoryVerification = "verified" | "pending" | "rejected";
export type DirectoryAvailability = "available" | "active" | "unavailable";

export interface DirectoryFilters {
  /** Nombre o razón social. */
  search?: string;
  /** Ciudad o estado. */
  location?: string;
  /** Tipo de unidad (solo transportistas). */
  unitType?: string;
  /** Disponibilidad de flota (solo transportistas). */
  availability?: DirectoryAvailability;
  /** Mínimo de viajes totales. */
  minTrips?: number;
  verification?: DirectoryVerification;
  page?: number;
  pageSize?: number;
}

export interface DirectoryPage<T> {
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

export interface FrequentRoute {
  origin: string;
  destination: string;
  trips: number;
}

export interface DirectoryClientRow {
  id: string;
  name: string;
  verification_status: DirectoryVerification;
  city: string | null;
  state: string | null;
  trips_total: number;
  trips_active: number;
  trips_completed: number;
  frequent_routes: FrequentRoute[] | null;
  billed_total: number;
  payments_pending: number;
  payments_overdue: number;
  incidents_count: number;
}

export interface DirectoryFleetByType {
  unit_type: string;
  count: number;
}

export interface DirectoryAuthorizedUnit {
  unit_id: string;
  trip_id: string;
  plate: string | null;
  lat: number | null;
  lng: number | null;
  recorded_at: string | null;
}

export interface DirectoryCarrierRow {
  id: string;
  name: string;
  verification_status: DirectoryVerification;
  city: string | null;
  state: string | null;
  fleet_by_type: DirectoryFleetByType[] | null;
  units_total: number;
  units_available: number;
  units_active: number;
  trips_total: number;
  trips_active: number;
  trips_completed: number;
  delivery_compliance_pct: number | null;
  documents_expired: number;
  documents_pending: number;
  insurance_expired: number;
  insurance_pending: number;
  /** Solo unidades con un viaje autorizado para Logística. */
  authorized_units: DirectoryAuthorizedUnit[] | null;
}

type RpcRow<T> = T & { total_count: number | string | null };

type RpcResult<T> = Promise<{
  data: RpcRow<T>[] | null;
  error: { message: string } | null;
}>;

type LooseRpcClient = {
  rpc: (fn: string, args: Record<string, unknown>) => RpcResult<unknown>;
};

export class DirectoryQueryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DirectoryQueryError";
  }
}

const VERIFICATIONS: readonly DirectoryVerification[] = ["verified", "pending", "rejected"];
const AVAILABILITIES: readonly DirectoryAvailability[] = ["available", "active", "unavailable"];

function firstValue(value: string | string[] | undefined): string | undefined {
  const v = Array.isArray(value) ? value[0] : value;
  const trimmed = v?.trim();
  return trimmed ? trimmed : undefined;
}

function parsePositiveInt(value: string | undefined, fallback: number, max?: number): number {
  if (!value) return fallback;
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return max ? Math.min(n, max) : n;
}

/** Convierte los searchParams de la página en filtros validados. */
export function parseDirectoryFilters(
  params: Record<string, string | string[] | undefined>,
): DirectoryFilters {
  const verification = firstValue(params.verificacion);
  const availability = firstValue(params.disponibilidad);
  const minTripsRaw = firstValue(params.viajes);
  const minTrips = minTripsRaw ? Number.parseInt(minTripsRaw, 10) : undefined;

  return {
    search: firstValue(params.q),
    location: firstValue(params.ubicacion),
    unitType: firstValue(params.unidad),
    availability: AVAILABILITIES.find((a) => a === availability),
    minTrips: minTrips !== undefined && Number.isFinite(minTrips) && minTrips > 0 ? minTrips : undefined,
    verification: VERIFICATIONS.find((v) => v === verification),
    page: parsePositiveInt(firstValue(params.pagina), 1),
    pageSize: parsePositiveInt(firstValue(params.tamano), DIRECTORY_PAGE_SIZE, DIRECTORY_MAX_PAGE_SIZE),
  };
}

function normalizePaging(filters: DirectoryFilters): { page: number; pageSize: number } {
  const pageSize = Math.min(Math.max(filters.pageSize ?? DIRECTORY_PAGE_SIZE, 1), DIRECTORY_MAX_PAGE_SIZE);
  const page = Math.max(filters.page ?? 1, 1);
  return { page, pageSize };
}

function baseArgs(filters: DirectoryFilters, companyId: string | null): Record<string, unknown> {
  const { page, pageSize } = normalizePaging(filters);
  return {
    p_company_id: companyId,
    p_search: filters.search ?? null,
    p_location: filters.location ?? null,
    p_unit_type: filters.unitType ?? null,
    p_availability: filters.availability ?? null,
    p_min_trips: filters.minTrips ?? null,
    p_verification: filters.verification ?? null,
    p_limit: pageSize,
    p_offset: (page - 1) * pageSize,
  };
}

async function callDirectoryRpc<T>(
  fn: "logistics_directory_clients" | "logistics_directory_carriers",
  args: Record<string, unknown>,
): Promise<RpcRow<T>[]> {
  const supabase = (await createClient()) as unknown as LooseRpcClient;
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new DirectoryQueryError(error.message);
  return (data ?? []) as RpcRow<T>[];
}

function toPage<T>(
  rows: RpcRow<T>[],
  filters: DirectoryFilters,
): DirectoryPage<T> {
  const { page, pageSize } = normalizePaging(filters);
  const total = rows.length > 0 ? Number(rows[0]?.total_count ?? rows.length) : 0;
  const cleaned = rows.map((row) => {
    const { total_count: _ignored, ...rest } = row;
    void _ignored;
    return rest as unknown as T;
  });
  return {
    rows: cleaned,
    total,
    page,
    pageSize,
    pageCount: Math.max(Math.ceil(total / pageSize), 1),
  };
}

/** Lista paginada de clientes con agregados de solo lectura. */
export async function listDirectoryClients(
  filters: DirectoryFilters = {},
): Promise<DirectoryPage<DirectoryClientRow>> {
  await requireLogisticsPermission("directory");
  const rows = await callDirectoryRpc<DirectoryClientRow>(
    "logistics_directory_clients",
    baseArgs(filters, null),
  );
  return toPage(rows, filters);
}

/** Lista paginada de transportistas con agregados de solo lectura. */
export async function listDirectoryCarriers(
  filters: DirectoryFilters = {},
): Promise<DirectoryPage<DirectoryCarrierRow>> {
  await requireLogisticsPermission("directory");
  const rows = await callDirectoryRpc<DirectoryCarrierRow>(
    "logistics_directory_carriers",
    baseArgs(filters, null),
  );
  return toPage(rows, filters);
}

/** Ficha completa del cliente. Devuelve null si no existe. */
export async function getDirectoryClient(companyId: string): Promise<DirectoryClientRow | null> {
  await requireLogisticsPermission("directory");
  const rows = await callDirectoryRpc<DirectoryClientRow>(
    "logistics_directory_clients",
    { ...baseArgs({ page: 1, pageSize: 1 }, companyId) },
  );
  const [row] = toPage(rows, { page: 1, pageSize: 1 }).rows;
  return row ?? null;
}

/** Ficha completa del transportista. Devuelve null si no existe. */
export async function getDirectoryCarrier(companyId: string): Promise<DirectoryCarrierRow | null> {
  await requireLogisticsPermission("directory");
  const rows = await callDirectoryRpc<DirectoryCarrierRow>(
    "logistics_directory_carriers",
    { ...baseArgs({ page: 1, pageSize: 1 }, companyId) },
  );
  const [row] = toPage(rows, { page: 1, pageSize: 1 }).rows;
  return row ?? null;
}

export interface DirectoryTripSummary {
  id: string;
  status: string;
  origin: string | null;
  destination: string | null;
  created_at: string;
}

/**
 * Viajes recientes de una empresa para la ficha. Se apoya en la RLS de
 * Logística sobre `trips`; no incluye columnas de margen.
 */
export async function listCompanyTrips(
  role: "client" | "carrier",
  companyId: string,
  limit = 20,
): Promise<DirectoryTripSummary[]> {
  await requireLogisticsPermission("directory");
  const supabase = (await createClient()) as unknown as {
    from: (table: string) => {
      select: (columns: string) => {
        eq: (column: string, value: string) => {
          order: (
            column: string,
            opts: { ascending: boolean },
          ) => {
            limit: (n: number) => Promise<{
              data: DirectoryTripSummary[] | null;
              error: { message: string } | null;
            }>;
          };
        };
      };
    };
  };

  const column = role === "client" ? "client_company_id" : "carrier_company_id";
  const { data, error } = await supabase
    .from("trips")
    .select("id, status, origin, destination, created_at")
    .eq(column, companyId)
    .order("created_at", { ascending: false })
    .limit(Math.min(Math.max(limit, 1), DIRECTORY_MAX_PAGE_SIZE));

  if (error) throw new DirectoryQueryError(error.message);
  return data ?? [];
}

/** Total de unidades con documentos o seguros vencidos o pendientes. */
export function carrierHasComplianceAlerts(row: DirectoryCarrierRow): boolean {
  return (
    row.documents_expired > 0 ||
    row.documents_pending > 0 ||
    row.insurance_expired > 0 ||
    row.insurance_pending > 0
  );
}

/** Indica si el cliente tiene pagos vencidos. */
export function clientHasOverduePayments(row: DirectoryClientRow): boolean {
  return row.payments_overdue > 0;
}