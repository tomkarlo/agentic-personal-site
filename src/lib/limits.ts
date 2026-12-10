/**
 * Rate limits, ported from qpls-consultation-bot/lib/limits.js.
 *
 *   per IP     stops one visitor hammering the endpoint.
 *   site-wide  stops the whole site costing more than intended in a day.
 *   contact    a much smaller per-IP and site-wide cap on forwarded contact requests.
 *
 * All use Upstash Redis and fail closed: if it is unreachable, or absent in
 * production, chat and contact are refused rather than run unmetered. The
 * in-memory fallback exists only for local development and tests. None of
 * this replaces a spend limit on the API key.
 */

// Vercel's Upstash integration injects KV_REST_API_*; a hand-made database
// gives UPSTASH_REDIS_REST_*. Accept either.
const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || "";
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || "";
const HAS_UPSTASH = Boolean(REDIS_URL && REDIS_TOKEN);

const num = (value: string | undefined, fallback: number) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

export const LIMITS = {
  perIpPerMinute: num(process.env.PER_IP_PER_MINUTE, 6),
  perIpPerDay: num(process.env.PER_IP_PER_DAY, 40),
  dailyMessageCap: num(process.env.DAILY_MESSAGE_CAP, 150),
  contactPerIpPerDay: num(process.env.CONTACT_PER_IP_PER_DAY, 2),
  dailyContactCap: num(process.env.DAILY_CONTACT_CAP, 25),
  protocolPerIpPerMinute: num(process.env.PROTOCOL_PER_IP_PER_MINUTE, 60),
};

const memory = new Map<string, { count: number; expires: number }>();

/** Which store the last counter used: "redis" or "memory". Observability only. */
export let lastStore: "redis" | "memory" = HAS_UPSTASH ? "redis" : "memory";

function bumpMemory(key: string, ttlSeconds: number): number {
  const now = Date.now();
  const entry = memory.get(key);
  if (!entry || entry.expires < now) {
    if (memory.size > 5000) memory.clear();
    memory.set(key, { count: 1, expires: now + ttlSeconds * 1000 });
    return 1;
  }
  entry.count += 1;
  return entry.count;
}

async function bumpRedis(key: string, ttlSeconds: number): Promise<number> {
  const base = REDIS_URL.replace(/\/$/, "");
  const headers = { Authorization: `Bearer ${REDIS_TOKEN}` };
  const res = await fetch(`${base}/incr/${encodeURIComponent(key)}`, { headers, cache: "no-store" });
  if (!res.ok) throw new Error(`upstash incr ${res.status}`);
  const { result } = (await res.json()) as { result: unknown };
  const n = Number(result);
  // An error payload yields NaN, and `NaN > limit` is false, which would wave
  // every request through. Treat anything non-numeric as a failure.
  if (!Number.isFinite(n)) throw new Error("upstash incr returned no count");
  if (n === 1) {
    await fetch(`${base}/expire/${encodeURIComponent(key)}/${ttlSeconds}`, { headers, cache: "no-store" });
  }
  return n;
}

/** Thrown when the limits cannot be enforced, so callers refuse rather than run unmetered. */
class LimitStoreError extends Error {}

/**
 * Increments a counter. Fails closed: if the shared store is configured but
 * unreachable, or missing altogether in production, this throws instead of
 * falling back to the per-instance count, which cannot enforce a site-wide cap.
 * The in-memory count is only for local development and tests.
 */
async function bump(key: string, ttlSeconds: number): Promise<number> {
  if (HAS_UPSTASH) {
    try {
      const n = await bumpRedis(key, ttlSeconds);
      lastStore = "redis";
      return n;
    } catch (err) {
      console.error("rate limit store unavailable:", (err as Error)?.message);
      throw new LimitStoreError("rate limit store unavailable");
    }
  }
  if (process.env.VERCEL_ENV === "production") {
    console.error("rate limit store not configured in production");
    throw new LimitStoreError("rate limit store not configured");
  }
  lastStore = "memory";
  return bumpMemory(key, ttlSeconds);
}

export function clientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return headers.get("x-real-ip") || "unknown";
}

export type Blocked = { status: number; message: string };

const today = () => new Date().toISOString().slice(0, 10);

const UNAVAILABLE: Blocked = { status: 503, message: "The assistant is unavailable right now. Please try again later." };

/**
 * Null when a chat message is allowed, otherwise the refusal to send back.
 * If the limits cannot be checked, the message is refused: an unmetered
 * assistant is an unbounded bill.
 */
export async function checkChat(ip: string): Promise<Blocked | null> {
  const day = today();
  try {
    const minute = await bump(`site:m:${ip}:${Math.floor(Date.now() / 60000)}`, 120);
    if (minute > LIMITS.perIpPerMinute) {
      return { status: 429, message: "That's a lot of messages at once. Give it a minute and try again." };
    }

    const perDay = await bump(`site:d:${ip}:${day}`, 86400);
    if (perDay > LIMITS.perIpPerDay) {
      return { status: 429, message: "You've reached today's limit for this assistant." };
    }

    const total = await bump(`site:total:${day}`, 86400);
    if (total > LIMITS.dailyMessageCap) {
      return { status: 429, message: "The assistant has hit its daily limit. Try again tomorrow." };
    }
  } catch {
    return UNAVAILABLE;
  }
  return null;
}

/**
 * Caps every Personal Agent Protocol request from one IP address, checked before
 * the Session header is verified, since verifying means fetching the agent's
 * documents. Null when allowed. Fails closed like the others.
 */
export async function checkProtocolRequest(ip: string): Promise<Blocked | null> {
  try {
    const minute = await bump(`site:pa-ip:${ip}:${Math.floor(Date.now() / 60000)}`, 120);
    if (minute > LIMITS.protocolPerIpPerMinute) return { status: 429, message: "Too many requests." };
  } catch {
    return UNAVAILABLE;
  }
  return null;
}

/**
 * True when this visitor may forward another contact request today. Fails
 * closed: if the shared store is configured but unreachable, nothing is sent,
 * because the per-instance fallback cannot enforce a site-wide email cap.
 */
export async function allowContact(ip: string): Promise<boolean> {
  const day = today();
  try {
    const perIp = await bump(`site:contact:${ip}:${day}`, 86400);
    if (perIp > LIMITS.contactPerIpPerDay) return false;
    const total = await bump(`site:contact-total:${day}`, 86400);
    return total <= LIMITS.dailyContactCap;
  } catch {
    return false;
  }
}

/** Test hook: clears the in-memory counters. */
export function resetMemoryLimits() {
  memory.clear();
}
