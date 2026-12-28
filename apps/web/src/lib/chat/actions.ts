'use server';

import { chatCopy, messageFormSchema, uuidField, type Json } from '@transport/shared';

import { createClient } from '../supabase/server';
import {
  CHAT_PAGE_SIZE,
  MESSAGE_COLUMNS,
  toChatMessage,
  type ChatMessage,
  type ChatRead,
} from './messages';

/**
 * Sends a chat message with send_message, which checks that the caller takes
 * part in the conversation and that each attachment was uploaded by them to
 * its folder. `clientMessageId` makes retries idempotent. Returns the stored
 * message so the sender sees it even without Realtime.
 */
export async function sendMessage(input: {
  conversationId: string;
  clientMessageId: string;
  body?: string;
  attachments?: { path: string; name?: string }[];
}): Promise<{ message?: ChatMessage; error?: string }> {
  const ids = [
    uuidField.safeParse(input.conversationId),
    uuidField.safeParse(input.clientMessageId),
  ];
  const parsed = messageFormSchema.safeParse({
    body: input.body,
    attachments: input.attachments ?? [],
  });
  if (!ids.every((id) => id.success) || !parsed.success) return { error: chatCopy.errors.send };
  const supabase = await createClient();
  if (!supabase) return { error: chatCopy.errors.send };

  const { data: id, error } = await supabase.rpc('send_message', {
    p_conversation_id: input.conversationId,
    p_body: parsed.data.body,
    p_attachments: parsed.data.attachments as unknown as Json,
    p_client_message_id: input.clientMessageId,
  });
  if (error) return { error: chatCopy.errors.send };

  const { data } = await supabase
    .from('messages')
    .select(MESSAGE_COLUMNS)
    .eq('id', id)
    .maybeSingle();
  return data ? { message: toChatMessage(data) } : {};
}

/** Marks the conversation as read up to a message (or its latest one). Best effort. */
export async function markConversationRead(conversationId: string, messageId?: string) {
  if (!uuidField.safeParse(conversationId).success) return;
  if (messageId !== undefined && !uuidField.safeParse(messageId).success) return;
  const supabase = await createClient();
  if (!supabase) return;
  await supabase.rpc('mark_conversation_read', {
    p_conversation_id: conversationId,
    p_message_id: messageId,
  });
}

/**
 * The latest messages and the read markers of a conversation, read through
 * the server's data client (RLS: only a participant gets anything). The chat
 * reloads them after a realtime signal on AWS (AWS10), where the browser has
 * no data client of its own.
 */
export async function recentChat(
  conversationId: string,
): Promise<{ messages: ChatMessage[]; reads: ChatRead[] } | null> {
  if (!uuidField.safeParse(conversationId).success) return null;
  const supabase = await createClient();
  if (!supabase) return null;
  const [recent, markers] = await Promise.all([
    supabase
      .from('messages')
      .select(MESSAGE_COLUMNS)
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: false })
      .limit(CHAT_PAGE_SIZE),
    supabase
      .from('message_reads')
      .select('user_id, last_read_at')
      .eq('conversation_id', conversationId),
  ]);
  if (recent.error || markers.error) return null;
  return { messages: recent.data.map(toChatMessage), reads: markers.data };
}
