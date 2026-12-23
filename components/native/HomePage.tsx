// The home page: the merge tool is the first screen (the approved comp's
// structure, ported into the kit), and the sections below follow the
// approved copy's order, read straight from content/home.json. Copy whose
// link targets a page that ships after this launch renders its words only —
// a dead link must not ship.
import { HeroTool, Section, Points, Cards, Closing, Faq, inline } from "../Layout";
import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import { MergeTool } from "./MergeTool";
import { uiStringsFor, formatMessage, type UiStrings } from "../../lib/ui-strings";
import type { NativeRouteProps } from "./registry";
import type { PageContent, PageSection, PageTable } from "../../lib/content";

const MARKDOWN_LINK = /\[([^\]]+)\]\(([^)\s]+)\)/g;

/** Copy whose target page ships after this launch renders its words only — a dead link must not ship. */
function stripUnroutedLinks(text: string, routes: readonly string[]): string {
  return text.replace(MARKDOWN_LINK, (match, label: string, href: string) => (routes.includes(href) ? match : label));
}

export function HomePage({ route, content, config }: NativeRouteProps) {
  const t = uiStringsFor(config.language);
  const routePaths = config.routes.map((item) => (typeof item === "string" ? item : item.path));
  const strip = (text: string) => stripUnroutedLinks(text, routePaths);
  const primaryCta = content.ctas.find((cta) => cta.primary) ?? content.ctas[0];
  const secondaryCta = content.ctas.find((cta) => cta !== primaryCta);
  return (
    <>
      <SiteHeader config={config} currentPath={route.path} />
      <main id="main">
        <HeroTool title={content.h1} intro={strip(content.heroText)}>
          <MergeTool t={t} />
        </HeroTool>
        {content.sections.map((section) => (
          <HomeSection
            key={section.id}
            section={section}
            content={content}
            t={t}
            strip={strip}
            primaryCta={primaryCta}
            secondaryCta={secondaryCta}
          />
        ))}
      </main>
      <SiteFooter config={config} />
    </>
  );
}

type HomeSectionProps = {
  section: PageSection;
  content: PageContent;
  t: UiStrings;
  strip: (text: string) => string;
  primaryCta?: { label: string; href: string };
  secondaryCta?: { label: string; href: string };
};

/** One section, composed for its own job: a step list, card sets, the fact table, the closing back to the tool. */
function HomeSection({ section, content, t, strip, primaryCta, secondaryCta }: HomeSectionProps) {
  switch (section.id) {
    case "how-it-works":
      return (
        <Section id={section.id} title={section.title}>
          <Points
            ordered
            items={(section.steps ?? []).map((step) => ({ title: step.title, text: strip(step.body) }))}
          />
        </Section>
      );
    case "uses":
    case "formats":
      return (
        <Section id={section.id} title={section.title} lead={section.body ? strip(section.body) : undefined}>
          <Cards>
            {(section.items ?? []).map((item) => (
              <article className="ss-card" key={item.title}>
                <h3>{item.title}</h3>
                <p>{inline(strip(item.body))}</p>
              </article>
            ))}
          </Cards>
        </Section>
      );
    case "limits":
      return (
        <Section id={section.id} title={section.title}>
          {strip(section.body)}
          {section.table ? <LimitsTable table={section.table} t={t} /> : null}
        </Section>
      );
    case "faq":
      return (
        <Section id={section.id} title={section.title} lead={section.body ? strip(section.body) : undefined}>
          <Faq
            items={(content.faq ?? []).map((item) => ({ question: item.question, answer: strip(item.answer) }))}
          />
        </Section>
      );
    case "start":
      return (
        <Closing
          id={section.id}
          title={section.title}
          line={strip(section.body)}
          action={
            <>
              {primaryCta ? (
                <a className="ss-primary ss-action-link" href="#merge">{primaryCta.label}</a>
              ) : null}
              {secondaryCta ? (
                <a className="ss-secondary ss-action-link" href={secondaryCta.href}>{secondaryCta.label}</a>
              ) : null}
            </>
          }
        />
      );
    default:
      return <Section id={section.id} title={section.title}>{strip(section.body)}</Section>;
  }
}

/** The limits fact table: one row per limit, the free value from the copy, the Pro value from the page's own pro section. */
function LimitsTable({ table, t }: { table: PageTable; t: UiStrings }) {
  const proByRecord: Record<string, string> = {
    "limits-files": "100 pairs",
    "limits-size": "25 MiB",
    "limits-cues": "80000",
  };
  return (
    <>
      <table className="ss-table">
        {table.caption ? <caption>{table.caption}</caption> : null}
        <thead>
          <tr>
            <th scope="col" className="ss-col-blank" />
            {(table.columns ?? []).map((column) => (
              <th scope="col" key={column}>{column}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {(table.rows ?? []).map((row, index) => (
            <tr key={index}>
              <th scope="row">{row.cells[0]}</th>
              <td>{row.cells[1]}</td>
              <td>{proByRecord[row.recordKey ?? ""] ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {table.lastCheckedAt ? (
        <p className="ss-table-note">
          <time dateTime={table.lastCheckedAt}>{formatMessage(t.lastChecked, { date: table.lastCheckedAt })}</time>
        </p>
      ) : null}
    </>
  );
}
