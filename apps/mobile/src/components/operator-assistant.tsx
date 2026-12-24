import { useCallback, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  ASSISTANT_INTENTS,
  operatorAssistantCopy as copy,
  type AssistantIntent,
} from '@transport/shared';

import {
  askAssistant,
  confirmAssistantAction,
  type AssistantFailureCode,
  type ProposedAction,
} from '../lib/operator-assistant-api';
import { useVoiceSession } from '../lib/use-voice-session';

type Message = {
  id: number;
  role: 'user' | 'assistant' | 'system';
  text: string;
};

type Props = {
  tripId: string;
  /** Feature flag; when false the UI renders the disabled state. */
  enabled?: boolean;
};

function failureText(code: AssistantFailureCode): string {
  switch (code) {
    case 'disabled':
      return copy.disabled;
    case 'offline':
      return copy.offline;
    case 'rate_limited':
      return copy.rateLimited;
    default:
      return copy.genericError;
  }
}

export function OperatorAssistant({ tripId, enabled = true }: Props) {
  const voice = useVoiceSession();
  const [messages, setMessages] = useState<Message[]>([]);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<ProposedAction | null>(null);
  const nextId = useRef(1);

  const push = useCallback((role: Message['role'], text: string) => {
    const id = nextId.current;
    nextId.current += 1;
    setMessages((prev) => [...prev, { id, role, text }]);
  }, []);

  const send = useCallback(
    async (input: { text?: string; intent?: AssistantIntent }, shown: string) => {
      if (busy) return;
      setBusy(true);
      setPending(null);
      push('user', shown);
      try {
        const result = await askAssistant({ tripId, ...input });
        if (!result.ok) {
          push('system', failureText(result.code));
          return;
        }
        push('assistant', result.reply);
        if (result.proposedAction) setPending(result.proposedAction);
        void voice.speak(result.reply);
      } catch {
        push('system', copy.genericError);
      } finally {
        setBusy(false);
      }
    },
    [busy, push, tripId, voice],
  );

  const onChip = useCallback(
    (intent: AssistantIntent) => {
      const prompt = copy.intents[intent].prompt;
      void send({ intent, text: prompt }, prompt);
    },
    [send],
  );

  const onTalk = useCallback(async () => {
    if (voice.state === 'listening') {
      const text = await voice.stopListening();
      if (text && text.trim().length > 0) {
        await send({ text: text.trim() }, text.trim());
      }
      return;
    }
    if (voice.state === 'speaking') {
      voice.cancel();
      return;
    }
    await voice.startListening();
  }, [send, voice]);

  const onConfirm = useCallback(async () => {
    if (!pending || busy) return;
    const action = pending;
    setBusy(true);
    try {
      const result = await confirmAssistantAction({ tripId, action });
      setPending(null);
      push('system', result.ok ? copy.actionDone : failureText(result.code));
    } catch {
      push('system', copy.genericError);
    } finally {
      setBusy(false);
    }
  }, [busy, pending, push, tripId]);

  const onDismiss = useCallback(() => {
    setPending(null);
    push('system', copy.actionCancelled);
  }, [push]);

  if (!enabled) {
    return (
      <View style={styles.container} testID="assistant-disabled">
        <Text style={styles.disabledText}>{copy.disabled}</Text>
      </View>
    );
  }

  const permissionDenied = voice.permission === 'denied';
  const listening = voice.state === 'listening';
  const speaking = voice.state === 'speaking';
  const talkLabel = listening ? copy.listening : speaking ? copy.speaking : copy.talk;

  return (
    <View style={styles.container} testID="operator-assistant">
      <ScrollView
        style={styles.transcript}
        contentContainerStyle={styles.transcriptContent}
        testID="assistant-transcript"
      >
        {messages.length === 0 ? <Text style={styles.hint}>{copy.emptyHint}</Text> : null}
        {messages.map((m) => (
          <View
            key={m.id}
            style={[
              styles.bubble,
              m.role === 'user' && styles.bubbleUser,
              m.role === 'system' && styles.bubbleSystem,
            ]}
          >
            <Text style={[styles.bubbleText, m.role === 'user' && styles.bubbleTextUser]}>
              {m.text}
            </Text>
          </View>
        ))}
        {busy ? <Text style={styles.hint}>{copy.thinking}</Text> : null}
      </ScrollView>

      {pending ? (
        <View style={styles.confirmCard} testID="assistant-confirm-card">
          <Text style={styles.confirmTitle}>{copy.confirmTitle}</Text>
          <Text style={styles.confirmSummary}>{pending.summary}</Text>
          <View style={styles.confirmRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={copy.cancel}
              disabled={busy}
              onPress={onDismiss}
              style={[styles.confirmButton, styles.cancelButton]}
              testID="assistant-confirm-cancel"
            >
              <Text style={styles.cancelText}>{copy.cancel}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={copy.confirm}
              disabled={busy}
              onPress={() => void onConfirm()}
              style={[styles.confirmButton, styles.okButton, busy && styles.disabled]}
              testID="assistant-confirm-accept"
            >
              <Text style={styles.okText}>{copy.confirm}</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.chipsScroll}
        contentContainerStyle={styles.chips}
      >
        {ASSISTANT_INTENTS.map((intent) => (
          <Pressable
            key={intent}
            accessibilityRole="button"
            accessibilityLabel={copy.intents[intent].label}
            disabled={busy}
            onPress={() => onChip(intent)}
            style={[styles.chip, busy && styles.disabled]}
            testID={`assistant-chip-${intent}`}
          >
            <Text style={styles.chipText}>{copy.intents[intent].label}</Text>
          </Pressable>
        ))}
      </ScrollView>

      {permissionDenied ? (
        <Text style={styles.permissionText} testID="assistant-no-permission">
          {copy.micPermissionDenied}
        </Text>
      ) : null}

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={talkLabel}
        disabled={permissionDenied || (busy && !listening)}
        onPress={() => void onTalk()}
        style={[
          styles.talkButton,
          listening && styles.talkButtonActive,
          (permissionDenied || (busy && !listening)) && styles.disabled,
        ]}
        testID="assistant-talk"
      >
        <Text style={styles.talkText}>{talkLabel}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 16, gap: 12, backgroundColor: '#ffffff' },
  disabledText: { fontSize: 18, textAlign: 'center', color: '#475569', marginTop: 32 },
  transcript: { flex: 1 },
  transcriptContent: { gap: 8, paddingBottom: 8 },
  hint: { fontSize: 16, color: '#64748b', textAlign: 'center' },
  bubble: {
    alignSelf: 'flex-start',
    maxWidth: '90%',
    padding: 12,
    borderRadius: 14,
    backgroundColor: '#f1f5f9',
  },
  bubbleUser: { alignSelf: 'flex-end', backgroundColor: '#1d4ed8' },
  bubbleSystem: { alignSelf: 'center', backgroundColor: '#fef3c7' },
  bubbleText: { fontSize: 18, color: '#0f172a' },
  bubbleTextUser: { color: '#ffffff' },
  confirmCard: {
    padding: 16,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: '#f59e0b',
    backgroundColor: '#fffbeb',
    gap: 8,
  },
  confirmTitle: { fontSize: 14, fontWeight: '600', color: '#92400e' },
  confirmSummary: { fontSize: 20, fontWeight: '700', color: '#0f172a' },
  confirmRow: { flexDirection: 'row', gap: 12, marginTop: 4 },
  confirmButton: {
    flex: 1,
    minHeight: 56,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelButton: { backgroundColor: '#e2e8f0' },
  okButton: { backgroundColor: '#15803d' },
  cancelText: { fontSize: 18, fontWeight: '600', color: '#0f172a' },
  okText: { fontSize: 18, fontWeight: '700', color: '#ffffff' },
  chipsScroll: { flexGrow: 0 },
  chips: { gap: 8, paddingVertical: 4 },
  chip: {
    minHeight: 48,
    paddingHorizontal: 16,
    borderRadius: 24,
    backgroundColor: '#e0e7ff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipText: { fontSize: 16, fontWeight: '600', color: '#1e3a8a' },
  permissionText: { fontSize: 15, color: '#b91c1c', textAlign: 'center' },
  talkButton: {
    minHeight: 80,
    borderRadius: 40,
    backgroundColor: '#1d4ed8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  talkButtonActive: { backgroundColor: '#dc2626' },
  talkText: { fontSize: 22, fontWeight: '700', color: '#ffffff' },
  disabled: { opacity: 0.5 },
});