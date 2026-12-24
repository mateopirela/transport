import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  sendChatMessage: vi.fn(),
  reportIncident: vi.fn(),
}));

vi.mock('./supabase', () => ({
  supabase: { functions: { invoke: mocks.invoke } },
}));

vi.mock('./chat-api', () => ({
  sendChatMessage: mocks.sendChatMessage,
}));

vi.mock('./incident-report', () => ({
  reportIncident: mocks.reportIncident,
}));

import {
  askAssistant,
  confirmAssistantAction,
  isAssistantEnabled,
} from './operator-assistant-api';

const TRIP_ID = '11111111-1111-4111-8111-111111111111';

function httpError(status: number) {
  return { message: `HTTP ${status}`, context: { status } };
}

describe('operator-assistant-api', () => {
  beforeEach(() => {
    mocks.invoke.mockReset();
    mocks.sendChatMessage.mockReset();
    mocks.reportIncident.mockReset();
    process.env.EXPO_PUBLIC_OPERATOR_ASSISTANT_ENABLED = 'true';
  });

  describe('feature flag', () => {
    it('is disabled unless the flag is explicitly true', () => {
      delete process.env.EXPO_PUBLIC_OPERATOR_ASSISTANT_ENABLED;
      expect(isAssistantEnabled()).toBe(false);
      process.env.EXPO_PUBLIC_OPERATOR_ASSISTANT_ENABLED = 'false';
      expect(isAssistantEnabled()).toBe(false);
      process.env.EXPO_PUBLIC_OPERATOR_ASSISTANT_ENABLED = 'true';
      expect(isAssistantEnabled()).toBe(true);
    });

    it('does not call the edge function when disabled', async () => {
      process.env.EXPO_PUBLIC_OPERATOR_ASSISTANT_ENABLED = 'false';
      const result = await askAssistant({ tripId: TRIP_ID, text: 'hola' });
      expect(result).toEqual({ ok: false, code: 'disabled' });
      expect(mocks.invoke).not.toHaveBeenCalled();
    });
  });

  describe('askAssistant response mapping', () => {
    it('sends the trip id and text to the operator-assistant function', async () => {
      mocks.invoke.mockResolvedValue({ data: { reply: 'Faltan 2 h' }, error: null });
      await askAssistant({ tripId: TRIP_ID, text: '¿Cuánto falta para llegar?', intent: 'route' });
      expect(mocks.invoke).toHaveBeenCalledTimes(1);
      const [name, options] = mocks.invoke.mock.calls[0]!;
      expect(name).toBe('operator-assistant');
      expect(options.body).toMatchObject({
        trip_id: TRIP_ID,
        text: '¿Cuánto falta para llegar?',
        intent: 'route',
      });
    });

    it('maps a plain reply without proposed action', async () => {
      mocks.invoke.mockResolvedValue({ data: { reply: 'Faltan 2 h 10 min' }, error: null });
      const result = await askAssistant({ tripId: TRIP_ID, text: 'eta' });
      expect(result).toEqual({ ok: true, reply: 'Faltan 2 h 10 min', proposedAction: null });
    });

    it('maps a proposed write action', async () => {
      mocks.invoke.mockResolvedValue({
        data: {
          reply: '¿Aviso al coordinador que vas 30 min tarde?',
          proposed_action: { tool: 'notify_delay', args: { delay_minutes: 30 } },
        },
        error: null,
      });
      const result = await askAssistant({ tripId: TRIP_ID, text: 'voy tarde 30 minutos' });
      expect(result).toEqual({
        ok: true,
        reply: '¿Aviso al coordinador que vas 30 min tarde?',
        proposedAction: { tool: 'notify_delay', args: { delay_minutes: 30 } },
      });
    });

    it('drops a proposed action with invalid arguments', async () => {
      mocks.invoke.mockResolvedValue({
        data: {
          reply: 'ok',
          proposed_action: { tool: 'notify_delay', args: { delay_minutes: 9999 } },
        },
        error: null,
      });
      const result = await askAssistant({ tripId: TRIP_ID, text: 'voy tarde' });
      expect(result).toEqual({ ok: true, reply: 'ok', proposedAction: null });
    });

    it('drops a proposed action with an unknown tool', async () => {
      mocks.invoke.mockResolvedValue({
        data: { reply: 'ok', proposed_action: { tool: 'drop_database', args: {} } },
        error: null,
      });
      const result = await askAssistant({ tripId: TRIP_ID, text: 'x' });
      expect(result).toEqual({ ok: true, reply: 'ok', proposedAction: null });
    });

    it('treats a malformed payload as an error', async () => {
      mocks.invoke.mockResolvedValue({ data: { nope: true }, error: null });
      const result = await askAssistant({ tripId: TRIP_ID, text: 'x' });
      expect(result).toEqual({ ok: false, code: 'error' });
    });

    it('rejects empty text without calling the function', async () => {
      const result = await askAssistant({ tripId: TRIP_ID, text: '   ' });
      expect(result).toEqual({ ok: false, code: 'empty' });
      expect(mocks.invoke).not.toHaveBeenCalled();
    });
  });

  describe('degradation', () => {
    it('reports unavailable when the provider key is missing (503)', async () => {
      mocks.invoke.mockResolvedValue({ data: null, error: httpError(503) });
      const result = await askAssistant({ tripId: TRIP_ID, text: 'hola' });
      expect(result).toEqual({ ok: false, code: 'unavailable' });
    });

    it('reports unavailable when the function does not exist (404)', async () => {
      mocks.invoke.mockResolvedValue({ data: null, error: httpError(404) });
      const result = await askAssistant({ tripId: TRIP_ID, text: 'hola' });
      expect(result).toEqual({ ok: false, code: 'unavailable' });
    });

    it('reports rate limiting (429)', async () => {
      mocks.invoke.mockResolvedValue({ data: null, error: httpError(429) });
      const result = await askAssistant({ tripId: TRIP_ID, text: 'hola' });
      expect(result).toEqual({ ok: false, code: 'rate_limited' });
    });

    it('reports forbidden when the trip is not assigned or not in transit', async () => {
      mocks.invoke.mockResolvedValue({ data: null, error: httpError(403) });
      const result = await askAssistant({ tripId: TRIP_ID, text: 'hola' });
      expect(result).toEqual({ ok: false, code: 'forbidden' });
    });

    it('reports a generic error for other failures', async () => {
      mocks.invoke.mockResolvedValue({ data: null, error: httpError(500) });
      const result = await askAssistant({ tripId: TRIP_ID, text: 'hola' });
      expect(result).toEqual({ ok: false, code: 'error' });
    });

    it('reports offline when the network request throws', async () => {
      mocks.invoke.mockRejectedValue(new TypeError('Network request failed'));
      const result = await askAssistant({ tripId: TRIP_ID, text: 'hola' });
      expect(result).toEqual({ ok: false, code: 'offline' });
    });
  });

  describe('confirmAssistantAction', () => {
    it('sends a delay notice through the existing chat API', async () => {
      mocks.sendChatMessage.mockResolvedValue({ ok: true });
      const result = await confirmAssistantAction({
        tripId: TRIP_ID,
        action: { tool: 'notify_delay', args: { delay_minutes: 30 } },
      });
      expect(result).toEqual({ ok: true });
      expect(mocks.sendChatMessage).toHaveBeenCalledTimes(1);
      const call = mocks.sendChatMessage.mock.calls[0]!;
      expect(JSON.stringify(call)).toContain(TRIP_ID);
      expect(JSON.stringify(call)).toContain('30');
      expect(mocks.reportIncident).not.toHaveBeenCalled();
      expect(mocks.invoke).not.toHaveBeenCalled();
    });

    it('creates an incident through the existing incident API', async () => {
      mocks.reportIncident.mockResolvedValue({ ok: true });
      const result = await confirmAssistantAction({
        tripId: TRIP_ID,
        action: {
          tool: 'report_incident',
          args: { type: 'breakdown', description: 'Llanta ponchada' },
        },
      });
      expect(result).toEqual({ ok: true });
      expect(mocks.reportIncident).toHaveBeenCalledTimes(1);
      const call = mocks.reportIncident.mock.calls[0]!;
      expect(JSON.stringify(call)).toContain(TRIP_ID);
      expect(JSON.stringify(call)).toContain('breakdown');
      expect(mocks.sendChatMessage).not.toHaveBeenCalled();
    });

    it('does not run an action with invalid arguments', async () => {
      const result = await confirmAssistantAction({
        tripId: TRIP_ID,
        action: { tool: 'notify_delay', args: { delay_minutes: 0 } },
      });
      expect(result).toEqual({ ok: false, code: 'invalid' });
      expect(mocks.sendChatMessage).not.toHaveBeenCalled();
    });

    it('returns an error when the underlying RPC fails', async () => {
      mocks.sendChatMessage.mockRejectedValue(new Error('rpc failed'));
      const result = await confirmAssistantAction({
        tripId: TRIP_ID,
        action: { tool: 'notify_delay', args: { delay_minutes: 15 } },
      });
      expect(result).toEqual({ ok: false, code: 'error' });
    });

    it('reports offline when the network is down during confirmation', async () => {
      mocks.reportIncident.mockRejectedValue(new TypeError('Network request failed'));
      const result = await confirmAssistantAction({
        tripId: TRIP_ID,
        action: { tool: 'report_incident', args: { type: 'accident' } },
      });
      expect(result).toEqual({ ok: false, code: 'offline' });
    });
  });
});