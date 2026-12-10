import { randomBytes } from "node:crypto";
import { type CryptoKey, type JWK, SignJWT, calculateJwkThumbprint, exportJWK, generateKeyPair } from "jose";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// A scripted assistant: replies "Reply to: <the agent's last message>".
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    beta = {
      messages: {
        stream: (params: { messages: Array<{ role: string; content: string }> }) => {
          const last = params.messages[params.messages.length - 1];
          const text = `Reply to: ${String(last.content).split("\n").pop()}`;
          let onText: (delta: string) => void = () => {};
          return {
            on: (_event: string, handler: (delta: string) => void) => {
              onText = handler;
            },
            finalMessage: async () => {
              onText(text);
              return { stop_reason: "end_turn", content: [{ type: "text", text }] };
            },
          };
        },
      },
    };
  },
}));

// The agent's host resolves to a public address; one test host resolves to a private one.
vi.mock("node:dns/promises", () => ({
  lookup: async (host: string) =>
    host === "private-agent.example" ? [{ address: "10.0.0.5", family: 4 }] : [{ address: "93.184.216.34", family: 4 }],
}));

const SITE = "https://example.com";
const ENDPOINT = `${SITE}/api/poppy/conversations`;
const CLIENT_ID = "https://agent.example/agent.json";
const JWKS_URI = "https://agent.example/jwks.json";

type Keys = { privateKey: CryptoKey; publicJwk: JWK };
let rootEs: Keys;
let rootPs: Keys;
let delegated: Keys;
let handleConversation: typeof import("../src/lib/poppy-conversations").handleConversation;
let resetMemoryStore: () => void;
let resetMemoryLimits: () => void;
let resetSessionCaches: () => void;

/** Documents the simulated agent publishes, by URL. Tests can replace them. */
let published: Record<string, unknown>;

async function keyPair(alg: "ES256" | "PS384", kid?: string): Promise<Keys> {
  const { privateKey, publicKey } = await generateKeyPair(alg, { extractable: true });
  const publicJwk = await exportJWK(publicKey);
  if (kid) Object.assign(publicJwk, { kid, alg, use: "sig" });
  return { privateKey, publicJwk };
}

beforeAll(async () => {
  // Generous limits for these tests; the caps themselves are covered in limits.test.ts.
  vi.stubEnv("PER_IP_PER_MINUTE", "1000");
  vi.stubEnv("PER_IP_PER_DAY", "1000");
  vi.stubEnv("DAILY_MESSAGE_CAP", "1000");
  vi.stubEnv("ANTHROPIC_API_KEY", "test");
  vi.resetModules();
  ({ handleConversation } = await import("../src/lib/poppy-conversations"));
  ({ resetMemoryStore } = await import("../src/lib/kv"));
  ({ resetMemoryLimits } = await import("../src/lib/limits"));
  ({ resetSessionCaches } = await import("../src/lib/poppy-session"));
  rootEs = await keyPair("ES256", "root-es");
  rootPs = await keyPair("PS384", "root-ps");
  delegated = await keyPair("ES256");
});

beforeEach(() => {
  resetMemoryStore();
  resetMemoryLimits();
  resetSessionCaches();
  published = {
    [CLIENT_ID]: { client_id: CLIENT_ID, client_name: "Test Agent", jwks_uri: JWKS_URI, token_endpoint_auth_method: "private_key_jwt" },
    [JWKS_URI]: { keys: [rootEs.publicJwk, rootPs.publicJwk] },
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url in published) return new Response(JSON.stringify(published[url]), { status: 200 });
      return new Response("not found", { status: 404 });
    }),
  );
});

afterEach(() => vi.unstubAllGlobals());

const id = (prefix: string) => `${prefix}_${randomBytes(9).toString("base64url")}`;

type SessionOptions = {
  sub?: string;
  aud?: string;
  htu?: string;
  htm?: string;
  iat?: number;
  ath?: string;
  root?: Keys;
  rootKid?: string;
  rootAlg?: "ES256" | "PS384";
  noDelegation?: boolean;
  iss?: string;
};

async function sessionJwt(method: string, url: string, o: SessionOptions = {}): Promise<string> {
  const iss = o.iss ?? CLIENT_ID;
  const now = Math.floor(Date.now() / 1000);
  const rootAlg = o.rootAlg ?? "ES256";
  const root = o.root ?? (rootAlg === "PS384" ? rootPs : rootEs);
  const delegation = await new SignJWT({ cnf: { jwk: delegated.publicJwk } })
    .setProtectedHeader({ alg: rootAlg, typ: "poppy-delegation+jwt", kid: o.rootKid ?? (rootAlg === "PS384" ? "root-ps" : "root-es") })
    .setIssuer(iss)
    .setIssuedAt(now - 60)
    .setExpirationTime(now + 3600)
    .setJti(id("dlg"))
    .sign(root.privateKey);
  const claims: Record<string, unknown> = {
    sid: "sid_test_session",
    sub: o.sub ?? "usr_alice",
    htm: o.htm ?? method,
    htu: o.htu ?? url.split("?")[0],
  };
  if (o.ath) claims.ath = o.ath;
  const header = o.noDelegation
    ? { alg: "ES256", typ: "poppy-session+jwt", kid: "root-es" }
    : { alg: "ES256", typ: "poppy-session+jwt", kid: await calculateJwkThumbprint(delegated.publicJwk), poppy_dlg: delegation };
  return new SignJWT(claims)
    .setProtectedHeader(header)
    .setIssuer(iss)
    .setAudience(o.aud ?? SITE)
    .setIssuedAt(o.iat ?? now)
    .setJti(id("jti"))
    .sign(o.noDelegation ? rootEs.privateKey : delegated.privateKey);
}

async function call(
  method: "GET" | "POST",
  path: string,
  body?: unknown,
  opts: SessionOptions & { version?: string | null; headers?: Record<string, string> } = {},
) {
  const url = `${ENDPOINT}${path}`;
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  headers["Poppy-Session"] = await sessionJwt(method, url, opts);
  if (opts.version !== null) headers["Poppy-Version"] = opts.version ?? "1.0";
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const request = new Request(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const [route, query] = path.split("?");
  void query;
  const parts = route.split("/").filter(Boolean);
  const response =
    parts.length === 0
      ? await handleConversation(request)
      : await handleConversation(request, parts[0], parts.slice(1).join("/") as "messages");
  return { status: response.status, headers: response.headers, body: (await response.json()) as Body };
}

/* eslint-disable @typescript-eslint/no-explicit-any -- loose JSON shapes keep the assertions readable */
type Body = Record<string, any>;
type Event = Record<string, any>;
/* eslint-enable @typescript-eslint/no-explicit-any */

const say = (text: string, extra: Record<string, unknown> = {}) => ({ author: { type: "agent" }, text, ...extra });

async function startConversation(text = "What does Alex do at Example Co?", opts: SessionOptions = {}) {
  const res = await call("POST", "", { id: id("msg"), message: say(text) }, opts);
  expect(res.status).toBe(201);
  return res.body.conversation_id as string;
}

describe("starting and continuing a conversation", () => {
  it("starts a conversation and records the assistant's reply", async () => {
    const conversationId = await startConversation();
    const read = await call("GET", `/${conversationId}/events`);
    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({ conversation_id: conversationId, has_more: false, working: false, handoff: "none", responder: "agent", closed: false });
    const messages = read.body.events.map((e: Event) => e.message);
    expect(messages[0]).toMatchObject({ role: "user", author: { type: "agent" }, text: "What does Alex do at Example Co?" });
    expect(messages[1]).toMatchObject({ role: "company", author: { type: "agent" }, text: "Reply to: What does Alex do at Example Co?" });
    expect(messages[1].as_of_request).toBe(messages[0].id);
    expect(read.body.cursor).toBe(read.body.events[1].id);
  });

  it("returns the events in the POST response when asked to wait, and reads on from a cursor", async () => {
    const conversationId = await startConversation();
    const first = await call("GET", `/${conversationId}/events`);
    const res = await call("POST", `/${conversationId}/messages?wait=5&cursor=${first.body.cursor}`, { id: id("msg"), message: say("And before that?") });
    expect(res.status).toBe(202);
    expect(res.body.events.map((e: Event) => e.message.text)).toEqual(["And before that?", "Reply to: And before that?"]);
    expect(res.body.working).toBe(false);
  });

  it("treats a retried request as the same request, and a reused ID with another body as a conflict", async () => {
    const requestId = id("msg");
    const a = await call("POST", "", { id: requestId, message: say("Hello") });
    const b = await call("POST", "", { id: requestId, message: say("Hello") });
    expect(b.status).toBe(201);
    expect(b.body.conversation_id).toBe(a.body.conversation_id);
    const read = await call("GET", `/${a.body.conversation_id}/events`);
    expect(read.body.events).toHaveLength(2);
    const conflict = await call("POST", "", { id: requestId, message: say("Something else") });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error).toBe("request_id_conflict");
  });

  it("keeps context, clears a field set to null, and doesn't reply to a context-only message", async () => {
    const conversationId = await startConversation();
    await call("POST", `/${conversationId}/messages`, { id: id("msg"), message: { author: { type: "agent" }, context: { locale: "en-GB", user_available: true } } });
    await call("POST", `/${conversationId}/messages`, { id: id("msg"), message: { author: { type: "agent" }, context: { locale: null } } });
    const read = await call("GET", `/${conversationId}/events`);
    expect(read.body.events).toHaveLength(4);
    expect(read.body.events.filter((e: Event) => e.message.role === "company")).toHaveLength(1);
  });

  it("rejects malformed requests", async () => {
    const conversationId = await startConversation();
    const noContent = await call("POST", `/${conversationId}/messages`, { id: id("msg"), message: { author: { type: "agent" } } });
    expect(noContent.body.error).toBe("invalid_request");
    const noId = await call("POST", `/${conversationId}/messages`, { message: say("hi") });
    expect(noId.body.error).toBe("invalid_request");
    const badId = await call("POST", `/${conversationId}/messages`, { id: "has spaces!", message: say("hi") });
    expect(badId.body.error).toBe("invalid_request");
    const badWait = await call("GET", `/${conversationId}/events?wait=1.5`);
    expect(badWait.body.error).toBe("invalid_request");
    const badCursor = await call("GET", `/${conversationId}/events?cursor=evt_unknown`);
    expect(badCursor.status).toBe(400);
    expect(badCursor.body.error).toBe("invalid_cursor");
  });

  it("closes a conversation after the message limit", async () => {
    const conversationId = await startConversation("message 1");
    for (let i = 2; i <= 20; i++) {
      const res = await call("POST", `/${conversationId}/messages`, { id: id("msg"), message: say(`message ${i}`) });
      expect(res.status).toBe(202);
    }
    await call("POST", `/${conversationId}/messages`, { id: id("msg"), message: say("message 21") });
    const read = await call("GET", `/${conversationId}/events`);
    expect(read.body.closed).toBe(true);
    const next = await call("POST", `/${conversationId}/messages`, { id: id("msg"), message: say("message 22") });
    expect(next.body.error).toBe("conversation_closed");
  });
});

describe("ownership (8.2)", () => {
  it("hides a conversation from another User and another agent", async () => {
    const conversationId = await startConversation();
    const otherUser = await call("GET", `/${conversationId}/events`, undefined, { sub: "usr_bob" });
    expect(otherUser.status).toBe(404);
    expect(otherUser.body.error).toBe("conversation_not_found");
    const unknown = await call("GET", "/cnv_doesnotexist/events");
    expect(unknown.body.error).toBe("conversation_not_found");
  });
});

describe("Session header verification (5.3)", () => {
  async function startWith(opts: SessionOptions & { version?: string | null; headers?: Record<string, string> }) {
    return call("POST", "", { id: id("msg"), message: say("hi") }, opts);
  }

  it("accepts a delegation signed with PS384 as well as ES256", async () => {
    expect((await startWith({ rootAlg: "PS384" })).status).toBe(201);
  });

  it("accepts any 1.x version and refuses others", async () => {
    expect((await startWith({ version: "1.1" })).status).toBe(201);
    for (const version of ["0.4", "2.0", "one", null]) {
      const res = await startWith({ version });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("version_unsupported");
    }
  });

  const bad: Array<[string, SessionOptions & { headers?: Record<string, string> }]> = [
    ["the wrong aud", { aud: "https://other.example" }],
    ["an endpoint URL as aud", { aud: ENDPOINT }],
    ["the wrong htu", { htu: `${SITE}/api/elsewhere` }],
    ["the wrong htm", { htm: "GET" }],
    ["an old iat", { iat: Math.floor(Date.now() / 1000) - 600 }],
    ["an iat in the future", { iat: Math.floor(Date.now() / 1000) + 600 }],
    ["ath without an access token", { ath: "abc" }],
    ["an access token, which this site never issues", { headers: { Authorization: "Bearer x" } }],
    ["no delegation", { noDelegation: true }],
    ["a delegation from a key not in the jwks", { root: { privateKey: null as unknown as CryptoKey, publicJwk: {} }, rootKid: "missing" }],
    ["an issuer with no client metadata", { iss: "https://agent.example/missing.json" }],
    ["an issuer on a private address", { iss: "https://private-agent.example/agent.json" }],
    ["a plain HTTP issuer", { iss: "http://agent.example/agent.json" }],
  ];
  for (const [what, opts] of bad) {
    it(`rejects a Session JWT with ${what}`, async () => {
      if (opts.rootKid === "missing") opts.root = await keyPair("ES256");
      const res = await startWith(opts);
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("invalid_session");
    });
  }

  it("rejects a Session JWT whose signature was tampered with", async () => {
    const url = ENDPOINT;
    const token = await sessionJwt("POST", url);
    const [h, p, sig] = token.split(".");
    const forged = `${h}.${p}.${sig.slice(0, -4)}${sig.slice(-4) === "AAAA" ? "BBBB" : "AAAA"}`;
    const request = new Request(url, {
      method: "POST",
      headers: { "Poppy-Session": forged, "Poppy-Version": "1.0", "Content-Type": "application/json" },
      body: JSON.stringify({ id: id("msg"), message: say("hi") }),
    });
    const res = await handleConversation(request);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("invalid_session");
  });

  it("rejects claims changed after signing (a different user)", async () => {
    const token = await sessionJwt("POST", ENDPOINT);
    const [h, p, sig] = token.split(".");
    const claims = JSON.parse(Buffer.from(p, "base64url").toString());
    claims.sub = "usr_mallory";
    const forged = `${h}.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.${sig}`;
    const res = await handleConversation(
      new Request(ENDPOINT, {
        method: "POST",
        headers: { "Poppy-Session": forged, "Poppy-Version": "1.0", "Content-Type": "application/json" },
        body: JSON.stringify({ id: id("msg"), message: say("hi") }),
      }),
    );
    expect((await res.json()).error).toBe("invalid_session");
  });

  it("rejects a request with no Session header", async () => {
    const request = new Request(ENDPOINT, {
      method: "POST",
      headers: { "Poppy-Version": "1.0", "Content-Type": "application/json" },
      body: JSON.stringify({ id: id("msg"), message: say("hi") }),
    });
    const res = await handleConversation(request);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("invalid_session");
  });

  it("rejects client metadata whose client_id doesn't match its URL, or whose jwks_uri is elsewhere", async () => {
    published[CLIENT_ID] = { client_id: "https://agent.example/other.json", jwks_uri: JWKS_URI };
    expect((await startWith({})).body.error).toBe("invalid_session");
    resetSessionCaches();
    published[CLIENT_ID] = { client_id: CLIENT_ID, jwks_uri: "https://evil.example/jwks.json" };
    expect((await startWith({})).body.error).toBe("invalid_session");
  });
});

describe("handoff and closing (8.9, 8.12)", () => {
  it("reports that no one can join, and a cancel changes nothing", async () => {
    const conversationId = await startConversation();
    const res = await call("POST", `/${conversationId}/handoff`, { id: id("hnd") });
    expect(res.status).toBe(202);
    const read = await call("GET", `/${conversationId}/events`);
    const tail = read.body.events.slice(-3);
    expect(tail[0]).toMatchObject({ type: "state", handoff: "pending", responder: "agent" });
    expect(tail[1]).toMatchObject({ type: "state", handoff: "none", responder: "agent" });
    expect(tail[2].message.text).toMatch(/no one available/i);
    const cancel = await call("POST", `/${conversationId}/handoff/cancel`, { id: id("hnd") });
    expect(cancel.status).toBe(202);
    expect((await call("GET", `/${conversationId}/events`)).body.events).toHaveLength(read.body.events.length);
  });

  it("closes a conversation, refuses messages after, and accepts a second close", async () => {
    const conversationId = await startConversation();
    expect((await call("POST", `/${conversationId}/close`, { id: id("cls") })).status).toBe(202);
    const read = await call("GET", `/${conversationId}/events`);
    expect(read.body.closed).toBe(true);
    expect(read.body.events.at(-1)).toMatchObject({ type: "state", closed: true });
    expect((await call("POST", `/${conversationId}/messages`, { id: id("msg"), message: say("hi") })).body.error).toBe("conversation_closed");
    expect((await call("POST", `/${conversationId}/close`, { id: id("cls") })).status).toBe(202);
  });
});

describe("Direct Conversations (8.10)", () => {
  it("links a Direct Conversation to its parent, blocks the parent while open, and frees it on close", async () => {
    const parentId = await startConversation();
    const direct = await call("POST", "", { id: id("msg"), parent_conversation_id: parentId, message: { author: { type: "human" }, text: "Hi, it's me." } });
    expect(direct.status).toBe(201);
    const directId = direct.body.conversation_id;

    const parent = await call("GET", `/${parentId}/events`);
    expect(parent.body.events.at(-1)).toMatchObject({ type: "direct_opened", conversation_id: directId });
    const blocked = await call("POST", `/${parentId}/messages`, { id: id("msg"), message: say("hello?") });
    expect(blocked.status).toBe(409);
    expect(blocked.body).toMatchObject({ error: "direct_conversation_open", conversation_id: directId });
    const second = await call("POST", "", { id: id("msg"), parent_conversation_id: parentId, message: say("again") });
    expect(second.body.error).toBe("direct_conversation_open");

    await call("POST", `/${directId}/close`, { id: id("cls") });
    const after = await call("GET", `/${parentId}/events`);
    expect(after.body.events.at(-1)).toMatchObject({ type: "direct_closed", conversation_id: directId });
    expect((await call("POST", `/${parentId}/messages`, { id: id("msg"), message: say("back") })).status).toBe(202);
  });

  it("refuses a user_requested_event_id, since this site never sends user_requested events", async () => {
    const parentId = await startConversation();
    const res = await call("POST", "", { id: id("dir"), parent_conversation_id: parentId, user_requested_event_id: "evt_none" });
    expect(res.body.error).toBe("invalid_request");
  });
});

describe("switching the protocol off", () => {
  it("serves 404 from the conversation endpoint when PERSONAL_AGENT_PROTOCOL=off", async () => {
    vi.resetModules();
    vi.stubEnv("PERSONAL_AGENT_PROTOCOL", "off");
    const off = await import("../src/lib/poppy-conversations");
    const res = await off.handleConversation(new Request(ENDPOINT, { method: "POST" }));
    expect(res.status).toBe(404);
    vi.unstubAllEnvs();
    vi.resetModules();
  });
});
