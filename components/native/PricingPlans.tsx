"use client";

// The pricing page's plan cards, composed from the page's approved copy: Free,
// the two subscription tiers (Translator featured, Studio) switched together
// by one billing toggle between their monthly and yearly states, and the
// one-time 10-File Pack. The buy buttons render from /api/pay/status: with the
// payment keys bound and the plans catalogued, every paid card links its own
// checkout; without them no checkout control is shown at all. Every price is
// the pricing contract's own number, the Translator card leading with the
// entry offer ($3.99 first month, then $6.99 a month).
import { useEffect, useState, type ReactNode } from "react";
import { inline } from "../Layout";
import { uiStringsFor, formatMessage } from "../../lib/ui-strings";
import type { PageSection } from "../../lib/content";

const STRIKE = /~~(.+?)~~/g;

/** The copy's own markdown links, plus the price strikethrough the plans write with ~~pairs~~. */
function planInline(text: string): ReactNode {
  if (!text.includes("~~")) return inline(text);
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(STRIKE)) {
    if (match.index > last) parts.push(<>{inline(text.slice(last, match.index))}</>);
    parts.push(
      <s key={`strike-${match.index}`}>{match[1]}</s>,
    );
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push(<>{inline(text.slice(last))}</>);
  return parts;
}

export function PricingPlans({
  plans,
  language,
  freeCta,
  packCta,
}: {
  plans: PageSection;
  language: string;
  freeCta?: { label: string; href: string };
  packCta?: { label: string; plan: string };
}) {
  const t = uiStringsFor(language);
  const [billing, setBilling] = useState<"monthly" | "yearly">("monthly");
  const [selling, setSelling] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch("/api/pay/status")
      .then((r) => (r.ok ? (r.json() as Promise<{ ready?: boolean }>) : { ready: false }))
      .then((s) => {
        if (alive) setSelling(Boolean(s.ready));
      })
      .catch(() => {
        if (alive) setSelling(false);
      });
    return () => {
      alive = false;
    };
  }, []);
  const items = plans.items ?? [];
  const translator = items[0];
  const translatorYearly = items[1];
  const studio = items[2];
  const studioYearly = items[3];
  const pack = items[4];
  const checkout = (plan: string, offer: string, label: string) =>
    selling ? (
      <a
        className="ss-primary ss-plan-cta"
        href={`/api/pay/checkout?plan=${encodeURIComponent(plan)}`}
        data-shipsite-checkout=""
        data-product={plan}
        data-shipsite-cta=""
        data-shipsite-moment="page"
        data-shipsite-offer={offer}
        rel="nofollow"
      >
        {label}
      </a>
    ) : null;
  return (
    <section id={plans.id}>
      <div className="ss-plans-head">
        <h2>{plans.title}</h2>
        <div className="ss-billing-toggle" role="group" aria-label={t.billingToggleLabel}>
          <button type="button" className="ss-billing-btn" aria-pressed={billing === "monthly"} onClick={() => setBilling("monthly")}>
            {t.billingMonthly}
          </button>
          <button type="button" className="ss-billing-btn" aria-pressed={billing === "yearly"} onClick={() => setBilling("yearly")}>
            {t.billingYearly}
          </button>
        </div>
      </div>
      {plans.body ? <p className="ss-section-lead">{inline(plans.body)}</p> : null}
      <div className="ss-plans-grid ss-plans-grid-4">
        <article className="ss-plan">
          <h3>{t.planFreeName}</h3>
          <p className="ss-plan-price">
            <span className="ss-plan-figure">$0</span> <span className="ss-plan-period">{t.priceFree}</span>
          </p>
          <p className="ss-plan-body">{t.planFreeBody}</p>
          {freeCta ? (
            <a className="ss-plan-free-cta" href={freeCta.href}>
              {freeCta.label}
            </a>
          ) : null}
        </article>
        <article className="ss-plan ss-plan-featured">
          <p className="ss-plan-flag">{t.planRecommended}</p>
          <h3>{translator?.title}</h3>
          <div className="ss-plan-state" data-billing="monthly" hidden={billing !== "monthly"}>
            <p className="ss-plan-price">
              <span className="ss-plan-figure">$3.99</span> <s className="ss-plan-was">$6.99</s>{" "}
              <span className="ss-plan-period">{t.priceFirstMonth}</span>
            </p>
            <p className="ss-plan-note">{formatMessage(t.priceThen, { amount: "$6.99" })}</p>
            <p className="ss-plan-body">{planInline(translator?.body ?? "")}</p>
            {checkout("translator", "translator-intro", t.buyTranslatorIntro)}
          </div>
          <div className="ss-plan-state" data-billing="yearly" hidden={billing !== "yearly"}>
            <p className="ss-plan-price">
              <span className="ss-plan-figure">$5.75</span> <span className="ss-plan-period">{t.pricePerMonthEquivalent}</span>
            </p>
            <p className="ss-plan-note">{formatMessage(t.billedYearlyNote, { amount: "$69" })}</p>
            <p className="ss-plan-body">{planInline(translatorYearly?.body ?? "")}</p>
            {checkout("translator-annual", "translator-annual", t.buyTranslatorYearly)}
          </div>
        </article>
        <article className="ss-plan">
          <h3>{studio?.title}</h3>
          <div className="ss-plan-state" data-billing="monthly" hidden={billing !== "monthly"}>
            <p className="ss-plan-price">
              <span className="ss-plan-figure">$14.99</span> <span className="ss-plan-period">{t.pricePerMonth}</span>
            </p>
            <p className="ss-plan-body">{planInline(studio?.body ?? "")}</p>
            {checkout("studio", "studio", t.buyStudioMonthly)}
          </div>
          <div className="ss-plan-state" data-billing="yearly" hidden={billing !== "yearly"}>
            <p className="ss-plan-price">
              <span className="ss-plan-figure">$12.42</span> <span className="ss-plan-period">{t.pricePerMonthEquivalent}</span>
            </p>
            <p className="ss-plan-note">{formatMessage(t.billedYearlyNote, { amount: "$149" })}</p>
            <p className="ss-plan-body">{planInline(studioYearly?.body ?? "")}</p>
            {checkout("studio-annual", "studio-annual", t.buyStudioYearly)}
          </div>
        </article>
        <article className="ss-plan">
          <h3>{pack?.title}</h3>
          <p className="ss-plan-price">
            <span className="ss-plan-figure">$7</span> <span className="ss-plan-period">{t.priceOnce}</span>
          </p>
          <p className="ss-plan-note">{formatMessage(t.packPerFileNote, { price: "$0.70" })}</p>
          <p className="ss-plan-body">{planInline(pack?.body ?? "")}</p>
          {packCta ? checkout(packCta.plan, "pack-10", packCta.label) : null}
        </article>
      </div>
    </section>
  );
}
