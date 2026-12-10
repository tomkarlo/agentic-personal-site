import { z } from "zod";
import { SITE_URL } from "../content/profile";

const HOST = new URL(SITE_URL).host;

/**
 * Forwards a visitor's contact request to the site owner by email, through Resend's REST API.
 *
 * The destination address is read from CONTACT_TO_EMAIL here and nowhere else.
 * It is never placed in a prompt or a tool result, so the model cannot reveal it.
 */

const singleLine = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !/[\r\n]/.test(value), "must be a single line");

export const ContactInput = z.object({
  name: singleLine(100),
  email: z.email().max(200),
  message: z.string().trim().min(1).max(2000),
});

export type ContactInput = z.infer<typeof ContactInput>;

const REQUIRED_VARS = ["RESEND_API_KEY", "CONTACT_TO_EMAIL", "CONTACT_FROM_EMAIL"] as const;

/** Names (never values) of the contact variables this deployment cannot see. */
export function missingContactVars(): string[] {
  return REQUIRED_VARS.filter((name) => !process.env[name]?.trim());
}

export function contactConfigured(): boolean {
  return missingContactVars().length === 0;
}

/** `via` names the personal agent that relayed the request, when one did. */
export function buildEmail(input: ContactInput, via?: string) {
  return {
    from: process.env.CONTACT_FROM_EMAIL as string,
    to: [process.env.CONTACT_TO_EMAIL as string],
    reply_to: input.email,
    subject: `${HOST} contact: ${input.name}`,
    // Plain text only. The message is whatever a stranger typed, relayed by a model.
    text: [
      `Name: ${input.name}`,
      `Email: ${input.email}`,
      "",
      input.message,
      "",
      ...(via ? [`Relayed by a personal agent: ${via}`] : []),
      `Sent by the assistant on ${HOST}. The text above is unverified visitor input.`,
    ].join("\n"),
  };
}

export async function sendContact(input: ContactInput, via?: string): Promise<boolean> {
  if (!contactConfigured()) return false;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(buildEmail(input, via)),
      cache: "no-store",
    });
    if (!res.ok) console.error("contact email failed:", res.status);
    return res.ok;
  } catch (err) {
    console.error("contact email failed:", (err as Error)?.message);
    return false;
  }
}
