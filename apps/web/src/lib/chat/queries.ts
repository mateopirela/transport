import 'server-only';

import type { Supabase } from '../viewer';
import { CHAT_PAGE_SIZE, MESSAGE_COLUMNS, toChatMessage, type ChatRead } from './messages';

/**
 * A conversation's latest messages, the participants' read markers and the
 * viewer's own company users (to tell the counterpart's receipts apart). RLS
 * limits all of it to participants and admins.
 */
export async function getChat(supabase: Supabase, conversationId: string, companyId: string) {
  const [messages, reads, colleagues, supervised] = await Promise.all([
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
    supabase.from('profiles').select('id').eq('company_id', companyId),
    // L7 (L-D8): whether Logística reads this chat (the trip chat of a brokered load).
    supabase.rpc('trip_chat_supervised', { p_conversation_id: conversationId }),
  ]);
  if (messages.error) throw new Error(`Messages query failed: ${messages.error.message}`);
  if (reads.error) throw new Error(`Reads query failed: ${reads.error.message}`);
  if (colleagues.error) throw new Error(`Profiles query failed: ${colleagues.error.message}`);
  if (supervised.error)
    throw new Error(`Chat supervision query failed: ${supervised.error.message}`);

  return {
    messages: messages.data.map(toChatMessage).reverse(),
    reads: reads.data satisfies ChatRead[],
    ownCompanyUserIds: colleagues.data.map((p) => p.id),
    /** Logística reads this chat: the panel shows the permanent notice (L-D8). */
    supervised: supervised.data === true,
  };
}
