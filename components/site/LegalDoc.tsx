// The document layout the policy pages share: the page title on the slate
// band, then the sections as the page's own reading sections, so the kit's
// "on this page" index (Section's PageIndex) sits in the rail beside the
// prose at the kit's reading width. The policy pages differ in copy, not in
// drawing, so they share this one layout.
import { Section, inline } from "../Layout";
import type { SiteConfig } from "../../lib/site-config";
import type { PageContent } from "../../lib/content";

export function LegalDoc({ content }: { content: PageContent; config?: SiteConfig }) {
  return (
    <>
      <div className="ss-page-title">
        <div className="ss-container">
          <h1>{content.h1}</h1>
          <p>{inline(content.heroText)}</p>
        </div>
      </div>
      {content.sections.map((section) => (
        <Section id={section.id} title={section.title} className="ss-legal" key={section.id}>
          {inline(section.body)}
          {(section.items ?? []).map((item) => (
            <div className="ss-doc-item" key={item.title}>
              <h3>{item.title}</h3>
              <p>{inline(item.body)}</p>
            </div>
          ))}
        </Section>
      ))}
    </>
  );
}
