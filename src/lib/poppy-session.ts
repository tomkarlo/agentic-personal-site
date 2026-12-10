import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import {
  type JWK,
  calculateJwkThumbprint,
  decodeJwt,
  decodeProtectedHeader,
  importJWK,
  jwtVerify,
} from "jose";
import { SITE_URL } from "../content/profile";

/**
 * Verifies the Poppy-Session header, as Personal Agent Protocol 1.0 section 5.3
 * requires before a conversation can rely on who the caller is.
 *
 *   1. Fetch the agent's client metadata from `iss` (no redirects) and its keys.
 *   2. Verify the delegation with a key from `jwks_uri`, then the Session JWT
 *      with the delegated key, and check typ, aud, htm, htu and iat.
 *   3. No access token: this site has no sign-in, so `ath` must be absent.
 *
 * Every fetch goes to a URL the agent controls, so each is HTTPS only, refuses
 * private and loopback addresses, follows no redirects, and is size- and
 * time-limited (guides: "Fetching metadata safely").
 */

/** The Company's identifier: this site has no OAuth issuer, so it is its HTTPS origin (spec 3.2). */
export const COMPANY_ID = new URL(SITE_URL).origin;

/** Protocol versions this site serves. 1.x Personal Agents are compatible with 1.0 (spec 3.4). */
const SUPPORTED_MAJOR = "1";

const IAT_WINDOW_SECONDS = 60;
const CLOCK_SKEW_SECONDS = 30;
const MAX_DELEGATION_SECONDS = 24 * 60 * 60;
const FETCH_TIMEOUT_MS = 5000;
const MAX_DOCUMENT_BYTES = 100_000;
const METADATA_CACHE_MS = 10 * 60 * 1000;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,256}$/;

export type VerifiedSession = { clientId: string; sid: string; userId: string; agentId?: string; version: string };

export class SessionError extends Error {
  constructor(
    readonly code: "invalid_session" | "version_unsupported",
    detail: string,
  ) {
    super(detail);
  }
}

const fail = (detail: string): never => {
  throw new SessionError("invalid_session", detail);
};

/** "1.0" or any 1.x: compatible. Anything else, or missing: version_unsupported (spec 3.4). */
export function checkVersion(header: string | null): string {
  const match = /^(\d+)\.(\d+)$/.exec((header || "").trim());
  if (!match || match[1] !== SUPPORTED_MAJOR) throw new SessionError("version_unsupported", "unsupported Poppy-Version");
  return `${match[1]}.${match[2]}`;
}

// ---------- Fetching the agent's documents safely ----------

function isPrivateAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const [a, b] = address.split(".").map(Number);
    return (
      a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224
    );
  }
  const v6 = address.toLowerCase();
  if (v6.startsWith("::ffff:")) return isPrivateAddress(v6.slice(7));
  return v6 === "::" || v6 === "::1" || v6.startsWith("fc") || v6.startsWith("fd") || v6.startsWith("fe8") ||
    v6.startsWith("fe9") || v6.startsWith("fea") || v6.startsWith("feb") || v6.startsWith("ff");
}

async function assertPublicHttps(url: URL) {
  if (url.protocol !== "https:" || url.username || url.password) fail("agent URL must be plain HTTPS");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map((entry) => entry.address);
  if (!addresses.length || addresses.some(isPrivateAddress)) fail("agent URL resolves to a private address");
}

async function fetchJson(url: string): Promise<unknown> {
  const parsed = new URL(url);
  await assertPublicHttps(parsed);
  const res = await fetch(parsed, {
    redirect: "manual",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: { Accept: "application/json" },
    cache: "no-store",
  });
  if (res.status !== 200) fail(`agent document returned ${res.status}`);
  const text = await res.text();
  if (text.length > MAX_DOCUMENT_BYTES) fail("agent document too large");
  try {
    return JSON.parse(text);
  } catch {
    return fail("agent document is not JSON");
  }
}

/** True when the two hosts are the same or one is a subdomain of the other ("same domain", spec 4.1). */
function sameDomain(a: string, b: string): boolean {
  return a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
}

type AgentKeys = { keys: JWK[]; fetchedAt: number };
const agentCache = new Map<string, AgentKeys>();

async function agentKeys(clientId: string): Promise<JWK[]> {
  const cached = agentCache.get(clientId);
  if (cached && Date.now() - cached.fetchedAt < METADATA_CACHE_MS) return cached.keys;

  const metadata = (await fetchJson(clientId)) as { client_id?: unknown; jwks_uri?: unknown };
  if (metadata?.client_id !== clientId) fail("client metadata client_id does not match its URL");
  if (typeof metadata.jwks_uri !== "string") fail("client metadata has no jwks_uri");
  const jwksUrl = new URL(metadata.jwks_uri as string);
  if (jwksUrl.protocol !== "https:" || !sameDomain(jwksUrl.hostname, new URL(clientId).hostname)) {
    fail("jwks_uri must be HTTPS on the client's domain");
  }
  const jwks = (await fetchJson(jwksUrl.href)) as { keys?: unknown };
  if (!Array.isArray(jwks?.keys)) fail("jwks has no keys");
  const keys = (jwks.keys as JWK[]).filter((key) => key && typeof key === "object" && !("d" in key));

  if (agentCache.size > 500) agentCache.clear();
  agentCache.set(clientId, { keys, fetchedAt: Date.now() });
  return keys;
}

// ---------- Verifying the JWTs ----------

type Delegation = { iss: string; cnf: { jwk: JWK }; iat: number; exp: number };
const delegationCache = new Map<string, Delegation>();

/** Verifies a delegation, as 5.2 "Delegated keys" steps 1 and 2 describe, and returns its claims. */
async function verifyDelegation(token: string, issuer: string): Promise<Delegation> {
  const cacheKey = createHash("sha256").update(token).digest("hex");
  const now = Math.floor(Date.now() / 1000);
  const cached = delegationCache.get(cacheKey);
  if (cached && cached.exp > now && cached.iss === issuer) return cached;

  let header;
  try {
    header = decodeProtectedHeader(token);
  } catch {
    return fail("malformed delegation");
  }
  if (header.typ !== "poppy-delegation+jwt") fail("wrong delegation typ");
  if (header.alg !== "ES256" && header.alg !== "PS384") fail("delegation must be ES256 or PS384");

  const keys = await agentKeys(issuer);
  const jwk = keys.find((key) => key.kid === header.kid);
  if (!jwk) fail("delegation kid not in the agent's jwks");

  let payload;
  try {
    const key = await importJWK({ ...jwk, alg: header.alg }, header.alg);
    ({ payload } = await jwtVerify(token, key, {
      algorithms: [header.alg as string],
      typ: "poppy-delegation+jwt",
      issuer,
      clockTolerance: CLOCK_SKEW_SECONDS,
    }));
  } catch {
    return fail("delegation signature or claims invalid");
  }
  const { iat, exp, cnf } = payload as Partial<Delegation>;
  if (typeof iat !== "number" || typeof exp !== "number") fail("delegation needs iat and exp");
  if (exp! - iat! > MAX_DELEGATION_SECONDS) fail("delegation lasts more than 24 hours");
  if (!cnf?.jwk || typeof cnf.jwk !== "object" || "d" in cnf.jwk) fail("delegation has no public cnf.jwk");

  const delegation = { iss: issuer, cnf: { jwk: cnf!.jwk }, iat: iat!, exp: exp! };
  if (delegationCache.size > 2000) delegationCache.clear();
  delegationCache.set(cacheKey, delegation);
  return delegation;
}

/**
 * Verifies the request's Session header and returns who it's from.
 * `publicUrl` is the URL the agent used, built from SITE_URL, not the Host header.
 */
export async function verifySession(request: Request, publicUrl: string): Promise<VerifiedSession> {
  const version = checkVersion(request.headers.get("poppy-version"));
  const token = request.headers.get("poppy-session");
  if (!token) fail("missing Poppy-Session header");
  // This site has no sign-in, so there is no access token to accept (spec 5.3 step 3).
  if (request.headers.get("authorization")) fail("this site issues no access tokens");

  let header, unverified;
  try {
    header = decodeProtectedHeader(token!);
    unverified = decodeJwt(token!);
  } catch {
    return fail("malformed Session JWT");
  }
  if (header.typ !== "poppy-session+jwt") fail("wrong Session JWT typ");
  if (header.alg !== "ES256") fail("Session JWT must be ES256");
  if (typeof header.poppy_dlg !== "string") fail("Session JWT has no delegation");
  if (typeof unverified.iss !== "string") fail("Session JWT has no iss");

  const delegation = await verifyDelegation(header.poppy_dlg as string, unverified.iss as string);

  let payload;
  try {
    if (header.kid !== (await calculateJwkThumbprint(delegation.cnf.jwk))) fail("kid is not the delegated key's thumbprint");
    const key = await importJWK({ ...delegation.cnf.jwk, alg: "ES256" }, "ES256");
    ({ payload } = await jwtVerify(token!, key, { algorithms: ["ES256"], typ: "poppy-session+jwt" }));
  } catch (err) {
    if (err instanceof SessionError) throw err;
    return fail("Session JWT signature invalid");
  }

  const now = Math.floor(Date.now() / 1000);
  const { iss, aud, sid, sub, agent_id, htm, htu, iat, jti, ath } = payload as Record<string, unknown>;
  if (iss !== delegation.iss) fail("iss does not match the delegation");
  if (aud !== COMPANY_ID) fail("aud is not this site's identifier");
  if (htm !== request.method) fail("htm does not match the request method");
  if (htu !== publicUrl) fail("htu does not match the request URL");
  if (typeof iat !== "number" || iat > now + CLOCK_SKEW_SECONDS || iat < now - IAT_WINDOW_SECONDS - CLOCK_SKEW_SECONDS) {
    fail("iat outside the acceptance window");
  }
  if (ath !== undefined) fail("ath present without an access token");
  if (typeof jti !== "string" || !jti) fail("missing jti");
  if (typeof sid !== "string" || !ID_PATTERN.test(sid)) fail("invalid sid");
  if (typeof sub !== "string" || !sub || sub.length > 256) fail("invalid sub");
  if (agent_id !== undefined && (typeof agent_id !== "string" || !agent_id || agent_id.length > 256)) fail("invalid agent_id");

  return { clientId: iss as string, sid: sid as string, userId: sub as string, agentId: agent_id as string | undefined, version };
}

/** Test hook. */
export function resetSessionCaches() {
  agentCache.clear();
  delegationCache.clear();
}
