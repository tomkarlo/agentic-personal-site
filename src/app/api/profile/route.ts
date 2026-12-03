import { profileDocument, poppyResponse } from "@/lib/poppy";

/** Read-only public profile. GET only: there is no handler for any method that writes. */
export function GET() {
  return poppyResponse(profileDocument);
}
