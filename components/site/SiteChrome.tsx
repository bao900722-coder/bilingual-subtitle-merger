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
          /* 2026-12-24 owner ask (orq_r1d6l8i1k3 / orq_rsip6e2msy,
             .shipsite/memory.md): connect Google sign-in — the header shows
             the Google sign-in entry (AccountArea → GET /api/auth/google/
             start), which supersedes the earlier free-first "no sign-in
             control" rule. AccountArea gates itself on the backend's sign-in
             readiness (GET /api/auth/config → sign_in_ready), so it stays
             silent until Google OAuth answers; selling (checkout,
             publicSalesAllowed false) stays off, and free use stays
             independent of sign-in. */
          <AccountArea />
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
