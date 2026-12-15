#!/usr/bin/env bash
set -euo pipefail
out=android-smoke-evidence
mkdir -p "$out"
app=com.cybersarah.controlcenter
apk=android/app/build/outputs/apk/debug/app-debug.apk
sha256sum "$apk" | cut -d' ' -f1 > "$out/apk-sha256.txt"
printf '%s\n' "$GITHUB_SHA" > "$out/tested-revision.txt"
adb shell cmd connectivity airplane-mode enable
adb shell svc wifi disable
adb shell svc data disable
adb shell settings get global airplane_mode_on | tr -d '\r' | tee "$out/airplane-mode.txt" | grep -Fxq 1
adb shell settings get global wifi_on | tr -d '\r' | tee "$out/wifi-on.txt" | grep -Fxq 0
adb install "$apk"
adb shell pm clear "$app" | grep -Fxq Success
adb logcat -b crash -c
adb shell am start -W -n "$app/.MainActivity" | tee "$out/launch.txt"
grep -Eq 'Status: ok' "$out/launch.txt"
check_login() {
  python3 - "$out/login.xml" "$app" <<'PY_CHECK'
import re
import sys
import xml.etree.ElementTree as ET

def visible(node):
    if node.get("visible-to-user") == "false":
        return False
    m = re.fullmatch(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", node.get("bounds", ""))
    if not m:
        return False
    x, y, right, bottom = map(int, m.groups())
    return right > x and bottom > y

try:
    root = ET.parse(sys.argv[1])
except (OSError, ET.ParseError):
    sys.exit(1)
nodes = [n for n in root.iter("node") if n.get("package") == sys.argv[2] and visible(n)]
edits = [n for n in nodes if n.get("class") == "android.widget.EditText" and n.get("enabled") == "true" and n.get("focusable") == "true"]
assert any(n.get("password") == "false" for n in edits), "missing account input"
assert any(n.get("password") == "true" for n in edits), "missing masked password input"
assert any(n.get("class") == "android.widget.Button" and n.get("text") == "Anmelden" and n.get("enabled") == "false" for n in nodes), "missing disabled empty-form submit button"
print("PASS: focusable account field, masked password field, and disabled empty-form submit.")
PY_CHECK
}
found=0
for attempt in {1..18}; do
  adb exec-out screencap -p > "$out/login.png"
  : > "$out/login.xml"
  if timeout 10 adb shell uiautomator dump /sdcard/cybersarah-ui.xml >/dev/null 2>&1; then
    adb exec-out cat /sdcard/cybersarah-ui.xml > "$out/login.xml" 2>/dev/null || true
  fi
  if check_login > "$out/login-check.txt" 2>&1; then
    found=1
    break
  fi
  sleep 3
done
adb logcat -b crash -d > "$out/crash.txt"
! grep -Fq "$app" "$out/crash.txt"
adb shell pidof "$app" >/dev/null
if [[ "$found" != 1 ]]; then
  cat "$out/login-check.txt" >&2
  exit 1
fi
cat "$out/login-check.txt"
echo 'PASS: fresh offline APK displayed its unauthenticated password sign-in form.'
