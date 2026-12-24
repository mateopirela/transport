/**
 * Operator assistant edge function.
 *
 * Flow:
 *  1. Authenticates the caller with their Supabase JWT.
 *  2. Loads the trip through an RPC (executed with the caller's JWT, so RLS applies)
 *     and checks that it is assigned to the caller and in transit.
 *  3. Applies per-trip rate limiting.
 *  4. Either asks the LLM (with tool schemas) or mints an ephemeral realtime token.
 *
 * Read tools run here against existing RPCs. Write tools (notify the coordinator,
 * report an incident) are NEVER executed here: they are returned as a proposed action
 * and the app runs them through the existing chat and incident RPCs after the
 * operator confirms.
 *
 * Secrets come from env vars only. Without the provider key the function answers
 * 503 with the degradation code `assistant_unavailable`.
 */

declare const process: { env: Record<string, string | undefined> };

type Json = Record<string, unknown>;

const RPC_TRIP_CONTEXT = "operator_assistant_trip_context";
const RPC_SITE_CONTACT = "operator_assistant_site_contact";

const MAX_TEXT_LENGTH = 500;
const MAX_TOOL_ROUNDS = 3;
const RATE_LIMIT_MAX = 20;
const RATE_LIMIT_WINDOW_MS = 60_000;
const UPSTREAM_TIMEOUT_MS = 20_000;

const INCIDENT_TYPES = ["breakdown", "accident", "theft", "road_blocked", "other"] as const;
type IncidentType = (typeof INCIDENT_TYPES)[number];

const INCIDENT_LABELS: Record<IncidentType, string> = {
  breakdown: "Falla mecánica",
  accident: "Accidente",
  theft: "Robo",
  road_blocked: "Camino bloqueado",
  other: "Otro",
};

const READ_TOOLS = [
  "get_trip",
  "get_route_eta",
  "get_documents_checklist",
  "get_destination_contact",
] as const;
const WRITE_TOOLS = ["notify_coordinator_delay", "report_incident"] as const;

type ReadTool = (typeof READ_TOOLS)[number];
type WriteTool = (typeof WRITE_TOOLS)[number];

function isReadTool(name: string): name is ReadTool {
  return (READ_TOOLS as readonly string[]).includes(name);
}
function isWriteTool(name: string): name is WriteTool {
  return (WRITE_TOOLS as readonly string[]).includes(name);
}

type ProposedAction =
  | {
      tool: "notify_coordinator_delay";
      args: { delay_minutes: number; note?: string };
      confirmation_text: string;
    }
  | {
      tool: "report_incident";
      args: { type: IncidentType; description: string };
      confirmation_text: string;
    };

interface TripContext {
  id: string;
  status: string;
  operatorId: string | null;
  origin: string | null;
  destination: string | null;
  etaAt: string | null;
  instructions: string | null;
  documents: { type: string; uploaded: boolean }[];
}

interface Config {
  apiKey: string;
  baseUrl: string;
  model: string;
  realtimeModel: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
}

// Per-instance sliding window. It bounds cost per trip even without shared storage.
const rateBuckets = new Map<string, number[]>();

function checkRateLimit(tripId: string, now: number): number | null {
  const recent = (rateBuckets.get(tripId) ?? []).filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  if (recent.length >= RATE_LIMIT_MAX) {
    rateBuckets.set(tripId, recent);
    const oldest = recent[0] ?? now;
    return Math.max(1, Math.ceil((RATE_LIMIT_WINDOW_MS - (now - oldest)) / 1000));
  }
  recent.push(now);
  rateBuckets.set(tripId, recent);
  if (rateBuckets.size > 1000) {
    for (const [key, stamps] of rateBuckets) {
      if (stamps.every((t) => now - t >= RATE_LIMIT_WINDOW_MS)) rateBuckets.delete(key);
    }
  }
  return null;
}

function json(status: number, body: Json, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });
}

function errorResponse(
  status: number,
  code: string,
  headers: Record<string, string> = {},
): Response {
  return json(status, { error: code, code }, headers);
}

function readConfig(): Config | null {
  const env = process.env;
  const apiKey = env.OPERATOR_ASSISTANT_API_KEY;
  const supabaseUrl = env.SUPABASE_URL;
  const supabaseAnonKey = env.SUPABASE_ANON_KEY;
  if (env.OPERATOR_ASSISTANT_ENABLED === "false") return null;
  if (!apiKey || !supabaseUrl || !supabaseAnonKey) return null;
  return {
    apiKey,
    baseUrl: (env.OPERATOR_ASSISTANT_BASE_URL ?? "https://api.openai.com/v1").replace(/\/+$/, ""),
    model: env.OPERATOR_ASSISTANT_MODEL ?? "gpt-4o-mini",
    realtimeModel: env.OPERATOR_ASSISTANT_REALTIME_MODEL ?? "gpt-4o-realtime-preview",
    supabaseUrl: supabaseUrl.replace(/\/+$/, ""),
    supabaseAnonKey,
  };
}

function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function getUserId(config: Config, jwt: string): Promise<string | null> {
  const res = await fetchWithTimeout(`${config.supabaseUrl}/auth/v1/user`, {
    headers: { apikey: config.supabaseAnonKey, authorization: `Bearer ${jwt}` },
  });
  if (!res.ok) return null;
  const body: unknown = await res.json().catch(() => null);
  return isRecord(body) ? str(body.id) : null;
}

async function callRpc(
  config: Config,
  jwt: string,
  name: string,
  args: Json,
): Promise<{ ok: boolean; data: unknown }> {
  const res = await fetchWithTimeout(`${config.supabaseUrl}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: {
      apikey: config.supabaseAnonKey,
      authorization: `Bearer ${jwt}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(args),
  });
  if (!res.ok) return { ok: false, data: null };
  const data: unknown = await res.json().catch(() => null);
  return { ok: true, data };
}

function parseTripContext(raw: unknown): TripContext | null {
  const row = Array.isArray(raw) ? raw[0] : raw;
  if (!isRecord(row)) return null;
  const id = str(row.id);
  const status = str(row.status);
  if (!id || !status) return null;
  const documents: { type: string; uploaded: boolean }[] = [];
  if (Array.isArray(row.documents)) {
    for (const doc of row.documents) {
      if (isRecord(doc) && str(doc.type)) {
        documents.push({ type: String(doc.type), uploaded: doc.uploaded === true });
      }
    }
  }
  return {
    id,
    status,
    operatorId: str(row.operator_id),
    origin: str(row.origin),
    destination: str(row.destination),
    etaAt: str(row.eta_at),
    instructions: str(row.instructions),
    documents,
  };
}

function formatRemaining(minutes: number): string {
  if (minutes <= 0) return "Ya deberías haber llegado";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

function computeEta(trip: TripContext, now: number): Json {
  if (!trip.etaAt) return { available: false };
  const eta = Date.parse(trip.etaAt);
  if (Number.isNaN(eta)) return { available: false };
  const minutes = Math.round((eta - now) / 60_000);
  return {
    available: true,
    eta_at: new Date(eta).toISOString(),
    remaining_minutes: minutes,
    remaining_text: formatRemaining(minutes),
  };
}

async function runReadTool(
  tool: ReadTool,
  trip: TripContext,
  config: Config,
  jwt: string,
  now: number,
): Promise<Json> {
  switch (tool) {
    case "get_trip":
      return {
        status: trip.status,
        origin: trip.origin,
        destination: trip.destination,
        instructions: trip.instructions,
      };
    case "get_route_eta":
      return { origin: trip.origin, destination: trip.destination, ...computeEta(trip, now) };
    case "get_documents_checklist": {
      const pending = trip.documents.filter((d) => !d.uploaded).map((d) => d.type);
      return { documents: trip.documents, pending, complete: pending.length === 0 };
    }
    case "get_destination_contact": {
      const result = await callRpc(config, jwt, RPC_SITE_CONTACT, { p_trip_id: trip.id });
      const row = Array.isArray(result.data) ? result.data[0] : result.data;
      if (!result.ok || !isRecord(row)) return { available: false };
      return {
        available: true,
        name: str(row.name),
        phone: str(row.phone),
        instructions: str(row.instructions),
      };
    }
  }
}

function validateWriteTool(name: WriteTool, rawArgs: unknown): ProposedAction | null {
  if (!isRecord(rawArgs)) return null;
  if (name === "notify_coordinator_delay") {
    const minutes = rawArgs.delay_minutes;
    if (typeof minutes !== "number" || !Number.isInteger(minutes)) return null;
    if (minutes < 1 || minutes > 600) return null;
    const note =
      typeof rawArgs.note === "string" && rawArgs.note.trim().length > 0
        ? rawArgs.note.trim().slice(0, 300)
        : undefined;
    return {
      tool: name,
      args: note ? { delay_minutes: minutes, note } : { delay_minutes: minutes },
      confirmation_text: `Avisar al coordinador que vas ${minutes} min tarde`,
    };
  }
  const type = rawArgs.type;
  const description = typeof rawArgs.description === "string" ? rawArgs.description.trim() : "";
  if (typeof type !== "string" || !(INCIDENT_TYPES as readonly string[]).includes(type)) {
    return null;
  }
  if (description.length === 0 || description.length > 1000) return null;
  const incidentType = type as IncidentType;
  return {
    tool: name,
    args: { type: incidentType, description },
    confirmation_text: `Reportar incidente: ${INCIDENT_LABELS[incidentType]}`,
  };
}

const TOOL_SCHEMAS = [
  {
    type: "function",
    function: {
      name: "get_trip",
      description: "Datos del viaje actual: estado, origen, destino e instrucciones.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "get_route_eta",
      description: "Ruta, hora estimada de llegada y tiempo restante.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "get_documents_checklist",
      description: "Lista de documentos de entrega y cuáles faltan.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "get_destination_contact",
      description: "Contacto e instrucciones del sitio de destino.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "notify_coordinator_delay",
      description:
        "Propone avisar al coordinador de un retraso. No se envía hasta que el operador confirme.",
      parameters: {
        type: "object",
        properties: {
          delay_minutes: { type: "integer", minimum: 1, maximum: 600 },
          note: { type: "string", maxLength: 300 },
        },
        required: ["delay_minutes"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "report_incident",
      description:
        "Propone reportar un incidente. No se crea hasta que el operador confirme.",
      parameters: {
        type: "object",
        properties: {
          type: { type: "string", enum: [...INCIDENT_TYPES] },
          description: { type: "string", minLength: 1, maxLength: 1000 },
        },
        required: ["type", "description"],
        additionalProperties: false,
      },
    },
  },
];

const SYSTEM_PROMPT = [
  "Eres el asistente de un operador de carga que va manejando.",
  "Responde siempre en español, en una o dos frases cortas y sin formato.",
  "Usa las herramientas de lectura para datos del viaje; no inventes datos.",
  "Para avisar al coordinador o reportar un incidente usa la herramienta correspondiente: solo propone la acción, el operador la confirma después.",
  "Si no puedes ayudar con algo, dilo brevemente.",
].join(" ");

interface ToolCall {
  id: string;
  name: string;
  arguments: string;
}

function parseCompletion(raw: unknown): { content: string | null; toolCalls: ToolCall[] } | null {
  if (!isRecord(raw) || !Array.isArray(raw.choices)) return null;
  const choice: unknown = raw.choices[0];
  if (!isRecord(choice) || !isRecord(choice.message)) return null;
  const message = choice.message;
  const toolCalls: ToolCall[] = [];
  if (Array.isArray(message.tool_calls)) {
    for (const call of message.tool_calls) {
      if (!isRecord(call) || !isRecord(call.function)) continue;
      const id = str(call.id);
      const name = str(call.function.name);
      if (!id || !name) continue;
      toolCalls.push({
        id,
        name,
        arguments: typeof call.function.arguments === "string" ? call.function.arguments : "{}",
      });
    }
  }
  return { content: typeof message.content === "string" ? message.content : null, toolCalls };
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function runAssistant(
  config: Config,
  jwt: string,
  trip: TripContext,
  text: string,
): Promise<{ reply: string; proposed_action: ProposedAction | null }> {
  const messages: Json[] = [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: text },
  ];

  for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
    const res = await fetchWithTimeout(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${config.apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: config.model,
        messages,
        tools: TOOL_SCHEMAS,
        tool_choice: "auto",
        temperature: 0.2,
        max_tokens: 300,
      }),
    });
    if (!res.ok) throw new Error(`provider_status_${res.status}`);
    const completion = parseCompletion(await res.json().catch(() => null));
    if (!completion) throw new Error("provider_bad_response");

    if (completion.toolCalls.length === 0) {
      return {
        reply: completion.content?.trim() || "No pude responder eso. Intenta de nuevo.",
        proposed_action: null,
      };
    }

    messages.push({
      role: "assistant",
      content: completion.content,
      tool_calls: completion.toolCalls.map((c) => ({
        id: c.id,
        type: "function",
        function: { name: c.name, arguments: c.arguments },
      })),
    });

    for (const call of completion.toolCalls) {
      if (isWriteTool(call.name)) {
        const action = validateWriteTool(call.name, safeParse(call.arguments));
        if (action) {
          return { reply: action.confirmation_text, proposed_action: action };
        }
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: JSON.stringify({ error: "invalid_arguments" }),
        });
        continue;
      }
      const result = isReadTool(call.name)
        ? await runReadTool(call.name, trip, config, jwt, Date.now())
        : { error: "unknown_tool" };
      messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result) });
    }
  }

  return { reply: "No pude completar la consulta. Intenta de nuevo.", proposed_action: null };
}

async function mintRealtimeToken(config: Config): Promise<Response> {
  const res = await fetchWithTimeout(`${config.baseUrl}/realtime/sessions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${config.apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: config.realtimeModel,
      instructions: SYSTEM_PROMPT,
      tools: TOOL_SCHEMAS.map((t) => ({ type: "function", ...t.function })),
    }),
  });
  if (!res.ok) return errorResponse(502, "provider_error");
  const body: unknown = await res.json().catch(() => null);
  if (!isRecord(body) || !isRecord(body.client_secret)) {
    return errorResponse(502, "provider_error");
  }
  const token = str(body.client_secret.value);
  if (!token) return errorResponse(502, "provider_error");
  const expiresAt = body.client_secret.expires_at;
  return json(200, {
    token,
    expires_at: typeof expiresAt === "number" ? expiresAt : null,
    model: config.realtimeModel,
  });
}

export async function handler(request: Request): Promise<Response> {
  if (request.method !== "POST") {
    return errorResponse(405, "method_not_allowed", { allow: "POST" });
  }

  const config = readConfig();
  if (!config) return errorResponse(503, "assistant_unavailable");

  const authHeader = request.headers.get("authorization") ?? "";
  const jwt = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
  if (!jwt) return errorResponse(401, "unauthorized");

  const body: unknown = await request.json().catch(() => null);
  if (!isRecord(body)) return errorResponse(400, "invalid_body");

  const tripId = str(body.trip_id);
  const mode = body.mode === "realtime_token" ? "realtime_token" : "text";
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!tripId) return errorResponse(400, "invalid_trip_id");
  if (mode === "text" && (text.length === 0 || text.length > MAX_TEXT_LENGTH)) {
    return errorResponse(400, "invalid_text");
  }

  try {
    const userId = await getUserId(config, jwt);
    if (!userId) return errorResponse(401, "unauthorized");

    // The RPC runs with the caller's JWT, so RLS decides what they can read.
    const ctx = await callRpc(config, jwt, RPC_TRIP_CONTEXT, { p_trip_id: tripId });
    const trip = ctx.ok ? parseTripContext(ctx.data) : null;
    if (!trip || trip.operatorId !== userId) return errorResponse(403, "trip_not_assigned");
    if (trip.status !== "in_transit") return errorResponse(409, "trip_not_in_transit");

    const retryAfter = checkRateLimit(trip.id, Date.now());
    if (retryAfter !== null) {
      return errorResponse(429, "rate_limited", { "retry-after": String(retryAfter) });
    }

    if (mode === "realtime_token") return await mintRealtimeToken(config);

    const result = await runAssistant(config, jwt, trip, text);
    return json(200, { reply: result.reply, proposed_action: result.proposed_action });
  } catch {
    return errorResponse(502, "provider_error");
  }
}

export default handler;