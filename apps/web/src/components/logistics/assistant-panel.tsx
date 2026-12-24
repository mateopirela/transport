"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { logisticsAssistantCopy as copy } from "@transport/shared";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

type ChatRole = "user" | "assistant";

type ChatMessage = {
  id: number;
  role: ChatRole;
  content: string;
};

type PanelStatus = "idle" | "loading" | "error" | "not_configured" | "rate_limited";

const MAX_INPUT_LENGTH = 1000;

export function AssistantPanel() {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [status, setStatus] = useState<PanelStatus>("idle");
  const nextId = useRef(1);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, status]);

  const send = useCallback(
    async (rawText: string) => {
      const text = rawText.trim().slice(0, MAX_INPUT_LENGTH);
      if (!text || status === "loading") return;

      const userMessage: ChatMessage = {
        id: nextId.current++,
        role: "user",
        content: text,
      };
      const history = [...messages, userMessage];
      setMessages(history);
      setInput("");
      setStatus("loading");

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const res = await fetch("/api/asistente", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          signal: controller.signal,
          body: JSON.stringify({
            messages: history.map((m) => ({ role: m.role, content: m.content })),
          }),
        });

        if (res.status === 503) {
          setStatus("not_configured");
          return;
        }
        if (res.status === 429) {
          setStatus("rate_limited");
          return;
        }
        if (!res.ok) {
          setStatus("error");
          return;
        }

        const data = (await res.json()) as { answer?: unknown };
        if (typeof data.answer !== "string" || data.answer.length === 0) {
          setStatus("error");
          return;
        }

        const answer = data.answer;
        setMessages((prev) => [
          ...prev,
          { id: nextId.current++, role: "assistant", content: answer },
        ]);
        setStatus("idle");
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setStatus("error");
      }
    },
    [messages, status],
  );

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void send(input);
  }

  const isLoading = status === "loading";
  const statusMessage =
    status === "error"
      ? copy.error
      : status === "not_configured"
        ? copy.notConfigured
        : status === "rate_limited"
          ? copy.limitReached
          : null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={copy.title}
        data-testid="assistant-open"
        className="fixed bottom-4 right-4 z-40 rounded-full bg-primary px-4 py-3 text-sm font-medium text-primary-foreground shadow-lg hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {copy.title}
      </button>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="flex w-full flex-col gap-3 sm:max-w-md">
          <SheetHeader>
            <SheetTitle>{copy.title}</SheetTitle>
            <SheetDescription>{copy.disclaimer}</SheetDescription>
          </SheetHeader>

          <div
            ref={scrollRef}
            className="flex-1 space-y-3 overflow-y-auto pr-1"
            aria-live="polite"
            data-testid="assistant-messages"
          >
            {messages.length === 0 ? (
              <div className="space-y-2" data-testid="assistant-suggestions">
                {copy.suggestedQuestions.map((question) => (
                  <button
                    key={question}
                    type="button"
                    onClick={() => void send(question)}
                    disabled={isLoading}
                    className="block w-full rounded-md border px-3 py-2 text-left text-sm hover:bg-muted disabled:opacity-50"
                  >
                    {question}
                  </button>
                ))}
              </div>
            ) : (
              messages.map((message) => (
                <div
                  key={message.id}
                  className={
                    message.role === "user"
                      ? "ml-8 rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground"
                      : "mr-8 whitespace-pre-wrap rounded-md bg-muted px-3 py-2 text-sm"
                  }
                >
                  {message.content}
                </div>
              ))
            )}

            {isLoading ? (
              <p className="text-sm text-muted-foreground" role="status">
                {copy.loading}
              </p>
            ) : null}

            {statusMessage ? (
              <p className="text-sm text-destructive" role="alert">
                {statusMessage}
              </p>
            ) : null}
          </div>

          <form onSubmit={onSubmit} className="flex gap-2">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={copy.placeholder}
              maxLength={MAX_INPUT_LENGTH}
              disabled={isLoading}
              aria-label={copy.placeholder}
              className="flex-1 rounded-md border bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={isLoading || input.trim().length === 0}
              className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
            >
              {copy.send}
            </button>
          </form>
        </SheetContent>
      </Sheet>
    </>
  );
}