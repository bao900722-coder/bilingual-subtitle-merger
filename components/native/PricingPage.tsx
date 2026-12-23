// The pricing page: the page title, the three plan cards (Pro featured, with
// the billing toggle inside it), what separates the plans (the comparison
// table), the checkout note and the collapsed billing FAQ. The site launches
// free first — the owner's payment account is not connected yet — so nothing
// is for sale here: no card carries a checkout button, and the checkout
// section states it.
import { Section, Faq, inline } from "../Layout";
import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import { PricingPlans } from "./PricingPlans";
import { uiStringsFor, formatMessage } from "../../lib/ui-strings";
import type { NativeRouteProps } from "./registry";

export function PricingPage({ route, content, config }: NativeRouteProps) {
  const t = uiStringsFor(config.language);
  const plans = content.sections.find((section) => section.id === "plans");
  const compare = content.sections.find((section) => section.id === "compare");
  const checkout = content.sections.find((section) => section.id === "checkout");
  const table = compare?.table;
  return (
    <>
      <SiteHeader config={config} currentPath={route.path} />
      <main id="main">
        <div className="ss-page-title">
          <div className="ss-container">
            <h1>{content.h1}</h1>
            <p>{inline(content.heroText)}</p>
          </div>
        </div>
        <div className="ss-container ss-page-flow">
          {plans ? <PricingPlans plans={plans} language={config.language} /> : null}
          {compare && table ? (
            <Section id={compare.id} title={compare.title}>
              <div className="ss-scroll">
                <table className="ss-table ss-compare">
                  <caption>{table.caption}</caption>
                  <thead>
                    <tr>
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
            <Section id="faq" title={t.pricingFaqTitle}>
              <Faq items={content.faq.map((item) => ({ question: item.question, answer: item.answer }))} />
            </Section>
          ) : null}
        </div>
      </main>
      <SiteFooter config={config} />
    </>
  );
}
