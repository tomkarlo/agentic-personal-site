import { handleConversation } from "@/lib/poppy-conversations";

export const maxDuration = 60;

/** Personal Agent Protocol: read a conversation's events (spec 8.5). */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handleConversation(request, (await params).id, "events");
}
