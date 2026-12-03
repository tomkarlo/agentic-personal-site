import type { Metadata } from "next";
import Link from "next/link";
import { person } from "@/content/profile";

export const metadata: Metadata = { title: "Privacy", alternates: { canonical: "/privacy" } };

export default function Privacy() {
  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-14 sm:px-6 sm:py-20">
      <h1 className="text-3xl font-semibold tracking-tight">Privacy</h1>
      <div className="mt-6 space-y-4 leading-relaxed">
        <p>
          This is the personal site of {person.name}. The assistant on the home page is an AI system. What you type is sent
          to Anthropic, which provides the model, in order to generate a reply.
        </p>
        <p>
          Conversations are not stored by this site. Your messages are kept in your browser for the length of your
          visit and disappear when you close or reload the page.
        </p>
        <p>
          If you ask the assistant to pass your details to {person.firstName}, your name, email address and message are emailed to {person.pronouns.object}
          through Resend, an email delivery service, and {person.pronouns.subject} will use them only to reply to you. To have them deleted,
          ask in your reply or send another message through the assistant.
        </p>
        <p>
          To prevent abuse, the site keeps a short-lived count of requests per IP address, which expires within a day.
          Page views are measured with Vercel Analytics, which does not use cookies.
        </p>
      </div>
      <p className="mt-10 text-sm">
        <Link href="/" className="underline underline-offset-2">
          Back to home
        </Link>
      </p>
    </main>
  );
}
