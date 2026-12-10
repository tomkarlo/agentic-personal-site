import { handleConversation } from "@/lib/poppy-conversations";

export const maxDuration = 60;

/** Personal Agent Protocol: send a message (spec 8.3). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handleConversation(request, (await params).id, "messages");
}
