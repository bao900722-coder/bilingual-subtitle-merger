import os
import pathlib
import plistlib
import shutil
import subprocess
import time

root = pathlib.Path(__file__).resolve().parents[2]
home = pathlib.Path.home()
node = shutil.which("node")
if not node:
    raise SystemExit("Node.js is required")
label = "online.subtitlemerger.backlinks"
folder = home / "Library/LaunchAgents"
folder.mkdir(parents=True, exist_ok=True)
logs = home / "site-growth-reports/subtitlemerger"
logs.mkdir(parents=True, exist_ok=True, mode=0o700)
dashboard = folder / "online.subtitlemerger.local-dashboard.plist"
with dashboard.open("rb") as f:
    environment = plistlib.load(f).get("EnvironmentVariables", {})
config = {
    "Label": label,
    "ProgramArguments": [node, "--use-env-proxy", str(root / "scripts/growth/backlink-worker.mjs")],
    "WorkingDirectory": str(root),
    "EnvironmentVariables": environment,
    "StartCalendarInterval": {"Hour": 9, "Minute": 15},
    "RunAtLoad": False,
    "StandardOutPath": str(logs / "backlinks.log"),
    "StandardErrorPath": str(logs / "backlinks-error.log")
}
target = folder / (label + ".plist")
with target.open("wb") as f:
    plistlib.dump(config, f)
os.chmod(target, 0o600)
domain = "gui/" + str(os.getuid())
subprocess.run(["launchctl","bootout",domain + "/" + label], capture_output=True)
for attempt in range(5):
    result = subprocess.run(["launchctl","bootstrap",domain,str(target)], capture_output=True, text=True)
    if result.returncode == 0:
        break
    time.sleep(1)
else:
    raise SystemExit(result.stderr)
print("Installed " + label)
