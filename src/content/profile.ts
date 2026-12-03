/**
 * Everything about the person this site is for. Edit this file to make the site yours.
 *
 * The page, the chat assistant, /llms.txt, the profile API and the structured
 * data that search engines read are all generated from it, so a fact changed
 * here changes everywhere.
 *
 * Everything in this file is public: the page renders it and the assistant may
 * repeat any of it. Never put contact details or anything private here. The
 * address contact requests are forwarded to lives only in CONTACT_TO_EMAIL.
 *
 * The content below describes a fictional person, Alex Example, so the site
 * works out of the box. Replace all of it.
 */

/** The site's canonical address, with no trailing slash. */
export const SITE_URL = "https://example.com";

/**
 * Headshot, served from /public. Also used in structured data and on the
 * social preview card. A square image of at least 800x800 works best.
 */
export const PHOTO = { src: "/portrait.png", width: 800, height: 800, alt: "Alex Example" };

/** Date the profile content last changed. Update it when you edit this file; search engines read it. */
export const LAST_UPDATED = "2026-12-03";

export const person = {
  name: "Alex Example",
  /** Used in the chat greeting and other short UI text. */
  firstName: "Alex",
  /** How the assistant refers to the person. */
  pronouns: { subject: "they", object: "them", possessive: "their" },
  location: "Lisbon",
  /** Two-letter country code, for structured data. */
  country: "PT",
  title: "Head of Product, Example Co",
  employer: "Example Co",
  employerUrl: "https://example.com",
  since: "March 2024",
  /** First-person line under the name. The employer's name in it becomes a link. */
  tagline:
    "I lead product at Example Co, building tools that help small teams plan, ship and learn faster.",
  /** First-person paragraphs for the "What I do" section. */
  now: [
    "At Example Co I lead a team of designers and engineers working on planning software for teams of five to fifty. Most of my week goes on talking to customers and deciding what not to build.",
    "If you're working on something similar, ask the assistant above or leave your details and I'll get back to you.",
  ],
  /** Browser tab title and search result headline. Lead with the name. */
  seoTitle: "Alex Example: Head of Product, Example Co",
  /** Search result description, about 150 characters. */
  seoDescription:
    "Alex Example leads product at Example Co, building planning tools for small teams. Previously Sample Labs and Placeholder Inc.",
  aboutEmployer: "Example Co makes planning software for small teams.",
  /** For the assistant only: a one-line summary, and whether the person is open to new roles. */
  positioning: "Product leader with ten years' experience in B2B software, from early-stage startups to a public company.",
  availability: "Alex is not looking for a new role at present.",
  /** Other forms of the name, for structured data. */
  alternateNames: ["Alexandra Example"],
  /** Third-person summary: shown on the page and used as the structured-data description. */
  bio: [
    "Alex Example is Head of Product at Example Co, where they lead product for the company's planning tools. They are based in Lisbon.",
    "Before Example Co, Alex Example led the mobile team at Sample Labs and was an early product manager at Placeholder Inc. They studied computer science at the University of Example.",
  ],
  /** Subjects the person is known for, for structured data. */
  topics: ["Product management", "B2B software", "Mobile apps", "Team leadership"],
};

export type Role = {
  company: string;
  title: string;
  period: string;
  location?: string;
  /** One or two sentences for the page. Roles without one are not shown there; the assistant, llms.txt and the API still have them. */
  summary?: string;
  /** Fuller detail for the assistant. */
  details: string[];
};

/** Most recent first. */
export const roles: Role[] = [
  {
    company: "Example Co",
    title: person.title,
    period: "2024 to present",
    location: "Lisbon",
    details: ["Leads product for Example Co's planning tools.", person.aboutEmployer],
  },
  {
    company: "Sample Labs",
    title: "Group Product Manager, Mobile",
    period: "2020 to 2024",
    location: "Berlin",
    summary: "Led the mobile team that rebuilt Sample Labs' apps and doubled weekly active users in two years.",
    details: [
      "Led a team of 4 product managers and 30 engineers across iOS and Android.",
      "Rebuilt the mobile apps from scratch and doubled weekly active users in two years.",
    ],
  },
  {
    company: "Placeholder Inc",
    title: "Product Manager",
    period: "2016 to 2020",
    location: "London",
    summary: "One of the first product managers; launched the company's payments product.",
    details: ["Joined as the third product manager.", "Launched the payments product, which became the company's main source of revenue."],
  },
  {
    company: "Freelance",
    title: "Software developer",
    period: "2014 to 2016",
    details: ["Built websites and small apps for local businesses."],
  },
];

export const education = ["University of Example, BSc in Computer Science"];

/** Institutions from the education list, for structured data (alumniOf). */
export const schools = ["University of Example"];

export type Patent = { number: string; title: string; date: string; url: string };

/** Leave empty to hide the Patents section. */
export const patents: Patent[] = [];

/** Shown under the patents list. Leave empty if not needed. */
export const patentsNote = "";

/** Leave empty to hide the Speaking section. */
export const speaking = [
  "Product Conference Example, 2025: talk on planning for small teams",
  "Mobile Summit Example, 2022: rebuilding an app without losing users",
];

/** Board and advisory roles. Assistant, llms.txt and API only; not shown on the page. */
export const boards: string[] = ["Example Foundation: adviser (2022 to present)."];

/** The person's profiles elsewhere, for structured data (sameAs). Not offered by the assistant unless also in `links`. */
export const profiles = ["https://www.linkedin.com/in/example", "https://github.com/example"];

export type SiteLink = { label: string; url: string; description: string };

/** Shown in the footer, and the URLs the assistant may give out. */
export const links: SiteLink[] = [
  { label: "Example Co", url: "https://example.com", description: "Where Alex works now." },
  { label: "LinkedIn", url: "https://www.linkedin.com/in/example", description: "Alex's full professional profile." },
  { label: "GitHub", url: "https://github.com/example", description: "Alex's public code." },
];

/**
 * Outside work, for the assistant only: not shown on the page or in the API.
 * It mentions these when a visitor asks what the person is into.
 */
export const interests = ["Climbing.", "Cooking.", "Science fiction."];

/** Extra URLs the assistant may give out. Unlike `links`, these are not in the footer. */
export const assistantLinks: SiteLink[] = [];

/** Shown as buttons under the chat greeting. */
export const suggestions = [
  `What does ${person.firstName} do at ${person.employer}?`,
  `What did ${person.firstName} work on before?`,
  "I'd like to get in touch",
];

/** Plain-text rendering of everything above, for the assistant's system prompt. */
export function profileText(): string {
  const lines: string[] = [
    `NAME: ${person.name}`,
    `CURRENT ROLE: ${person.title} at ${person.employer}, since ${person.since}. Based in ${person.location}.`,
    `SUMMARY: ${person.positioning}`,
    `JOB SEARCH: ${person.availability}`,
    "",
    "CAREER (most recent first):",
  ];
  for (const role of roles) {
    const where = role.location ? `, ${role.location}` : "";
    lines.push(`- ${role.company}: ${role.title} (${role.period}${where})`);
    for (const detail of role.details) lines.push(`    ${detail}`);
  }
  lines.push("", "EDUCATION:", ...education.map((e) => `- ${e}`));
  if (patents.length) {
    lines.push("", "PATENTS:", ...patents.map((p) => `- ${p.number}: ${p.title} (${p.date})`));
    if (patentsNote) lines.push(patentsNote);
  }
  if (speaking.length) lines.push("", "SPEAKING:", ...speaking.map((entry) => `- ${entry}`));
  if (boards.length) lines.push("", "BOARD AND ADVISORY ROLES:", ...boards.map((entry) => `- ${entry}`));
  lines.push(
    "",
    "LINKS (the only URLs you may give out):",
    ...[...links, ...assistantLinks].map((l) => `- ${l.label}: ${l.url} (${l.description})`),
  );
  if (interests.length) lines.push("", "INTERESTS OUTSIDE WORK:", ...interests.map((entry) => `- ${entry}`));
  return lines.join("\n");
}
