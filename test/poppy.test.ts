import { describe, expect, it } from "vitest";
import { SITE_URL } from "../src/content/profile";
import { openApiDocument, poppyDocument, profileDocument, tasksDocument } from "../src/lib/poppy";

const allStrings = (value: unknown): string[] =>
  typeof value === "string"
    ? [value]
    : value && typeof value === "object"
      ? Object.values(value).flatMap(allStrings)
      : [];

describe("poppy.json", () => {
  const doc = poppyDocument();

  it("meets the required fields of spec 3.1", () => {
    expect(doc.protocol_version).toBe("0.4");
    expect(doc.organization.name).toBeTruthy();
    // MUST be the host that serves the document.
    expect(doc.organization.domain).toBe(new URL(SITE_URL).host);
    expect("agent" in doc || "apis" in doc || "web" in doc).toBe(true);
  });

  it("offers no sign-in, no conversation endpoint and no browser session", () => {
    expect(doc).not.toHaveProperty("auth");
    expect(doc).not.toHaveProperty("agent");
    expect(doc).not.toHaveProperty("extensions");
    expect(doc.web).toEqual({});
  });

  it("uses only HTTPS URLs on this site", () => {
    const urls = allStrings(doc).filter((s) => s.includes("://"));
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) expect(url.startsWith(`${SITE_URL}/`)).toBe(true);
  });
});

describe("OpenAPI description", () => {
  const api = openApiDocument();

  it("exposes only GET operations and no security scheme", () => {
    for (const path of Object.values(api.paths)) expect(Object.keys(path)).toEqual(["get"]);
    expect(api).not.toHaveProperty("components");
    expect(api.servers).toEqual([{ url: SITE_URL }]);
  });

  it("describes a response the profile endpoint actually returns", () => {
    const schema = api.paths["/api/profile"].get.responses["200"].content["application/json"].schema;
    const profile = profileDocument() as Record<string, unknown>;
    for (const field of schema.required) expect(profile[field]).toBeDefined();
    for (const field of Object.keys(profile)) expect(schema.properties).toHaveProperty(field);
  });
});

describe("profile and tasks documents", () => {
  it("carry no contact details", () => {
    const text = JSON.stringify([profileDocument(), tasksDocument(), poppyDocument()]);
    expect(text).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.]+/);
  });

  it("allow contact and the chat, and still exclude scheduling and account changes", () => {
    const { excluded_tasks: tasks } = tasksDocument();
    const names = tasks.map((t) => t.task).join(" | ");
    expect(names).not.toMatch(/message|contact request|chat assistant|converse/i);
    expect(names).toMatch(/meeting|call/i);
    expect(names).toMatch(/sign in/i);
    for (const task of tasks) {
      if (!task.alternative) continue;
      expect(task.alternative.instructions || task.alternative.references).toBeTruthy();
      for (const ref of task.alternative.references) {
        expect(ref.type).toBe("web");
        expect(ref.url.startsWith("https://")).toBe(true);
      }
    }
  });
});

describe("switching the protocol off", () => {
  it("serves 404 from every endpoint when PERSONAL_AGENT_PROTOCOL=off", async () => {
    const { vi } = await import("vitest");
    vi.resetModules();
    vi.stubEnv("PERSONAL_AGENT_PROTOCOL", "off");
    const poppy = await import("../src/lib/poppy");
    expect(poppy.POPPY_ENABLED).toBe(false);
    expect(poppy.poppyResponse(poppy.poppyDocument).status).toBe(404);
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("is on by default", () => {
    expect(poppyDocument().protocol_version).toBe("0.4");
  });
});
