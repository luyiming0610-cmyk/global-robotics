
"use client";

import { T as FinalUiText } from "@/components/i18n/LanguageProvider";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";

import Link from "next/link";
import { T, Label, t, useLanguage, type TranslationKey } from "@/components/i18n/LanguageProvider";

type ChatMessage = {
  id: number;
  role: "user" | "assistant";
  content: string;
  localOnly?: boolean;
};

type ChatStatus =
  | "checking"
  | "ready"
  | "unavailable";

const initialMessage: ChatMessage = {
  id: 1,
  role: "assistant",
  content:
    "What equipment or application are you working on?",
  localOnly: true,
};

const suggestions = [
  "I need to move 20 kg parts. What should I consider?",
  "What information is needed for a robot quotation?",
  "Do you have any published robot grippers?",
];

function ChatBubble({
  message,
}: {
  message: ChatMessage;
}) {
  const isVisitor =
    message.role === "user";

  return (
    <div
      className={`flex ${
        isVisitor
          ? "justify-end"
          : "justify-start"
      }`}
    >
      <div
        className={`max-w-[90%] whitespace-pre-wrap break-words rounded-2xl px-4 py-3 text-sm leading-6 ${
          isVisitor
            ? "rounded-br-sm bg-blue-600"
            : "rounded-bl-sm border border-slate-200 bg-white text-[#102A43]"
        }`}
        style={
          isVisitor
            ? { color: "#ffffff" }
            : undefined
        }
      >
        {message.localOnly ? <Label value={message.content} /> : message.content}
      </div>
    </div>
  );
}

export default function FloatingAssistant() {
  const { locale } = useLanguage();
  const [isOpen, setIsOpen] =
    useState(true);

  const [status, setStatus] =
    useState<ChatStatus>("checking");

  const [statusNote, setStatusNote] =
    useState("");

  const [messages, setMessages] =
    useState<ChatMessage[]>([
      initialMessage,
    ]);

  const [draft, setDraft] =
    useState("");

  const [sending, setSending] =
    useState(false);

  const [error, setError] =
    useState("");

  const scrollRef =
    useRef<HTMLDivElement>(null);

  const inputRef =
    useRef<HTMLTextAreaElement>(null);

  const nextIdRef = useRef(2);

  /*
   * Check whether the server AI
   * service is actually configured.
   */
  useEffect(() => {
    if (!isOpen) return;
    const controller =
      new AbortController();

    async function checkAvailability() {
      try {
        const response = await fetch(
          "/api/assistant/chat",
          {
            method: "GET",
            cache: "no-store",
            signal: controller.signal,
          }
        );

        const data: unknown =
          await response.json();

        if (
          !data ||
          typeof data !== "object"
        ) {
          throw new Error(
            "Invalid status response"
          );
        }

        const result =
          data as Record<
            string,
            unknown
          >;

        if (
          response.ok &&
          result.available === true
        ) {
          setStatus("ready");
          setStatusNote("");
        } else {
          setStatus("unavailable");

          setStatusNote(
            "Chat is currently unavailable."
          );
        }
      } catch {
        if (
          controller.signal.aborted
        ) {
          return;
        }

        setStatus("unavailable");

        setStatusNote(
          "AI chat is unavailable right now. Please use Request a Quote."
        );
      }
    }

    void checkAvailability();

    return () => {
      controller.abort();
    };
  }, [isOpen]);

  /*
   * Scroll to the latest message.
   */
  useEffect(() => {
    if (
      isOpen &&
      scrollRef.current
    ) {
      scrollRef.current.scrollTop =
        scrollRef.current.scrollHeight;
    }
  }, [
    messages,
    sending,
    isOpen,
  ]);

  /*
   * Focus the input when
   * opening a ready chat.
   */
  useEffect(() => {
    if (
      isOpen &&
      status === "ready"
    ) {
      inputRef.current?.focus();
    }
  }, [
    isOpen,
    status,
  ]);

  function newChat() {
    nextIdRef.current = 2;

    setMessages([
      initialMessage,
    ]);

    setDraft("");
    setError("");
  }

  async function sendMessage(
    value = draft
  ) {
    const text = value.trim();

    if (
      !text ||
      sending ||
      status !== "ready" ||
      text.length > 800
    ) {
      return;
    }

    const outgoing: ChatMessage = {
      id: nextIdRef.current++,
      role: "user",
      content: text,
    };

    const updated = [
      ...messages,
      outgoing,
    ];

    setMessages(updated);
    setDraft("");
    setSending(true);
    setError("");

    try {
      const payload = updated
        .filter(
          (message) =>
            !message.localOnly
        )
        .slice(-10)
        .map(
          ({
            role,
            content,
          }) => ({
            role,
            content,
          })
        );

      const response = await fetch(
        "/api/assistant/chat",
        {
          method: "POST",

          headers: {
            "Content-Type":
              "application/json",
          },

          body: JSON.stringify({
            messages: payload,
          }),
        }
      );

      const result: unknown =
        await response.json();

      const record =
        result &&
        typeof result === "object"
          ? (
              result as Record<
                string,
                unknown
              >
            )
          : {};

      if (
        !response.ok ||
        typeof record.reply !==
          "string"
      ) {
        throw new Error(
          typeof record.error ===
            "string"
            ? record.error
            : "Could not retrieve an AI response."
        );
      }

      setMessages(
        (current) => [
          ...current,
          {
            id:
              nextIdRef.current++,

            role: "assistant",

            content:
              record.reply as string,
          },
        ]
      );
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Something went wrong. Please try again."
      );
    } finally {
      setSending(false);
    }
  }

  function onSubmit(
    event: FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();
    void sendMessage();
  }

  function onKeyDown(
    event: KeyboardEvent<HTMLTextAreaElement>
  ) {
    if (
      event.key === "Enter" &&
      !event.shiftKey
    ) {
      event.preventDefault();
      void sendMessage();
    }
  }

  return (
    <div className="fixed bottom-24 right-4 z-[90] sm:bottom-6 sm:right-6">

      {/* Chat Window */}
      {isOpen && (
        <section
          role="dialog"
          aria-label={t("Global Robotics AI Assistant", locale)}
          className="absolute bottom-17 right-0 flex h-[min(72vh,610px)] w-[min(420px,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-slate-50 shadow-2xl"
        >

          {/* Header */}
          <header className="flex items-center justify-between gap-3 bg-[#102A43] px-5 py-4">

            <div className="flex min-w-0 items-center gap-3">

              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  className="size-6"
                  aria-hidden="true"
                >
                  <rect
                    x="4"
                    y="6"
                    width="16"
                    height="13"
                    rx="3"
                  />

                  <path d="M12 3v3M8 11h.01M16 11h.01M8 15h8" />
                </svg>
              </span>

              <div className="min-w-0">
                <h2
                  className="truncate text-base font-bold"
                  style={{
                    color: "#ffffff",
                  }}
                >
                  Global Robotics AI
                </h2>

                <p className="text-xs text-blue-200">
                  {status === "checking"
                    ? t("Checking availability...", locale)
                    : status === "ready"
                      ? t("AI product consultation", locale)
                      : t("Currently unavailable", locale)}
                </p>
              </div>
            </div>

            <div className="flex shrink-0 gap-1">

              <button
                type="button"
                aria-label={t("Start a new chat", locale)}
                title={t("New chat", locale)}
                onClick={newChat}
                className="rounded-lg px-2 py-2 text-xs font-bold text-blue-100 transition hover:bg-white/10"
              >
                New
              </button>

              <button
                type="button"
                aria-label={t("Close AI assistant", locale)}
                title={t("Close", locale)}
                onClick={() =>
                  setIsOpen(false)
                }
                className="rounded-lg px-2 py-1 text-xl text-white transition hover:bg-white/10"
              >
                ×
              </button>

            </div>
          </header>

          {/* Messages */}
          <div
            ref={scrollRef}
            role="log"
            aria-live="polite"
            aria-relevant="additions"
            className="flex-1 space-y-4 overflow-y-auto px-4 py-5"
          >
            {messages.map(
              (message) => (
                <ChatBubble
                  key={message.id}
                  message={message}
                />
              )
            )}

            {/* Suggested Questions */}
            {messages.length === 1 &&
              status === "ready" && (
                <div className="space-y-2 pt-1">

                  <p className="text-xs font-medium text-slate-500">
                    Example questions
                  </p>

                  {suggestions.map(
                    (question) => (
                      <button
                        key={question}
                        type="button"
                        onClick={() =>
                          void sendMessage(
                            question
                          )
                        }
                        className="block w-full rounded-xl border border-blue-200 bg-blue-50 p-3 text-left text-xs leading-5 text-blue-900 transition hover:bg-blue-100"
                      >
                        {t(question as TranslationKey, locale)}
                      </button>
                    )
                  )}
                </div>
              )}

            {/* Unavailable Notice */}
            {status === "unavailable" && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs leading-6 text-amber-900">
                <Label value={statusNote} />
              </div>
            )}

            {/* Loading State */}
            {sending && (
              <p
                className="text-sm text-slate-500"
                role="status"
              >
                <FinalUiText k={"Assistant is thinking..."} />
              </p>
            )}

            {/* Error Notice */}
            {error && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800"
              >
                <Label value={error} />
              </div>
            )}

          </div>

          {/* Input and RFQ */}
          <div className="shrink-0 border-t border-slate-200 bg-white p-4">

            <form
              onSubmit={onSubmit}
              className="flex items-end gap-2"
            >

              <label
                htmlFor="gr-ai-chat-input"
                className="sr-only"
              >
                Your message
              </label>

              <textarea
                ref={inputRef}
                id="gr-ai-chat-input"
                value={draft}
                onChange={(event) =>
                  setDraft(
                    event.target.value
                  )
                }
                onKeyDown={onKeyDown}
                maxLength={800}
                rows={2}
                disabled={
                  sending ||
                  status !== "ready"
                }
                placeholder={
                  status === "ready"
                    ? t("Ask about automation requirements...", locale)
                    : t("AI chat not available", locale)
                }
                className="max-h-32 min-h-12 min-w-0 flex-1 resize-y rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-[#102A43] outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 disabled:cursor-not-allowed disabled:bg-slate-100"
              />

              <button
                type="submit"
                aria-label={t("Send message", locale)}
                disabled={
                  !draft.trim() ||
                  sending ||
                  status !== "ready"
                }
                className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="size-5"
                  aria-hidden="true"
                >
                  <path d="m4 12 16-8-4 16-4-7-8-1ZM12 13l8-9" />
                </svg>
              </button>

            </form>

            <div className="mt-3 flex items-center justify-between gap-2">

              <p className="text-[11px] text-slate-500">
                <T k="AI answers require human verification." />
              </p>

              <Link
                href="/rfq"
                onClick={() =>
                  setIsOpen(false)
                }
                className="shrink-0 text-xs font-bold text-blue-700 hover:underline"
              >
                Request a Quote →
              </Link>

            </div>
          </div>
        </section>
      )}

      {/* Floating Chat Button */}
      <button
        type="button"
        aria-label={
          isOpen
            ? t("Close AI chat", locale)
            : t("Open AI chat", locale)
        }
        aria-expanded={isOpen}
        onClick={() =>
          setIsOpen(
            (current) => !current
          )
        }
        className="flex items-center gap-2 rounded-full border border-blue-300/40 bg-[#102a43] px-4 py-3 text-sm font-semibold text-white shadow-xl transition hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-blue-600"
        style={{
          color: "#ffffff",
        }}
      >
        {isOpen
          ? <FinalUiText k={"Close Chat"} />
          : <FinalUiText k={"AI Assistant"} />}

        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="size-5"
          aria-hidden="true"
        >
          <path d="M20 11.5a8.5 8.5 0 0 1-8.5 8.5 9 9 0 0 1-4-.9L3 21l1.9-4.5A9 9 0 0 1 4 12.5 8.5 8.5 0 0 1 12.5 4a8.5 8.5 0 0 1 7.5 7.5Z" />

          <path d="M8.5 12h8" />
        </svg>
      </button>
    </div>
  );
}
