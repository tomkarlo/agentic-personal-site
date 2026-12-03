import { describe, expect, it } from "vitest";
import { MAX_BODY_BYTES, guardChatRequest } from "../src/lib/request-guard";

const headers = (extra: Record<string, string> = {}) =>
  new Headers({ "content-type": "application/json", host: "example.com", ...extra });

describe("guardChatRequest", () => {
  it("allows a same-origin browser request and a plain non-browser request", () => {
    expect(guardChatRequest(headers({ origin: "https://example.com", "sec-fetch-site": "same-origin" }))).toBeNull();
    expect(guardChatRequest(headers())).toBeNull();
    expect(guardChatRequest(headers({ "content-type": "application/json; charset=utf-8" }))).toBeNull();
  });

  it("refuses content types a cross-site form or no-cors fetch can send", () => {
    for (const type of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data", ""]) {
      expect(guardChatRequest(headers({ "content-type": type }))?.status).toBe(415);
    }
  });

  it("refuses another origin, a malformed origin and a cross-site fetch", () => {
    expect(guardChatRequest(headers({ origin: "https://evil.example" }))?.status).toBe(403);
    expect(guardChatRequest(headers({ origin: "https://example.com.evil.example" }))?.status).toBe(403);
    expect(guardChatRequest(headers({ origin: "null" }))?.status).toBe(403);
    expect(guardChatRequest(headers({ "sec-fetch-site": "cross-site" }))?.status).toBe(403);
    expect(guardChatRequest(headers({ "sec-fetch-site": "same-site" }))?.status).toBe(403);
  });

  it("refuses an oversized body by declared length", () => {
    expect(guardChatRequest(headers({ "content-length": String(MAX_BODY_BYTES + 1) }))?.status).toBe(413);
    expect(guardChatRequest(headers({ "content-length": "200" }))).toBeNull();
  });
});
