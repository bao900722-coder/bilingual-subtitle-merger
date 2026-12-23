import type { PaywallOffer } from "@/components/Paywall";

/**
 * The pricing contract's entry offer, as the contract states it
 * (.shipsite/plan/pricing.md, tier "translator": intro_offer
 * { kind: "first_period_price", price_usd: 3.99, label: "$3.99 for your
 * first month — first month for new customers" }). Server pages pass it into
 * client tools as a prop; a client component never imports site-config.
 */
export const ENTRY_OFFER: PaywallOffer = {
  id: "translator-intro",
  tierId: "translator",
  button: "Get AI translations — $3.99 for your first month",
  terms: "Then $6.99 a month for 30 AI translations. First month for new customers.",
  href: "/api/pay/checkout?plan=translator&offer=translator-intro",
};
