"use client";

import { useEffect } from "react";
import { siteConfig } from "@/lib/site-config";

// The owner's measurement tags (lib/site-config.json, key analyticsTags),
// loaded by the live page only: a production build appends each configured
// vendor's script to <head> once after hydration; a preview never does.
// Renders nothing — every tag is an off-screen document.head append.
//
// The vendor bootstraps are written as ordinary code here, never as inline
// script text, so no hash is needed in the Content-Security-Policy; the
// worker's enforced header already allows these vendors' script and report
// hosts (worker.mjs MEASUREMENT_SCRIPT_HOSTS / scripts/csp-script-hosts.mjs).
// This file creates script elements and therefore names no other address.

type AnalyticsTagConfig = {
  ga4?: string;
  gtm?: string;
  clarity?: string;
  cloudflare?: string;
  plausible?: { src?: string; domain?: string };
};

type ClarityQueue = ((...args: unknown[]) => void) & { q?: unknown[] };
type DataLayerWindow = Window & {
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
  clarity?: ClarityQueue;
};

// Module scope, not effect state: a client-side navigation remounts the
// layout's effects but keeps the module, so the tags load exactly once per
// full page load and a second effect run never re-pushes a bootstrap.
let applied = false;

const isProductionBuild = process.env.NEXT_PUBLIC_BUILD_ENV === "production";

export default function AnalyticsTags() {
  useEffect(() => {
    const tags = siteConfig.analyticsTags as AnalyticsTagConfig | undefined;
    if (!isProductionBuild || applied || !tags || typeof tags !== "object") return;
    applied = true;

    const win = window as DataLayerWindow;

    /** Append one vendor loader to <head> unless this page already has it. */
    const append = (src: string, attrs: Record<string, string> = {}) => {
      if (!src || document.head.querySelector(`script[src="${src}"]`)) return;
      const script = document.createElement("script");
      script.src = src;
      script.async = true;
      for (const [name, value] of Object.entries(attrs)) script.setAttribute(name, value);
      document.head.appendChild(script);
    };

    // Google Analytics 4.
    if (typeof tags.ga4 === "string" && tags.ga4) {
      win.dataLayer = win.dataLayer || [];
      win.gtag = function gtag() {
        (win.dataLayer as unknown[]).push(arguments);
      };
      win.gtag("js", new Date());
      win.gtag("config", tags.ga4);
      append(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(tags.ga4)}`);
    }

    // Google Tag Manager.
    if (typeof tags.gtm === "string" && tags.gtm) {
      win.dataLayer = win.dataLayer || [];
      win.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
      append(`https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(tags.gtm)}`);
    }

    // Microsoft Clarity.
    if (typeof tags.clarity === "string" && tags.clarity) {
      win.clarity =
        win.clarity ||
        function clarity(...args: unknown[]) {
          ((win.clarity as ClarityQueue).q = (win.clarity as ClarityQueue).q || []).push(args);
        };
      append(`https://www.clarity.ms/tag/${encodeURIComponent(tags.clarity)}`);
    }

    // Cloudflare Web Analytics.
    if (typeof tags.cloudflare === "string" && tags.cloudflare) {
      append("https://static.cloudflareinsights.com/beacon.min.js", {
        "data-cf-beacon": JSON.stringify({ token: tags.cloudflare }),
      });
    }

    // Plausible (self-hosted address comes from the config, never written here).
    try {
      const src = tags.plausible?.src;
      if (typeof src === "string" && src && new URL(src).protocol === "https:" && tags.plausible?.domain) {
        append(src, { "data-domain": tags.plausible.domain });
      }
    } catch {
      // An unparseable plausible src simply contributes no tag.
    }
  }, []);

  return null;
}
