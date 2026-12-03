import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Scripted replacement for the SDK: each stream() call returns the next queued message.
const queue: unknown[] = [];
const calls: Array<Record<string, unknown>> = [];

vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    beta = {
      messages: {
        stream: (params: Record<string, unknown>) => {
          // Snapshot: the agent mutates its messages array between calls.
          calls.push(JSON.parse(JSON.stringify(params)));
          const message = queue.shift() as { content: Array<{ type: string; text?: string }> };
          let onText: (delta: string) => void = () => {};
          return {
            on: (_event: string, handler: (delta: string) => void) => {
              onText = handler;
            },
            finalMessage: async () => {
              for (const block of message.content) if (block.type === "text" && block.text) onText(block.text);
              return message;
            },
          };
        },
      },
    };
  },
}));

import { runAgent, systemPrompt } from "../src/lib/agent";
import { resetMemoryLimits } from "../src/lib/limits";

const text = (value: string) => ({ stop_reason: "end_turn", content: [{ type: "text", text: value }] });
const toolCall = (input: unknown) => ({
  stop_reason: "tool_use",
  content: [{ type: "tool_use", id: "tu_1", name: "send_contact_request", input }],
});
const contact = { name: "Ada", email: "ada@example.com", message: "Hello" };

function configureContact() {
  vi.stubEnv("RESEND_API_KEY", "re_test");
  vi.stubEnv("CONTACT_TO_EMAIL", "private@example.org");
  vi.stubEnv("CONTACT_FROM_EMAIL", "assistant@mail.example.org");
}

async function run(history = [{ role: "user" as const, content: "hi" }]) {
  let output = "";
  let sent = 0;
  await runAgent(history, "9.9.9.9", { onText: (d) => (output += d), onContactSent: () => sent++ });
  return { output, sent };
}

beforeEach(() => {
  queue.length = 0;
  calls.length = 0;
  resetMemoryLimits();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("systemPrompt", () => {
  it("never contains the destination address", () => {
    configureContact();
    expect(systemPrompt(true)).not.toContain("private@example.org");
    expect(systemPrompt(false)).not.toContain("send_contact_request");
  });
});

describe("runAgent", () => {
  it("streams a plain answer and offers no tool when contact is unconfigured", async () => {
    queue.push(text("Alex works at Example Co."));
    const { output } = await run();
    expect(output).toBe("Alex works at Example Co.");
    expect(calls).toHaveLength(1);
    expect(calls[0].tools).toEqual([]);
  });

  it("forwards a contact request and returns the result to the model", async () => {
    configureContact();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal("fetch", fetchMock);
    queue.push(toolCall(contact), text("Sent."));

    const { output, sent } = await run();

    expect(sent).toBe(1);
    expect(output).toBe("Sent.");
    const email = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(email.to).toEqual(["private@example.org"]);
    expect(email.reply_to).toBe("ada@example.com");

    const followUp = calls[1].messages as Array<{ role: string; content: Array<Record<string, unknown>> }>;
    const result = followUp[followUp.length - 1].content[0];
    expect(result).toMatchObject({ type: "tool_result", tool_use_id: "tu_1", is_error: false });
    // The model is told it was delivered, never where to.
    expect(JSON.stringify(calls)).not.toContain("private@example.org");
  });

  it("does not send when the model supplies invalid details", async () => {
    configureContact();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    queue.push(toolCall({ ...contact, email: "nope" }), text("Could you check that address?"));

    const { sent } = await run();

    expect(sent).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
    const followUp = calls[1].messages as Array<{ content: Array<Record<string, unknown>> }>;
    expect(followUp[followUp.length - 1].content[0]).toMatchObject({ is_error: true });
  });

  it("stops forwarding once the per-visitor contact limit is reached", async () => {
    configureContact();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal("fetch", fetchMock);
    for (let i = 0; i < 3; i++) {
      queue.push(toolCall(contact), text("ok"));
      await run();
    }
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("gives up after a bounded number of model calls", async () => {
    configureContact();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200 }));
    for (let i = 0; i < 10; i++) queue.push(toolCall(contact));
    await run();
    expect(calls).toHaveLength(3);
  });

  it("replaces a refusal with a fixed message", async () => {
    queue.push({ stop_reason: "refusal", content: [] });
    const { output } = await run();
    expect(output).toContain("can't help with that");
  });
});
