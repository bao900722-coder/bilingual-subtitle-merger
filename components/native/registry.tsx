import type { ComponentType } from "react";

import type { Route, SiteConfig } from "../../lib/site-config";

import type { PageContent } from "../../lib/content";

import { HomePage } from "./HomePage";
import { SubtitleToolPage } from "./SubtitleToolPage";
import { ContactPage } from "./ContactPage";
import { CookiesPage } from "./CookiesPage";
import { PricingPage } from "./PricingPage";
import { PrivacyPage } from "./PrivacyPage";
import { RefundPage } from "./RefundPage";
import { TermsPage } from "./TermsPage";
import SubtitleEditingPage from "./SubtitleEditingPage";

// AUTO-COMPOSED by the per-route native authoring pass — entries are
// merged per route from each accepted patch; hand edits are overwritten.
// An unregistered route renders the deterministic composition.

export type NativeRouteProps = {
  route: Route;
  content: PageContent;
  config: SiteConfig;
};

export const nativeRoutes: Record<string, ComponentType<NativeRouteProps>> = {
  "/": HomePage,
  "/merge-srt-files/": SubtitleToolPage,
  "/merge-vtt-files/": SubtitleToolPage,
  "/ai-subtitle-translator/": SubtitleToolPage,
  "/contact/": ContactPage,
  "/cookies/": CookiesPage,
  "/pricing/": PricingPage,
  "/privacy/": PrivacyPage,
  "/refund/": RefundPage,
  "/terms/": TermsPage,
  "/subtitle-cleaner/": SubtitleEditingPage,
  "/subtitle-duplicate-remover/": SubtitleEditingPage,
  "/subtitle-splitter/": SubtitleEditingPage,
};
