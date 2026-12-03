import Image from "next/image";
import { Chat } from "@/components/chat";
import {
  LAST_UPDATED,
  PHOTO,
  SITE_URL,
  assistantLinks,
  education,
  links,
  patents,
  patentsNote,
  person,
  profiles,
  roles,
  schools,
  speaking,
  suggestions,
} from "@/content/profile";

const allowedHosts = [...[...links, ...assistantLinks].map((link) => new URL(link.url).hostname), new URL(SITE_URL).hostname];

const jsonLd = {
  "@context": "https://schema.org",
  "@type": "ProfilePage",
  url: SITE_URL,
  name: `${person.name}: ${person.title}`,
  dateModified: `${LAST_UPDATED}T00:00:00Z`,
  mainEntity: {
    "@type": "Person",
    "@id": `${SITE_URL}/#person`,
    name: person.name,
    image: {
      "@type": "ImageObject",
      url: `${SITE_URL}${PHOTO.src}`,
      width: PHOTO.width,
      height: PHOTO.height,
      caption: PHOTO.alt,
    },
    alternateName: person.alternateNames,
    description: person.bio.join(" "),
    url: SITE_URL,
    jobTitle: person.title,
    worksFor: { "@type": "Organization", name: person.employer, url: person.employerUrl },
    address: { "@type": "PostalAddress", addressLocality: person.location, addressCountry: person.country },
    alumniOf: schools.map((name) => ({ "@type": "CollegeOrUniversity", name })),
    knowsAbout: person.topics,
    sameAs: profiles,
  },
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <details className="group rounded-xl border border-line bg-panel open:shadow-sm">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 rounded-xl px-5 py-4 outline-none focus-visible:ring-2 focus-visible:ring-accent [&::-webkit-details-marker]:hidden">
        <h2 className="font-display text-lg font-semibold transition-colors group-hover:text-accent">{title}</h2>
        <span
          aria-hidden="true"
          className="grid size-6 shrink-0 place-items-center rounded-full bg-accent-soft text-accent transition-transform group-open:rotate-45"
        >
          <svg viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M8 3v10M3 8h10" strokeLinecap="round" />
          </svg>
        </span>
      </summary>
      <div className="px-5 pb-5">{children}</div>
    </details>
  );
}

export default function Home() {
  const featured = roles.filter((role) => role.summary);
  // Link the first mention of the employer in the tagline.
  const [taglineBefore, ...taglineRest] = person.tagline.split(person.employer);
  const taglineAfter = taglineRest.join(person.employer);

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-12 sm:px-6 sm:py-16">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />

      <header className="flex flex-col gap-6 sm:flex-row sm:items-end sm:gap-8">
        <Image
          src={PHOTO.src}
          width={PHOTO.width}
          height={PHOTO.height}
          alt={PHOTO.alt}
          preload
          sizes="(min-width: 640px) 160px, 112px"
          className="size-28 shrink-0 rounded-2xl object-cover shadow-md sm:size-40"
        />
        <div className="min-w-0">
          <p className="inline-flex items-center gap-2 rounded-full bg-accent-soft px-3 py-1 text-xs font-medium text-accent">
            {person.location} · {person.employer}
          </p>
          <h1 className="mt-3 font-display text-4xl font-semibold sm:text-6xl">{person.name}</h1>
        </div>
      </header>
      <p className="mt-6 max-w-2xl text-lg leading-relaxed text-muted sm:text-xl">
        {taglineBefore}
        {taglineRest.length > 0 && (
          <a href={person.employerUrl} className="font-medium text-foreground underline decoration-accent decoration-2 underline-offset-4 hover:text-accent">
            {person.employer}
          </a>
        )}
        {taglineAfter}
      </p>

      <section aria-label="Chat with the assistant" className="mt-10">
        <Chat suggestions={suggestions} allowedHosts={allowedHosts} name={person.firstName} />
      </section>

      {/* Collapsed by default to keep the page short. The content stays in the HTML, so search
          engines and language models still read it; <details> needs no JavaScript. */}
      <div className="mt-12 space-y-3">
        <Section title={`About ${person.name}`}>
          {person.bio.map((paragraph) => (
            <p key={paragraph} className="mt-3 leading-relaxed">
              {paragraph}
            </p>
          ))}
        </Section>
        <Section title={`What I do at ${person.employer}`}>
          {person.now.map((paragraph) => (
            <p key={paragraph} className="mt-3 leading-relaxed">
              {paragraph}
            </p>
          ))}
        </Section>
        {featured.length > 0 && (
          <Section title="Track record">
            <ol className="relative mt-2 space-y-6 border-l-2 border-accent-soft pl-5">
              {featured.map((role) => (
                <li key={role.company} className="relative">
                  <span aria-hidden="true" className="absolute -left-[27px] top-1.5 size-3 rounded-full bg-accent" />
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                    <h3 className="font-semibold">{role.company}</h3>
                    <p className="text-sm text-muted">{role.period}</p>
                  </div>
                  <p className="text-sm text-muted">{role.title}</p>
                  <p className="mt-1.5 leading-relaxed">{role.summary}</p>
                </li>
              ))}
            </ol>
          </Section>
        )}
        {education.length > 0 && (
          <Section title="Education">
            <ul className="mt-3 space-y-2 leading-relaxed">
              {education.map((entry) => (
                <li key={entry}>{entry}</li>
              ))}
            </ul>
          </Section>
        )}
        {patents.length > 0 && (
          <Section title="Patents">
            <ul className="mt-3 space-y-2 leading-relaxed">
              {patents.map((patent) => (
                <li key={patent.number}>
                  <a href={patent.url} rel="noopener" className="underline decoration-accent underline-offset-4 hover:text-accent">
                    {patent.number}
                  </a>
                  : {patent.title} <span className="text-muted">({patent.date})</span>
                </li>
              ))}
            </ul>
            {patentsNote && <p className="mt-3 text-sm text-muted">{patentsNote}</p>}
          </Section>
        )}
        {speaking.length > 0 && (
          <Section title="Speaking">
            <ul className="mt-3 space-y-2 leading-relaxed">
              {speaking.map((entry) => (
                <li key={entry}>{entry}</li>
              ))}
            </ul>
          </Section>
        )}
      </div>

      <footer className="mt-12 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line pt-6 text-sm text-muted">
        {links.map((link) => (
          <a key={link.url} href={link.url} rel="me noopener" className="hover:text-accent">
            {link.label}
          </a>
        ))}
        <a href="/privacy" className="hover:text-accent">
          Privacy
        </a>
      </footer>
    </main>
  );
}
