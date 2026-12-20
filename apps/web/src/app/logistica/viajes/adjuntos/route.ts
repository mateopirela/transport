import type { NextRequest } from 'next/server';

import { chatAttachmentRedirect } from '@/lib/chat/attachment-route';

/**
 * Files of the trip chat for Logística (L7). The `chat` bucket policy follows
 * the visibility of the conversation, which for Logística is only the trip chat
 * of a brokered load with `trips.chats` (or the principal); anyone else gets a 404.
 */
export async function GET(request: NextRequest) {
  return chatAttachmentRedirect(request);
}
