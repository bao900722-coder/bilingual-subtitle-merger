// The bilingual-subtitle guide: a content page in the pricing page's family —
// the page title with its two calls to action, one Section per approved
// section (its items as equal-width cards), and the FAQ at the end.
import { Section, Cards, Faq, inline } from "../Layout";
import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import { uiStringsFor } from "../../lib/ui-strings";
import type { NativeRouteProps } from "./registry";

export function GuidePage({ route, content, config }: NativeRouteProps) {
  const t = uiStringsFor(config.language);
  return (
    <>
      <SiteHeader config={config} currentPath={route.path} />
      <main id="main">
        <div className="ss-page-title">
          <div className="ss-container">
            <h1>{content.h1}</h1>
            <p>{inline(content.heroText)}</p>
            <p className="ss-title-actions">
              <a className="ss-primary" href="/">{content.ctas[0]?.label}</a>
              {content.ctas[1] ? (
                <a className="ss-quiet" href={content.ctas[1].href}>{content.ctas[1].label}</a>
              ) : null}
            </p>
          </div>
        </div>
        <div className="ss-container ss-page-flow">
          {content.sections.map((section) => (
            <Section
              key={section.id}
              id={section.id}
              title={section.title}
              lead={section.items?.length ? inline(section.body) : undefined}
            >
              {section.items?.length ? (
                <Cards>
                  {section.items.map((item) => (
                    <article className="ss-card" key={item.title}>
                      <h3>{item.title}</h3>
                      <p>{inline(item.body)}</p>
                    </article>
                  ))}
                </Cards>
              ) : (
                inline(section.body)
              )}
            </Section>
          ))}
          {content.faq?.length ? (
            <Section id="faq" title={t.faqTitle}>
              <Faq items={content.faq.map((item) => ({ question: item.question, answer: item.answer }))} />
            </Section>
          ) : null}
        </div>
      </main>
      <SiteFooter config={config} />
    </>
  );
}
