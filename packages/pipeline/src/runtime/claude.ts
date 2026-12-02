import { log } from './log';

const API_URL = 'https://api.anthropic.com/v1/messages';

interface MessagesResponse {
  content?: { type: string; text?: string }[];
  stop_reason?: string;
}

/**
 * One Claude Messages API call. Retries rate limits; with failOnTruncate a
 * response cut at max_tokens throws instead of returning half a file.
 */
export async function askClaude(
  userPrompt: string,
  systemPrompt?: string,
  opts: { failOnTruncate?: boolean } = {},
): Promise<string> {
  const apiKey = process.env['ANTHROPIC_API_KEY'];
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY is required.');
  const model = process.env['LLM_MODEL'] ?? 'claude-sonnet-5-5';

  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: 32_000,
        messages: [{ role: 'user', content: userPrompt }],
        ...(systemPrompt ? { system: systemPrompt } : {}),
      }),
      signal: AbortSignal.timeout(300_000),
    });

    if (response.status === 429 || response.status === 529) {
      const waitSeconds = (attempt + 1) * 10;
      console.warn(
        `[claude] Rate limited (${String(response.status)}), waiting ${String(waitSeconds)}s`,
      );
      await new Promise((resolve) => setTimeout(resolve, waitSeconds * 1000));
      continue;
    }
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`Anthropic API ${String(response.status)}: ${text.slice(0, 500)}`);
    }

    const data = (await response.json()) as MessagesResponse;
    if (data.stop_reason === 'max_tokens') {
      if (opts.failOnTruncate) throw new Error('Claude response truncated at max_tokens');
      console.warn('[claude] Response truncated at max_tokens');
    }
    const text = data.content?.find((block) => block.type === 'text')?.text ?? '';
    if (!text) throw new Error('Anthropic returned no text content');
    return text;
  }
  throw new Error('Rate limited after 3 retries');
}

/** Ask for a JSON object and parse the first one in the answer. */
export async function askClaudeJson(userPrompt: string, systemPrompt?: string): Promise<unknown> {
  const text = await askClaude(
    `${userPrompt}\n\nIMPORTANT: Return ONLY a valid JSON object. No markdown fences, no commentary.`,
    systemPrompt,
  );
  const match = /\{[\s\S]*\}/.exec(text);
  if (!match) throw new Error(`Response did not contain JSON: ${text.slice(0, 300)}`);
  const parsed: unknown = JSON.parse(match[0]);
  log('[claude] Parsed a JSON answer');
  return parsed;
}
