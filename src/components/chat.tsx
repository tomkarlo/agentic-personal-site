"use client";

import { useEffect, useRef, useState } from "react";

type Turn = { role: "user" | "assistant"; content: string };

const MAX_CHARS = 600;
/** Keep in step with MAX_USER_MESSAGES in src/lib/chat-input.ts, which enforces it on the server. */
const MAX_USER_MESSAGES = 20;
const URL_PATTERN = /(https?:\/\/[^\s)]+[^\s).,;:!?])/g;

/** Renders assistant text, linking only URLs whose host is on the allow-list. */
function Linked({ text, allowedHosts }: { text: string; allowedHosts: string[] }) {
  const parts = text.split(URL_PATTERN);
  return (
    <>
      {parts.map((part, i) => {
        if (i % 2 === 1) {
          try {
            if (allowedHosts.includes(new URL(part).hostname)) {
              return (
                <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                  {part.replace(/^https?:\/\//, "").replace(/\/$/, "")}
                </a>
              );
            }
          } catch {
            // Not a URL after all; fall through to plain text.
          }
        }
        return <span key={i}>{part}</span>;
      })}
    </>
  );
}

export function Chat({ suggestions, allowedHosts, name }: { suggestions: string[]; allowedHosts: string[]; name: string }) {
  const greeting = `I'm ${name}'s AI agent - how can I help you today?`;
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [turns]);

  const atLimit = turns.filter((turn) => turn.role === "user").length >= MAX_USER_MESSAGES;

  async function send(text: string) {
    const message = text.trim();
    if (!message || busy || atLimit) return;
    setError(null);
    setInput("");
    setBusy(true);

    const history: Turn[] = [...turns, { role: "user", content: message }];
    setTurns([...history, { role: "assistant", content: "" }]);

    const appendToReply = (delta: string) =>
      setTurns((current) => {
        const last = current[current.length - 1];
        return [...current.slice(0, -1), { ...last, content: last.content + delta }];
      });
    // Removes the empty placeholder if the request failed before any text arrived.
    const fail = (messageText: string) => {
      setError(messageText);
      setTurns((current) => (current[current.length - 1]?.content ? current : current.slice(0, -1)));
    };

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: history }),
      });
      if (!res.ok || !res.body) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        fail(data?.error || "That didn't go through. Please try again.");
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line) continue;
          const event = JSON.parse(line) as { type: string; text?: string; message?: string };
          if (event.type === "delta" && event.text) appendToReply(event.text);
          if (event.type === "error") fail(event.message || "That didn't go through. Please try again.");
        }
      }
    } catch {
      fail("That didn't go through. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-panel shadow-sm">
      <div className="flex items-center justify-between bg-accent px-4 py-3 text-accent-fg">
        <p className="text-sm font-semibold">Ask about {name}</p>
        <p className="text-xs opacity-80">AI assistant, not {name}</p>
      </div>

      <div ref={logRef} aria-live="polite" className="max-h-96 min-h-28 space-y-3 overflow-y-auto px-4 py-4">
        {/* Shown only in the UI. It is not part of `turns`, so it is never sent to the server. */}
        <div className="flex justify-start">
          <p className="max-w-[85%] rounded-2xl bg-bubble px-3.5 py-2 text-sm leading-relaxed">{greeting}</p>
        </div>
        {turns.map((turn, i) => (
          <div key={i} className={turn.role === "user" ? "flex justify-end" : "flex justify-start"}>
            <p
              className={
                "max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-sm leading-relaxed " +
                (turn.role === "user" ? "bg-accent text-accent-fg" : "bg-bubble")
              }
            >
              {turn.role === "assistant" ? (
                turn.content ? (
                  <Linked text={turn.content} allowedHosts={allowedHosts} />
                ) : (
                  <span className="text-muted">Thinking…</span>
                )
              ) : (
                turn.content
              )}
            </p>
          </div>
        ))}
      </div>

      {turns.length === 0 && (
        <div className="flex flex-wrap gap-2 px-4 pb-3">
          {suggestions.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              onClick={() => send(suggestion)}
              className="rounded-full border border-line px-3 py-1.5 text-xs transition-colors hover:border-accent hover:text-accent"
            >
              {suggestion}
            </button>
          ))}
        </div>
      )}

      {error && (
        <p role="alert" className="px-4 pb-2 text-xs text-danger">
          {error}
        </p>
      )}

      {atLimit && !busy ? (
        <p className="border-t border-line p-3 text-sm text-muted">You&apos;ve reached the message limit.</p>
      ) : (
        <form
          className="flex gap-2 border-t border-line p-3"
          onSubmit={(event) => {
            event.preventDefault();
            send(input);
          }}
        >
          <label htmlFor="chat-input" className="sr-only">
            Message
          </label>
          <input
            id="chat-input"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            maxLength={MAX_CHARS}
            placeholder="Type a question"
            autoComplete="off"
            className="min-w-0 flex-1 rounded-lg border border-line bg-background px-3 py-2 text-sm outline-none focus:border-accent"
          />
          <button
            type="submit"
            disabled={busy || !input.trim()}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-accent-fg disabled:opacity-40"
          >
            Send
          </button>
        </form>
      )}

      <p className="px-4 pb-3 text-xs text-muted">
        Answers are AI-generated and can be wrong.{" "}
        <a href="/privacy" className="underline underline-offset-2">
          Privacy
        </a>
      </p>
    </div>
  );
}
