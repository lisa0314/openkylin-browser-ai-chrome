#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
PROFILE_DIR="${OPENKYLIN_UNSIGNED_FIREFOX_PROFILE:-$SCRIPT_DIR/profile}"
if [[ -z "${FIREFOX_BIN:-}" ]]; then
    if [[ -x "$HOME/.local/opt/firefox-devedition/firefox" ]]; then
        FIREFOX_BIN="$HOME/.local/opt/firefox-devedition/firefox"
    else
        FIREFOX_BIN=/opt/apps/net.mozilla.firefox/firefox
    fi
fi

if [[ ! -f "$PROFILE_DIR/user.js" || ! -f "$PROFILE_DIR/extensions/openkylin-browser-ai@openkylin.top.xpi" ]]; then
    "$SCRIPT_DIR/setup.sh"
fi

if [[ ! -x "$FIREFOX_BIN" ]]; then
    echo "Firefox executable not found: $FIREFOX_BIN" >&2
    exit 1
fi

if [[ "$FIREFOX_BIN" == "/opt/apps/net.mozilla.firefox/firefox" ]]; then
    cat >&2 <<'EOF'
This is the openKylin Mozilla Release build. Release builds normally reject
unsigned extensions even when xpinstall.signatures.required=false. Use a
Developer Edition/Nightly or a custom openKylin Firefox build, for example:

  FIREFOX_BIN=/path/to/custom/firefox demo/unsigned-firefox/run.sh
EOF
    exit 2
fi

exec "$FIREFOX_BIN" --no-remote --profile "$PROFILE_DIR" "${@:-about:addons}"
