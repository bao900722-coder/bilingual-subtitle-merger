import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, mkdir, writeFile, rename } from 'node:fs/promises';
import { homedir } from 'node:os';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const site = 'https://subtitlemerger.online';
const output = process.env.GROWTH_REPORT_DIR || join(homedir(), 'site-growth-reports', 'subtitlemerger');
const now = new Date();
const isoAgo = hours => new Date(now.getTime() - hours * 3600000).toISOString();
const issues = [];
const escape = value => String(value ?? '').replace(/[\r\n|]/g, ' ').slice(0, 250);
const get = async url => {
  const res = await fetch(url, { signal: AbortSignal.timeout(20000), redirect: 'follow' });
  return res;
};
async function checkUrl(url) {
  const start = Date.now();
  try {
    const res = await get(url);
    const body = await res.text();
    return { url, status: res.status, ms: Date.now() - start, body, final: res.url };
  } catch (e) {
    return { url, status: 0, ms: Date.now() - start, body: '', error: escape(e.message) };
  }
}
async function query(sql) {
  const { stdout } = await run(process.execPath, [
    join(root, 'node_modules/wrangler/bin/wrangler.js'), 'd1', 'execute',
    'bilingual-subtitle-merger-production', '--remote', '--env', 'production',
    '--json', '--command', sql
  ], { cwd: root, timeout: 90000, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  const data = JSON.parse(stdout);
  if (!data[0]?.success) throw new Error('D1 query unsuccessful');
  return data[0].results;
}
const checks = [];
for (const path of ['/', '/robots.txt', '/sitemap.xml']) {
  const check = await checkUrl(site + path);
  checks.push(check);
  if (check.status !== 200) issues.push(`${path} HTTP ${check.status || '请求失败'}`);
}
const sitemap = checks[2].body;
const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].replaceAll('&amp;', '&'));
if (!urls.length) issues.push('Sitemap 未解析到 URL');
const pageChecks = [];
for (const url of urls.slice(0, 100)) {
  try {
    if (new URL(url).origin !== site) { issues.push('Sitemap 包含非本站地址'); continue; }
    const check = await checkUrl(url);
    pageChecks.push(check);
    if (check.status !== 200) issues.push(`${escape(url)} HTTP ${check.status || '请求失败'}`);
  } catch { issues.push('Sitemap 包含无效 URL'); }
}
let events = null, pages = [], sources = [];
try {
  const filter = `occurred_at >= '${isoAgo(48)}' AND occurred_at < '${now.toISOString()}' AND COALESCE(json_extract(CASE WHEN json_valid(props) THEN props ELSE '{}' END, '$.probe'), 0) NOT IN (1, '1', 'true')`;
  events = await query(`SELECT name, SUM(CASE WHEN occurred_at >= '${isoAgo(24)}' THEN 1 ELSE 0 END) AS current, SUM(CASE WHEN occurred_at < '${isoAgo(24)}' THEN 1 ELSE 0 END) AS previous FROM shipsite_events WHERE ${filter} GROUP BY name ORDER BY current DESC`);
  pages = await query(`SELECT path, COUNT(*) AS n FROM shipsite_events WHERE ${filter} AND occurred_at >= '${isoAgo(24)}' AND name = 'page_view' GROUP BY path ORDER BY n DESC LIMIT 10`);
  sources = await query(`SELECT COALESCE(NULLIF(json_extract(CASE WHEN json_valid(props) THEN props ELSE '{}' END, '$.referrer'), ''), '(direct/unknown)') AS source, COUNT(*) AS n FROM shipsite_events WHERE ${filter} AND occurred_at >= '${isoAgo(24)}' AND name = 'page_view' GROUP BY source ORDER BY n DESC LIMIT 10`);
} catch { issues.push('D1 数据读取失败，请检查 Wrangler 登录和权限'); }
let links = [];
try {
  const inventory = JSON.parse(await readFile(join(root, 'ops/backlinks.json'), 'utf8'));
  if (!Array.isArray(inventory)) throw new Error();
  for (const entry of inventory) {
    try {
      const u = new URL(entry.url);
      if (u.protocol !== 'https:' || u.username || u.password || u.hostname === 'localhost' || /^\d|:/.test(u.hostname) || u.hostname.endsWith('.local')) throw new Error();
      const check = await checkUrl(u.href);
      // Verify an actual href, not a mere mention of the domain in page text.
      const hrefs = [...check.body.matchAll(/<a\b[^>]*?\bhref\s*=\s*["']([^"']+)["']/gi)].map(m => m[1].replaceAll('&amp;', '&'));
      const found = hrefs.some(h => { try { return new URL(h, check.final || u).hostname === new URL(site).hostname; } catch { return false; } });
      links.push({ url: u.href, status: check.status, found: check.status === 200 && found });
      if (check.status !== 200 || !found) issues.push(`外链待核查 ${escape(u.href)}`);
    } catch { issues.push('外链清单含无效地址'); }
  }
} catch { issues.push('外链清单读取失败'); }
const event = name => events?.find(e => e.name === name) || { current: 0, previous: 0 };
const pv = event('page_view');
const growth = pv.previous ? `${((pv.current - pv.previous) / pv.previous * 100).toFixed(1)}%` : '基期为零，无法计算';
const errors = events?.filter(e => /(^|_)(error|failed|failure)$/.test(e.name) && e.current > 0) || [];
if (errors.length) issues.push('存在工具错误事件，请检查下方统计');
let browser = null;
try {
  const result = JSON.parse(await readFile(join(output, 'browser-latest.json'), 'utf8'));
  if (now - new Date(result.at) < 2 * 3600000) browser = result;
} catch { /* No recent browser check. */ }
if (browser?.failures.length) issues.push('浏览器测试失败，请检查 browser-latest.json');
if (!browser) issues.push('没有最近两小时的浏览器测试结果');
const lines = [
  '# Subtitle Merger 每日报告', '', `生成时间 UTC ${now.toISOString()}`, '',
  '## 健康与报错', '',
  ...checks.map(c => `- ${escape(c.url)} HTTP ${c.status || '失败'} · ${c.ms}ms`),
  `- Sitemap URL 数量 ${urls.length}，已检查 ${pageChecks.length} 个（最多 100 个）`,
  `- 最近 24 小时工具错误事件 ${events ? errors.reduce((n, e) => n + e.current, 0) : '未知'}`,
  ...errors.map(e => `- ${escape(e.name)} ${e.current}`), '',
  `- 浏览器测试 ${browser ? (browser.failures.length ? '失败' : '通过') : '未知'}${browser ? ' · ' + browser.at : ''}`,
  '## 访问与增长', '',
  ...(events ? [
    `- 最近 24 小时页面浏览 ${pv.current}，前 24 小时 ${pv.previous}，变化 ${growth}`,
    ...events.filter(e => e.current > 0).map(e => `- ${escape(e.name)} ${e.current}`), '',
    '### 热门页面', ...pages.map(p => `- ${escape(p.path)} · ${p.n}`), '',
    '### 来源域名', ...sources.map(s => `- ${escape(s.source)} · ${s.n}`)
  ] : ['- 数据不可用，未按零访问处理。']),
  '', '统计为已上报事件，排除标记为 probe 的记录。匿名模式无法准确计算独立访客；来源缺失也可能显示为 direct/unknown。',
  '', '## 外链', '',
  links.length ? `- 清单中 ${links.length} 条，验证存在 ${links.filter(l => l.found).length} 条。` : '- 清单为空，外链数量未知。请在 ops/backlinks.json 登记已知来源页。',
  ...links.map(l => `- ${escape(l.url)} HTTP ${l.status} · ${l.found ? '发现本站链接' : '未验证'}`),
  '', '此报告仅核验已登记来源，不代表全网反向链接数量。', '',
  '## 待处理', ...(issues.length ? issues.map(i => `- ${i}`) : ['- 本次检查未发现异常。']), ''
];
await mkdir(output, { recursive: true, mode: 0o700 });
const report = lines.join('\n');
const name = now.toISOString().slice(0, 10);
const file = join(output, `${name}.md`);
await writeFile(file + '.tmp', report, { mode: 0o600 });
await rename(file + '.tmp', file);
await writeFile(join(output, 'latest.md'), report, { mode: 0o600 });
console.log(file);
if (!events || checks.some(c => c.status !== 200) || pageChecks.some(c => c.status !== 200)) process.exitCode = 1;
