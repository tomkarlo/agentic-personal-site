import { tasksDocument, poppyResponse } from "@/lib/poppy";

/** Personal Agent Protocol tasks document: what this site chooses not to offer agents. */
export function GET() {
  return poppyResponse(tasksDocument);
}
