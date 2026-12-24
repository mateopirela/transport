import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { runAssistant } from './model';

const TOOLS = [
  {
    name: 'fleet_summary',
    description: 'Resumen de la flota',
    input_schema: { type: 'object' as const, properties: {}, additionalProperties: false },
  },
];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function toolUseResponse(id = 'tu_1') {
  return {
    id: 'msg_tool',
    type: 'message',
    role: 'assistant',
    stop_reason: 'tool_use',
    content: [{ type: 'tool_use', id, name: 'fleet_summary', input: {} }],
  };
}

function finalResponse(text: string) {
  return {
    id: 'msg_final',
    type: 'message',
    role: 'assistant',
    stop_reason: 'end_turn',
    content: [{ type: 'text', text }],
  };
}

const baseOptions = {
  system: 'Eres un asistente de logística.',
  messages: [{ role: 'user' as const, content: '¿Cómo va mi flota?' }],
  tools: TOOLS,
};

describe('runAssistant', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('ANTHROPIC_API_KEY', 'test-key');
    vi.stubEnv('ASSISTANT_MODEL', 'test-model');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('runs a tool call and then returns the final answer', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(toolUseResponse()))
      .mockResolvedValueOnce(jsonResponse(finalResponse('Tienes 3 camiones activos.')));
    const executeTool = vi.fn().mockResolvedValue({ total: 3 });

    const result = await runAssistant({ ...baseOptions, executeTool });

    expect(result).toEqual({ ok: true, answer: 'Tienes 3 camiones activos.' });
    expect(executeTool).toHaveBeenCalledTimes(1);
    expect(executeTool).toHaveBeenCalledWith('fleet_summary', {});
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('api.anthropic.com');
    const headers = init.headers as Record<string, string>;
    expect(headers['x-api-key']).toBe('test-key');

    const secondBody = JSON.parse(
      (fetchMock.mock.calls[1] as [string, RequestInit])[1].body as string,
    ) as { model: string; messages: Array<{ role: string; content: unknown }> };
    expect(secondBody.model).toBe('test-model');
    const last = secondBody.messages[secondBody.messages.length - 1];
    expect(last?.role).toBe('user');
    expect(JSON.stringify(last?.content)).toContain('tool_result');
    expect(JSON.stringify(last?.content)).toContain('tu_1');
  });

  it('stops after the maximum number of iterations', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse(toolUseResponse())));
    const executeTool = vi.fn().mockResolvedValue({ total: 1 });

    const result = await runAssistant({ ...baseOptions, executeTool, maxIterations: 3 });

    expect(result.ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(executeTool.mock.calls.length).toBeLessThanOrEqual(3);
  });

  it('returns an error result when the API responds with an error', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: { message: 'boom' } }, 500));
    const executeTool = vi.fn();

    const result = await runAssistant({ ...baseOptions, executeTool });

    expect(result.ok).toBe(false);
    expect(executeTool).not.toHaveBeenCalled();
  });

  it('returns an error result when fetch rejects', async () => {
    fetchMock.mockRejectedValueOnce(new Error('network down'));
    const executeTool = vi.fn();

    const result = await runAssistant({ ...baseOptions, executeTool });

    expect(result.ok).toBe(false);
    expect(executeTool).not.toHaveBeenCalled();
  });

  it('does not call the API when the key is missing', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    const executeTool = vi.fn();

    const result = await runAssistant({ ...baseOptions, executeTool });

    expect(result).toEqual({ ok: false, reason: 'not_configured' });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(executeTool).not.toHaveBeenCalled();
  });
});