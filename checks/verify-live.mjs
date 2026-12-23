// checks/verify-live.mjs — the site's own real-path test, run by verify_live on
// the deployed preview after the platform's standard real-use steps.
// Chromium and WebKit each drive the real merge job end to end: two whole-film
// SRT files (~400 cues each) loaded as files, the hand fixes, both download
// formats opened and byte-checked, both settings, a keyboard run, and the
// one-screen loop at 1440x900. The Chromium run adds the phone-width pass
// (390x844, no WebGPU) and an overflow sweep over every published page.
import { chromium, webkit } from "playwright";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const base = (process.env.SHIPSITE_URL || "").replace(/\/+$/, "");
if (!base) { console.error("SHIPSITE_URL missing"); process.exit(2); }
const origin = new URL(base).origin;
const kind = process.env.SHIPSITE_BROWSER || "chromium";

/* ---- fixtures: one act of a film, two languages, real drift ---- */
const EN = [
  "You said the shipment would arrive before Tuesday morning.",
  "Nobody signs anything until the lawyer has read every page.",
  "Take the east road and keep the lights off.",
  "I counted the boxes twice; there were nine, not eight.",
  "The tide will not wait for your argument.",
  "Write it down exactly as he said it.",
  "The ferry leaves at six, not at seven.",
  "If the door is locked, go around the back.",
  "He kept the receipts taped under the drawer.",
  "Ask the harbourmaster about the blue boat.",
  "She was on the pier an hour before the storm.",
  "The manifest lists three crates of medicine.",
  "Don't open that envelope in a crowded room.",
  "My father trusted this company with his name.",
  "The guards change at midnight and again at four.",
  "Then we move tonight, and we move quietly.",
];
const ES = [
  "Dijiste que el envío llegaría antes del martes por la mañana.",
  "Nadie firma nada hasta que el abogado lea cada página.",
  "Toma el camino del este y mantén las luces apagadas.",
  "Conté las cajas dos veces; había nueve, no ocho.",
  "La marea no esperará tu discusión.",
  "Escríbelo exactamente como lo dijo.",
  "El ferry sale a las seis, no a las siete.",
  "Si la puerta está cerrada, rodea la casa.",
  "Guardó los recibos pegados bajo el cajón.",
  "Pregunta al capataz del puerto por el barco azul.",
  "Ella estuvo en el muelle una hora antes de la tormenta.",
  "El manifiesto lista tres cajas de medicina.",
  "No abras ese sobre en un cuarto lleno de gente.",
  "Mi padre confió en esta empresa con su nombre.",
  "Los guardias cambian a medianoche y otra vez a las cuatro.",
  "Entonces nos movemos esta noche, y en silencio.",
];
const SECOND_EN = "— and keep this part off the record.";
const SECOND_ES = "— y mantén esta parte fuera del registro.";

const tcf = (ms) => {
  const s = Math.floor(ms / 1000);
  const p = (n, w = 2) => String(n).padStart(w, "0");
  return `${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)},${p(ms % 1000, 3)}`;
};

function buildSrt(lang, { count, skip = [], drift = 0 }) {
  const lines = lang === "en" ? EN : ES;
  const second = lang === "en" ? SECOND_EN : SECOND_ES;
  const blocks = [];
  let n = 0;
  for (let i = 0; i < count; i++) {
    if (skip.includes(i)) continue;
    const start = i * 5000 + drift;
    const end = start + 3800;
    let text = lines[i % lines.length];
    if (i % 8 === 0) text += `\n${second}`;
    blocks.push(`${++n}\n${tcf(start)} --> ${tcf(end)}\n${text}\n`);
  }
  return `\n${blocks.join("\n")}`;
}

const fixDir = join(root, ".cache", "fixtures");
mkdirSync(fixDir, { recursive: true });
writeFileSync(join(fixDir, "act-en-400.srt"), buildSrt("en", { count: 400, skip: [250] }));
writeFileSync(join(fixDir, "act-es-400.srt"), buildSrt("es", { count: 400, skip: [300], drift: 100 }));
const SHORT_EN = buildSrt("en", { count: 6 });
const SHORT_ES = buildSrt("es", { count: 6, drift: 100 });

/* ---- reporting ---- */
const out = { controls: [], downloads: [], overflow: [], consoleErrors: [], failedRequests: [] };
let failed = false;
const record = (name, ok, detail = "") => {
  out.controls.push({ name, ok: !!ok, detail: String(detail).slice(0, 150) });
  if (!ok) failed = true;
};

const wire = (page) => {
  page.on("console", (m) => {
    const t = m.text();
    if (m.type() === "error" && !/report-only/i.test(t)) out.consoleErrors.push(t.slice(0, 200));
  });
  page.on("requestfailed", (r) => {
    if (r.url().startsWith(origin)) out.failedRequests.push(`reqfailed ${r.url().slice(0, 150)}`);
  });
  page.on("response", (r) => {
    if (r.url().startsWith(origin) && r.status() >= 400) out.failedRequests.push(`${r.status()} ${r.url().slice(0, 140)}`);
  });
};

const primary = (page) => page.locator("#merge button.ss-primary").first();
const openOptions = async (page) => {
  const more = page.locator("#merge details.ss-tool-more");
  if ((await more.count()) && !(await page.locator("#merge-format").isVisible())) {
    await more.locator("summary").click();
  }
};
const bottoms = (page, sels) =>
  page.evaluate(
    (sels) => sels.map((sel) => { const el = document.querySelector(sel); return el ? Math.round(el.getBoundingClientRect().bottom) : null; }),
    sels
  );
const statsText = async (page) => (((await page.locator(".ss-stats").first().textContent()) ?? "").replace(/\s+/g, " ").trim());

/* ---- the real job, on a visitor-sized input ---- */
async function core(page, { vh, small }) {
  const files = small
    ? { a: "act-en-6.srt", b: "act-es-6.srt", pairs: 6 }
    : { a: "act-en-400.srt", b: "act-es-400.srt", pairs: 398 };
  if (small) {
    writeFileSync(join(fixDir, files.a), SHORT_EN);
    writeFileSync(join(fixDir, files.b), SHORT_ES);
  }

  await page.goto(`${base}/`, { waitUntil: "load" });
  await page.waitForSelector("#merge");

  const h1 = ((await page.locator("h1").first().textContent()) ?? "").trim();
  record("h1 names the merger", /Bilingual Subtitle Merger/.test(h1), h1);

  const pre = await bottoms(page, ["#track-a-text", "#track-b-text"]);
  record(`inputs on first screen (≤${vh})`, pre.every((b) => b !== null && b <= vh), JSON.stringify(pre));
  const dis = await primary(page).getAttribute("aria-disabled");
  record("primary ready with sample text", dis === null, `aria-disabled=${dis}`);

  // real files, not paste: the whole act, both languages
  await page.setInputFiles("input[data-tool-input='track-a']", join(fixDir, files.a));
  await page.setInputFiles("input[data-tool-input='track-b']", join(fixDir, files.b));
  await page
    .waitForFunction((n) => (document.querySelector("#track-a-name") ?? { textContent: "" }).textContent?.includes(n), files.a, { timeout: 8000 })
    .catch(() => {});
  const nameA = ((await page.locator("#track-a-name").textContent()) ?? "").trim();
  record("track A file loaded", nameA.includes(files.a), nameA);
  const nameB = ((await page.locator("#track-b-name").textContent()) ?? "").trim();
  record("track B file loaded", nameB.includes(files.b), nameB);

  // run and reach a result
  await primary(page).click();
  await page.waitForSelector("#merge .ss-result", { timeout: 20000 });
  const state = await page.locator(".ss-tool-scope").getAttribute("data-state");
  record("merge reaches success", state === "success", String(state));
  const stats = await statsText(page);
  record(`auto pairing → ${files.pairs} pairs`, stats.includes(`${files.pairs} pairs`), stats.slice(0, 90));

  // hand fixes: unpair the first merged cue, then pair it back to its nearest partner
  await page.locator(".ss-cue .ss-fix-btn").first().click();
  const un = await statsText(page);
  record("unpair works", un.includes(`${files.pairs - 1} pairs`), un.slice(0, 90));
  await page.locator(".ss-cue .ss-fix-btn").first().click();
  const re = await statsText(page);
  record("pair with nearest restores", re.includes(`${files.pairs} pairs`), re.slice(0, 90));

  if (!small) {
    // downloads: both formats, opened and byte-checked
    const [srtDl] = await Promise.all([page.waitForEvent("download"), page.locator(".ss-down-chip").first().click()]);
    const srtBuf = readFileSync(await srtDl.path());
    const srtText = srtBuf.toString("utf8");
    const srtOk =
      srtText.startsWith("1\n00:00:00,000") && srtText.includes("shipment would arrive") && srtText.includes("envío llegaría");
    record("SRT download opens + pairs both languages", srtOk, `${srtBuf.length}B`);
    out.downloads.push({ name: "bilingual.srt", ok: srtOk, type: "SRT: index + timestamps", bytes: srtBuf.length });

    const [vttDl] = await Promise.all([page.waitForEvent("download"), page.locator(".ss-down-chip").nth(1).click()]);
    const vttBuf = readFileSync(await vttDl.path());
    const vttOk = vttBuf.toString("utf8").startsWith("WEBVTT");
    record("VTT download opens", vttOk, `${vttBuf.length}B`);
    out.downloads.push({ name: "bilingual.vtt", ok: vttOk, type: "WEBVTT header", bytes: vttBuf.length });

    // settings: the result follows the select
    await openOptions(page);
    await page.locator("#merge-format").selectOption("vtt");
    const chip = (((await page.locator(".ss-down-chip").first().textContent()) ?? "")).replace(/\s+/g, " ").trim();
    record("format select follows", chip.includes("bilingual.vtt"), chip.slice(0, 60));
    await page.locator("#merge-tolerance").selectOption("strict");
    const strictStats = await statsText(page);
    record("strict tolerance → 0 pairs", strictStats.includes("0 pairs"), strictStats.slice(0, 90));
    await page.locator("#merge-tolerance").selectOption("auto");
    const autoStats = await statsText(page);
    record("auto tolerance restores pairs", autoStats.includes(`${files.pairs} pairs`), autoStats.slice(0, 90));

    // the whole loop still fits the first screen after a run
    const post = await bottoms(page, ["#track-a-text", "#track-b-text", ".ss-result-title", ".ss-down-chip", "#merge-format"]);
    record(`loop within first screen after run (≤${vh})`, post.every((b) => b !== null && b <= vh), JSON.stringify(post));

    // keyboard path from empty
    await page.locator("#merge button.ss-quiet").click();
    const idle = await page.locator(".ss-tool-scope").getAttribute("data-state");
    record("merge again resets to idle", idle === "idle", String(idle));
    await page.locator("#track-a-text").fill(SHORT_EN);
    await page.locator("#track-b-text").fill(SHORT_ES);
    await primary(page).press("Enter");
    await page.waitForSelector("#merge .ss-result", { timeout: 20000 });
    const kbStats = await statsText(page);
    record("keyboard run merges", kbStats.includes("6 pairs"), kbStats.slice(0, 90));
  }
}

/* ---- phone: the tool first, still working with a thumb ---- */
async function phonePass(browser) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await ctx.addInitScript(() => { delete Navigator.prototype.gpu; });
  const page = await ctx.newPage();
  wire(page);
  await page.goto(`${base}/`, { waitUntil: "load" });
  await page.waitForSelector("#merge");
  const pre = await bottoms(page, ["#track-a-text", "#track-b-text"]);
  record("phone: inputs on first screen", pre.every((b) => b !== null && b <= 844), JSON.stringify(pre));
  await page.setInputFiles("input[data-tool-input='track-a']", join(fixDir, "act-en-6.srt"));
  await page.setInputFiles("input[data-tool-input='track-b']", join(fixDir, "act-es-6.srt"));
  await primary(page).click();
  await page.waitForSelector("#merge .ss-result", { timeout: 20000 });
  const stats = await statsText(page);
  record("phone: merge completes", stats.includes("6 pairs"), stats.slice(0, 90));
  const post = await bottoms(page, ["#track-b-text", ".ss-result-title"]);
  record("phone: result starts on first screen", post.every((b) => b !== null && b <= 844), JSON.stringify(post));
  await ctx.close();
}

/* ---- no page may overflow its viewport ---- */
async function overflowPass(browser) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  wire(page);
  const routes = ["/", "/pricing/", "/contact/", "/privacy/", "/terms/", "/cookies/", "/refund/"];
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    for (const route of routes) {
      await page.goto(base + route, { waitUntil: "load" });
      const sw = await page.evaluate(() => document.documentElement.scrollWidth);
      const iw = await page.evaluate(() => window.innerWidth);
      if (sw > iw + 1) out.overflow.push(`${route} @${width}: ${sw} > ${iw}`);
    }
  }
  await ctx.close();
  record("no page overflows its viewport", out.overflow.length === 0, out.overflow.join("; ").slice(0, 150));
}

/* ---- run ---- */
const launcher = kind === "webkit" ? webkit : chromium;
const browser = await launcher.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
wire(page);
await core(page, { vh: 900, small: false });
await ctx.close();
if (kind !== "webkit") {
  await phonePass(browser);
}
await overflowPass(browser);
await browser.close();

record("no console errors", out.consoleErrors.length === 0, out.consoleErrors[0] ?? "");
record("no failed same-origin requests", out.failedRequests.length === 0, out.failedRequests[0] ?? "");

console.log("VERIFY_LIVE " + JSON.stringify(out));
process.exit(failed ? 1 : 0);
