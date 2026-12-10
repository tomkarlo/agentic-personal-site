# Agentic personal site

A personal website with an AI assistant built in. Visitors can ask it about your background, get pointed
to the right link, and leave a message that's emailed to you, without your email address ever appearing
on the page or reaching the model.

Created by Tom Karlo. See it running at **[karlo.org](https://karlo.org)**.

Next.js 16 (App Router, TypeScript, Tailwind 4) on Vercel, with Claude as the model. No database.

## What you get

- **A profile page** generated from one file: bio, track record, education, speaking, patents and links,
  in collapsible sections that stay in the HTML for search engines.
- **A chat assistant** that answers only from your profile, declines off-topic requests, doesn't invent
  opinions, and offers to take a message only when a visitor asks to reach you.
- **Contact forwarding** by email through Resend, with per-visitor and daily caps.
- **Cost and abuse controls**: per-IP and site-wide limits in Redis that fail closed, a cross-site request
  guard, a request size cap, a per-conversation message limit and a kill switch.
- **Search and AI visibility**: `ProfilePage` structured data, a sitemap, `/llms.txt`, and generated
  preview cards and icons.
- **An agent-to-agent endpoint**: people's own AI agents can find your site and talk to your assistant
  directly, using [Personal Agent Protocol](https://personalagentprotocol.org) 1.0, instead of driving a
  browser on your page. On by default.

## Make it yours

Everything about the person lives in **`src/content/profile.ts`**. It ships with a fictional person,
Alex Example; replace all of it.

| To change | Edit |
|---|---|
| Name, bio, roles, links, interests, pronouns | `src/content/profile.ts` |
| Your photo | Put a square image in `public/` and point `PHOTO` at it |
| Colours | The variables at the top of `src/app/globals.css` (light and dark) |
| Fonts | The two `next/font/google` imports in `src/app/layout.tsx` |
| Preview card and icon colours | `src/app/opengraph-image.tsx`, `src/app/icon.tsx` |
| How the assistant behaves | `systemPrompt()` in `src/lib/agent.ts` |
| Limits | Environment variables (see `.env.example`) |

Some things to know about the content file:

- **Everything in it is public.** The page shows it and the assistant repeats it. Never put contact
  details or anything private there.
- **`links` and `assistantLinks` are the only URLs the assistant may give out.** Anything else it says is
  shown as plain text, not a link.
- **`interests`, `boards`, `positioning` and `availability` are assistant-only**; they don't appear on the
  page.
- **Bump `LAST_UPDATED`** when you edit it; search engines read the date.

## Set up

You'll need accounts with [Vercel](https://vercel.com), [Anthropic](https://console.anthropic.com),
[Upstash](https://upstash.com) (through Vercel) and, for contact forwarding, [Resend](https://resend.com).

1. **Fork or copy this repo**, edit `src/content/profile.ts` and add your photo.
2. **Run it locally** (optional):
   ```bash
   npm install
   cp .env.example .env.local   # add at least ANTHROPIC_API_KEY
   npm run dev
   ```
3. **Import the repo at [vercel.com/new](https://vercel.com/new).** Keep the default settings.
4. **Add `ANTHROPIC_API_KEY`** under Settings → Environment Variables. Create a key just for this site and
   **set a monthly spend limit on it** in the Anthropic Console. That limit is the only cap that survives a
   bug in this code.
5. **Attach Upstash Redis** from the project's Storage tab, connected to Production. It holds the rate
   limits and personal agents' conversations. Without it the assistant and the agent endpoint refuse to run
   in production, by design. To check it's live, look for `x-rate-store: redis` on
   a `/api/chat` response.
6. **Set up contact forwarding** (optional). In Resend, verify a sending subdomain such as
   `send.yourdomain.com`, then set `RESEND_API_KEY`, `CONTACT_TO_EMAIL` and `CONTACT_FROM_EMAIL`. Without
   them the assistant points visitors to your profiles instead.
7. **Add your domain** under Settings → Domains. Change only the web records at your DNS host; leave your
   mail records (MX, SPF, DKIM, DMARC) alone.
8. **Redeploy** after any environment variable change.

The build runs type checks, lint and tests first, and a failure stops the deploy.

## What it costs to run

By default the assistant uses `claude-sonnet-5-5` at low effort and allows 150 messages a day across the
whole site. A typical short answer costs about 1 to 3 cents; a message that hits every cap costs about 8
cents, so the worst case is roughly $12 a day if the site-wide cap is reached every day. These are
estimates from the configured limits, not measurements; check current
[pricing](https://platform.claude.com/docs/en/about-claude/pricing). Lower `DAILY_MESSAGE_CAP` to lower
the ceiling.

Personal agents talking to your assistant share the same daily cap; they don't add to the ceiling.

Vercel's Hobby plan, Upstash's free tier and Resend's free tier are enough for a personal site.

## How it works

```
src/content/profile.ts     everything the page shows and the assistant knows (public only)
src/app/page.tsx           the home page, with ProfilePage structured data
src/app/api/chat/route.ts  chat endpoint: request guard -> limits -> agent -> streamed NDJSON
src/lib/agent.ts           system prompt, contact tool, bounded tool loop
src/lib/contact.ts         validates and emails a contact request through Resend
src/lib/limits.ts          per-IP and site-wide caps in Upstash Redis; fail closed
src/lib/chat-input.ts      reduces the browser's request to plain-text turns
src/lib/request-guard.ts   refuses cross-site and oversized chat requests
src/lib/poppy.ts           Personal Agent Protocol discovery, profile and tasks documents
src/lib/poppy-session.ts   verifies a personal agent's signed Session header
src/lib/poppy-conversations.ts  the conversation endpoint personal agents talk to
src/lib/kv.ts              conversation storage in Upstash Redis
src/components/chat.tsx    chat UI
test/                      vitest
```

### Safety properties

- **Your address stays private.** It exists only in `CONTACT_TO_EMAIL`, never in a prompt or a tool result,
  so the model cannot reveal it.
- **The browser sends plain text only.** Tool calls and their results stay on the server.
- **Contact emails are plain text**, go to one fixed recipient, and are capped per visitor and per day.
- **`/api/chat` accepts only same-origin JSON requests up to 100 KB.** Every response carries a content
  security policy and frame, sniffing and referrer headers (`next.config.ts`).
- **Limits fail closed.** If Redis is unreachable, the assistant says it's unavailable instead of running
  unmetered.
- **`SITE_MODE=paused`** makes `/api/chat` refuse before reaching the model. The rest of the page stays up.

### Talking to personal agents

More people now hand tasks to their own AI agent ("find out what Alex works on", "ask Alex for a call").
This site speaks [Personal Agent Protocol](https://personalagentprotocol.org/docs/1.0/spec) (Poppy) 1.0,
an open protocol that lets those agents find a site, see what it offers, and use it properly instead of
scraping the page or clicking through it.

What an agent finds here:

| URL | What it is |
|---|---|
| `/.well-known/poppy.json` | discovery: names the site's owner, lists the conversation endpoint and one API, and asks agents not to browse (`web.disabled`) |
| `/api/poppy/conversations` | the conversation endpoint: the agent talks to your assistant, which can answer questions and pass a message to you |
| `/openapi.json` | OpenAPI description of the profile API |
| `/api/profile` | your profile as JSON (GET only) |
| `/api/poppy/tasks` | what agents can't do here: scheduling, sign-in and account changes |

**What a conversation looks like.** The agent sends a message such as "The user wants to know what Alex
works on now", and your assistant replies, exactly as it would to someone on the page. If the person wants
to get in touch, the agent can give their name, email and message, and your assistant emails it to you as
usual; the email notes which agent relayed it. If the agent asks for a person, it's told no one can join live
and offered a message instead. If the person wants to type for themselves, the agent can open a "Direct
Conversation", which the endpoint supports.

**How agents are checked.** Every request carries a signed `Poppy-Session` header, which the endpoint
verifies before doing anything (spec 5.3):

- It fetches the agent's public client document from its `client_id` URL, and its public keys from the
  `jwks_uri` listed there. These fetches are HTTPS only, follow no redirects, refuse private and loopback
  addresses, and are limited in size and time.
- It checks the agent's delegation (signed with ES256 or PS384) with those keys, then the per-request
  Session JWT (ES256) with the delegated key, and that the JWT names this site (`aud`), this exact request
  (`htm`, `htu`) and the last minute (`iat`).
- Anything that fails gets `invalid_session`. Requests that carry an access token are refused, because the
  site has no sign-in.

**Limits.** The page chat's limits apply, counted per agent and per person, and every protocol request is
also capped per IP before any of the checks above run. A conversation closes after 20 messages, and
conversations are kept in Redis for seven days.

**What the description says.** The discovery document's `organization.name` is your name, which is the
protocol's display name for whoever runs the site. So the assistant's description leads with "An AI
assistant on Alex Example's website, not Alex themselves", to stop agents telling their user they're about
to chat with you personally. It's generated from `src/content/profile.ts`.

**What it doesn't do.** There's no sign-in and no OAuth issuer:
`/.well-known/oauth-protected-resource` returns 404 on purpose, which the spec reads as "no sign-in".
Events are returned as JSON; streaming is optional in the spec and not offered. `web.disabled` states a
preference; the protocol can't stop an agent browsing the page, and the page chat still works for it.

**Turning it off.** Set `PERSONAL_AGENT_PROTOCOL=off` and redeploy. Every endpoint above then returns
404, which tells agents the site doesn't take part.

Later 1.x versions of the protocol are designed not to break 1.0. The implementation is in
`src/lib/poppy.ts`, `poppy-session.ts` and `poppy-conversations.ts`, and `test/poppy-conversations.test.ts`
plays a real agent, with generated keys and signed requests.

## Licence

[MIT](LICENSE). Created by [Tom Karlo](https://karlo.org).
