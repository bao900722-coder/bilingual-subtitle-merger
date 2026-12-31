#!/bin/bash
set -u
cd "$(dirname "$0")/../.." || exit 1
export PATH="$(dirname "$(command -v node)"):$PATH"
node scripts/growth/browser-check.mjs
browser_status=$?
node scripts/growth/report.mjs
report_status=$?
if [ "$browser_status" -ne 0 ] || [ "$report_status" -ne 0 ]; then
  exit 1
fi
