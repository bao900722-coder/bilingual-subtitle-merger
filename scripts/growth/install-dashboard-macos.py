import os
import pathlib
import plistlib
import shutil
import subprocess
import re

root = pathlib.Path(__file__).resolve().parents[2]
home = pathlib.Path.home()
node = shutil.which("node")
if not node:
    raise SystemExit("Node.js is required")
label = "online.subtitlemerger.local-dashboard"
folder = home / "Library/LaunchAgents"
folder.mkdir(parents=True, exist_ok=True)
logs = home / "site-growth-reports/subtitlemerger"
logs.mkdir(parents=True, exist_ok=True, mode=0o700)
target = folder / (label + ".plist")
environment = {"PATH": str(pathlib.Path(node).parent) + ":/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"}
proxy = subprocess.run(["/usr/sbin/scutil", "--proxy"], capture_output=True, text=True, check=True).stdout
def proxy_setting(key):
    match = re.search(r"^\s*" + key + r"\s*:\s*(\S+)", proxy, re.MULTILINE)
    return match.group(1) if match else None
if proxy_setting("HTTPSEnable") == "1" and proxy_setting("HTTPSProxy") and proxy_setting("HTTPSPort"):
    endpoint = "http://" + proxy_setting("HTTPSProxy") + ":" + proxy_setting("HTTPSPort")
    environment.update({"HTTPS_PROXY": endpoint, "HTTP_PROXY": endpoint, "NO_PROXY": "localhost,127.0.0.1"})
config = {
    "Label": label,
    "ProgramArguments": [node, "--use-env-proxy", str(root / "scripts/growth/local-server.mjs")],
    "WorkingDirectory": str(root),
    "RunAtLoad": True,
    "KeepAlive": True,
    "EnvironmentVariables": environment,
    "StandardOutPath": str(logs / "dashboard.log"),
    "StandardErrorPath": str(logs / "dashboard-error.log")
}
with target.open("wb") as f:
    plistlib.dump(config, f)
os.chmod(target, 0o600)
domain = "gui/" + str(os.getuid())
subprocess.run(["launchctl", "bootout", domain + "/" + label], capture_output=True)
subprocess.run(["launchctl", "bootstrap", domain, str(target)], check=True)
print("Local dashboard installed")
