import "server-only";

/**
 * Read-only tools for the logistics assistant.
 *
 * The model never touches the database. It can only pick one of the typed,
 * size-capped tools declared here. Every tool delegates to an `AssistantData`
 * implementation, which the route builds from the existing logistics queries
 * (trucks-query, trips, loads, finance-report, home) running on the caller's
 * own session client, so RLS limits what can be read. No write tool exists.
 */

export const TOOL_NAMES = [
  "fleet_summary",
  "trucks_unloading",
  "available_trucks",
  "trip_recommendations",
  "open_loads",
  "finance_summary",
] as const;

export type ToolName = (typeof TOOL_NAMES)[number];

export const FINANCE_PERIODS = ["week", "month", "quarter"] as const;
export type FinancePeriod = (typeof FINANCE_PERIODS)[number];

export const DEFAULT_LIST_LIMIT = 10;
export const MAX_LIST_LIMIT = 20;
export const MAX_TOOL_RESULT_CHARS = 8000;
export const MAX_FIELD_CHARS = 200;
const MAX_FILTER_CHARS = 60;

export type Row = Record<string, unknown>;

/**
 * Data layer used by the tools. The route provides an implementation backed by
 * the existing queries with the caller's session client. Implementations should
 * return rows using the field names listed in `TOOL_FIELDS`; any other field is
 * dropped before reaching the model.
 */
export interface AssistantData {
  fleetSummary(): Promise<Row>;
  trucksUnloading(opts: { limit: number }): Promise<readonly Row[]>;
  availableTrucks(opts: { limit: number }): Promise<readonly Row[]>;
  tripRecommendations(opts: {
    limit: number;
    truckId?: string;
  }): Promise<readonly Row[]>;
  openLoads(opts: {
    limit: number;
    origin?: string;
    destination?: string;
  }): Promise<readonly Row[]>;
  financeSummary(opts: { period: FinancePeriod }): Promise<Row>;
}

export interface ToolDefinition {
  name: ToolName;
  description: string;
  input_schema: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
    additionalProperties: false;
  };
}

const limitProperty = {
  type: "integer",
  minimum: 1,
  maximum: MAX_LIST_LIMIT,
  description: `Maximum number of items to return (default ${DEFAULT_LIST_LIMIT}, max ${MAX_LIST_LIMIT}).`,
} as const;

export const TOOL_DEFINITIONS: readonly ToolDefinition[] = [
  {
    name: "fleet_summary",
    description:
      "Summary of the carrier's fleet: trucks by status and active trips. Read-only.",
    input_schema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "trucks_unloading",
    description:
      "Trucks currently unloading (en descarga), with their trip and location when available. Read-only.",
    input_schema: {
      type: "object",
      properties: { limit: limitProperty },
      additionalProperties: false,
    },
  },
  {
    name: "available_trucks",
    description:
      "Trucks that are available to take a new trip right now. Read-only.",
    input_schema: {
      type: "object",
      properties: { limit: limitProperty },
      additionalProperties: false,
    },
  },
  {
    name: "trip_recommendations",
    description:
      "Recommended trips (load matches) for the carrier's available trucks, optionally for a single truck. Read-only.",
    input_schema: {
      type: "object",
      properties: {
        limit: limitProperty,
        truck_id: {
          type: "string",
          description: "Optional truck identifier to get recommendations for.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "open_loads",
    description:
      "Open loads on the marketplace that can still be taken, optionally filtered by origin or destination city. Read-only.",
    input_schema: {
      type: "object",
      properties: {
        limit: limitProperty,
        origin: {
          type: "string",
          description: "Optional origin city filter.",
        },
        destination: {
          type: "string",
          description: "Optional destination city filter.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "finance_summary",
    description:
      "Financial summary for the carrier (income, pending payments, completed trips) over a period. Read-only.",
    input_schema: {
      type: "object",
      properties: {
        period: {
          type: "string",
          enum: [...FINANCE_PERIODS],
          description: "Period to summarize (default month).",
        },
      },
      additionalProperties: false,
    },
  },
];

/** Fields forwarded to the model for each tool. Everything else is dropped. */
export const TOOL_FIELDS: Record<ToolName, readonly string[]> = {
  fleet_summary: [
    "total_trucks",
    "available",
    "in_transit",
    "unloading",
    "loading",
    "maintenance",
    "active_trips",
  ],
  trucks_unloading: [
    "truck_id",
    "plate",
    "trip_id",
    "origin",
    "destination",
    "location",
    "unloading_since",
    "eta",
  ],
  available_trucks: [
    "truck_id",
    "plate",
    "truck_type",
    "capacity_kg",
    "location",
    "available_since",
  ],
  trip_recommendations: [
    "load_id",
    "truck_id",
    "plate",
    "origin",
    "destination",
    "distance_km",
    "price",
    "currency",
    "pickup_date",
    "score",
  ],
  open_loads: [
    "load_id",
    "origin",
    "destination",
    "cargo_type",
    "weight_kg",
    "price",
    "currency",
    "pickup_date",
    "distance_km",
  ],
  finance_summary: [
    "period",
    "income",
    "pending",
    "paid",
    "expenses",
    "completed_trips",
    "currency",
  ],
};

export type ToolErrorCode =
  | "unknown_tool"
  | "invalid_arguments"
  | "unavailable";

export type ToolResult =
  | { ok: true; data: unknown; content: string }
  | { ok: false; error: ToolErrorCode; message: string; content: string };

function fail(error: ToolErrorCode, message: string): ToolResult {
  return {
    ok: false,
    error,
    message,
    content: JSON.stringify({ error, message }),
  };
}

type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeInput(input: unknown): Parsed<Record<string, unknown>> {
  if (input === undefined || input === null) return { ok: true, value: {} };
  if (!isPlainObject(input)) {
    return { ok: false, message: "Arguments must be an object." };
  }
  return { ok: true, value: input };
}

function rejectUnknownKeys(
  input: Record<string, unknown>,
  allowed: readonly string[],
): string | null {
  for (const key of Object.keys(input)) {
    if (!allowed.includes(key)) return `Unknown argument: ${key}.`;
  }
  return null;
}

function parseLimit(value: unknown): Parsed<number> {
  if (value === undefined || value === null) {
    return { ok: true, value: DEFAULT_LIST_LIMIT };
  }
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return { ok: false, message: "limit must be a number." };
  }
  const int = Math.floor(value);
  if (int < 1) return { ok: false, message: "limit must be at least 1." };
  return { ok: true, value: Math.min(int, MAX_LIST_LIMIT) };
}

function parseOptionalText(
  value: unknown,
  name: string,
): Parsed<string | undefined> {
  if (value === undefined || value === null) return { ok: true, value: undefined };
  if (typeof value !== "string") {
    return { ok: false, message: `${name} must be a string.` };
  }
  const trimmed = value.trim();
  if (trimmed === "") return { ok: true, value: undefined };
  if (trimmed.length > MAX_FILTER_CHARS) {
    return { ok: false, message: `${name} is too long.` };
  }
  return { ok: true, value: trimmed };
}

function parseTruckId(value: unknown): Parsed<string | undefined> {
  if (value === undefined || value === null) return { ok: true, value: undefined };
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(value.trim())) {
    return { ok: false, message: "truck_id is not valid." };
  }
  return { ok: true, value: value.trim() };
}

function parsePeriod(value: unknown): Parsed<FinancePeriod> {
  if (value === undefined || value === null) return { ok: true, value: "month" };
  if (
    typeof value === "string" &&
    (FINANCE_PERIODS as readonly string[]).includes(value)
  ) {
    return { ok: true, value: value as FinancePeriod };
  }
  return {
    ok: false,
    message: `period must be one of: ${FINANCE_PERIODS.join(", ")}.`,
  };
}

function trimScalar(value: unknown): string | number | boolean | null | undefined {
  if (value === null) return null;
  if (typeof value === "string") {
    return value.length > MAX_FIELD_CHARS
      ? `${value.slice(0, MAX_FIELD_CHARS)}…`
      : value;
  }
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value;
  if (value instanceof Date) return value.toISOString();
  return undefined;
}

/** Keeps only whitelisted, scalar fields and caps string length. */
export function pickFields(row: unknown, fields: readonly string[]): Row {
  const out: Row = {};
  if (!isPlainObject(row)) return out;
  for (const field of fields) {
    if (!(field in row)) continue;
    const value = trimScalar(row[field]);
    if (value !== undefined) out[field] = value;
  }
  return out;
}

interface ListPayload {
  items: Row[];
  total_returned: number;
  truncated: boolean;
}

function buildListPayload(
  rows: readonly unknown[],
  fields: readonly string[],
  limit: number,
): ListPayload {
  const source = Array.isArray(rows) ? rows : [];
  let truncated = source.length > limit;
  let items = source.slice(0, limit).map((row) => pickFields(row, fields));

  // Hard cap on serialized size so a tool can never flood the model context.
  while (
    items.length > 0 &&
    JSON.stringify({ items, total_returned: items.length, truncated }).length >
      MAX_TOOL_RESULT_CHARS
  ) {
    items = items.slice(0, Math.floor(items.length / 2));
    truncated = true;
  }

  return { items, total_returned: items.length, truncated };
}

function success(data: unknown): ToolResult {
  return { ok: true, data, content: JSON.stringify(data) };
}

export function isToolName(name: string): name is ToolName {
  return (TOOL_NAMES as readonly string[]).includes(name);
}

async function run(name: ToolName, args: Record<string, unknown>, data: AssistantData): Promise<ToolResult> {
  const fields = TOOL_FIELDS[name];

  switch (name) {
    case "fleet_summary": {
      const unknownKey = rejectUnknownKeys(args, []);
      if (unknownKey) return fail("invalid_arguments", unknownKey);
      return success(pickFields(await data.fleetSummary(), fields));
    }
    case "trucks_unloading":
    case "available_trucks": {
      const unknownKey = rejectUnknownKeys(args, ["limit"]);
      if (unknownKey) return fail("invalid_arguments", unknownKey);
      const limit = parseLimit(args.limit);
      if (!limit.ok) return fail("invalid_arguments", limit.message);
      const rows =
        name === "trucks_unloading"
          ? await data.trucksUnloading({ limit: limit.value })
          : await data.availableTrucks({ limit: limit.value });
      return success(buildListPayload(rows, fields, limit.value));
    }
    case "trip_recommendations": {
      const unknownKey = rejectUnknownKeys(args, ["limit", "truck_id"]);
      if (unknownKey) return fail("invalid_arguments", unknownKey);
      const limit = parseLimit(args.limit);
      if (!limit.ok) return fail("invalid_arguments", limit.message);
      const truckId = parseTruckId(args.truck_id);
      if (!truckId.ok) return fail("invalid_arguments", truckId.message);
      const rows = await data.tripRecommendations({
        limit: limit.value,
        truckId: truckId.value,
      });
      return success(buildListPayload(rows, fields, limit.value));
    }
    case "open_loads": {
      const unknownKey = rejectUnknownKeys(args, [
        "limit",
        "origin",
        "destination",
      ]);
      if (unknownKey) return fail("invalid_arguments", unknownKey);
      const limit = parseLimit(args.limit);
      if (!limit.ok) return fail("invalid_arguments", limit.message);
      const origin = parseOptionalText(args.origin, "origin");
      if (!origin.ok) return fail("invalid_arguments", origin.message);
      const destination = parseOptionalText(args.destination, "destination");
      if (!destination.ok) return fail("invalid_arguments", destination.message);
      const rows = await data.openLoads({
        limit: limit.value,
        origin: origin.value,
        destination: destination.value,
      });
      return success(buildListPayload(rows, fields, limit.value));
    }
    case "finance_summary": {
      const unknownKey = rejectUnknownKeys(args, ["period"]);
      if (unknownKey) return fail("invalid_arguments", unknownKey);
      const period = parsePeriod(args.period);
      if (!period.ok) return fail("invalid_arguments", period.message);
      const summary = await data.financeSummary({ period: period.value });
      return success({
        period: period.value,
        ...pickFields(summary, fields.filter((f) => f !== "period")),
      });
    }
  }
}

/**
 * Validates the model-provided arguments and runs the requested tool.
 * Never throws: failures are mapped to a generic error result that does not
 * leak internal details to the model or the user.
 */
export async function executeTool(
  name: string,
  input: unknown,
  data: AssistantData,
): Promise<ToolResult> {
  if (!isToolName(name)) {
    return fail("unknown_tool", `Unknown tool: ${name.slice(0, 60)}.`);
  }

  const args = normalizeInput(input);
  if (!args.ok) return fail("invalid_arguments", args.message);

  try {
    return await run(name, args.value, data);
  } catch {
    return fail(
      "unavailable",
      "The data is not available right now. Try again later.",
    );
  }
}

/** Convenience helper for the model loop: tool definitions in API shape. */
export function getToolDefinitions(): readonly ToolDefinition[] {
  return TOOL_DEFINITIONS;
}