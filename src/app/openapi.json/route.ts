import { openApiDocument, poppyResponse } from "@/lib/poppy";

/** OpenAPI description of the read-only profile API, listed in poppy.json. */
export function GET() {
  return poppyResponse(openApiDocument);
}
