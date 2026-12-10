import { createHash, randomBytes } from "node:crypto";
import { SITE_URL, person } from "../content/profile";
import { type ChatTurn, runAgent } from "./agent";
import { StoreUnavailableError, del, getJson, setIfAbsent, setJson } from "./kv";
import { checkChat, checkProtocolRequest, clientIp } from "./limits";
import { CONVERSATION_PATH, POPPY_ENABLED } from "./poppy";
import { SessionError, type VerifiedSession, verifySession } from "./poppy-session";

/**
 * Personal Agent Protocol 1.0 conversations (spec section 8), backed by the
 * same assistant and contact tool as the chat on the page.
 *
 *   POST {endpoint}                       start a conversation (8.3, 8.10)
 *   POST {endpoint}/{id}/messages         send a message (8.3)
 *   GET  {endpoint}/{id}/events           read events, with cursor and wait (8.5)
 *   POST {endpoint}/{id}/handoff          ask for a person; none is available (8.9)
 *   POST {endpoint}/{id}/handoff/cancel   withdraw that (8.9)
 *   POST {endpoint}/{id}/close            close (8.12)
 *
 * Choices this site makes within the spec:
 *   - A message is acted on before the POST returns, so `working` is only true
 *     while another request on the same conversation is being answered.
 *   - Events are returned as JSON; streaming (8.6) is optional and not offered.
 *   - No one at the Company can join, so a handoff request goes from pending
 *     back to none, with a message saying so (8.9).
 *   - The same caps as the website chat apply, keyed by agent and User ID, and a
 *     conversation closes after the same number of messages.
 */

const TTL_SECONDS = 7 * 24 * 60 * 60;
const MAX_AGENT_MESSAGES = 20;
const MAX_TEXT_CHARS = 4000;
const MAX_HISTORY_TURNS = 12;
const MAX_WAIT_SECONDS = 25;
const LOCK_SECONDS = 70;
const LOCK_WAIT_MS = 20_000;
const PAGE_SIZE = 50;
const MAX_BODY_BYTES = 100_000;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,256}$/;

type Author = { type: string };
export type Message = {
  id: string;
  role: "user" | "company";
  author: Author;
  as_of_request?: string;
  as_of_cursor?: string;
  text?: string;
  data?: Record<string, unknown>;
  context?: Record<string, unknown>;
};
export type Event =
  | { id: string; type: "message"; created_at: string; message: Message }
  | { id: string; type: "state"; created_at: string; handoff: string; responder: string; closed: boolean }
  | { id: string; type: "direct_opened" | "direct_closed"; created_at: string; conversation_id: string };

type Conversation = {
  id: string;
  clientId: string;
  userId: string;
  version: string;
  events: Event[];
  context: Record<string, unknown>;
  closed: boolean;
  handoff: "none" | "pending";
  responder: "agent";
  working: boolean;
  agentMessages: number;
  parentId?: string;
  openDirectId?: string;
};

type RequestRecord = { path: string; bodyHash: string; status: number; conversationId: string };

// ---------- Small helpers ----------

class ProtocolError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly extra: Record<string, unknown> = {},
    readonly headers: Record<string, string> = {},
  ) {
    super(code);
  }
}

const now = () => new Date().toISOString();
const newId = (prefix: string) => `${prefix}_${randomBytes(12).toString("base64url")}`;
const hash = (value: string) => createHash("sha256").update(value).digest("base64url");
const convKey = (id: string) => `poppy:conv:${id}`;
const lockKey = (id: string) => `poppy:lock:${id}`;
const requestKey = (s: VerifiedSession, requestId: string) => `poppy:req:${hash(`${s.clientId}\n${s.userId}\n${requestId}`)}`;

function respond(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

const invalid = (why: string) => new ProtocolError(400, "invalid_request", { error_description: why });

/** Loads a conversation the caller owns (8.2). Anyone else's, or none, is the same 404. */
async function loadOwned(id: string, s: VerifiedSession): Promise<Conversation> {
  if (!ID_PATTERN.test(id)) throw invalid("invalid conversation ID");
  const conv = await getJson<Conversation>(convKey(id));
  if (!conv || conv.clientId !== s.clientId || conv.userId !== s.userId) throw new ProtocolError(404, "conversation_not_found");
  return conv;
}

const save = (conv: Conversation) => setJson(convKey(conv.id), conv, TTL_SECONDS);

function stateEvent(conv: Conversation): Event {
  return { id: newId("evt"), type: "state", created_at: now(), handoff: conv.handoff, responder: conv.responder, closed: conv.closed };
}

function companyMessage(conv: Conversation, text: string, asOfRequest?: string): Event {
  const message: Message = { id: newId("msg"), role: "company", author: { type: "agent" }, text };
  if (asOfRequest) message.as_of_request = asOfRequest;
  return { id: newId("evt"), type: "message", created_at: now(), message };
}

/** Holds the conversation's lock while `work` runs, so requests are acted on one at a time (8.3). */
async function withLock<T>(id: string, work: () => Promise<T>): Promise<T> {
  const token = randomBytes(8).toString("hex");
  const deadline = Date.now() + LOCK_WAIT_MS;
  while (!(await setIfAbsent(lockKey(id), token, LOCK_SECONDS))) {
    if (Date.now() > deadline) throw new ProtocolError(429, "rate_limited", {}, { "Retry-After": "5" });
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  try {
    return await work();
  } finally {
    await del(lockKey(id));
  }
}

// ---------- Validating what the agent sends ----------

type Body = Record<string, unknown>;

function validateMessage(raw: unknown, requestId: string): Message {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw invalid("message must be an object");
  const m = raw as Body;
  const author = m.author as Body | undefined;
  if (!author || typeof author !== "object" || typeof author.type !== "string") throw invalid("message needs author.type");
  const message: Message = { id: requestId, role: "user", author: { type: author.type } };
  if (m.text !== undefined) {
    if (typeof m.text !== "string" || m.text.length > MAX_TEXT_CHARS) throw invalid(`text must be a string under ${MAX_TEXT_CHARS} characters`);
    message.text = m.text;
  }
  for (const field of ["data", "context"] as const) {
    if (m[field] === undefined) continue;
    if (!m[field] || typeof m[field] !== "object" || Array.isArray(m[field])) throw invalid(`${field} must be an object`);
    message[field] = m[field] as Record<string, unknown>;
  }
  if (JSON.stringify(message.data ?? {}).length > MAX_TEXT_CHARS) throw invalid("data is too large");
  if (typeof m.as_of_cursor === "string" && ID_PATTERN.test(m.as_of_cursor)) message.as_of_cursor = m.as_of_cursor;
  // Extensions are recorded only as present: this site supports none (3.3), so their content is ignored.
  const hasExtensions = m.extensions && typeof m.extensions === "object";
  if (message.text === undefined && !message.data && !message.context && !hasExtensions) {
    throw invalid("a message needs text, data, context or extensions");
  }
  return message;
}

// ---------- Talking to the assistant ----------

/** Turns the conversation into plain-text turns for the assistant, as the website chat does. */
function historyFor(conv: Conversation): ChatTurn[] {
  const turns: ChatTurn[] = [];
  for (const event of conv.events) {
    if (event.type !== "message") continue;
    const m = event.message;
    const parts = [m.text, m.data ? `Structured details: ${JSON.stringify(m.data)}` : undefined].filter(Boolean) as string[];
    if (!parts.length) continue;
    const role = m.role === "user" ? "user" : "assistant";
    const previous = turns[turns.length - 1];
    if (previous && previous.role === role) previous.content += "\n" + parts.join("\n");
    else turns.push({ role, content: parts.join("\n") });
  }
  const recent = turns.slice(-(MAX_HISTORY_TURNS + 1));
  while (recent.length && recent[0].role !== "user") recent.shift();
  const last = recent[recent.length - 1];
  if (last && Object.keys(conv.context).length) {
    last.content = `(Context the agent shared about its user: ${JSON.stringify(conv.context)})\n${last.content}`;
  }
  return recent;
}

async function answer(conv: Conversation, s: VerifiedSession, requestId: string): Promise<void> {
  const history = historyFor(conv);
  if (!history.length || history[history.length - 1].role !== "user") return;
  let reply = "";
  try {
    await runAgent(history, `pa:${hash(s.clientId)}:${hash(s.userId)}`, { onText: (delta) => (reply += delta) }, { via: s.clientId });
  } catch (err) {
    console.error("poppy conversation reply failed:", (err as Error)?.message);
    reply = "Sorry, something went wrong on my side. Please try again.";
  }
  conv.events.push(companyMessage(conv, reply.trim() || "Sorry, I don't have an answer to that.", requestId));
}

// ---------- Reading events (8.5) ----------

function readFrom(conv: Conversation, cursor: string | null) {
  let start = 0;
  if (cursor) {
    const index = conv.events.findIndex((event) => event.id === cursor);
    if (index === -1) throw new ProtocolError(400, "invalid_cursor");
    start = index + 1;
  }
  const events = conv.events.slice(start, start + PAGE_SIZE);
  return {
    conversation_id: conv.id,
    events,
    cursor: events.length ? events[events.length - 1].id : cursor ?? null,
    has_more: start + events.length < conv.events.length,
    working: conv.working,
    handoff: conv.handoff,
    responder: conv.responder,
    closed: conv.closed,
  };
}

function parseWait(url: URL): number {
  const raw = url.searchParams.get("wait");
  if (raw === null) return 0;
  if (!/^\d+$/.test(raw)) throw invalid("wait must be a whole number of seconds");
  return Math.min(Number(raw), MAX_WAIT_SECONDS);
}

/** Reads events, holding the request while the conversation is working and nothing new has arrived. */
async function read(id: string, s: VerifiedSession, url: URL, cursorOverride?: string | null) {
  const cursor = cursorOverride !== undefined ? cursorOverride : url.searchParams.get("cursor");
  const deadline = Date.now() + parseWait(url) * 1000;
  for (;;) {
    const conv = await loadOwned(id, s);
    const page = readFrom(conv, cursor);
    if (page.events.length || !conv.working || Date.now() >= deadline) return page;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

// ---------- Requests ----------

/** Returns the earlier response for a retried request, or null for a new one (8.3). */
async function replay(s: VerifiedSession, requestId: string, path: string, bodyHash: string): Promise<RequestRecord | null> {
  const record = await getJson<RequestRecord>(requestKey(s, requestId));
  if (!record) return null;
  if (record.path !== path || record.bodyHash !== bodyHash) throw new ProtocolError(409, "request_id_conflict");
  return record;
}

const remember = (s: VerifiedSession, requestId: string, record: RequestRecord) => setJson(requestKey(s, requestId), record, TTL_SECONDS);

async function checkVisitorLimits(s: VerifiedSession) {
  const blocked = await checkChat(`pa:${hash(s.clientId)}:${hash(s.userId)}`);
  if (blocked) throw new ProtocolError(blocked.status, blocked.status === 429 ? "rate_limited" : "temporarily_unavailable", { error_description: blocked.message }, blocked.status === 429 ? { "Retry-After": "60" } : {});
}

async function start(s: VerifiedSession, body: Body, requestId: string, bodyHash: string): Promise<RequestRecord> {
  const earlier = await replay(s, requestId, CONVERSATION_PATH, bodyHash);
  if (earlier) return earlier;

  if (body.user_requested_event_id !== undefined) {
    // This site never sends user_requested events (8.10), so no ID can name one.
    if (typeof body.parent_conversation_id === "string") await loadOwned(body.parent_conversation_id, s);
    throw invalid("user_requested_event_id doesn't name a user_requested event in that conversation");
  }
  const message = validateMessage(body.message, requestId);

  let parent: Conversation | undefined;
  if (body.parent_conversation_id !== undefined) {
    if (typeof body.parent_conversation_id !== "string") throw invalid("parent_conversation_id must be a string");
    parent = await loadOwned(body.parent_conversation_id, s);
    if (parent.closed) throw new ProtocolError(409, "conversation_closed");
    if (parent.parentId) throw invalid("a Direct Conversation can't be a parent");
    if (parent.openDirectId) throw new ProtocolError(409, "direct_conversation_open", { conversation_id: parent.openDirectId });
  }
  if (message.text !== undefined || message.data) await checkVisitorLimits(s);

  const conv: Conversation = {
    id: newId("cnv"),
    clientId: s.clientId,
    userId: s.userId,
    version: s.version,
    events: [],
    context: {},
    closed: false,
    handoff: "none",
    responder: "agent",
    working: true,
    agentMessages: 0,
    parentId: parent?.id,
  };
  await withLock(conv.id, async () => {
    record(conv, message);
    await save(conv);
    const result: RequestRecord = { path: CONVERSATION_PATH, bodyHash, status: 201, conversationId: conv.id };
    await remember(s, requestId, result);
    if (parent) {
      await withLock(parent.id, async () => {
        const fresh = await loadOwned(parent!.id, s);
        fresh.openDirectId = conv.id;
        fresh.events.push({ id: newId("evt"), type: "direct_opened", created_at: now(), conversation_id: conv.id });
        await save(fresh);
      });
    }
    await answer(conv, s, requestId);
    conv.working = false;
    await save(conv);
  });
  return { path: CONVERSATION_PATH, bodyHash, status: 201, conversationId: conv.id };
}

/** Records an agent message and its context (8.4). */
function record(conv: Conversation, message: Message) {
  conv.events.push({ id: newId("evt"), type: "message", created_at: now(), message });
  if (message.context) {
    for (const [key, value] of Object.entries(message.context)) {
      if (value === null) delete conv.context[key];
      else conv.context[key] = value;
    }
  }
  if (message.text !== undefined || message.data) conv.agentMessages += 1;
}

type Action = "messages" | "handoff" | "handoff/cancel" | "close";

async function act(s: VerifiedSession, id: string, action: Action, body: Body, requestId: string, bodyHash: string): Promise<RequestRecord> {
  const path = `${CONVERSATION_PATH}/${id}/${action}`;
  const earlier = await replay(s, requestId, path, bodyHash);
  if (earlier) return earlier;

  const first = await loadOwned(id, s);
  const message = action === "messages" ? validateMessage(body.message, requestId) : undefined;
  if (first.closed && action !== "close") throw new ProtocolError(409, "conversation_closed");
  if (first.openDirectId && action !== "close") throw new ProtocolError(409, "direct_conversation_open", { conversation_id: first.openDirectId });
  if (message && (message.text !== undefined || message.data) && first.agentMessages < MAX_AGENT_MESSAGES) await checkVisitorLimits(s);

  const result: RequestRecord = { path, bodyHash, status: 202, conversationId: id };
  let closedParentOf: string | undefined;
  await withLock(id, async () => {
    const conv = await loadOwned(id, s);
    if (conv.closed && action !== "close") throw new ProtocolError(409, "conversation_closed");
    await remember(s, requestId, result);

    if (action === "messages") {
      record(conv, message!);
      if (conv.agentMessages > MAX_AGENT_MESSAGES) {
        conv.events.push(companyMessage(conv, "This conversation has reached its message limit, so I've closed it.", requestId));
        closeConversation(conv);
      } else {
        conv.working = true;
        await save(conv);
        await answer(conv, s, requestId);
        conv.working = false;
      }
    } else if (action === "handoff") {
      if (conv.handoff === "none") {
        conv.handoff = "pending";
        conv.events.push(stateEvent(conv));
        conv.handoff = "none";
        conv.events.push(stateEvent(conv));
        conv.events.push(
          companyMessage(conv, `There's no one available to join this conversation live. I can pass a message on to ${person.firstName} instead, if you'd like.`, requestId),
        );
      }
    } else if (action === "close" && !conv.closed) {
      closeConversation(conv);
      // Closing a parent also closes its open Direct Conversation (8.10).
      if (conv.openDirectId) {
        await closeChild(conv.openDirectId, s);
        conv.events.push({ id: newId("evt"), type: "direct_closed", created_at: now(), conversation_id: conv.openDirectId });
        delete conv.openDirectId;
      }
      if (conv.parentId) closedParentOf = conv.parentId;
    }
    // handoff/cancel: handoff is never left pending here, so a cancel changes nothing (8.9).
    await save(conv);
  });
  // Told after this conversation's lock is released, so two closes can't wait on each other.
  if (closedParentOf) await closeDirect(closedParentOf, id, s);
  return result;
}

function closeConversation(conv: Conversation) {
  conv.closed = true;
  conv.working = false;
  conv.handoff = "none";
  conv.events.push(stateEvent(conv));
}

/** A Direct Conversation closed: tell its parent, which takes messages again (8.10). */
async function closeDirect(parentId: string, childId: string, s: VerifiedSession) {
  await withLock(parentId, async () => {
    const parent = await getJson<Conversation>(convKey(parentId));
    if (!parent || parent.clientId !== s.clientId || parent.userId !== s.userId || parent.openDirectId !== childId) return;
    delete parent.openDirectId;
    parent.events.push({ id: newId("evt"), type: "direct_closed", created_at: now(), conversation_id: childId });
    await save(parent);
  });
}

/** Closes a Direct Conversation whose parent is closing. The caller holds the parent's lock and updates it. */
async function closeChild(childId: string, s: VerifiedSession) {
  await withLock(childId, async () => {
    const child = await getJson<Conversation>(convKey(childId));
    if (!child || child.clientId !== s.clientId || child.userId !== s.userId || child.closed) return;
    closeConversation(child);
    await save(child);
  });
}

// ---------- The HTTP entry point ----------

/**
 * Handles one conversation request. `id` and `action` come from the route;
 * `action` is undefined for starting a conversation, "events" for a read.
 */
export async function handleConversation(request: Request, id?: string, action?: Action | "events"): Promise<Response> {
  if (!POPPY_ENABLED) return new Response("Not found", { status: 404 });
  try {
    const blocked = await checkProtocolRequest(clientIp(request.headers));
    if (blocked) throw new ProtocolError(blocked.status, blocked.status === 429 ? "rate_limited" : "temporarily_unavailable", {}, blocked.status === 429 ? { "Retry-After": "60" } : {});

    const url = new URL(request.url);
    // htu is checked against the public URL, built from the site's configured origin (guides).
    const session = await verifySession(request, `${SITE_URL}${url.pathname}`);

    if (action === "events") return respond(200, await read(id!, session, url));

    if ((request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase() !== "application/json") {
      throw invalid("send JSON");
    }
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) throw new ProtocolError(413, "invalid_request", { error_description: "request too large" });
    let body: Body;
    try {
      body = JSON.parse(raw);
    } catch {
      throw invalid("body is not JSON");
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) throw invalid("body must be an object");
    const requestId = body.id;
    if (typeof requestId !== "string" || !ID_PATTERN.test(requestId)) throw invalid("missing or invalid request id");
    parseWait(url);

    // Request IDs are unique for the User across all requests; a retry has the same path and body (8.3).
    const bodyHash = hash(raw);
    const result = action ? await act(session, id!, action, body, requestId, bodyHash) : await start(session, body, requestId, bodyHash);

    if (url.searchParams.has("wait")) return respond(result.status, await read(result.conversationId, session, url));
    return respond(result.status, { conversation_id: result.conversationId });
  } catch (err) {
    if (err instanceof SessionError) return respond(400, { error: err.code });
    if (err instanceof ProtocolError) return respond(err.status, { error: err.code, ...err.extra }, err.headers);
    if (err instanceof StoreUnavailableError) return respond(503, { error: "temporarily_unavailable" }, { "Retry-After": "30" });
    console.error("poppy conversation failed:", (err as Error)?.message);
    return respond(500, { error: "server_error" });
  }
}
