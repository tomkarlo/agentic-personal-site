import { LAST_UPDATED, PHOTO, SITE_URL, education, links, patents, boards, patentsNote, person, roles, speaking } from "../content/profile";

/**
 * Personal Agent Protocol ("Poppy") version 1.0, in read-only form.
 * Spec: https://personalagentprotocol.org/docs/1.0/spec
 *
 * What this site offers a personal agent:
 *   - discovery at /.well-known/poppy.json (spec section 3)
 *   - the website, browsed as a signed-out visitor (section 6). That includes
 *     the chat assistant and sending a contact request through it.
 *   - one read-only API, described in OpenAPI (section 7)
 *   - a tasks document listing what is deliberately not offered (section 9)
 *
 * What it does not offer: sign-in, a protocol conversation endpoint, or any
 * API operation that writes, sends or changes anything. There is no OAuth
 * issuer, so /.well-known/oauth-protected-resource is left to return 404,
 * which the spec (3.2) defines as "no issuer". Every response is the same for
 * every caller, so the Poppy-Session header agents send is accepted and
 * ignored (5.3).
 */

export const POPPY_VERSION = "1.0";

/**
 * On by default. Set PERSONAL_AGENT_PROTOCOL=off and redeploy to remove every
 * endpoint below; they then return 404, which tells agents the site doesn't
 * take part.
 */
export const POPPY_ENABLED = (process.env.PERSONAL_AGENT_PROTOCOL || "on").toLowerCase() !== "off";

/** Serves a protocol document, or 404 when the protocol is switched off. */
export function poppyResponse(body: () => unknown): Response {
  return POPPY_ENABLED ? Response.json(body()) : new Response("Not found", { status: 404 });
}

const DOMAIN = new URL(SITE_URL).host;
export const OPENAPI_URL = `${SITE_URL}/openapi.json`;
export const TASKS_URL = `${SITE_URL}/api/poppy/tasks`;
export const PROFILE_OPERATION_ID = "getProfile";

export function poppyDocument() {
  return {
    protocol_version: POPPY_VERSION,
    organization: { name: person.name, domain: DOMAIN, logo_uri: `${SITE_URL}${PHOTO.src}` },
    // No browser_session_endpoint: agents browse as ordinary signed-out visitors.
    web: {},
    apis: [
      {
        type: "openapi",
        url: OPENAPI_URL,
        description: `Read-only public profile of ${person.name}: current role, career history, education, patents, speaking and links.`,
      },
    ],
    tasks: { endpoint: TASKS_URL },
  };
}

export function profileDocument() {
  return {
    name: person.name,
    alternate_names: person.alternateNames,
    summary: person.bio.join(" "),
    location: person.location,
    current_role: { title: person.title, employer: person.employer, since: person.since },
    roles: roles.map((role) => ({
      company: role.company,
      title: role.title,
      period: role.period,
      location: role.location ?? null,
      details: role.details,
    })),
    education,
    patents: patents.map((patent) => ({ ...patent })),
    patents_note: patentsNote,
    speaking,
    boards,
    links: [{ label: person.name, url: SITE_URL, description: "This site." }, ...links],
    last_updated: LAST_UPDATED,
  };
}

/**
 * Tasks not offered to personal agents. Contacting the site owner and using the chat
 * assistant are deliberately absent from this list: an agent may do both on
 * the website, in its browser, exactly as a visitor would (the `web` channel).
 * They are not exposed as API operations, so the API itself stays read-only.
 */
export function tasksDocument() {
  return {
    excluded_tasks: [
      {
        task: `Schedule a meeting or call with ${person.name}`,
        alternative: {
          instructions: `Nothing here can see ${person.name}'s calendar or book time. Use the chat assistant on the home page to send ${person.pronouns.object} a message asking for a meeting.`,
          references: [{ type: "web", url: SITE_URL }],
        },
      },
      { task: "Sign in, or create or change any information" },
    ],
  };
}

const stringArray = { type: "array", items: { type: "string" } };

export function openApiDocument() {
  return {
    openapi: "3.1.0",
    info: {
      title: `${person.name}: public profile`,
      version: "1.0.0",
      description: `Read-only facts about ${person.name}, a product manager at ${person.employer}. One operation, no authentication, nothing can be changed through this API. The same content is published as a web page at ${SITE_URL}, where the chat assistant can also answer questions and pass a message on.`,
    },
    servers: [{ url: SITE_URL }],
    paths: {
      "/api/profile": {
        get: {
          operationId: PROFILE_OPERATION_ID,
          summary: `Get ${person.name}'s public professional profile`,
          description: `Use this to answer questions about who ${person.name} is, where ${person.pronouns.subject} work${person.pronouns.subject === "they" ? "" : "s"} now, ${person.pronouns.possessive} past roles, education, patents and speaking, or to find his public links. Returns the whole profile in one response; there are no parameters.`,
          responses: {
            "200": {
              description: "The profile.",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["name", "summary", "current_role", "roles", "links", "last_updated"],
                    properties: {
                      name: { type: "string" },
                      alternate_names: stringArray,
                      summary: { type: "string" },
                      location: { type: "string" },
                      current_role: {
                        type: "object",
                        properties: {
                          title: { type: "string" },
                          employer: { type: "string" },
                          since: { type: "string" },
                        },
                      },
                      roles: {
                        type: "array",
                        description: "Career history, most recent first.",
                        items: {
                          type: "object",
                          properties: {
                            company: { type: "string" },
                            title: { type: "string" },
                            period: { type: "string" },
                            location: { type: ["string", "null"] },
                            details: stringArray,
                          },
                        },
                      },
                      education: stringArray,
                      patents: {
                        type: "array",
                        items: {
                          type: "object",
                          properties: {
                            number: { type: "string" },
                            title: { type: "string" },
                            date: { type: "string" },
                            url: { type: "string", format: "uri" },
                          },
                        },
                      },
                      patents_note: { type: "string" },
                      speaking: stringArray,
                      boards: { ...stringArray, description: "Board and advisory roles." },
                      links: {
                        type: "array",
                        items: {
                          type: "object",
                          properties: {
                            label: { type: "string" },
                            url: { type: "string", format: "uri" },
                            description: { type: "string" },
                          },
                        },
                      },
                      last_updated: { type: "string", format: "date" },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  };
}
