# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
_(none yet)_

## Never do
_(none yet)_

## Product decisions
- 2026-12-24 · 2026-12-24 owner asked to connect Google sign-in: the header shows the Google sign-in entry (data-shipsite-google-login → GET /api/auth/google/start; AccountArea in SiteChrome), which supersedes the earlier free-first "n — why: Owner chat orq_r1d6l8i1k3 ("接谷歌登录") and orq_rsip6e2msy ("显示的是不需要登录啊，需要接进来啊"); backend/api.mjs already served /api/auth/google/start→callback. (from run_7f5b33d7-7e9)
- 2026-12-23 · This site launches free-first: publicSalesAllowed=false (freeFirstLaunch reason no_domain; only Waffo TEST keys exist, no live keys). It shows no sign-in control anywhere (SiteChrome gates AccountArea off when publicSale — why: owner-accounts.md free-first rule + lib/site-config.json freeFirstLaunch; the build check (free_first_entry_points) refuses a Sign in or checkout control, and creating products/prices/webhook while sales are paused violates the payments rules. (from run_65f4a53a-eda)

## Open issues
- 2026-12-24 · QA keeps finding: commerce:free-first-residue:/ — this site launches free first (sign-in and payments are not connected yet), but / still offers a Sign in control (data-shipsite-google-login ×1). Remove them from the pag — why: it blocked 2 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 2×] (from run_0680d8a6-15c-infra-qa)
- 2026-12-24 · Sign-in waits on the owner only: the new Google OAuth client must list the Authorized redirect URIs, then the OAuth Client Secret re-saves in Studio. URIs = <origin>/api/auth/google/callback for subtitlemerger.online (+w — why: Owner request orq_rgb3e7ni2o (redirect_uri_missing on secret save); Worker bindings checked 2026-12-24 show secret_text:GOOGLE_CLIENT_ID on both, no GOOGLE_CLIENT_SECRET; redirect_uri derived from backend/api.mjs:162. (from run_99f21e59-fc5)

## Lessons
- 2026-12-24 · TRANSLATION_API_BASE 在 wrangler.toml 是普通 var（不是 secret），对它 wrangler secret put 会报 binding 冲突 10053；后端现已优先读 owner 的 LLM_BASE_URL/LLM_API_KEY/LLM_MODEL secrets。下个 release 部署后要 wrangler secret delete TRANSLATION_API_KEY 和 T — why: check_site_setup 判 TRANSLATION_API_KEY 为 owner 未添加的名字；但线上版仍读 TRANSLATION_API_*，release 上线前删掉会让 live 翻译断 key，必须部署后再删。 (from run_eb1d16f1-ce1)
- 2026-12-23 · visual_recipe.css 里不能写 data: URI（下拉箭头等）：平台会整条剥掉。箭头/小图标改在 kit 标记里用内联 SVG 画，CSS 只写 appearance:none 和状态配色。 — why: 本轮 check_design 提示 data: 载荷被替换为 none，设计里画的下拉箭头不会渲染。 (from run_df6d1167-e7f-design)
- 2026-12-23 · capability_bindings 的 text-transform 参数名是 pipeline（配 sourceInput），不是 steps；tool_specs 验收用例的文件 base64 必须逐字节验算，字母表含 '+'，一个错字符整条被拒且报错不指明错在哪。 — why: contact-message 与 drift-pair 各卡多轮：参数名错和手算 base64 多处编码错（O、空格混入）导致 findings 逐字不变，直到逐字节重算才通过。 (from run_fe014f86-771-design)
