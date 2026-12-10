import { handleConversation } from "@/lib/poppy-conversations";

export const maxDuration = 60;

/** Personal Agent Protocol: start a conversation (spec 8.3). */
export function POST(request: Request) {
  return handleConversation(request);
}
