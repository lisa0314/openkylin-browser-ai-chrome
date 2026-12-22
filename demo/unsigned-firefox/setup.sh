#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
ROOT_DIR="$(CDPATH= cd -- "$SCRIPT_DIR/../.." && pwd)"
PROFILE_DIR="${OPENKYLIN_UNSIGNED_FIREFOX_PROFILE:-$SCRIPT_DIR/profile}"
XPI_PATH="$SCRIPT_DIR/openkylin-browser-ai-0.1.0-unsigned.xpi"
EXTENSION_ID="openkylin-browser-ai@openkylin.top"
NATIVE_MANIFEST_DIR="${OPENKYLIN_NATIVE_MANIFEST_DIR:-$HOME/.mozilla/native-messaging-hosts}"
NATIVE_MANIFEST="$NATIVE_MANIFEST_DIR/org.openkylin.browser_ai.json"

export ROOT_DIR PROFILE_DIR XPI_PATH EXTENSION_ID

python3 - <<'PY'
import os
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

root = Path(os.environ["ROOT_DIR"])
output = Path(os.environ["XPI_PATH"])
source = root / "firefox"
output.parent.mkdir(parents=True, exist_ok=True)

files = sorted(path for path in source.rglob("*") if path.is_file())
with ZipFile(output, "w", compression=ZIP_DEFLATED) as archive:
    for path in files:
        archive.write(path, path.relative_to(source).as_posix())
print(f"Built unsigned XPI: {output}")
PY

mkdir -p "$PROFILE_DIR/extensions"
cp "$XPI_PATH" "$PROFILE_DIR/extensions/$EXTENSION_ID.xpi"

cat > "$PROFILE_DIR/user.js" <<'EOF'
// This profile is isolated for the openKylin unsigned-extension demo.
// It is intentionally unsafe for general browsing.
user_pref("xpinstall.signatures.required", false);
user_pref("extensions.autoDisableScopes", 0);
user_pref("extensions.enabledScopes", 15);
user_pref("browser.shell.checkDefaultBrowser", false);
user_pref("browser.startup.page", 1);
user_pref("browser.startup.homepage", "about:addons");
EOF

created_native_manifest=0
if [[ ! -f "$NATIVE_MANIFEST" ]]; then
    host_path="${OPENKYLIN_NATIVE_HOST:-}"
    if [[ -z "$host_path" && -x /usr/lib/kylin-genai-native-host/kylin-genai-native-host ]]; then
        host_path=/usr/lib/kylin-genai-native-host/kylin-genai-native-host
    fi
    if [[ -z "$host_path" && -x "$ROOT_DIR/native-host/build/kylin-genai-native-host" ]]; then
        host_path="$ROOT_DIR/native-host/build/kylin-genai-native-host"
    fi
    if [[ -n "$host_path" ]]; then
        python3 "$ROOT_DIR/scripts/install_native_host.py" \
            --host "$host_path" \
            --manifest-dir "$NATIVE_MANIFEST_DIR"
        touch "$NATIVE_MANIFEST_DIR/.openkylin-browser-ai-demo-created"
        created_native_manifest=1
    else
        echo "Warning: native host executable not found; the extension UI can still be inspected." >&2
    fi
fi

printf 'Demo profile: %s\n' "$PROFILE_DIR"
printf 'Unsigned XPI: %s\n' "$XPI_PATH"
printf 'Signature preference: %s\n' "$PROFILE_DIR/user.js"
if [[ "$created_native_manifest" == 1 ]]; then
    printf 'Native host registration: %s (created by this demo)\n' "$NATIVE_MANIFEST"
elif [[ -f "$NATIVE_MANIFEST" ]]; then
    printf 'Native host registration: %s (existing file preserved)\n' "$NATIVE_MANIFEST"
else
    printf 'Native host registration: not installed\n'
fi
