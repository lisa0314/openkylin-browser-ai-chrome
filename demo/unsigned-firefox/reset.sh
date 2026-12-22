#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
PROFILE_DIR="${OPENKYLIN_UNSIGNED_FIREFOX_PROFILE:-$SCRIPT_DIR/profile}"
XPI_PATH="$SCRIPT_DIR/openkylin-browser-ai-0.1.0-unsigned.xpi"
NATIVE_MANIFEST_DIR="${OPENKYLIN_NATIVE_MANIFEST_DIR:-$HOME/.mozilla/native-messaging-hosts}"
NATIVE_MANIFEST="$NATIVE_MANIFEST_DIR/org.openkylin.browser_ai.json"

if pgrep -af -- "--profile[= ]$PROFILE_DIR" >/dev/null 2>&1; then
    echo "The demo Firefox is still running with profile $PROFILE_DIR; close it first." >&2
    exit 1
fi

rm -rf "$PROFILE_DIR" "$XPI_PATH"

# setup.sh only creates this registration when it was absent. A marker keeps
# cleanup conservative: existing user registrations are never removed.
if [[ -f "$NATIVE_MANIFEST_DIR/.openkylin-browser-ai-demo-created" ]]; then
    rm -f "$NATIVE_MANIFEST" "$NATIVE_MANIFEST_DIR/.openkylin-browser-ai-demo-created"
fi

echo "Removed unsigned Firefox demo profile and generated XPI."

