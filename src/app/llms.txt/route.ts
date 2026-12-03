import { LAST_UPDATED, SITE_URL, education, links, patents, boards, patentsNote, person, roles, speaking } from "@/content/profile";

/**
 * /llms.txt: a plain-text summary of the site for language models, in the
 * llms.txt convention (a title, a one-line summary, then linked sections).
 */
export function GET() {
  const lines = [
    `# ${person.name}`,
    "",
    `> ${person.bio[0]}`,
    "",
    ...person.bio.slice(1).flatMap((paragraph) => [paragraph, ""]).slice(0, -1),
    "",
    `Also known as: ${person.alternateNames.join(", ")}. Last updated: ${LAST_UPDATED}.`,
    "",
    "## Career",
    "",
    ...roles.map((role) => {
      const where = role.location ? `, ${role.location}` : "";
      return `- ${role.company}: ${role.title} (${role.period}${where}). ${role.summary ?? role.details[role.details.length - 1]}`;
    }),
    "",
    "## Education",
    "",
    ...education.map((entry) => `- ${entry}`),
    "",
    "## Patents",
    "",
    ...patents.map((patent) => `- [${patent.number}](${patent.url}): ${patent.title} (${patent.date})`),
    "",
    patentsNote,
    "",
    "## Speaking",
    "",
    ...speaking.map((entry) => `- ${entry}`),
    "",
    "## Board and advisory roles",
    "",
    ...boards.map((entry) => `- ${entry}`),
    "",
    "## Links",
    "",
    `- [${person.name}](${SITE_URL}): This site.`,
    ...links.map((link) => `- [${link.label}](${link.url}): ${link.description}`),
    "",
  ];
  return new Response(lines.join("\n"), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
