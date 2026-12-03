import { beforeEach, describe, expect, it } from "vitest";
import { LIMITS, allowContact, checkChat, clientIp, resetMemoryLimits } from "../src/lib/limits";

beforeEach(() => resetMemoryLimits());

describe("clientIp", () => {
  it("takes the first forwarded address", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": "1.1.1.1, 2.2.2.2" }))).toBe("1.1.1.1");
    expect(clientIp(new Headers())).toBe("unknown");
  });
});

describe("checkChat", () => {
  it("blocks one address past the per-minute limit without affecting another", async () => {
    for (let i = 0; i < LIMITS.perIpPerMinute; i++) expect(await checkChat("1.1.1.1")).toBeNull();
    expect((await checkChat("1.1.1.1"))?.status).toBe(429);
    expect(await checkChat("2.2.2.2")).toBeNull();
  });
});

describe("allowContact", () => {
  it("caps contact requests per address per day", async () => {
    for (let i = 0; i < LIMITS.contactPerIpPerDay; i++) expect(await allowContact("1.1.1.1")).toBe(true);
    expect(await allowContact("1.1.1.1")).toBe(false);
    expect(await allowContact("2.2.2.2")).toBe(true);
  });
});

describe("when the limits cannot be enforced", () => {
  async function load(env: Record<string, string>, fetchMock?: unknown) {
    const { vi } = await import("vitest");
    vi.resetModules();
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    if (fetchMock) vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => {});
    return { vi, limits: await import("../src/lib/limits") };
  }
  async function cleanup(vi: typeof import("vitest").vi) {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.resetModules();
  }

  it("refuses chat and contact if the shared store is unreachable", async () => {
    const { vi: v } = await import("vitest");
    const { vi, limits } = await load(
      { KV_REST_API_URL: "https://redis.invalid", KV_REST_API_TOKEN: "token" },
      v.fn().mockRejectedValue(new Error("down")),
    );
    expect((await limits.checkChat("1.1.1.1"))?.status).toBe(503);
    expect(await limits.allowContact("1.1.1.1")).toBe(false);
    await cleanup(vi);
  });

  it("refuses chat and contact in production when no shared store is configured", async () => {
    const { vi, limits } = await load({ VERCEL_ENV: "production" });
    expect((await limits.checkChat("1.1.1.1"))?.status).toBe(503);
    expect(await limits.allowContact("1.1.1.1")).toBe(false);
    await cleanup(vi);
  });

  it("enforces counts from the shared store when it works", async () => {
    const { vi: v } = await import("vitest");
    let count = 0;
    const fetchMock = v.fn(async (url: string) => ({
      ok: true,
      json: async () => ({ result: url.includes("/incr/") ? ++count : 1 }),
    }));
    const { vi, limits } = await load({ KV_REST_API_URL: "https://redis.test", KV_REST_API_TOKEN: "token" }, fetchMock);
    expect(await limits.checkChat("1.1.1.1")).toBeNull();
    expect(limits.lastStore).toBe("redis");
    await cleanup(vi);
  });
});
