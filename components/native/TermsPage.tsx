// The terms of service: the shared legal document layout, this page's copy in it.
import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import { LegalDoc } from "../site/LegalDoc";
import type { NativeRouteProps } from "./registry";

export function TermsPage({ route, content, config }: NativeRouteProps) {
  return (
    <>
      <SiteHeader config={config} currentPath={route.path} />
      <main id="main">
        <LegalDoc content={content} config={config} />
      </main>
      <SiteFooter config={config} />
    </>
  );
}
