import { poppyDocument, poppyResponse } from "@/lib/poppy";

/** Personal Agent Protocol discovery document. See src/lib/poppy.ts. */
export function GET() {
  return poppyResponse(poppyDocument);
}
