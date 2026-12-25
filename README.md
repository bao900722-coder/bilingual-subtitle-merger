# Bilingual Subtitle Merger

Next.js exports the site to `dist/`. Cloudflare Workers serves those assets through `worker.mjs`, which also handles API routes. D1 stores account and translation data.

## Local development

Use Node.js 22.13 or newer, then run `npm ci` and `npm run dev`.

## Cloudflare deployment

1. Sign in with `npx wrangler login` and check the account with `npx wrangler whoami`.
2. Confirm the production D1 database in `wrangler.toml` belongs to that account. If migrating accounts, create or import the database and update the binding before deploying. Apply migrations with `npx wrangler d1 migrations apply DB --env production --remote` after confirming the target.
3. Configure the required Worker secrets using `npx wrangler secret put NAME --env production`. Google sign-in uses `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Translation uses `LLM_API_KEY`, `LLM_BASE_URL` and `LLM_MODEL`, or the legacy `TRANSLATION_API_*` settings. Keep secret values out of Git.
4. Run `npm run deploy` to build the production site and deploy the Worker. Configure the custom domain on the Worker in Cloudflare if it is not already bound.

The production build uses `https://subtitlemerger.online` for canonical URLs. The repository's ShipSite integration remains in place for existing application features. Its manually triggered GitHub workflow is not the deployment workflow.
