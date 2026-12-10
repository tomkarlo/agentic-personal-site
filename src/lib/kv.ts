/**
 * A small key-value store for Personal Agent Protocol conversations.
 *
 * Uses the same Upstash Redis as the rate limits. Like them it fails closed:
 * in production, without a reachable store, every call throws, because
 * conversations kept in one serverless instance's memory would vanish between
 * requests. The in-memory store is only for local development and tests.
 */

const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || "";
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || "";

export class StoreUnavailableError extends Error {}

const memory = new Map<string, { value: string; expires: number }>();

function redisConfigured(): boolean {
  if (REDIS_URL && REDIS_TOKEN) return true;
  if (process.env.VERCEL_ENV === "production") throw new StoreUnavailableError("store not configured");
  return false;
}

async function redis(command: (string | number)[]): Promise<unknown> {
  try {
    const res = await fetch(REDIS_URL.replace(/\/$/, ""), {
      method: "POST",
      headers: { Authorization: `Bearer ${REDIS_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify(command),
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`upstash ${res.status}`);
    const body = (await res.json()) as { result?: unknown; error?: string };
    if (body.error) throw new Error(body.error);
    return body.result ?? null;
  } catch (err) {
    console.error("conversation store unavailable:", (err as Error)?.message);
    throw new StoreUnavailableError("store unavailable");
  }
}

function memoryGet(key: string): string | null {
  const entry = memory.get(key);
  if (!entry) return null;
  if (entry.expires < Date.now()) {
    memory.delete(key);
    return null;
  }
  return entry.value;
}

export async function getJson<T>(key: string): Promise<T | null> {
  const raw = redisConfigured() ? ((await redis(["GET", key])) as string | null) : memoryGet(key);
  return raw === null ? null : (JSON.parse(raw) as T);
}

export async function setJson(key: string, value: unknown, ttlSeconds: number): Promise<void> {
  const raw = JSON.stringify(value);
  if (redisConfigured()) await redis(["SET", key, raw, "EX", ttlSeconds]);
  else memory.set(key, { value: raw, expires: Date.now() + ttlSeconds * 1000 });
}

/** Sets the key only if it doesn't exist. Returns true if it was set. */
export async function setIfAbsent(key: string, value: string, ttlSeconds: number): Promise<boolean> {
  if (redisConfigured()) return (await redis(["SET", key, value, "EX", ttlSeconds, "NX"])) === "OK";
  if (memoryGet(key) !== null) return false;
  memory.set(key, { value, expires: Date.now() + ttlSeconds * 1000 });
  return true;
}

export async function del(key: string): Promise<void> {
  if (redisConfigured()) await redis(["DEL", key]);
  else memory.delete(key);
}

/** Test hook. */
export function resetMemoryStore() {
  memory.clear();
}
