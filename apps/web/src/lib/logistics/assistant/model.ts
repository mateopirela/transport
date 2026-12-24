import "server-only";

const ANTHROPIC_API_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION = "2023-06-01";
const DEFAULT_MODEL = "claude-sonnet-4-5";
const DEFAULT_MAX_ITERATIONS = 5;
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_TOKENS = 1024;
const MAX_TOOL_RESULT_CHARS = 12_000;

export type AssistantMessage = {
  role: "user" | "assistant";
  content: string;
};

export type AssistantToolDefinition = {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
};

/**
 * Executes a tool by name and returns its result serialized as a string.
 * It may throw; the error is reported to the model as a tool error without
 * leaking internal details.
 */
export type AssistantToolRunner = (name: string, input: unknown) => Promise<string>;

export type AssistantErrorReason = "api_error" | "rate_limited" | "timeout" | "invalid_response";

export type AssistantRunResult =
  | { status: "ok"; answer: string; toolCalls: number }
  | { status: "not_configured" }
  | { status: "max_iterations"; toolCalls: number }
  | { status: "error"; reason: AssistantErrorReason };

export type RunAssistantOptions = {
  system: string;
  messages: AssistantMessage[];
  tools: AssistantToolDefinition[];
  runTool: AssistantToolRunner;
  apiKey?: string | null;
  model?: string | null;
  maxIterations?: number;
  timeoutMs?: number;
  maxTokens?: number;
  fetchImpl?: typeof fetch;
};

type TextBlock = { type: "text"; text: string };
type ToolUseBlock = { type: "tool_use"; id: string; name: string; input: unknown };
type ToolResultBlock = {
  type: "tool_result";
  tool_use_id: string;
  content: string;
  is_error?: boolean;
};
type ContentBlock = TextBlock | ToolUseBlock;

type ApiMessage = {
  role: "user" | "assistant";
  content: string | Array<ContentBlock | ToolResultBlock>;
};

type ApiResponse = {
  content: ContentBlock[];
  stop_reason: string | null;
};

export function getAssistantConfig(): { apiKey: string | null; model: string } {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim() || null;
  const model = process.env.ASSISTANT_MODEL?.trim() || DEFAULT_MODEL;
  return { apiKey, model };
}

export function isAssistantConfigured(): boolean {
  return getAssistantConfig().apiKey !== null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseApiResponse(raw: unknown): ApiResponse | null {
  if (!isRecord(raw) || !Array.isArray(raw.content)) return null;
  const content: ContentBlock[] = [];
  for (const block of raw.content) {
    if (!isRecord(block)) continue;
    if (block.type === "text" && typeof block.text === "string") {
      content.push({ type: "text", text: block.text });
    } else if (
      block.type === "tool_use" &&
      typeof block.id === "string" &&
      typeof block.name === "string"
    ) {
      content.push({ type: "tool_use", id: block.id, name: block.name, input: block.input });
    }
  }
  const stopReason = typeof raw.stop_reason === "string" ? raw.stop_reason : null;
  return { content, stop_reason: stopReason };
}

function capToolResult(value: string): string {
  if (value.length <= MAX_TOOL_RESULT_CHARS) return value;
  return `${value.slice(0, MAX_TOOL_RESULT_CHARS)}… [truncated]`;
}

function isAbortError(error: unknown): boolean {
  return isRecord(error) && (error.name === "AbortError" || error.name === "TimeoutError");
}

export async function runAssistant(options: RunAssistantOptions): Promise<AssistantRunResult> {
  const config = getAssistantConfig();
  const apiKey = options.apiKey === undefined ? config.apiKey : options.apiKey;
  if (!apiKey) return { status: "not_configured" };

  const model = options.model || config.model;
  const maxIterations = Math.max(1, options.maxIterations ?? DEFAULT_MAX_ITERATIONS);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
  const fetchImpl = options.fetchImpl ?? fetch;
  const deadline = Date.now() + timeoutMs;

  const conversation: ApiMessage[] = options.messages.map((m) => ({
    role: m.role,
    content: m.content,
  }));

  let toolCalls = 0;

  for (let iteration = 0; iteration < maxIterations; iteration += 1) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return { status: "error", reason: "timeout" };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), remaining);

    let response: Response;
    try {
      response = await fetchImpl(ANTHROPIC_API_URL, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": ANTHROPIC_VERSION,
        },
        body: JSON.stringify({
          model,
          max_tokens: maxTokens,
          system: options.system,
          messages: conversation,
          tools: options.tools,
        }),
        signal: controller.signal,
      });
    } catch (error) {
      clearTimeout(timer);
      return { status: "error", reason: isAbortError(error) ? "timeout" : "api_error" };
    }

    let parsed: ApiResponse | null = null;
    try {
      if (!response.ok) {
        clearTimeout(timer);
        return {
          status: "error",
          reason: response.status === 429 ? "rate_limited" : "api_error",
        };
      }
      parsed = parseApiResponse(await response.json());
    } catch (error) {
      clearTimeout(timer);
      return {
        status: "error",
        reason: isAbortError(error) ? "timeout" : "invalid_response",
      };
    }
    clearTimeout(timer);

    if (!parsed) return { status: "error", reason: "invalid_response" };

    const toolUses = parsed.content.filter((b): b is ToolUseBlock => b.type === "tool_use");

    if (parsed.stop_reason !== "tool_use" || toolUses.length === 0) {
      const answer = parsed.content
        .filter((b): b is TextBlock => b.type === "text")
        .map((b) => b.text)
        .join("\n")
        .trim();
      if (!answer) return { status: "error", reason: "invalid_response" };
      return { status: "ok", answer, toolCalls };
    }

    conversation.push({ role: "assistant", content: parsed.content });

    const results: ToolResultBlock[] = [];
    for (const use of toolUses) {
      toolCalls += 1;
      try {
        const output = await options.runTool(use.name, use.input);
        results.push({
          type: "tool_result",
          tool_use_id: use.id,
          content: capToolResult(output),
        });
      } catch {
        results.push({
          type: "tool_result",
          tool_use_id: use.id,
          content: "The tool failed to run. Do not invent data; tell the user the data is unavailable.",
          is_error: true,
        });
      }
    }
    conversation.push({ role: "user", content: results });
  }

  return { status: "max_iterations", toolCalls };
}