import { spawnSync } from "node:child_process";

const siteUrl = "https://subtitlemerger.online";

// Reconciliation guard (2026-12-31): full deploys from this tree are blocked
// until the route/asset gap against production is reconciled. See
// deploy/production-20261231/README.md for the snapshot this refers to.
if (process.env.SUBTITLE_SYNC_ALLOW_DEPLOY !== "1") {
  console.error(`
Deploy blocked: this tree is not equivalent to what is serving production.

  - Live production serves 31 routes through the Cloudflare static asset
    binding inherited from the original full deployment (see
    deploy/production-20261231/live-worker.mjs: every non-/api/* request is
    answered by env.ASSETS).
  - This source tree builds 13 routes (7 original + 6 new tool routes).
    18 live routes exist only in the deployed asset binding, not here.
  - The targeted release currently live (deploy/production-20261231/) only
    overlays 3 tool pages, the homepage SEO and static prefixes on top of
    that inherited binding — a standard "build + wrangler deploy" would
    replace it and drop every route the overlay does not embed.

To deploy anyway after reconciling routes and assets, re-run with:
  SUBTITLE_SYNC_ALLOW_DEPLOY=1 npm run deploy

Build and tests stay available: npm run build / npm test
`);
  process.exit(1);
}

const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const npx = process.platform === "win32" ? "npx.cmd" : "npx";

function run(command, args, env = process.env) {
  const result = spawnSync(command, args, { stdio: "inherit", env, shell: process.platform === "win32" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run(npm, ["run", "build"], {
  ...process.env,
  NEXT_PUBLIC_SITE_URL: siteUrl,
  NEXT_PUBLIC_BUILD_ENV: "production",
});
run(npx, ["wrangler", "deploy", "--env", "production"]);
