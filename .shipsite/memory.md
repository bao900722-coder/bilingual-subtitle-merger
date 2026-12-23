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
- 2026-12-23 · This site launches free-first: publicSalesAllowed=false (freeFirstLaunch reason no_domain; only Waffo TEST keys exist, no live keys). It shows no sign-in control anywhere (SiteChrome gates AccountArea off when publicSale — why: owner-accounts.md free-first rule + lib/site-config.json freeFirstLaunch; the build check (free_first_entry_points) refuses a Sign in or checkout control, and creating products/prices/webhook while sales are paused violates the payments rules. (from run_65f4a53a-eda)

## Open issues
_(none yet)_

## Lessons
- 2026-12-23 · visual_recipe.css 里不能写 data: URI（下拉箭头等）：平台会整条剥掉。箭头/小图标改在 kit 标记里用内联 SVG 画，CSS 只写 appearance:none 和状态配色。 — why: 本轮 check_design 提示 data: 载荷被替换为 none，设计里画的下拉箭头不会渲染。 (from run_df6d1167-e7f-design)
- 2026-12-23 · capability_bindings 的 text-transform 参数名是 pipeline（配 sourceInput），不是 steps；tool_specs 验收用例的文件 base64 必须逐字节验算，字母表含 '+'，一个错字符整条被拒且报错不指明错在哪。 — why: contact-message 与 drift-pair 各卡多轮：参数名错和手算 base64 多处编码错（O、空格混入）导致 findings 逐字不变，直到逐字节重算才通过。 (from run_fe014f86-771-design)
