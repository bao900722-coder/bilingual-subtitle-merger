// The document layout the policy pages share: the page title on the slate
// band, then a sticky "on this page" index beside the document column. The
// four policy pages differ in copy, not in drawing, so they share this one
// layout, composed from the kit's Section and the site's own type steps.
import { Section, inline } from "../Layout";
import { uiStringsFor } from "../../lib/ui-strings";
import type { SiteConfig } from "../../lib/site-config";
import type { PageContent } from "../../lib/content";

export function LegalDoc({ content, config }: { content: PageContent; config: SiteConfig }) {
  const t = uiStringsFor(config.language);
  return (
    <>
      <div className="ss-page-title">
        <div className="ss-container">
          <h1>{content.h1}</h1>
          <p>{inline(content.heroText)}</p>
        </div>
      </div>
      <div className="ss-container ss-doc-grid">
        <nav className="ss-doc-toc" aria-label={t.onThisPage}>
          <p className="ss-doc-toc-label">{t.onThisPage}</p>
          <ol>
            {content.sections.map((section) => (
              <li key={section.id}>
                <a href={`#${section.id}`}>{section.title}</a>
              </li>
            ))}
          </ol>
        </nav>
        <div className="ss-doc-body">
          {content.sections.map((section) => (
            <Section id={section.id} title={section.title} key={section.id}>
              {inline(section.body)}
              {(section.items ?? []).map((item) => (
                <div className="ss-doc-item" key={item.title}>
                  <h3>{item.title}</h3>
                  <p>{inline(item.body)}</p>
                </div>
              ))}
            </Section>
          ))}
        </div>
      </div>
    </>
  );
}
