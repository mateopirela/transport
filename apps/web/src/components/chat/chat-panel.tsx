'use client';

import {
  CHAT_ATTACHMENT_TYPES,
  chatAttachmentPath,
  chatChannel,
  chatCopy,
  chatSenderLabel,
  formatDateTime,
  internalChatCopy,
  logisticsTripsCopy,
  MAX_MESSAGE_LENGTH,
  sharedLocationUrl,
  type Tables,
} from '@transport/shared';
import { MapPin, Paperclip, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { Notice } from '@/components/auth-forms';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { markConversationRead, recentChat, sendMessage } from '@/lib/chat/actions';
import {
  attachmentIssue,
  CHAT_PAGE_SIZE,
  isReadByCounterpart,
  MESSAGE_COLUMNS,
  mergeMessages,
  mergeReads,
  toChatMessage,
  type ChatMessage,
  type ChatRead,
} from '@/lib/chat/messages';
import { chatAttachmentHref, type WebArea } from '@/lib/routing';
import { browserFileStorage } from '@/lib/files/browser';
import { subscribeRealtime } from '@/lib/realtime/browser';
import {
  channelTopic,
  createBrowserSupabase,
  subscribeAsUser,
  type BrowserSupabase,
} from '@/lib/supabase/browser';
import { cn } from '@/lib/utils';

const ACCEPT = Object.keys(CHAT_ATTACHMENT_TYPES).join(',');

/** A file chosen for the next message; `path` is set once it is uploaded. */
interface Draft {
  key: string;
  file: File;
  path?: string;
}

/**
 * Real-time chat of a conversation (D01): messages, their anonymization (D18)
 * and read markers arrive by Realtime (RLS applies), files go straight to the private `chat` bucket and
 * send_message checks them. Every time the channel (re)connects, the chat
 * fetches what it may have missed. Without Realtime, the sender still sees
 * their own messages and the page shows the rest on reload.
 */
export function ChatPanel({
  conversationId,
  viewerId,
  ownCompanyUserIds,
  initialMessages,
  initialReads,
  area = 'cliente',
  internal = false,
  supervised = false,
  readOnly = false,
}: {
  conversationId: string;
  viewerId: string;
  ownCompanyUserIds: readonly string[];
  initialMessages: ChatMessage[];
  initialReads: ChatRead[];
  /** Area whose attachment route opens the files (each area guards its own). */
  area?: WebArea;
  /** The carrier's internal chat of a trip (H1): the staff is told apart by role. */
  internal?: boolean;
  /** Logística reads this chat (L-D8): a permanent notice, so nobody writes without knowing. */
  supervised?: boolean;
  /** An employee of the client who reads the chat but may not write in it (N8). */
  readOnly?: boolean;
}) {
  // What arrived after the server render (Realtime, catch-up, own sends);
  // merged with the server data, so a refresh of the page adds to it too.
  const [live, setLive] = useState<ChatMessage[]>([]);
  const [liveReads, setLiveReads] = useState<ChatRead[]>([]);
  const messages = useMemo(() => mergeMessages(initialMessages, live), [initialMessages, live]);
  const reads = useMemo(() => mergeReads(initialReads, liveReads), [initialReads, liveReads]);
  // Newest message shown, so "read" never covers one the viewer has not seen.
  const latestShown = useRef<string | null>(null);
  const [body, setBody] = useState('');
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // Same id for every retry of one message, so send_message stores it once;
  // editing the message makes it a new one.
  const clientMessageId = useRef<string | null>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const own = useMemo(() => new Set(ownCompanyUserIds), [ownCompanyUserIds]);

  useEffect(() => {
    latestShown.current = messages.at(-1)?.id ?? null;
  }, [messages]);

  useEffect(() => {
    const markShownRead = () => {
      if (latestShown.current && document.visibilityState === 'visible') {
        void markConversationRead(conversationId, latestShown.current);
      }
    };
    const subscribeSupabase = (supabase: BrowserSupabase) => {
      const filter = `conversation_id=eq.${conversationId}`;
      // Messages and markers written before the channel joined (or while it
      // was disconnected) never arrive by Realtime: fetch them on each join.
      const catchUp = async () => {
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
        if (recent.data)
          setLive((current) => mergeMessages(current, recent.data.map(toChatMessage)));
        if (markers.data) setLiveReads((current) => mergeReads(current, markers.data));
        const newest = recent.data?.[0];
        if (newest && document.visibilityState === 'visible') {
          void markConversationRead(conversationId, newest.id);
        }
      };
      return subscribeAsUser(supabase, () =>
        supabase
          .channel(channelTopic(`chat:${conversationId}`))
          .on<Tables<'messages'>>(
            'postgres_changes',
            { event: 'INSERT', schema: 'public', table: 'messages', filter },
            ({ new: row }) => {
              const message = toChatMessage(row);
              setLive((current) => mergeMessages(current, [message]));
              if (message.sender_id !== viewerId && document.visibilityState === 'visible') {
                void markConversationRead(conversationId, message.id);
              }
            },
          )
          // A message is only ever updated when its sender's account is deleted
          // (D18): it stays, now as "Cuenta eliminada".
          .on<Tables<'messages'>>(
            'postgres_changes',
            { event: 'UPDATE', schema: 'public', table: 'messages', filter },
            ({ new: row }) => setLive((current) => mergeMessages(current, [toChatMessage(row)])),
          )
          .on<Tables<'message_reads'>>(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'message_reads', filter },
            ({ new: row }) => {
              if ('user_id' in row && 'last_read_at' in row) {
                setLiveReads((current) =>
                  mergeReads(current, [{ user_id: row.user_id, last_read_at: row.last_read_at }]),
                );
              }
            },
          )
          .subscribe((status) => {
            if (status === 'SUBSCRIBED') void catchUp();
          }),
      );
    };
    markShownRead();
    // The newest message this effect already marked read from a catch-up: on
    // AWS every write to message_reads signals the conversation again, so
    // marking the same message on each catch-up would loop (read, signal,
    // catch-up, read...). Only a newer message is marked.
    let markedFromCatchUp: string | null = null;
    // Merges what a catch-up read and marks the newest as read.
    const merge = (fresh: ChatMessage[], markers: ChatRead[]) => {
      setLive((current) => mergeMessages(current, fresh));
      setLiveReads((current) => mergeReads(current, markers));
      const newest = fresh[0];
      if (newest && newest.id !== markedFromCatchUp && document.visibilityState === 'visible') {
        markedFromCatchUp = newest.id;
        void markConversationRead(conversationId, newest.id);
      }
    };
    // On AWS (AWS10) a signal only says that the conversation changed: the
    // server reads it again through its data client (RLS applies).
    const catchUpFromServer = async () => {
      const recent = await recentChat(conversationId);
      if (recent) merge(recent.messages, recent.reads);
    };
    const unsubscribe = subscribeRealtime(
      chatChannel(conversationId),
      { onSignal: () => void catchUpFromServer(), onJoin: () => void catchUpFromServer() },
      () => {
        const supabase = createBrowserSupabase();
        if (!supabase) {
          return () => {
            // Without Supabase nothing was opened.
          };
        }
        return subscribeSupabase(supabase);
      },
    );
    // Messages that arrived while the tab was hidden are read on return.
    const onVisible = () => markShownRead();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      unsubscribe();
    };
  }, [conversationId, viewerId]);

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages.length]);

  function addFiles(files: FileList | null) {
    if (!files) return;
    const next = [...drafts, ...Array.from(files, (file) => ({ key: crypto.randomUUID(), file }))];
    const issue = attachmentIssue(next.map((d) => d.file));
    if (issue) return setError(chatCopy.errors[issue]);
    setError(null);
    clientMessageId.current = null;
    setDrafts(next);
  }

  async function send() {
    // The message itself goes through a server action; only the files need the browser.
    const storage = browserFileStorage();
    if (!storage && drafts.some((draft) => !draft.path)) return setError(chatCopy.errors.upload);
    clientMessageId.current ??= crypto.randomUUID();
    // Upload what is not uploaded yet; a retry reuses the files already there.
    const uploaded: Draft[] = [];
    for (const draft of drafts) {
      if (draft.path || !storage) {
        uploaded.push(draft);
        continue;
      }
      const path = chatAttachmentPath(
        conversationId,
        crypto.randomUUID(),
        draft.file.type as keyof typeof CHAT_ATTACHMENT_TYPES,
      );
      const result = await storage
        .from('chat')
        .upload(path, draft.file, { contentType: draft.file.type, upsert: false });
      if (result.error) {
        setDrafts([...uploaded, ...drafts.slice(uploaded.length)]);
        return setError(chatCopy.errors.upload);
      }
      uploaded.push({ ...draft, path });
    }
    setDrafts(uploaded);

    const result = await sendMessage({
      conversationId,
      clientMessageId: clientMessageId.current,
      body,
      attachments: uploaded.map((d) => ({ path: d.path ?? '', name: d.file.name })),
    });
    if (result.error) return setError(result.error);
    const sent = result.message;
    if (sent) setLive((current) => mergeMessages(current, [sent]));
    clientMessageId.current = null;
    setBody('');
    setDrafts([]);
  }

  return (
    <section className="flex flex-col overflow-hidden border bg-cell">
      {supervised && (
        <div role="note" className="space-y-0.5 border-b bg-bg px-4 py-3">
          <p className="text-subhead font-semibold text-text">
            {logisticsTripsCopy.chatNotice.title}
          </p>
          <p className="text-footnote text-text-dim">{logisticsTripsCopy.chatNotice.body}</p>
        </div>
      )}
      <ol
        ref={listRef}
        className="max-h-112 min-h-48 space-y-2 overflow-y-auto p-4"
        aria-live="polite"
      >
        {messages.length === 0 && (
          <li className="py-8 text-center text-subhead text-text-dim">{chatCopy.empty}</li>
        )}
        {messages.map((message) => {
          // A message without a sender (deleted account, D18) is nobody's here.
          const mine =
            message.sender_id !== null &&
            (own.has(message.sender_id) || message.sender_id === viewerId);
          // "Enviar mi ubicación" (H1): its map, one click away.
          const mapUrl = sharedLocationUrl(message.body);
          return (
            <li key={message.id} className={cn('flex', mine ? 'justify-end' : 'justify-start')}>
              <div
                className={cn(
                  'max-w-[85%] space-y-1 px-3.5 py-2 text-callout text-text',
                  // Never `surface-high`: the links are `accent-text`, not AA on it (§1.1).
                  mine ? 'rounded-br-sm bg-bg' : 'rounded-bl-sm border bg-cell',
                )}
              >
                <p className="text-caption text-text-dim">
                  {chatSenderLabel(message, viewerId, internal)} ·{' '}
                  {formatDateTime(message.created_at)}
                </p>
                {message.body && <p className="break-words whitespace-pre-wrap">{message.body}</p>}
                {mapUrl && (
                  <a
                    href={mapUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-accent-text underline-offset-4 hover:underline"
                  >
                    <MapPin aria-hidden className="size-4" />
                    {internalChatCopy.openMap}
                  </a>
                )}
                {message.attachments.map((attachment) => (
                  <a
                    key={attachment.path}
                    href={chatAttachmentHref(attachment.path, area)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block text-accent-text underline-offset-4 hover:underline"
                  >
                    {chatCopy.attachment}: {attachment.name}
                  </a>
                ))}
                {mine && (
                  <p className="text-right text-caption text-text-dim">
                    {isReadByCounterpart(message, reads, own) ? chatCopy.read : chatCopy.sent}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {!readOnly && (
        <form
          className="space-y-3 border-t p-3 sm:p-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (pending || (!body.trim() && drafts.length === 0)) return;
            setError(null);
            setPending(true);
            send()
              .catch(() => setError(chatCopy.errors.send))
              .finally(() => setPending(false));
          }}
        >
          {error && <Notice tone="error">{error}</Notice>}
          <label htmlFor="chat-body" className="sr-only">
            {chatCopy.placeholder}
          </label>
          <Textarea
            id="chat-body"
            value={body}
            onChange={(event) => {
              clientMessageId.current = null;
              setBody(event.target.value);
            }}
            rows={2}
            maxLength={MAX_MESSAGE_LENGTH}
            placeholder={chatCopy.placeholder}
            disabled={pending}
            className="min-h-11 resize-none"
          />
          {drafts.length > 0 && (
            <ul className="flex flex-wrap gap-2">
              {drafts.map((draft) => (
                <li
                  key={draft.key}
                  className="flex max-w-full items-center gap-1 rounded-full bg-surface-high py-1 pr-1 pl-3 text-footnote text-text"
                >
                  <span className="truncate">{draft.file.name}</span>
                  <button
                    type="button"
                    className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-text-dim hover:text-text"
                    aria-label={chatCopy.removeAttachment(draft.file.name)}
                    disabled={pending}
                    onClick={() => {
                      clientMessageId.current = null;
                      setDrafts(drafts.filter((d) => d.key !== draft.key));
                    }}
                  >
                    <X aria-hidden className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-3 text-subhead font-semibold text-text-dim transition-colors hover:bg-surface-high hover:text-text has-focus-visible:ring-[3px] has-focus-visible:ring-ring/40">
              <Paperclip aria-hidden className="size-4" />
              {chatCopy.attach}
              <input
                type="file"
                accept={ACCEPT}
                multiple
                className="sr-only"
                disabled={pending}
                onChange={(event) => {
                  addFiles(event.target.files);
                  event.target.value = '';
                }}
              />
            </label>
            <Button
              type="submit"
              variant="secondary"
              size="sm"
              disabled={pending}
              loading={pending}
            >
              {pending ? chatCopy.sending : chatCopy.send}
            </Button>
          </div>
          <p className="px-1 text-caption text-text-dim">{chatCopy.attachHint}</p>
        </form>
      )}
    </section>
  );
}
