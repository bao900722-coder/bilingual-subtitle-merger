// The site's chrome: the header row and the footer that every page renders.
// The platform paints nothing here — the look lives in the site's stylesheet
// (app/globals.css and the recipe), and this file only composes the kit's
// Header and Footer from the site's config (which the page passes in) and
// the shared strings, so the words stay in lib/ui-strings.ts.
"use client";
import { usePathname } from "next/navigation";
import { Brand, Footer, Header } from "../Layout";
import { AccountArea } from "../AccountArea";
import { uiStringsFor } from "../../lib/ui-strings";
import type { SiteConfig } from "../../lib/site-config";

/** The paid plans' names as the account area shows them, from the strings. */
const planNames: Record<string, string> = {
  translator: "Translator",
  "translator-annual": "Translator (yearly)",
  studio: "Studio",
  "studio-annual": "Studio (yearly)",
  "pack-10": "10-File Pack",
  free: "Free",
};

/** The current path, from the router when available, else the page's currentPath prop; trailing slashes normalized so hrefs compare cleanly. */
function currentPathOf(pathname: string | null, currentPath?: string): string {
  const raw = pathname ?? currentPath ?? "";
  return raw !== "/" && raw.endsWith("/") ? raw.slice(0, -1) : raw;
}

/** The skip link (the page's own code) plus the header row: brand left, the config's nav, one drawer when narrow. */
export function SiteHeader({ config, currentPath }: { config: SiteConfig; currentPath?: string }) {
  const pathname = usePathname();
  const path = currentPathOf(pathname, currentPath);
  const t = uiStringsFor(config.language);
  return (
    <>
      <a className="ss-skip" href="#main">{t.skipToContent}</a>
      <Header
        brand={
          <Brand
            name={config.brandName}
            logo={config.brandLogo ? <img src={config.brandLogo} alt="" width={26} height={26} /> : undefined}
          />
        }
        links={config.nav.map((item) => (
          <a key={item.href} href={item.href} aria-current={path === item.href ? "page" : undefined}>
            {item.label}
          </a>
        ))}
        actions={
          config.publicSalesAllowed === false ? null : (
            /* Free-first launch: this site sells nothing yet (site-config
               publicSalesAllowed false), so no sign-in or account control
               shows at all — owner-accounts.md free-first rule. */
            <AccountArea planName={(planId) => planNames[planId] ?? planId} pricingHref="/pricing/" />
          )
        }
        menuLabel={t.menuOpen}
      />
    </>
  );
}

/** The footer: one column per footerGroups entry, then the config's footer note as the small print. */
export function SiteFooter({ config }: { config: SiteConfig }) {
  return (
    <Footer smallprint={config.footerNote}>
      {(config.footerGroups ?? []).map((group) => (
        <nav key={group.title} className="ss-footer-col" aria-label={group.title}>
          <h2 className="ss-footer-col-title">{group.title}</h2>
          <ul className="ss-footer-links">
            {group.links.map((link) => (
              <li key={link.href}>
                <a href={link.href}>{link.label}</a>
              </li>
            ))}
          </ul>
        </nav>
      ))}
    </Footer>
  );
}
