"use client";

// The pricing page's plan cards. Free, Pro (featured, with the monthly/
// yearly billing toggle inside it — the yearly state shows the yearly plan's
// price and text) and Lifetime. The site launches free first: the owner's
// payment account is not connected yet, so the cards carry no checkout
// button, and the checkout section under the table says so. Both billing
// states are in the page's HTML; the toggle switches which is visible.
import { useState } from "react";
import { inline } from "../Layout";
import { uiStringsFor, formatMessage } from "../../lib/ui-strings";
import type { PageSection } from "../../lib/content";

export function PricingPlans({ plans, language }: { plans: PageSection; language: string }) {
  const t = uiStringsFor(language);
  const [billing, setBilling] = useState<"monthly" | "yearly">("monthly");
  const items = plans.items ?? [];
  const free = items[0];
  const pro = items[1];
  const proYearly = items[2];
  const lifetime = items[3];
  return (
    <section id={plans.id}>
      <h2>{plans.title}</h2>
      {plans.body ? <p className="ss-section-lead">{inline(plans.body)}</p> : null}
      <div className="ss-plans-grid">
        <article className="ss-plan">
          <h3>{free?.title}</h3>
          <p className="ss-plan-price">
            <span className="ss-plan-figure">$0</span> <span className="ss-plan-period">{t.priceFree}</span>
          </p>
          <p className="ss-plan-body">{free ? inline(free.body) : null}</p>
        </article>
        <article className="ss-plan ss-plan-featured">
          <p className="ss-plan-flag">{t.planRecommended}</p>
          <h3>{pro?.title}</h3>
          <div className="ss-billing-toggle" role="group" aria-label={t.billingToggleLabel}>
            <button type="button" className="ss-billing-btn" aria-pressed={billing === "monthly"} onClick={() => setBilling("monthly")}>
              {t.billingMonthly}
            </button>
            <button type="button" className="ss-billing-btn" aria-pressed={billing === "yearly"} onClick={() => setBilling("yearly")}>
              {t.billingYearly}
            </button>
          </div>
          <div className="ss-plan-state" data-billing="monthly" hidden={billing !== "monthly"}>
            <p className="ss-plan-price">
              <span className="ss-plan-figure">$5</span> <span className="ss-plan-period">{t.pricePerMonth}</span>
            </p>
            <p className="ss-plan-body">{pro ? inline(pro.body) : null}</p>
          </div>
          <div className="ss-plan-state" data-billing="yearly" hidden={billing !== "yearly"}>
            <p className="ss-plan-price">
              <span className="ss-plan-figure">$4.92</span> <span className="ss-plan-period">{t.pricePerMonthEquivalent}</span>
            </p>
            <p className="ss-plan-note">
              {formatMessage(t.billedYearlyNote, { amount: "$59" })} · {formatMessage(t.billingSave, { amount: "$1" })}
            </p>
            <p className="ss-plan-body">{proYearly ? inline(proYearly.body) : null}</p>
          </div>
        </article>
        <article className="ss-plan">
          <h3>{lifetime?.title}</h3>
          <p className="ss-plan-price">
            <span className="ss-plan-figure">$99</span> <span className="ss-plan-period">{t.priceOnce}</span>
          </p>
          <p className="ss-plan-body">{lifetime ? inline(lifetime.body) : null}</p>
        </article>
      </div>
    </section>
  );
}
