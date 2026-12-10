import { handleConversation } from "@/lib/poppy-conversations";

export const maxDuration = 60;

/** Personal Agent Protocol: close a conversation (spec 8.12). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handleConversation(request, (await params).id, "close");
}
