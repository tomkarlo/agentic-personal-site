import type { ChatTurn } from "./agent";

export const MAX_MESSAGE_CHARS = 600;
/** Prior turns carried with each request. Enough for a contact exchange, small enough to bound cost. */
export const MAX_HISTORY_TURNS = 12;
/** Messages a visitor may send in one conversation. The browser enforces it too; see chat.tsx. */
export const MAX_USER_MESSAGES = 20;
const MAX_ASSISTANT_CHARS = 2000;

export type ParsedChat = { ok: true; turns: ChatTurn[] } | { ok: false; error: string };

/**
 * Validates the browser's request body and reduces it to plain-text turns.
 * The browser can supply only text: nothing it sends can reach the system
 * prompt or masquerade as a tool call or tool result.
 */
export function parseChatBody(body: unknown): ParsedChat {
  const raw = (body as { messages?: unknown } | null)?.messages;
  if (!Array.isArray(raw) || raw.length === 0) return { ok: false, error: "No message." };

  // Counted over everything the browser sent, before the history is trimmed below.
  const userMessages = raw.filter((item) => (item as { role?: unknown } | null)?.role === "user").length;
  if (userMessages > MAX_USER_MESSAGES) {
    return { ok: false, error: "You've reached the message limit." };
  }

  const turns: ChatTurn[] = [];
  for (const item of raw.slice(-(MAX_HISTORY_TURNS + 1))) {
    const role = (item as { role?: unknown } | null)?.role;
    const content = (item as { content?: unknown } | null)?.content;
    if ((role !== "user" && role !== "assistant") || typeof content !== "string") continue;
    const text = content.trim();
    if (!text) continue;
    if (role === "user" && text.length > MAX_MESSAGE_CHARS) {
      return { ok: false, error: `Keep messages under ${MAX_MESSAGE_CHARS} characters.` };
    }
    const clipped = role === "assistant" ? text.slice(0, MAX_ASSISTANT_CHARS) : text;
    const previous = turns[turns.length - 1];
    // The API needs alternating roles; merge any run of the same role.
    if (previous && previous.role === role) previous.content += "\n" + clipped;
    else turns.push({ role, content: clipped });
  }

  while (turns.length && turns[0].role !== "user") turns.shift();
  if (!turns.length || turns[turns.length - 1].role !== "user") return { ok: false, error: "No message." };
  return { ok: true, turns };
}
