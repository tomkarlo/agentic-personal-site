/** Largest chat request body accepted. A full 20-message conversation is well under this. */
export const MAX_BODY_BYTES = 100_000;

export type Rejection = { status: number; error: string };

/**
 * Rejects chat requests a browser on another site could be made to send.
 *
 * Requiring a JSON content type means a cross-site page cannot post without a
 * CORS preflight, which this endpoint never approves. The Origin and
 * Sec-Fetch-Site checks refuse cross-site requests outright. Clients that are
 * not browsers send neither header and are left to the rate limits.
 */
export function guardChatRequest(headers: Headers): Rejection | null {
  const type = (headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") return { status: 415, error: "Send JSON." };

  const fetchSite = headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin") return { status: 403, error: "Cross-site requests are not allowed." };

  const origin = headers.get("origin");
  if (origin) {
    let originHost: string;
    try {
      originHost = new URL(origin).host;
    } catch {
      return { status: 403, error: "Cross-site requests are not allowed." };
    }
    if (originHost !== headers.get("host")) return { status: 403, error: "Cross-site requests are not allowed." };
  }

  if (Number(headers.get("content-length")) > MAX_BODY_BYTES) return { status: 413, error: "Request too large." };
  return null;
}
