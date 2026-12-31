import os
import pathlib
import plistlib
import subprocess
import shutil

root = pathlib.Path(__file__).resolve().parents[2]
home = pathlib.Path.home()
node = shutil.which("node")
if not node:
    raise SystemExit("node is required")
label = "online.subtitlemerger.daily-growth"
folder = home / "Library/LaunchAgents"
folder.mkdir(parents=True, exist_ok=True)
reports = home / "site-growth-reports/subtitlemerger"
reports.mkdir(parents=True, exist_ok=True, mode=0o700)
target = folder / (label + ".plist")
data = {
    "Label": label,
    "ProgramArguments": ["/bin/bash", str(root / "scripts/growth/daily.sh")],
    "WorkingDirectory": str(root),
    "EnvironmentVariables": {"PATH": str(pathlib.Path(node).parent) + ":/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"},
    "StartCalendarInterval": {"Hour": 9, "Minute": 0},
    "StandardOutPath": str(reports / "scheduler.log"),
    "StandardErrorPath": str(reports / "scheduler-error.log"),
}
with target.open("wb") as f:
    plistlib.dump(data, f)
os.chmod(target, 0o600)
domain = "gui/" + str(os.getuid())
subprocess.run(["launchctl", "bootout", domain + "/" + label], capture_output=True)
subprocess.run(["launchctl", "bootstrap", domain, str(target)], check=True)
print("Installed " + label)
