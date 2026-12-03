import { runAgent } from "@/lib/agent";
import { parseChatBody } from "@/lib/chat-input";
import { checkChat, clientIp, lastStore } from "@/lib/limits";
import { MAX_BODY_BYTES, guardChatRequest } from "@/lib/request-guard";

export const maxDuration = 60;

const json = (status: number, error: string) => Response.json({ error }, { status });

export async function POST(request: Request) {
  const rejected = guardChatRequest(request.headers);
  if (rejected) return json(rejected.status, rejected.error);

  // SITE_MODE=paused refuses before anything reaches the model, so a paused
  // site cannot spend anything however the endpoint is called.
  if (process.env.SITE_MODE === "paused") {
    return json(503, "The assistant is switched off at the moment.");
  }
  if (!process.env.ANTHROPIC_API_KEY) {
    return json(503, "The assistant isn't configured yet.");
  }

  let body: unknown;
  try {
    // Read as text first: content-length can be absent or wrong, so the size is checked again here.
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) return json(413, "Request too large.");
    body = JSON.parse(raw);
  } catch {
    return json(400, "Invalid request.");
  }

  const parsed = parseChatBody(body);
  if (!parsed.ok) return json(400, parsed.error);

  const ip = clientIp(request.headers);
  const blocked = await checkChat(ip);
  if (blocked) return json(blocked.status, blocked.message);

  // Newline-delimited JSON events: {type:"delta",text} ... then {type:"done"} or {type:"error",message}.
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: Record<string, unknown>) => controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      try {
        await runAgent(parsed.turns, ip, {
          onText: (text) => send({ type: "delta", text }),
          onContactSent: () => send({ type: "contact_sent" }),
        });
        send({ type: "done" });
      } catch (err) {
        const e = err as { status?: number; message?: string };
        console.error("chat failed:", e?.status, e?.message);
        send({ type: "error", message: "That didn't go through. Please try again." });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
      "X-Rate-Store": lastStore,
    },
  });
}
