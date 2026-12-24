// The contact page: the working form is the first thing under the page
// title (the composition's form-first row), with what to write and what the
// site cannot help with beside it on desktop and below it on a phone.
import { Section, inline } from "../Layout";
import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import { ContactForm } from "./ContactForm";
import { uiStringsFor, formatMessage } from "../../lib/ui-strings";
import type { NativeRouteProps } from "./registry";

export function ContactPage({ route, content, config }: NativeRouteProps) {
  const t = uiStringsFor(config.language);
  const whatToWrite = content.sections.find((section) => section.id === "what-to-write");
  const cannotHelp = content.sections.find((section) => section.id === "limits");
  return (
    <>
      <SiteHeader config={config} currentPath={route.path} />
      <main id="main">
        <div className="ss-page-title">
          <div className="ss-container">
            <h1>{content.h1}</h1>
            <p>{inline(content.heroText)}</p>
            {content.dateModified ? (
              <p className="ss-page-updated">
                <time dateTime={content.dateModified}>
                  {formatMessage(t.lastUpdated, { date: content.dateModified })}
                </time>
              </p>
            ) : null}
          </div>
        </div>
        <div className="ss-container ss-contact-grid">
          <div className="ss-contact-form-col">
            <ContactForm t={t} path={route.path} />
          </div>
          <div className="ss-contact-side">
            {whatToWrite ? (
              <Section id={whatToWrite.id} title={whatToWrite.title} lead={whatToWrite.body}>
                <div className="ss-contact-kinds">
                  {(whatToWrite.items ?? []).map((item) => (
                    <article className="ss-contact-kind" key={item.title}>
                      <h3>{item.title}</h3>
                      <p>{inline(item.body)}</p>
                    </article>
                  ))}
                </div>
              </Section>
            ) : null}
            {cannotHelp ? (
              <div className="ss-contact-quiet">
                <Section id={cannotHelp.id} title={cannotHelp.title} lead={cannotHelp.body}>
                  {(cannotHelp.items ?? []).map((item) => (
                    <article className="ss-contact-kind" key={item.title}>
                      <h3>{item.title}</h3>
                      <p>{inline(item.body)}</p>
                    </article>
                  ))}
                </Section>
              </div>
            ) : null}
          </div>
        </div>
      </main>
      <SiteFooter config={config} />
    </>
  );
}
