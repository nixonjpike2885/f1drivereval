#!/bin/bash
# Run scripts/update.sh every Monday at 09:00 (or at the next wake, if the Mac was asleep), via launchd.
# Remove: launchctl bootout gui/$(id -u)/com.f1drivereval.update && rm ~/Library/LaunchAgents/com.f1drivereval.update.plist
set -euo pipefail
repo="$(cd "$(dirname "$0")/.." && pwd)"
plist="$HOME/Library/LaunchAgents/com.f1drivereval.update.plist"
cat > "$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.f1drivereval.update</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$repo/scripts/update.sh</string></array>
  <key>StartCalendarInterval</key><dict><key>Weekday</key><integer>1</integer><key>Hour</key><integer>9</integer><key>Minute</key><integer>0</integer></dict>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>$(dirname "$(command -v uv)"):/usr/bin:/bin</string></dict>
  <key>StandardOutPath</key><string>$HOME/Library/Logs/f1drivereval-update.log</string>
  <key>StandardErrorPath</key><string>$HOME/Library/Logs/f1drivereval-update.log</string>
</dict>
</plist>
PLIST
launchctl bootout "gui/$(id -u)/com.f1drivereval.update" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$plist"
echo "Installed: runs every Monday 09:00. Log: ~/Library/Logs/f1drivereval-update.log"
