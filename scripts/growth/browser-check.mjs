import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { existsSync } from 'node:fs';

const output = process.env.GROWTH_REPORT_DIR || join(homedir(), 'site-growth-reports', 'subtitlemerger');
await mkdir(output, { recursive: true, mode: 0o700 });
const chrome = process.env.CHROME_EXECUTABLE || '/usr/bin/google-chrome';
const browser = await chromium.launch(existsSync(chrome) ? { executablePath: chrome } : {});
const failures = [];
const results = [];
try {
  for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport, acceptDownloads: true });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text().slice(0, 200)); });
    try {
      const response = await page.goto('https://subtitlemerger.online/', { waitUntil: 'networkidle', timeout: 45000 });
      if (response?.status() !== 200) throw new Error('首页 HTTP ' + response?.status());
      await page.locator('#track-a-text').fill('1\n00:00:01,000 --> 00:00:03,000\nHello world\n');
      await page.locator('#track-b-text').fill('1\n00:00:01,000 --> 00:00:03,000\nHola mundo\n');
      await page.locator('[data-jtbd-action="merge"]').click();
      await page.locator('a[download]').first().waitFor({ timeout: 15000 });
      const downloadPromise = page.waitForEvent('download', { timeout: 15000 });
      await page.locator('a[download]').first().click();
      const download = await downloadPromise;
      if (await download.failure()) throw new Error('下载失败');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      if (overflow) throw new Error('页面横向溢出');
      results.push({ viewport: viewport.width, ok: true, consoleErrors: errors.length });
    } catch (error) {
      failures.push({ viewport: viewport.width, error: error.message.slice(0, 300) });
      await page.screenshot({ path: join(output, 'failure-' + viewport.width + '.png'), fullPage: true }).catch(() => {});
    }
    if (errors.length) failures.push({ viewport: viewport.width, consoleErrors: errors.slice(0, 5) });
    await context.close();
  }
} finally { await browser.close(); }
const result = { at: new Date().toISOString(), results, failures };
await writeFile(join(output, 'browser-latest.json'), JSON.stringify(result, null, 2), { mode: 0o600 });
console.log(JSON.stringify(result));
if (failures.length) process.exitCode = 1;
