import { chromium } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { existsSync } from 'node:fs';

const output = process.env.GROWTH_REPORT_DIR || join(homedir(), 'site-growth-reports', 'subtitlemerger');
const base = process.env.BROWSER_CHECK_URL || 'https://subtitlemerger.online/';
const origin = new URL(base).origin;
await mkdir(output, { recursive: true, mode: 0o700 });
const chrome = process.env.CHROME_EXECUTABLE || '/usr/bin/google-chrome';
const browser = await chromium.launch(existsSync(chrome) ? { executablePath: chrome } : {});
const failures = [];
const results = [];
const externalErrors = [];
const tracks = [
  '1\n00:00:01,000 --> 00:00:03,000\nHello world\n',
  '1\n00:00:01,000 --> 00:00:03,000\nHola mundo\n'
];
try {
  for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport, acceptDownloads: true });
    const page = await context.newPage();
    const errors = [];
    const external = new Set();
    page.on('pageerror', error => errors.push('页面脚本异常：' + error.message.slice(0, 200)));
    page.on('requestfailed', request => {
      const url = new URL(request.url());
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return;
      const detail = url.origin + ' ' + (request.failure()?.errorText || '请求失败');
      if (url.origin === origin) errors.push('本站请求失败：' + detail);
      else external.add(detail);
    });
    page.on('response', response => {
      const url = new URL(response.url());
      if (url.origin === origin && response.status() >= 400) errors.push('本站 HTTP ' + response.status() + ' ' + url.pathname);
    });
    try {
      const response = await page.goto(base, { waitUntil: 'load', timeout: 45000 });
      if (response?.status() !== 200) throw new Error('首页 HTTP ' + response?.status());
      for (const [index, side] of ['a', 'b'].entries()) {
        const input = page.locator('#track-' + side + '-text');
        const details = page.locator('details').filter({ has: input });
        if (await details.count() && !(await details.first().evaluate(el => el.open))) {
          await details.first().locator('summary').click();
        }
        await input.fill(tracks[index]);
      }
      await page.locator('[data-jtbd-action="merge"]').click();
      const link = page.locator('a[download]').first();
      await link.waitFor({ timeout: 15000 });
      const [download] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), link.click()]);
      if (await download.failure()) throw new Error('下载失败');
      const content = await readFile(await download.path(), 'utf8');
      if (!content.includes('Hello world') || !content.includes('Hola mundo')) throw new Error('下载内容缺少双语字幕');
      if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)) throw new Error('页面横向溢出');
      if (errors.length) throw new Error(errors.join('；'));
      results.push({ viewport: viewport.width, ok: true, downloadVerified: true });
    } catch (error) {
      failures.push({ viewport: viewport.width, error: error.message.slice(0, 500), firstPartyErrors: errors.slice(0, 5) });
      await page.screenshot({ path: join(output, 'failure-' + viewport.width + '.png'), fullPage: true }).catch(() => {});
    } finally {
      if (external.size) externalErrors.push({ viewport: viewport.width, sources: [...external] });
      await context.close();
    }
  }
} finally { await browser.close(); }
const result = { at: new Date().toISOString(), results, failures, externalErrors };
await writeFile(join(output, 'browser-latest.json'), JSON.stringify(result, null, 2), { mode: 0o600 });
console.log(JSON.stringify(result));
if (failures.length) process.exitCode = 1;
