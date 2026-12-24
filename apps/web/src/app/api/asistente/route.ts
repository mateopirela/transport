import { NextResponse, type NextRequest } from "next/server";

import { getLogisticsAccess } from "@/lib/logistics/access";
import { buildSystemPrompt, parseAssistantMessages } from "@/lib/logistics/assistant/conversation";
import { runAssistantLoop } from "@/lib/logistics/assistant/model";
import { ASSISTANT_TOOLS, runAssistantTool } from "@/lib/logistics/assistant/tools";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 15;
const MAX_BODY_BYTES = 64 * 1024;
const DEFAULT_MODEL = "claude-sonnet-4-5";

// Best-effort, per-instance rate limit. Not a substitute for a shared limiter.
const requestLog = new Map<string, number[]>();

function isRateLimited(key: string, now: number = Date.now()): boolean {
  const windowStart = now - RATE_LIMIT_WINDOW_MS;
  const recent = (requestLog.get(key) ?? []).filter((t) => t > windowStart);
  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    requestLog.set(key, recent);
    return true;
  }
  recent.push(now);
  requestLog.set(key, recent);

  if (requestLog.size > 1000) {
    for (const [k, times] of requestLog) {
      if (times.every((t) => t <= windowStart)) requestLog.delete(k);
    }
  }
  return false;
}

function isSameOrigin(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

function json(body: Record<string, unknown>, status: number, headers?: Record<string, string>) {
  return NextResponse.json(body, { status, headers });
}

export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) {
    return json({ error: "forbidden_origin" }, 403);
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return json({ error: "unauthenticated" }, 401);
  }

  const access = await getLogisticsAccess(supabase, user.id);
  if (!access?.allowed) {
    return json({ error: "forbidden" }, 403);
  }

  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) {
    return json({ error: "not_configured" }, 503);
  }

  if (isRateLimited(user.id)) {
    return json({ error: "rate_limited" }, 429, { "Retry-After": "60" });
  }

  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return json({ error: "payload_too_large" }, 413);
  }

  let rawBody: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) {
      return json({ error: "payload_too_large" }, 413);
    }
    rawBody = JSON.parse(text);
  } catch {
    return json({ error: "invalid_body" }, 400);
  }

  const rawMessages =
    rawBody && typeof rawBody === "object" ? (rawBody as { messages?: unknown }).messages : undefined;
  const parsed = parseAssistantMessages(rawMessages);
  if (!parsed.ok) {
    return json({ error: "invalid_body" }, 400);
  }

  const model = process.env.ASSISTANT_MODEL?.trim() || DEFAULT_MODEL;

  try {
    const result = await runAssistantLoop({
      apiKey,
      model,
      system: buildSystemPrompt(),
      messages: parsed.messages,
      tools: ASSISTANT_TOOLS,
      executeTool: (name: string, input: unknown) =>
        runAssistantTool(name, input, { supabase, userId: user.id }),
    });

    if (!result || result.status === "not_configured") {
      return json({ error: "not_configured" }, 503);
    }
    if (result.status !== "ok") {
      return json({ error: "assistant_failed" }, 502);
    }

    return json({ answer: result.text }, 200);
  } catch {
    // Never log message content; only signal the failure.
    console.error("asistente: model loop failed");
    return json({ error: "assistant_failed" }, 502);
  }
}