// Run against the exported site with BASE_URL=http://127.0.0.1:4321 node checks/home-workspace.mjs.
// All API calls are mocked. No translation provider or payment is contacted.
import { chromium } from "playwright";
import assert from "node:assert/strict";

const base = process.env.BASE_URL ?? "http://127.0.0.1:4321";
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROME_EXECUTABLE ? { executablePath: process.env.CHROME_EXECUTABLE } : {}),
});
try {
  const context = await browser.newContext({ locale: "zh-CN" });
  const page = await context.newPage();
  let signedIn = false;
  let tester = true;
  let translations = 0;
  await context.route("**/api/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const reply = data => route.fulfill({ json: data });
    if (path === "/api/auth/config") return reply({ sign_in_ready: true });
    if (path === "/api/auth/me") return signedIn
      ? reply({ signedIn: true, user: { email: "test@example.com" }, plan: "free", subscription: false, translationTest: tester })
      : route.fulfill({ status: 401, json: { signedIn: false } });
    if (path === "/api/auth/google/start") {
      signedIn = true;
      await context.addCookies([{ name: "shipsite_session_hint", value: "1", url: base }]);
      return route.fulfill({ status: 302, headers: { location: "/?mode=translate#merge" } });
    }
    if (path === "/api/translate") {
      translations++;
      const body = request.postDataJSON();
      assert.equal(body.targetLang, "Spanish");
      assert.match(body.text, /Welcome to the studio/);
      return reply({ content: "1\n00:00:01,000 --> 00:00:03,000\nWelcome to the studio.\nBienvenidos al estudio.\n", format: "srt", cues: 1 });
    }
    return reply({ ok: true });
  });
  await page.goto(base);
  const modeSwitch = page.getByRole("group", { name: "Subtitle tools" });
  const desktopSwitch = await modeSwitch.boundingBox();
  assert.ok(desktopSwitch && desktopSwitch.width < 400, "Mode switch should stay compact on desktop");
  await page.setViewportSize({ width: 375, height: 812 });
  const mobileSwitch = await modeSwitch.boundingBox();
  assert.ok(mobileSwitch && mobileSwitch.x >= 0 && mobileSwitch.x + mobileSwitch.width <= 375, "Mode switch should fit on mobile");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole("button", { name: "AI Translate" }).click();
  await page.getByText("Choose subtitle file", { exact: true }).waitFor();
  await page.getByText("No file selected", { exact: true }).waitFor();
  assert.equal(await page.getByLabel("2. Target language").inputValue(), "English");
  assert.equal(await page.getByRole("button", { name: "Translate with AI" }).isDisabled(), true);
  await page.getByRole("button", { name: "Use sample subtitles" }).click();
  await page.getByLabel("2. Target language").selectOption("Spanish");
  await page.getByRole("button", { name: "Translate with AI" }).click();
  await page.getByRole("button", { name: "Sign in with Google" }).click();
  await page.getByText("sample.srt", { exact: true }).waitFor();
  assert.equal(await page.getByLabel("2. Target language").inputValue(), "Spanish");
  await page.getByRole("button", { name: "Translate with AI" }).click();
  await page.getByRole("link", { name: "Download bilingual file" }).waitFor();
  assert.equal(translations, 1);
  tester = false;
  await page.reload();
  await page.getByRole("button", { name: "Use sample subtitles" }).click();
  await page.getByRole("button", { name: "Translate with AI" }).click();
  await page.getByRole("button", { name: "View plans" }).waitFor();
  assert.equal(translations, 1);
  await page.getByRole("button", { name: "Merge subtitles" }).click();
  assert.equal(await page.getByRole("button", { name: "Merge subtitles" }).getAttribute("aria-pressed"), "true");
  await context.close();
  console.log("Home workspace checks passed.");
} finally {
  await browser.close();
}
