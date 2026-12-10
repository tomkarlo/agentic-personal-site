import { handleConversation } from "@/lib/poppy-conversations";

export const maxDuration = 60;

/** Personal Agent Protocol: withdraw a request for a person (spec 8.9). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handleConversation(request, (await params).id, "handoff/cancel");
}
