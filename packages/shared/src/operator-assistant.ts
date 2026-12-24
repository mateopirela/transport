export const ASSISTANT_INTENTS = [
  'route',
  'trip',
  'coordinator',
  'documents',
  'incidents',
  'instructions',
] as const;

export type AssistantIntent = (typeof ASSISTANT_INTENTS)[number];

export function isAssistantIntent(value: unknown): value is AssistantIntent {
  return typeof value === 'string' && (ASSISTANT_INTENTS as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

export const INCIDENT_TYPES = [
  'mechanical',
  'accident',
  'theft',
  'cargo_damage',
  'road_blocked',
  'other',
] as const;

export type IncidentType = (typeof INCIDENT_TYPES)[number];

export const DELAY_MINUTES_MIN = 1;
export const DELAY_MINUTES_MAX = 600;
export const MESSAGE_MAX_LENGTH = 500;
export const INCIDENT_DESCRIPTION_MAX_LENGTH = 1000;
export const DELAY_NOTE_MAX_LENGTH = 300;

export const ASSISTANT_TOOL_NAMES = [
  'get_route_eta',
  'get_trip_info',
  'get_documents_checklist',
  'get_site_instructions',
  'notify_coordinator_delay',
  'send_coordinator_message',
  'report_incident',
] as const;

export type AssistantToolName = (typeof ASSISTANT_TOOL_NAMES)[number];

/** Write tools never run on their own: the client must confirm them first. */
export const WRITE_TOOLS: readonly AssistantToolName[] = [
  'notify_coordinator_delay',
  'send_coordinator_message',
  'report_incident',
];

export function isAssistantToolName(value: unknown): value is AssistantToolName {
  return typeof value === 'string' && (ASSISTANT_TOOL_NAMES as readonly string[]).includes(value);
}

export function isWriteTool(tool: AssistantToolName): boolean {
  return WRITE_TOOLS.includes(tool);
}

export function requiresConfirmation(tool: AssistantToolName): boolean {
  return isWriteTool(tool);
}

export interface NotifyCoordinatorDelayArgs {
  delay_minutes: number;
  note?: string;
}

export interface SendCoordinatorMessageArgs {
  message: string;
}

export interface ReportIncidentArgs {
  type: IncidentType;
  description: string;
}

export type EmptyArgs = Record<string, never>;

export interface ToolArgsMap {
  get_route_eta: EmptyArgs;
  get_trip_info: EmptyArgs;
  get_documents_checklist: EmptyArgs;
  get_site_instructions: EmptyArgs;
  notify_coordinator_delay: NotifyCoordinatorDelayArgs;
  send_coordinator_message: SendCoordinatorMessageArgs;
  report_incident: ReportIncidentArgs;
}

export type ToolValidation<T> = { ok: true; value: T } | { ok: false; error: string };

export interface AssistantToolDefinition {
  name: AssistantToolName;
  kind: 'read' | 'write';
  intent: AssistantIntent;
  description: string;
  /** JSON Schema for the arguments, sent to the model provider. */
  parameters: {
    type: 'object';
    properties: Record<string, unknown>;
    required: string[];
    additionalProperties: false;
  };
}

const NO_PARAMETERS = {
  type: 'object',
  properties: {},
  required: [],
  additionalProperties: false,
} as const;

export const ASSISTANT_TOOLS: readonly AssistantToolDefinition[] = [
  {
    name: 'get_route_eta',
    kind: 'read',
    intent: 'route',
    description: 'Get the remaining time and estimated arrival for the current trip.',
    parameters: NO_PARAMETERS,
  },
  {
    name: 'get_trip_info',
    kind: 'read',
    intent: 'trip',
    description: 'Get the origin, destination, status and cargo summary of the current trip.',
    parameters: NO_PARAMETERS,
  },
  {
    name: 'get_documents_checklist',
    kind: 'read',
    intent: 'documents',
    description: 'Get the checklist of documents required for the current trip status.',
    parameters: NO_PARAMETERS,
  },
  {
    name: 'get_site_instructions',
    kind: 'read',
    intent: 'instructions',
    description: 'Get the delivery site instructions for the destination.',
    parameters: NO_PARAMETERS,
  },
  {
    name: 'notify_coordinator_delay',
    kind: 'write',
    intent: 'coordinator',
    description:
      'Propose notifying the coordinator that the operator is running late. Requires confirmation.',
    parameters: {
      type: 'object',
      properties: {
        delay_minutes: {
          type: 'integer',
          minimum: DELAY_MINUTES_MIN,
          maximum: DELAY_MINUTES_MAX,
          description: 'Expected delay in minutes.',
        },
        note: { type: 'string', maxLength: DELAY_NOTE_MAX_LENGTH },
      },
      required: ['delay_minutes'],
      additionalProperties: false,
    },
  },
  {
    name: 'send_coordinator_message',
    kind: 'write',
    intent: 'coordinator',
    description: 'Propose sending a free-text message to the coordinator. Requires confirmation.',
    parameters: {
      type: 'object',
      properties: {
        message: { type: 'string', minLength: 1, maxLength: MESSAGE_MAX_LENGTH },
      },
      required: ['message'],
      additionalProperties: false,
    },
  },
  {
    name: 'report_incident',
    kind: 'write',
    intent: 'incidents',
    description: 'Propose reporting an incident on the current trip. Requires confirmation.',
    parameters: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: [...INCIDENT_TYPES] },
        description: { type: 'string', minLength: 1, maxLength: INCIDENT_DESCRIPTION_MAX_LENGTH },
      },
      required: ['type', 'description'],
      additionalProperties: false,
    },
  },
];

export function toolsForIntent(intent: AssistantIntent): AssistantToolDefinition[] {
  return ASSISTANT_TOOLS.filter((tool) => tool.intent === intent);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail<T>(error: string): ToolValidation<T> {
  return { ok: false, error };
}

function cleanText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function validateDelay(args: Record<string, unknown>): ToolValidation<NotifyCoordinatorDelayArgs> {
  const minutes = args.delay_minutes;
  if (typeof minutes !== 'number' || !Number.isInteger(minutes)) {
    return fail('delay_minutes must be an integer');
  }
  if (minutes < DELAY_MINUTES_MIN || minutes > DELAY_MINUTES_MAX) {
    return fail(`delay_minutes must be between ${DELAY_MINUTES_MIN} and ${DELAY_MINUTES_MAX}`);
  }
  const value: NotifyCoordinatorDelayArgs = { delay_minutes: minutes };
  if (args.note !== undefined && args.note !== null) {
    if (typeof args.note !== 'string') return fail('note must be a string');
    const note = args.note.trim();
    if (note.length > DELAY_NOTE_MAX_LENGTH) {
      return fail(`note must be at most ${DELAY_NOTE_MAX_LENGTH} characters`);
    }
    if (note.length > 0) value.note = note;
  }
  return { ok: true, value };
}

function validateMessage(args: Record<string, unknown>): ToolValidation<SendCoordinatorMessageArgs> {
  const message = cleanText(args.message);
  if (!message) return fail('message is required');
  if (message.length > MESSAGE_MAX_LENGTH) {
    return fail(`message must be at most ${MESSAGE_MAX_LENGTH} characters`);
  }
  return { ok: true, value: { message } };
}

function validateIncident(args: Record<string, unknown>): ToolValidation<ReportIncidentArgs> {
  const type = args.type;
  if (typeof type !== 'string' || !(INCIDENT_TYPES as readonly string[]).includes(type)) {
    return fail(`type must be one of: ${INCIDENT_TYPES.join(', ')}`);
  }
  const description = cleanText(args.description);
  if (!description) return fail('description is required');
  if (description.length > INCIDENT_DESCRIPTION_MAX_LENGTH) {
    return fail(`description must be at most ${INCIDENT_DESCRIPTION_MAX_LENGTH} characters`);
  }
  return { ok: true, value: { type: type as IncidentType, description } };
}

/**
 * Validates the (untrusted) arguments the model produced for a tool call.
 * Unknown keys are rejected so the model cannot smuggle extra fields.
 */
export function validateToolArguments<T extends AssistantToolName>(
  tool: T,
  args: unknown,
): ToolValidation<ToolArgsMap[T]> {
  const input: unknown = args === undefined || args === null ? {} : args;
  if (!isRecord(input)) return fail('arguments must be an object');

  const definition = ASSISTANT_TOOLS.find((item) => item.name === tool);
  if (!definition) return fail('unknown tool');

  const allowed = Object.keys(definition.parameters.properties);
  const unknownKey = Object.keys(input).find((key) => !allowed.includes(key));
  if (unknownKey) return fail(`unexpected argument: ${unknownKey}`);

  let result: ToolValidation<unknown>;
  switch (tool) {
    case 'notify_coordinator_delay':
      result = validateDelay(input);
      break;
    case 'send_coordinator_message':
      result = validateMessage(input);
      break;
    case 'report_incident':
      result = validateIncident(input);
      break;
    default:
      result = { ok: true, value: {} };
  }
  return result as ToolValidation<ToolArgsMap[T]>;
}

// ---------------------------------------------------------------------------
// ETA
// ---------------------------------------------------------------------------

export const DEFAULT_AVERAGE_SPEED_KMH = 60;
export const MIN_AVERAGE_SPEED_KMH = 20;
export const MAX_AVERAGE_SPEED_KMH = 110;

export interface EtaInput {
  now: Date | string | number;
  remainingDistanceKm?: number | null;
  averageSpeedKmh?: number | null;
  plannedArrivalAt?: string | null;
  /** Delay already reported, added to the planned arrival. */
  delayMinutes?: number | null;
}

export interface EtaResult {
  minutesRemaining: number;
  arrivalAt: string;
  source: 'distance' | 'planned';
  isLate: boolean;
}

function toTime(value: Date | string | number): number {
  return value instanceof Date ? value.getTime() : new Date(value).getTime();
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Estimates the remaining time. Prefers the remaining distance (with an
 * average speed clamped to a sane range) and falls back to the planned arrival.
 * Returns null when there is not enough data.
 */
export function computeEta(input: EtaInput): EtaResult | null {
  const nowMs = toTime(input.now);
  if (!Number.isFinite(nowMs)) return null;

  if (isFiniteNumber(input.remainingDistanceKm) && input.remainingDistanceKm >= 0) {
    const speed = isFiniteNumber(input.averageSpeedKmh)
      ? Math.min(Math.max(input.averageSpeedKmh, MIN_AVERAGE_SPEED_KMH), MAX_AVERAGE_SPEED_KMH)
      : DEFAULT_AVERAGE_SPEED_KMH;
    const minutesRemaining = Math.ceil((input.remainingDistanceKm / speed) * 60);
    let isLate = false;
    if (input.plannedArrivalAt) {
      const planned = toTime(input.plannedArrivalAt);
      const delay = isFiniteNumber(input.delayMinutes) ? input.delayMinutes : 0;
      if (Number.isFinite(planned)) {
        isLate = nowMs + minutesRemaining * 60_000 > planned + delay * 60_000;
      }
    }
    return {
      minutesRemaining,
      arrivalAt: new Date(nowMs + minutesRemaining * 60_000).toISOString(),
      source: 'distance',
      isLate,
    };
  }

  if (input.plannedArrivalAt) {
    const planned = toTime(input.plannedArrivalAt);
    if (!Number.isFinite(planned)) return null;
    const delay = isFiniteNumber(input.delayMinutes) ? input.delayMinutes : 0;
    const arrivalMs = planned + delay * 60_000;
    const diffMs = arrivalMs - nowMs;
    return {
      minutesRemaining: Math.max(0, Math.ceil(diffMs / 60_000)),
      arrivalAt: new Date(arrivalMs).toISOString(),
      source: 'planned',
      isLate: diffMs < 0,
    };
  }

  return null;
}

/** Short Spanish duration, e.g. "45 min", "1 h 30 min", "1 d 3 h". */
export function formatRemainingTime(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes < 0) return '';
  const total = Math.round(minutes);
  if (total < 1) return 'menos de 1 min';
  if (total < 60) return `${total} min`;
  if (total < 24 * 60) {
    const hours = Math.floor(total / 60);
    const rest = total % 60;
    return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
  }
  const days = Math.floor(total / (24 * 60));
  const hours = Math.floor((total % (24 * 60)) / 60);
  return hours === 0 ? `${days} d` : `${days} d ${hours} h`;
}

// ---------------------------------------------------------------------------
// Document checklist
// ---------------------------------------------------------------------------

export const DELIVERY_DOCUMENT_KINDS = [
  'carta_porte',
  'pickup_evidence',
  'delivery_evidence',
] as const;

export type DeliveryDocumentKind = (typeof DELIVERY_DOCUMENT_KINDS)[number];

export interface ChecklistItem {
  kind: DeliveryDocumentKind;
  required: boolean;
  done: boolean;
}

export interface DocumentChecklist {
  status: string;
  items: ChecklistItem[];
  missing: DeliveryDocumentKind[];
  complete: boolean;
}

const REQUIRED_BY_STATUS: Record<string, readonly DeliveryDocumentKind[]> = {
  assigned: ['carta_porte'],
  accepted: ['carta_porte'],
  at_pickup: ['carta_porte', 'pickup_evidence'],
  loading: ['carta_porte', 'pickup_evidence'],
  in_transit: ['carta_porte', 'pickup_evidence', 'delivery_evidence'],
  at_delivery: ['carta_porte', 'pickup_evidence', 'delivery_evidence'],
  delivered: ['carta_porte', 'pickup_evidence', 'delivery_evidence'],
};

const DEFAULT_REQUIRED: readonly DeliveryDocumentKind[] = ['carta_porte'];

/**
 * Builds the document checklist for a trip status. `uploadedKinds` are the
 * document kinds already present on the trip; unknown kinds are ignored.
 */
export function buildDocumentChecklist(
  status: string,
  uploadedKinds: readonly string[] = [],
): DocumentChecklist {
  const required = REQUIRED_BY_STATUS[status] ?? DEFAULT_REQUIRED;
  const uploaded = new Set(uploadedKinds);
  const items: ChecklistItem[] = DELIVERY_DOCUMENT_KINDS.map((kind) => ({
    kind,
    required: required.includes(kind),
    done: uploaded.has(kind),
  }));
  const missing = items.filter((item) => item.required && !item.done).map((item) => item.kind);
  return { status, items, missing, complete: missing.length === 0 };
}

// ---------------------------------------------------------------------------
// Context for the model (no sensitive data)
// ---------------------------------------------------------------------------

export const CONTEXT_TEXT_MAX_LENGTH = 400;

const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_PATTERN = /(?:\+?\d[\s().-]?){7,}/g;

/** Removes emails and phone-like sequences from free text. */
export function redactPii(text: string): string {
  return text.replace(EMAIL_PATTERN, '[redacted]').replace(PHONE_PATTERN, '[redacted]');
}

function sanitizeText(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const redacted = redactPii(value).replace(/\s+/g, ' ').trim();
  if (redacted.length === 0) return null;
  return redacted.length > CONTEXT_TEXT_MAX_LENGTH
    ? `${redacted.slice(0, CONTEXT_TEXT_MAX_LENGTH)}…`
    : redacted;
}

/**
 * Trip data as loaded by the edge function. It may contain more fields than
 * the model should see; `buildAssistantContext` only copies an allow-list.
 */
export interface AssistantTripInput {
  id: string;
  status: string;
  originLabel?: string | null;
  destinationLabel?: string | null;
  cargoDescription?: string | null;
  plannedPickupAt?: string | null;
  plannedDeliveryAt?: string | null;
  remainingDistanceKm?: number | null;
  averageSpeedKmh?: number | null;
  delayMinutes?: number | null;
  siteInstructions?: string | null;
  siteContactName?: string | null;
  siteContactPhone?: string | null;
  uploadedDocumentKinds?: readonly string[];
  [extra: string]: unknown;
}

export interface AssistantContext {
  tripId: string;
  status: string;
  origin: string | null;
  destination: string | null;
  cargo: string | null;
  plannedDeliveryAt: string | null;
  eta: { minutesRemaining: number; remaining: string; arrivalAt: string; isLate: boolean } | null;
  documents: { missing: DeliveryDocumentKind[]; complete: boolean };
  siteInstructions: string | null;
  hasSiteContact: boolean;
}

/**
 * Builds the trip context passed to the model. Only allow-listed fields are
 * copied: operator identity, rates, customer data, plates and contact
 * phone/name never reach the model, and free text is stripped of emails and
 * phone numbers.
 */
export function buildAssistantContext(
  trip: AssistantTripInput,
  now: Date | string | number = new Date(),
): AssistantContext {
  const eta = computeEta({
    now,
    remainingDistanceKm: trip.remainingDistanceKm,
    averageSpeedKmh: trip.averageSpeedKmh,
    plannedArrivalAt: trip.plannedDeliveryAt,
    delayMinutes: trip.delayMinutes,
  });
  const checklist = buildDocumentChecklist(trip.status, trip.uploadedDocumentKinds ?? []);

  return {
    tripId: trip.id,
    status: trip.status,
    origin: sanitizeText(trip.originLabel),
    destination: sanitizeText(trip.destinationLabel),
    cargo: sanitizeText(trip.cargoDescription),
    plannedDeliveryAt: trip.plannedDeliveryAt ?? null,
    eta: eta
      ? {
          minutesRemaining: eta.minutesRemaining,
          remaining: formatRemainingTime(eta.minutesRemaining),
          arrivalAt: eta.arrivalAt,
          isLate: eta.isLate,
        }
      : null,
    documents: { missing: checklist.missing, complete: checklist.complete },
    siteInstructions: sanitizeText(trip.siteInstructions),
    hasSiteContact: Boolean(trip.siteContactName || trip.siteContactPhone),
  };
}