import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { OperatorAssistant } from './operator-assistant';

const mocks = vi.hoisted(() => ({
  askAssistant: vi.fn(),
  confirmProposedAction: vi.fn(),
  voice: {
    state: 'idle' as 'idle' | 'listening' | 'speaking' | 'error',
    permission: 'granted' as 'granted' | 'denied' | 'undetermined',
    transcript: '' as string,
    start: vi.fn(),
    stop: vi.fn(),
    cancel: vi.fn(),
    requestPermission: vi.fn(),
  },
}));

vi.mock('../lib/operator-assistant-api', () => ({
  askAssistant: mocks.askAssistant,
  confirmProposedAction: mocks.confirmProposedAction,
}));

vi.mock('../lib/use-voice-session', () => ({
  useVoiceSession: () => mocks.voice,
}));

const TRIP_ID = '11111111-1111-4111-8111-111111111111';

const INTENTS = ['route', 'trip', 'coordinator', 'documents', 'incidents', 'instructions'] as const;

describe('OperatorAssistant', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.voice.state = 'idle';
    mocks.voice.permission = 'granted';
    mocks.voice.transcript = '';
    mocks.askAssistant.mockResolvedValue({
      ok: true,
      reply: 'Faltan 2 h 10 min para llegar.',
      proposedAction: null,
    });
    mocks.confirmProposedAction.mockResolvedValue({ ok: true });
  });

  describe('suggestion chips', () => {
    it('renders one chip for each of the 6 intents', () => {
      render(<OperatorAssistant tripId={TRIP_ID} enabled />);

      for (const intent of INTENTS) {
        expect(screen.getByTestId(`assistant-chip-${intent}`)).toBeTruthy();
      }
    });

    it.each(INTENTS)('the %s chip sends that intent for the active trip', async (intent) => {
      render(<OperatorAssistant tripId={TRIP_ID} enabled />);

      fireEvent.press(screen.getByTestId(`assistant-chip-${intent}`));

      await waitFor(() => expect(mocks.askAssistant).toHaveBeenCalledTimes(1));
      expect(mocks.askAssistant).toHaveBeenCalledWith(
        expect.objectContaining({ tripId: TRIP_ID, intent }),
      );
    });

    it('shows the assistant reply in the transcript', async () => {
      render(<OperatorAssistant tripId={TRIP_ID} enabled />);

      fireEvent.press(screen.getByTestId('assistant-chip-route'));

      await waitFor(() => expect(screen.getByText('Faltan 2 h 10 min para llegar.')).toBeTruthy());
    });
  });

  describe('write actions', () => {
    const proposal = {
      tool: 'notify_coordinator_delay',
      args: { delay_minutes: 30 },
      summary: 'Avisar al coordinador que vas 30 min tarde',
    };

    beforeEach(() => {
      mocks.askAssistant.mockResolvedValue({
        ok: true,
        reply: '¿Quieres avisar al coordinador?',
        proposedAction: proposal,
      });
    });

    it('shows a confirmation card and does not execute anything on its own', async () => {
      render(<OperatorAssistant tripId={TRIP_ID} enabled />);

      fireEvent.press(screen.getByTestId('assistant-chip-coordinator'));

      await waitFor(() => expect(screen.getByTestId('assistant-confirm-card')).toBeTruthy());
      expect(screen.getByText(proposal.summary)).toBeTruthy();
      expect(mocks.confirmProposedAction).not.toHaveBeenCalled();
    });

    it('executes the action only after the operator confirms', async () => {
      render(<OperatorAssistant tripId={TRIP_ID} enabled />);

      fireEvent.press(screen.getByTestId('assistant-chip-coordinator'));
      await waitFor(() => expect(screen.getByTestId('assistant-confirm-card')).toBeTruthy());

      fireEvent.press(screen.getByTestId('assistant-confirm'));

      await waitFor(() => expect(mocks.confirmProposedAction).toHaveBeenCalledTimes(1));
      expect(mocks.confirmProposedAction).toHaveBeenCalledWith(
        expect.objectContaining({ tripId: TRIP_ID, action: proposal }),
      );
    });

    it('discards the action when the operator cancels', async () => {
      render(<OperatorAssistant tripId={TRIP_ID} enabled />);

      fireEvent.press(screen.getByTestId('assistant-chip-coordinator'));
      await waitFor(() => expect(screen.getByTestId('assistant-confirm-card')).toBeTruthy());

      fireEvent.press(screen.getByTestId('assistant-cancel'));

      await waitFor(() => expect(screen.queryByTestId('assistant-confirm-card')).toBeNull());
      expect(mocks.confirmProposedAction).not.toHaveBeenCalled();
    });

    it('does not show a confirmation card for read-only replies', async () => {
      mocks.askAssistant.mockResolvedValue({
        ok: true,
        reply: 'Faltan 2 h 10 min para llegar.',
        proposedAction: null,
      });
      render(<OperatorAssistant tripId={TRIP_ID} enabled />);

      fireEvent.press(screen.getByTestId('assistant-chip-route'));

      await waitFor(() => expect(screen.getByText('Faltan 2 h 10 min para llegar.')).toBeTruthy());
      expect(screen.queryByTestId('assistant-confirm-card')).toBeNull();
    });
  });

  describe('degraded states', () => {
    it('renders the disabled state and sends nothing when the feature is off', () => {
      render(<OperatorAssistant tripId={TRIP_ID} enabled={false} />);

      expect(screen.getByTestId('assistant-disabled')).toBeTruthy();
      expect(screen.queryByTestId('assistant-chip-route')).toBeNull();
      expect(mocks.askAssistant).not.toHaveBeenCalled();
    });

    it('renders the no-permission state when the microphone is denied', () => {
      mocks.voice.permission = 'denied';

      render(<OperatorAssistant tripId={TRIP_ID} enabled />);

      expect(screen.getByTestId('assistant-permission-denied')).toBeTruthy();
    });

    it('keeps the text chips usable without microphone permission', async () => {
      mocks.voice.permission = 'denied';

      render(<OperatorAssistant tripId={TRIP_ID} enabled />);
      fireEvent.press(screen.getByTestId('assistant-chip-trip'));

      await waitFor(() =>
        expect(mocks.askAssistant).toHaveBeenCalledWith(
          expect.objectContaining({ tripId: TRIP_ID, intent: 'trip' }),
        ),
      );
    });

    it('shows an error message instead of crashing when the request fails', async () => {
      mocks.askAssistant.mockResolvedValue({ ok: false, code: 'unavailable' });
      render(<OperatorAssistant tripId={TRIP_ID} enabled />);

      fireEvent.press(screen.getByTestId('assistant-chip-route'));

      await waitFor(() => expect(screen.getByTestId('assistant-error')).toBeTruthy());
      expect(screen.queryByTestId('assistant-confirm-card')).toBeNull();
    });
  });
});