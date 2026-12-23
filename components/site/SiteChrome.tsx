// The site's chrome: the header row and the footer that every page renders.
// The platform paints nothing here — the look lives in the site's stylesheet
// (app/globals.css and the recipe), and this file only composes the kit's
// Header and Footer from the site's config (which the page passes in) and
// the shared strings, so the words stay in lib/ui-strings.ts.
import { Brand, Footer, Header } from "../Layout";
import { uiStringsFor } from "../../lib/ui-strings";
import type { SiteConfig } from "../../lib/site-config";

/** The skip link (the page's own code) plus the header row: brand left, the config's nav, one drawer when narrow. */
export function SiteHeader({ config, path }: { config: SiteConfig; path: string }) {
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
