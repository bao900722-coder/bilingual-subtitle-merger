// The home page: the merge tool is the first screen (HeroTool holds the one
// headline line and the tool; its intro reads below), the material then flows
// in one reading column, and the page closes back at the tool. Sections come
// from content/home.json in the array's order. When copy ever sets aside
// panels again (ASIDE_SECTIONS below), they return to the comp's row layout;
// with none, the row would only reserve an empty side column, so the page
// stays one column.
import { HeroTool, Section, Points, Cards, Closing, inline } from "../Layout";
import { RelatedSubtitleTools } from "./RelatedSubtitleTools";
import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import { HomeWorkspace } from "./HomeWorkspace";
import { uiStringsFor, formatMessage, type UiStrings } from "../../lib/ui-strings";
import { ENTRY_OFFER } from "../../lib/offers";
import type { NativeRouteProps } from "./registry";
import type { PageContent, PageSection, PageTable } from "../../lib/content";

const MARKDOWN_LINK = /\[([^\]]+)\]\(([^)\s]+)\)/g;

/** Copy whose target page ships after this launch renders its words only — a dead link must not ship. Outbound sources (http/https) are links already, not pages to ship. */
function stripUnroutedLinks(text: string, routes: readonly string[]): string {
  return text.replace(MARKDOWN_LINK, (match, label: string, href: string) =>
    routes.includes(href.split("#")[0]) || /^https?:\/\//i.test(href) ? match : label,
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
        <HeroTool id="merge" title={<><span className="ss-hero-title">Free Bilingual Subtitle Merger</span><span className="ss-hero-subtitle">Merge two SRT or VTT tracks into one bilingual file — or translate one.</span></>}>
          <HomeWorkspace t={t} offer={ENTRY_OFFER} />
        </HeroTool>
        <div className="ss-tool-demo-slot ss-container" />
        <div className="ss-home-guide ss-container">
          <section id="how-it-works" className="ss-guide-section">
            <h2>How to merge subtitles</h2>
            <ol className="ss-guide-steps">
              <li><span>01</span><h3>Add two files</h3><p>Choose or paste one subtitle track for each language.</p></li>
              <li><span>02</span><h3>Review the pairs</h3><p>Merge the tracks, check their timing and correct any mismatches.</p></li>
              <li><span>03</span><h3>Download</h3><p>Save your bilingual subtitles as SRT, VTT or ASS.</p></li>
            </ol>
          </section>
          <section id="supported-formats" className="ss-guide-section ss-guide-formats">
            <div><h2>Subtitle formats</h2><p>You can <a href="/merge-srt-files/">merge SRT files</a>, <a href="/merge-vtt-files/">merge WebVTT files</a> or mix formats. For a separate ASS or SSA conversion, <a href="/ass-to-srt/">convert ASS to SRT</a>. Download the result as SRT, VTT or ASS.</p></div>
            <a href="#merge">Start merging <span aria-hidden="true">↗</span></a>
          </section>
          <section className="ss-guide-section ss-guide-faq" aria-labelledby="faq-heading">
            <h2 id="faq-heading">Frequently asked questions</h2>
            <div className="ss-guide-answers">
              <article><h3>Do my files leave my device?</h3><p>The free merger processes files in your browser. Read our <a href="/privacy/">privacy policy</a> for details.</p></article>
              <article><h3>What if the subtitles do not line up?</h3><p>Use files timed to the same video. Review the paired lines and adjust any mismatches before downloading.</p></article>
              <article><h3>Can I translate a subtitle file?</h3><p>Use <a href="/ai-subtitle-translator/">AI Subtitle Translator</a> to create a second language from one subtitle file.</p></article>
            </div>
          </section>
          <RelatedSubtitleTools currentPath={route.path} />
        </div>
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
