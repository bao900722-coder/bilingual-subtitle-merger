# Subtitle Merger 运营报告

运行 `bash scripts/growth/daily.sh` 检查生产站桌面和手机的合并下载、公开页面及 D1 汇总。需要 Node 22+、Playwright Chromium 或 macOS Google Chrome，以及有生产 D1 读取权限的 Wrangler 登录。

在 macOS 上运行 `python3 scripts/growth/install-macos.py` 安装当前用户的每日 09:00 本机任务。电脑需开机且用户已登录，睡眠或离线可能延迟或错过任务。报告保存在 `~/site-growth-reports/subtitlemerger/`，包括 `latest.md`、按日归档、浏览器结果和调度日志。

`ops/backlinks.json` 保存已知的外链来源页，格式为 `[{"url":"https://example.org/listing"}]`。报告检查页面中是否存在指向本站的链接。清单为空时外链数量未知。此任务不会向第三方投稿。

访问量来自站点已上报的匿名事件，排除标记为 probe 的记录。页面浏览不等于独立访客。搜索曝光、排名和全网外链需要额外的数据源授权。

## 本机外链投稿

`scripts/growth/backlink-worker.mjs` 每天通过公开 API 检查 CurlShip 的本站记录。配置了用户授权的邮箱后，仅在未找到记录时提交免费档，随后检查公开页面中的本站链接并写入面板。没有配置时不会发送邮箱。

邮箱保存在本机 `~/site-growth-reports/subtitlemerger/backlink-publisher.json`，权限为 0600。字段为 `curlshipEmail`。邮箱只发送到 CurlShip。其他目录在面板中列为人工投稿渠道，提交结果需要人工核实。网络错误可能导致结果不明，核实队列后再重试。

通过 `python3 scripts/growth/install-backlinks-macos.py` 安装每天本机时间 09:15 的任务。电脑需开机且用户已登录。日志位于上述报告目录。手动运行可用 `launchctl kickstart gui/$(id -u)/online.subtitlemerger.backlinks`。当前任务不会自动发布社区评论或创建账号。
