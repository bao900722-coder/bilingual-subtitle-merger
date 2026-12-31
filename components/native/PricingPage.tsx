// The pricing page: the page title, the four plan cards (Translator featured,
// switched by the billing toggle between monthly and yearly states), what
// separates the plans (the comparison table) and the billing FAQ. The buy
// buttons render from /api/pay/status inside PricingPlans — with the payment
// keys bound and the plans catalogued, each paid card links its own checkout.
import { Section, Faq, inline } from "../Layout";
import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import { PricingPlans } from "./PricingPlans";
import { TranslatePanel } from "./TranslatePanel";
import { uiStringsFor, formatMessage } from "../../lib/ui-strings";
import type { NativeRouteProps } from "./registry";

export function PricingPage({ route, content, config }: NativeRouteProps) {
  const t = uiStringsFor(config.language);
  const plans = content.sections.find((section) => section.id === "plans");
  const compare = content.sections.find((section) => section.id === "comparison");
  const faqSection = content.sections.find((section) => section.id === "faq");
  const checkout = content.sections.find((section) => section.id === "checkout");
  const table = compare?.table;
  const freeCta = content.ctas.find((cta) => cta.action !== "checkout");
  const packCta = content.ctas.find((cta) => cta.action === "checkout");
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
              {" "}<a href="/ai-subtitle-translator/">Open AI Subtitle Translator</a>
            </p>
          </div>
        </div>
        <div className="ss-container ss-page-flow">
          {plans ? (
            <PricingPlans
              plans={plans}
              language={config.language}
              freeCta={freeCta ? { label: freeCta.label, href: freeCta.href } : undefined}
              packCta={packCta ? { label: packCta.label, plan: packCta.product ?? "pack-10" } : undefined}
            />
          ) : null}
          {/* the paid translator's entry: a signed-in paid plan uploads, picks a
              language and downloads the bilingual file; everyone else (every
              visitor while the site launches free-first) sees the free-merger
              note and the way to the plans above. */}
          <TranslatePanel t={t} />
          {compare && table ? (
            <Section id={compare.id} title={compare.title}>
              <div className="ss-scroll">
                <table className="ss-table ss-compare">
                  <caption>{table.caption}</caption>
                  <thead>
                    <tr>
                      <th scope="col" />
                      {table.columns.map((column) => (
                        <th scope="col" key={column}>
                          {column}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {table.rows.map((row) => (
                      <tr key={row.cells[0]}>
                        <th scope="row">{row.cells[0]}</th>
                        {row.cells.slice(1).map((cell, index) => (
                          <td key={index}>{cell}</td>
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
            </Section>
          ) : null}
          {checkout ? <Section id={checkout.id} title={checkout.title}>{inline(checkout.body)}</Section> : null}
          {content.faq?.length ? (
            <Section id="faq" title={faqSection?.title ?? t.pricingFaqTitle}>
              <Faq items={content.faq.map((item) => ({ question: item.question, answer: item.answer }))} />
            </Section>
          ) : null}
        </div>
      </main>
      <SiteFooter config={config} />
    </>
  );
}
