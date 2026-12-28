#!/bin/bash
# Runs `logbook ship` every 15 minutes on this Mac. It writes at most one file per three-hour slot.
set -euo pipefail
R="$(cd "$(dirname "$0")" && pwd)"; L=com.amol.logbook; P="$HOME/Library/LaunchAgents/$L.plist"
[ "${1:-}" = remove ] && { launchctl bootout "gui/$(id -u)/$L" 2>/dev/null || true; rm -f "$P"; echo "Removed."; exit; }
case "$R" in *"Mobile Documents"*|"$HOME/Documents"/*|"$HOME/Desktop"/*) echo "Move this folder out of Documents, Desktop and iCloud first. iCloud can damage .git, and github-autopush would commit here."; exit 1;; esac
N="$(command -v node)" || { echo "Install Node 20 or later first."; exit 1; }
[ -f "$HOME/Library/Application Support/Logbook/config.json" ] || { echo "Run: node bin/logbook.js setup <name>"; exit 1; }
mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
cat > "$P" <<X
<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>Label</key><string>$L</string><key>ProgramArguments</key><array><string>$N</string><string>$R/bin/logbook.js</string><string>ship</string></array>
<key>StartInterval</key><integer>900</integer><key>RunAtLoad</key><true/><key>StandardOutPath</key><string>$HOME/Library/Logs/logbook.log</string><key>StandardErrorPath</key><string>$HOME/Library/Logs/logbook.log</string></dict></plist>
X
launchctl bootout "gui/$(id -u)/$L" 2>/dev/null || true; launchctl bootstrap "gui/$(id -u)" "$P"; echo "Running. Log: ~/Library/Logs/logbook.log"
