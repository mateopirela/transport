import { supabase } from './supabase';

export const OPERATOR_ASSISTANT_FUNCTION = 'operator-assistant';

export type AssistantIntent =
  | 'route'
  | 'trip'
  | 'coordinator'
  | 'documents'
  | 'incidents'
  | 'instructions';

export type ProposedAction =
  | {
      tool: 'notify_coordinator_delay';
      summary: string;
      args: { delay_minutes: number; message: string };
    }
  | {
      tool: 'report_incident';
      summary: string;
      args: { type: string; description: string | null };
    };

export type AssistantErrorCode =
  | 'disabled'
  | 'offline'
  | 'unauthorized'
  | 'rate_limited'
  | 'unavailable'
  | 'invalid_response'
  | 'error';

export type AssistantReply = {
  ok: true;
  reply: string;
  proposedAction: ProposedAction | null;
};

export type AssistantFailure = {
  ok: false;
  code: AssistantErrorCode;
};

export type AssistantResult = AssistantReply | AssistantFailure;

export type AskAssistantInput = {
  tripId: string;
  text: string;
  intent?: AssistantIntent;
};

export type ConfirmResult = { ok: true } | { ok: false; code: 'offline' | 'error' };

/**
 * Wiring to the existing chat and incident flows. The caller passes the real
 * chat-api / incident-report functions so state changes keep going through
 * their existing RPCs; this module never writes to the database directly.
 */
export type ConfirmDeps = {
  sendChatMessage: (input: { tripId: string; body: string }) => Promise<unknown>;
  reportIncident: (input: {
    tripId: string;
    type: string;
    description: string | null;
  }) => Promise<unknown>;
};

export type AssistantInvokeResult = {
  data: unknown;
  error: unknown;
};

export type AssistantInvoke = (
  functionName: string,
  body: Record<string, unknown>,
) => Promise<AssistantInvokeResult>;

const MIN_DELAY_MINUTES = 1;
const MAX_DELAY_MINUTES = 600;
const MAX_TEXT_LENGTH = 1000;

export function isOperatorAssistantEnabled(): boolean {
  return process.env.EXPO_PUBLIC_OPERATOR_ASSISTANT_ENABLED === 'true';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

export function parseProposedAction(raw: unknown): ProposedAction | null {
  if (!isRecord(raw)) return null;
  const summary = nonEmptyString(raw.summary);
  const args = raw.args;
  if (!summary || !isRecord(args)) return null;

  if (raw.tool === 'notify_coordinator_delay') {
    const minutes = args.delay_minutes;
    const message = nonEmptyString(args.message);
    if (
      typeof minutes !== 'number' ||
      !Number.isInteger(minutes) ||
      minutes < MIN_DELAY_MINUTES ||
      minutes > MAX_DELAY_MINUTES ||
      !message
    ) {
      return null;
    }
    return {
      tool: 'notify_coordinator_delay',
      summary,
      args: { delay_minutes: minutes, message },
    };
  }

  if (raw.tool === 'report_incident') {
    const type = nonEmptyString(args.type);
    if (!type) return null;
    return {
      tool: 'report_incident',
      summary,
      args: { type, description: nonEmptyString(args.description) },
    };
  }

  return null;
}

export function parseAssistantResponse(data: unknown): AssistantResult {
  if (!isRecord(data)) return { ok: false, code: 'invalid_response' };
  const reply = nonEmptyString(data.reply);
  if (!reply) return { ok: false, code: 'invalid_response' };
  const proposedAction =
    data.proposed_action === undefined || data.proposed_action === null
      ? null
      : parseProposedAction(data.proposed_action);
  return { ok: true, reply, proposedAction };
}

function mapDegradationCode(code: unknown): AssistantErrorCode | null {
  switch (code) {
    case 'assistant_disabled':
    case 'provider_not_configured':
      return 'disabled';
    case 'rate_limited':
      return 'rate_limited';
    case 'unauthorized':
    case 'forbidden':
    case 'trip_not_in_transit':
      return 'unauthorized';
    case 'provider_unavailable':
      return 'unavailable';
    default:
      return null;
  }
}

async function readErrorBody(error: unknown): Promise<unknown> {
  if (!isRecord(error)) return null;
  const context = error.context;
  if (context && typeof (context as { json?: unknown }).json === 'function') {
    try {
      return await (context as { json: () => Promise<unknown> }).json();
    } catch {
      return null;
    }
  }
  return null;
}

function statusOf(error: unknown): number | null {
  if (!isRecord(error) || !isRecord(error.context)) return null;
  const status = error.context.status;
  return typeof status === 'number' ? status : null;
}

async function mapInvokeError(error: unknown): Promise<AssistantFailure> {
  if (isRecord(error) && error.name === 'FunctionsFetchError') {
    return { ok: false, code: 'offline' };
  }

  const body = await readErrorBody(error);
  if (isRecord(body)) {
    const mapped = mapDegradationCode(body.code ?? body.error);
    if (mapped) return { ok: false, code: mapped };
  }

  const status = statusOf(error);
  if (status === 401 || status === 403) return { ok: false, code: 'unauthorized' };
  if (status === 404) return { ok: false, code: 'disabled' };
  if (status === 429) return { ok: false, code: 'rate_limited' };
  if (status === 503) return { ok: false, code: 'unavailable' };
  return { ok: false, code: 'error' };
}

const defaultInvoke: AssistantInvoke = async (functionName, body) => {
  const { data, error } = await supabase.functions.invoke(functionName, { body });
  return { data, error };
};

export type AskAssistantOptions = {
  invoke?: AssistantInvoke;
  enabled?: boolean;
};

/**
 * Sends an utterance (text or transcribed speech) to the assistant edge
 * function. Never throws: failures are returned as a typed result so the UI
 * can degrade (feature disabled, offline, rate limited, provider down).
 */
export async function askAssistant(
  input: AskAssistantInput,
  options: AskAssistantOptions = {},
): Promise<AssistantResult> {
  const enabled = options.enabled ?? isOperatorAssistantEnabled();
  if (!enabled) return { ok: false, code: 'disabled' };

  const text = input.text.trim().slice(0, MAX_TEXT_LENGTH);
  if (!input.tripId || text.length === 0) return { ok: false, code: 'error' };

  const invoke = options.invoke ?? defaultInvoke;
  try {
    const body: Record<string, unknown> = { trip_id: input.tripId, text };
    if (input.intent) body.intent = input.intent;
    const { data, error } = await invoke(OPERATOR_ASSISTANT_FUNCTION, body);
    if (error) return await mapInvokeError(error);
    return parseAssistantResponse(data);
  } catch (error) {
    return await mapInvokeError(error);
  }
}

function isNetworkError(error: unknown): boolean {
  if (!isRecord(error)) return false;
  if (error.name === 'FunctionsFetchError') return true;
  const message = typeof error.message === 'string' ? error.message : '';
  return /network request failed|failed to fetch|offline/i.test(message);
}

/**
 * Runs a write action only after the operator confirmed it in the UI. The
 * action goes through the existing chat and incident flows (and their RPCs).
 */
export async function confirmProposedAction(
  tripId: string,
  action: ProposedAction,
  deps: ConfirmDeps,
): Promise<ConfirmResult> {
  try {
    if (action.tool === 'notify_coordinator_delay') {
      await deps.sendChatMessage({ tripId, body: action.args.message });
    } else {
      await deps.reportIncident({
        tripId,
        type: action.args.type,
        description: action.args.description,
      });
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, code: isNetworkError(error) ? 'offline' : 'error' };
  }
}

/** Write tools never run without an explicit confirmation from the operator. */
export function requiresConfirmation(action: ProposedAction | null): boolean {
  return action !== null;
}