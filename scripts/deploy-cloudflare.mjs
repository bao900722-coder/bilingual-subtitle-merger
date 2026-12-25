import { spawnSync } from "node:child_process";

const siteUrl = "https://subtitlemerger.online";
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
