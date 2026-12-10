import { afterEach, describe, expect, it, vi } from "vitest";
import { ContactInput, buildEmail, contactConfigured, missingContactVars, sendContact } from "../src/lib/contact";

const valid = { name: "Ada Lovelace", email: "ada@example.com", message: "Hello Alex" };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function configure() {
  vi.stubEnv("RESEND_API_KEY", "re_test");
  vi.stubEnv("CONTACT_TO_EMAIL", "private@example.org");
  vi.stubEnv("CONTACT_FROM_EMAIL", "assistant@mail.example.org");
}

describe("ContactInput", () => {
  it("accepts a valid request", () => {
    expect(ContactInput.safeParse(valid).success).toBe(true);
  });

  it("rejects bad emails, empty fields and header injection in the name", () => {
    expect(ContactInput.safeParse({ ...valid, email: "not-an-email" }).success).toBe(false);
    expect(ContactInput.safeParse({ ...valid, message: "  " }).success).toBe(false);
    expect(ContactInput.safeParse({ ...valid, name: "Ada\nBcc: someone@example.com" }).success).toBe(false);
    expect(ContactInput.safeParse({ ...valid, message: "x".repeat(2001) }).success).toBe(false);
  });
});

describe("sendContact", () => {
  it("is off unless every variable is set", async () => {
    expect(contactConfigured()).toBe(false);
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("CONTACT_TO_EMAIL", "  ");
    expect(missingContactVars()).toEqual(["CONTACT_TO_EMAIL", "CONTACT_FROM_EMAIL"]);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await sendContact(valid)).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends plain text to the configured address with the visitor as reply-to", async () => {
    configure();
    const email = buildEmail(valid);
    expect(email.to).toEqual(["private@example.org"]);
    expect(email.reply_to).toBe("ada@example.com");
    expect(email).not.toHaveProperty("html");
    expect(email.text).not.toContain("IP:");
    expect(email.text).not.toContain("personal agent");
    expect(buildEmail(valid, "https://agent.example/agent.json").text).toContain(
      "Relayed by a personal agent: https://agent.example/agent.json",
    );

    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal("fetch", fetchMock);
    expect(await sendContact(valid)).toBe(true);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.resend.com/emails");
  });

  it("reports failure when the provider rejects or throws", async () => {
    configure();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 422 }));
    expect(await sendContact(valid)).toBe(false);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network")));
    expect(await sendContact(valid)).toBe(false);
  });
});
