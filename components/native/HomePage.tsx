// The home page: the merge tool is the first screen (HeroTool holds the one
// headline line and the tool; its intro reads below), the material then flows
// in one reading column, and the page closes back at the tool. Sections come
// from content/home.json in the array's order. When copy ever sets aside
// panels again (ASIDE_SECTIONS below), they return to the comp's row layout;
// with none, the row would only reserve an empty side column, so the page
// stays one column.
import { HeroTool, Section, Points, Cards, Closing, inline } from "../Layout";
import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import { MergeTool } from "./MergeTool";
import { uiStringsFor, formatMessage, type UiStrings } from "../../lib/ui-strings";
import { ENTRY_OFFER } from "../../lib/offers";
import type { NativeRouteProps } from "./registry";
import type { PageContent, PageSection, PageTable } from "../../lib/content";

const MARKDOWN_LINK = /\[([^\]]+)\]\(([^)\s]+)\)/g;

/** Copy whose target page ships after this launch renders its words only — a dead link must not ship. Outbound sources (http/https) are links already, not pages to ship. */
function stripUnroutedLinks(text: string, routes: readonly string[]): string {
  return text.replace(MARKDOWN_LINK, (match, label: string, href: string) =>
    routes.includes(href) || /^https?:\/\//i.test(href) ? match : label,
  );
}

// The approved comp sets these three beside the reading column; the rest of
// the sections flow in the column and the closing comes after the row.
const ASIDE_SECTIONS = new Set<string>([]);
const CLOSING_SECTION = "start-merging";

export function HomePage({ route, content, config }: NativeRouteProps) {
  const t = uiStringsFor(config.language);
  const routePaths = config.routes.map((item) => (typeof item === "string" ? item : item.path));
  const strip = (text: string) => stripUnroutedLinks(text, routePaths);
  const primaryCta = content.ctas.find((cta) => cta.primary) ?? content.ctas[0];
  const secondaryCta = content.ctas.find((cta) => cta !== primaryCta);
  const closing = content.sections.find((section) => section.id === CLOSING_SECTION);
  // The tool's example pair reads here, below the hero intro and off the
  // first screen: MergeTool portals its demo into this slot once mounted.
  return (
    <>
      <SiteHeader config={config} currentPath={route.path} />
      <main id="main">
        <HeroTool id="merge" title={content.h1} intro={strip(content.heroText)}>
          <MergeTool t={t} offer={ENTRY_OFFER} demoSlot=".ss-tool-demo-slot" />
        </HeroTool>
        <div className="ss-tool-demo-slot" />
        <div className={content.sections.some((section) => ASIDE_SECTIONS.has(section.id)) ? "ss-band-row" : "ss-band-flow"}>
          {content.sections
            .filter((section) => section.id !== CLOSING_SECTION)
            .map((section) => (
              <HomeSection
                key={section.id}
                section={section}
                content={content}
                t={t}
                strip={strip}
                primaryCta={primaryCta}
                secondaryCta={secondaryCta}
                placement={ASIDE_SECTIONS.has(section.id) ? "ss-band-aside" : "ss-band-main"}
              />
            ))}
        </div>
        {closing ? (
          <HomeSection
            section={closing}
            content={content}
            t={t}
            strip={strip}
            primaryCta={primaryCta}
            secondaryCta={secondaryCta}
          />
        ) : null}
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
  placement?: string;
};

/** One section, composed for its own job: the step list, the prep tips, the sample and format tables, the trust panels, the closing back to the tool. */
function HomeSection({ section, content, t, strip, primaryCta, secondaryCta, placement }: HomeSectionProps) {
  const points = (section.items ?? []).map((item) => ({ title: item.title, text: inline(strip(item.body)) }));
  switch (section.id) {
    case "how-it-works":
      return (
        <Section id={section.id} title={section.title} className={placement}>
          <Points
            ordered
            items={(section.steps ?? []).map((step) => ({ title: step.title, text: inline(strip(step.body)) }))}
          />
        </Section>
      );
    case "who-its-for":
      return (
        <Section id={section.id} title={section.title} lead={strip(section.body)} className={placement}>
          <figure className="ss-figure">
            <img
              src="/images/merge-moment.png"
              alt="Two rounded bars of different lengths, one teal and one slate blue, aligned into a single stacked cue with an empty timestamp chip"
              width={1200}
              height={750}
              loading="lazy"
            />
            <figcaption>Two timelines of different cuts, snapped into one cue.</figcaption>
          </figure>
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
    case "see-the-result":
    case "supported-formats":
    case "timing-mismatch":
    case "local-processing":
      return (
        <Section id={section.id} title={section.title} lead={strip(section.body)} className={placement}>
          {section.id === "see-the-result" ? <Points items={points} /> : null}
          {section.table ? <FactTable table={section.table} t={t} /> : null}
          {section.id === "timing-mismatch" || section.id === "local-processing" ? <Points items={points} /> : null}
        </Section>
      );
    case "start-merging":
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
      return (
        <Section id={section.id} title={section.title} lead={strip(section.body)} className={placement}>
          <Points items={points} />
        </Section>
      );
  }
}

/** A fact table straight from the copy: its own columns, its own rows, its check date stated once beside it. */
function FactTable({ table, t }: { table: PageTable; t: UiStrings }) {
  return (
    <>
      <div className="ss-scroll">
        <table className="ss-table">
          {table.caption ? <caption>{table.caption}</caption> : null}
          <thead>
            <tr>
              {(table.columns ?? []).map((column) => (
                <th scope="col" key={column}>{column}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(table.rows ?? []).map((row, index) => (
              <tr key={index}>
                <th scope="row">{row.cells[0]}</th>
                {(row.cells.slice(1) ?? []).map((cell, cellIndex) => (
                  <td key={cellIndex}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {table.lastCheckedAt ? (
        <p className="ss-table-note">
          <time dateTime={table.lastCheckedAt}>{formatMessage(t.lastChecked, { date: table.lastCheckedAt })}</time>
        </p>
      ) : null}
    </>
  );
}
