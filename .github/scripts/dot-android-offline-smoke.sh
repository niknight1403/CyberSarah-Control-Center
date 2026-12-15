#!/usr/bin/env bash
set -euo pipefail
out=android-smoke-evidence
mkdir -p "$out"
app=com.cybersarah.controlcenter
apk=android/app/build/outputs/apk/debug/app-debug.apk
sha256sum "$apk" | cut -d' ' -f1 > "$out/apk-sha256.txt"
printf '%s\n' "$GITHUB_SHA" > "$out/tested-revision.txt"
# Change only this disposable emulator. On Android 15, Wi-Fi can otherwise
# be toggled back on while the airplane-mode flag still reads 1.
adb shell settings put global airplane_mode_radios cell,bluetooth,wifi,nfc,wimax
adb shell settings put global airplane_mode_toggleable_radios bluetooth
adb shell settings get global airplane_mode_toggleable_radios | tr -d '\r' | tee "$out/airplane-toggleable-radios.txt" | grep -Fxq bluetooth
adb shell cmd connectivity airplane-mode enable
adb shell svc wifi disable
adb shell svc data disable
isolation_observed() {
  local prefix="$1" airplane persisted radio routes
  airplane="$(timeout 10 adb shell settings get global airplane_mode_on | tr -d '\r')" || return 1
  persisted="$(timeout 10 adb shell settings get global wifi_on | tr -d '\r')" || return 1
  radio="$(timeout 10 adb shell cmd wifi status | tr -d '\r')" || return 1
  routes="$(timeout 10 adb shell dumpsys connectivity | tr -d '\r' | awk '/^Active default network: / { print }')" || return 1
  printf '%s\n' "$airplane" > "$out/${prefix}airplane-mode.txt"
  printf '%s\n' "$persisted" > "$out/${prefix}wifi-on.txt"
  printf '%s\n' "$radio" | awk '/^Wifi is / { print }' > "$out/${prefix}wifi-service.txt"
  printf '%s\n' "$routes" > "$out/${prefix}default-network.txt"
  # AOSP uses 3 for Wi-Fi disabled due to airplane mode. The service and
  # connectivity checks are independently required, not inferred from that flag.
  [[ "$airplane" == 1 && ( "$persisted" == 0 || "$persisted" == 3 ) ]] &&
    grep -Fxq 'Wifi is disabled' "$out/${prefix}wifi-service.txt" &&
    [[ "$routes" == 'Active default network: none' ]]
}
wait_for_isolation() {
  local prefix="$1" i
  for i in {1..12}; do
    if isolation_observed "$prefix"; then return 0; fi
    sleep 1
  done
  echo 'Emulator isolation not verified: airplane mode, Wi-Fi service or default network check failed.' >&2
  return 1
}
wait_for_isolation ''
adb install "$apk"
adb shell pm clear "$app" | grep -Fxq Success
adb logcat -b crash -c
adb shell am start -W -n "$app/.MainActivity" | tee "$out/launch.txt"
grep -Eq 'Status: ok' "$out/launch.txt"
check_login() {
  python3 - "$1" "$app" "${2:-}" "${3:-}" <<'PY_CHECK'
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
if sys.argv[4]:
    view = next((n for n in nodes if n.get("class") == "android.webkit.WebView"), None)
    if view is None:
        sys.exit("No visible app WebView yet.")
    left, top, right, bottom = map(int, re.findall(r"\d+", view.get("bounds", "")))
    if left != 0 or right != int(sys.argv[4]) or not 0 <= top < bottom <= 1920:
        sys.exit(f"UI geometry still settling: {left},{top},{right},{bottom}.")
edits = [n for n in nodes if n.get("class") == "android.widget.EditText" and n.get("enabled") == "true" and n.get("focusable") == "true"]
accounts = [n for n in edits if n.get("password") == "false"]
assert len(accounts) == 1, "expected one visible account input"
if sys.argv[3]:
    assert accounts[0].get("text") == sys.argv[3], "synthetic input did not remain visible"
assert any(n.get("password") == "true" for n in edits), "missing masked password input"
assert any(n.get("class") == "android.widget.Button" and n.get("text") == "Anmelden" and n.get("enabled") == "false" for n in nodes), "missing disabled empty-form submit button"
print("PASS: focusable account field, masked password field, and disabled empty-form submit.")
PY_CHECK
}
# A disposable emulator can display a system ANR for its launcher over this
# app. Recover once, only for that exact owned emulator launcher. App ANRs
# or any other dialog are not dismissed and cannot pass the original checks.
launcher_anr() {
  python3 - "$1" <<'PY_LAUNCHER'
import sys
import xml.etree.ElementTree as ET
try:
    nodes = list(ET.parse(sys.argv[1]).iter("node"))
except (OSError, ET.ParseError):
    sys.exit(1)
def has(text, kind):
    return any(n.get("package") == "android" and n.get("class") == kind
               and n.get("text") == text for n in nodes)
sys.exit(not (has("Pixel Launcher isn't responding", "android.widget.TextView")
              and has("Close app", "android.widget.Button")
              and has("Wait", "android.widget.Button")))
PY_LAUNCHER
}
launcher_recovered=0
recover_launcher_once() {
  local xml="$1"
  if [[ "$launcher_recovered" == 0 ]] && launcher_anr "$xml"; then
    cp "$xml" "$out/emulator-launcher-anr.xml"
    adb shell am force-stop com.google.android.apps.nexuslauncher
    adb shell am start -W -n "$app/.MainActivity" | tee "$out/launcher-recovery.txt"
    grep -Eq 'Status: ok' "$out/launcher-recovery.txt"
    launcher_recovered=1
  fi
}
found=0
for attempt in {1..18}; do
  adb exec-out screencap -p > "$out/login.png"
  : > "$out/login.xml"
  adb shell rm -f /sdcard/cybersarah-ui.xml
  if timeout 10 adb shell uiautomator dump /sdcard/cybersarah-ui.xml >/dev/null 2>&1; then
    adb exec-out cat /sdcard/cybersarah-ui.xml > "$out/login.xml" 2>/dev/null || true
  fi
  if check_login "$out/login.xml" > "$out/login-check.txt" 2>&1; then
    found=1
    break
  fi
  recover_launcher_once "$out/login.xml"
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
wait_for_isolation 'standard-after-'
echo 'PASS: fresh offline APK displayed its unauthenticated password sign-in form.'

capture_accessibility() {
  local remote="/data/local/tmp/cs-$(basename -- "$1")"
  : > "$1"
  # A failed dump can leave an older XML on-device. Use a fresh, phase-specific file.
  adb shell rm -f "$remote"
  if timeout 10 adb shell uiautomator dump "$remote" >> "$out/narrow-ui-dump.log" 2>&1; then
    adb exec-out cat "$remote" > "$1" 2>/dev/null || true
  fi
}
# Exercise only the two unauthenticated mode switches, never the submit buttons.
mode_switch_coordinates() {
  python3 - "$1" "$app" "$2" <<'PY_SWITCH'
import re
import sys
import xml.etree.ElementTree as ET

path, package, mode = sys.argv[1:]
welcome, toggle, submit, fields = (
    ("Willkommen zurück", "Noch kein Konto? Jetzt registrieren", "Anmelden", 2)
    if mode == "login" else
    ("Konto erstellen", "Schon registriert? Zum Login", "Konto erstellen und anmelden", 3)
)
nodes = [n for n in ET.parse(path).iter("node") if n.get("package") == package]

def bounds(node):
    x, y, r, b = map(int, re.findall(r"\d+", node.get("bounds", "")))
    assert 0 <= x < r <= 1080 and 0 <= y < b <= 2400
    return x, y, r, b

def select(kind, label, active):
    values = [n for n in nodes if n.get("class") == kind and
              label in (n.get("text"), n.get("content-desc")) and n.get("enabled") == active]
    assert len(values) == 1, (kind, label, len(values))
    bounds(values[0])
    return values[0]

select("android.widget.TextView", welcome, "true")
select("android.widget.Button", submit, "false")
edits = [n for n in nodes if n.get("class") == "android.widget.EditText" and n.get("enabled") == "true"]
assert len(edits) == fields and sum(n.get("password") == "true" for n in edits) == 1
assert all(not n.get("text") for n in edits)
button = select("android.widget.Button", toggle, "true")
assert button.get("clickable") == "true"
x, y, r, b = bounds(button)
print((x+r)//2, (y+b)//2)
PY_SWITCH
}
wait_for_mode_switch() {
  local name="$1" mode="$2" attempt
  for attempt in {1..10}; do
    capture_accessibility "$out/$name.xml"
    if mode_switch_coordinates "$out/$name.xml" "$mode" > "$out/$name-coordinates.txt" 2> "$out/$name-check.txt"; then
      adb exec-out screencap -p > "$out/$name.png"
      return 0
    fi
    sleep 2
  done
  cat "$out/$name-check.txt" >&2
  return 1
}
wait_for_mode_switch navigation-login login
read -r open_x open_y < "$out/navigation-login-coordinates.txt"
adb shell input tap "$open_x" "$open_y"
wait_for_mode_switch navigation-register register
read -r back_x back_y < "$out/navigation-register-coordinates.txt"
adb shell input tap "$back_x" "$back_y"
wait_for_mode_switch navigation-return login
wait_for_isolation 'navigation-after-'
adb logcat -b crash -d > "$out/navigation-crash.txt"
! grep -Fq "$app" "$out/navigation-crash.txt"
echo 'PASS: offline login → registration form → login; both submits disabled, no credentials or submission.' | tee "$out/navigation-summary.txt"
# Hold geometry and density fixed for both font-scale checks.
adb shell am force-stop "$app"
adb shell wm size 960x1920
adb shell wm density 480
adb shell wm size | tr -d '\r' | tee "$out/narrow-size.txt" | grep -Fxq 'Override size: 960x1920'
adb shell wm density | tr -d '\r' | tee "$out/narrow-density.txt" | grep -Fxq 'Override density: 480'
wait_for_isolation 'narrow-default-before-'
adb shell settings put system font_scale 1.0
adb shell settings get system font_scale | tr -d '\r' | tee "$out/narrow-default-font-scale.txt" | grep -Fxq 1.0
adb shell am start -W -n "$app/.MainActivity" | tee "$out/narrow-default-launch.txt"
grep -Eq 'Status: ok' "$out/narrow-default-launch.txt"
default_ready=0
for attempt in {1..12}; do
  capture_accessibility "$out/narrow-default-font.xml"
  if check_login "$out/narrow-default-font.xml" "" 960 > "$out/narrow-default-check.txt" 2>&1; then
    default_ready=1
    break
  fi
  recover_launcher_once "$out/narrow-default-font.xml"
  sleep 2
done
[[ "$default_ready" == 1 ]] || { cat "$out/narrow-default-check.txt" >&2; exit 1; }
adb exec-out screencap -p > "$out/narrow-default-font.png"
adb shell am force-stop "$app"
wait_for_isolation 'narrow-large-before-'
adb shell settings put system font_scale 1.5
adb shell settings get system font_scale | tr -d '\r' | tee "$out/narrow-font-scale.txt" | grep -Fxq 1.5
adb shell am start -W -n "$app/.MainActivity" | tee "$out/narrow-launch.txt"
grep -Eq 'Status: ok' "$out/narrow-launch.txt"
verify_fit() {
  python3 - "$1" "$app" <<'PY_FIT'
import re
import sys
import xml.etree.ElementTree as ET
nodes = [n for n in ET.parse(sys.argv[1]).iter("node") if n.get("package")==sys.argv[2]]
root = next(n for n in nodes if n.get("class") == "android.webkit.WebView")
def bounds(n):
    return tuple(map(int, re.findall(r"\d+", n.get("bounds", ""))))
l,t,r,b = bounds(root)
assert 0 <= l < r <= 960 and 0 <= t < b <= 1920
controls = [n for n in nodes if n.get("class") == "android.widget.EditText" or
    (n.get("text") == "Anmelden" and n.get("class") == "android.widget.Button")]
assert len(controls)==3
for control in controls:
    x,y,x2,y2 = bounds(control)
    assert l <= x < x2 <= r and t <= y < y2 <= b, "control extends beyond the visible WebView"
    assert x2-x >= 144 and y2-y >= 132, "control smaller than 48 by 44dp at this emulator density"
PY_FIT
}
found=0
for attempt in {1..12}; do
  capture_accessibility "$out/narrow-login.xml"
  if check_login "$out/narrow-login.xml" "" 960 > "$out/narrow-login-check.txt" 2>&1; then
    found=1
    break
  fi
  recover_launcher_once "$out/narrow-login.xml"
  sleep 2
done
[[ "$found" == 1 ]] || { cat "$out/narrow-login-check.txt" >&2; exit 1; }
adb exec-out screencap -p > "$out/narrow-login.png"
verify_fit "$out/narrow-default-font.xml"
verify_fit "$out/narrow-login.xml"
python3 - "$out/narrow-default-font.xml" "$out/narrow-login.xml" "$app" > "$out/narrow-font-comparison.json" <<'PY_COMPARE'
import json
import re
import sys
import xml.etree.ElementTree as ET

def heading_height(path):
    nodes = [n for n in ET.parse(path).iter("node") if n.get("package")==sys.argv[3]
             and n.get("class")=="android.widget.TextView" and n.get("text")=="Willkommen zurück"]
    assert len(nodes)==1, "expected one welcome heading"
    x,y,r,b = map(int, re.findall(r"\d+", nodes[0].get("bounds","")))
    assert 0 <= x < r <= 960 and 0 <= y < b <= 1920
    return b-y

default, large = map(heading_height, sys.argv[1:3])
print(json.dumps({"screen_width_px":960, "density_dpi":480, "default_scale":1.0, "large_scale":1.5,
                  "heading_accessibility_bounds_default_px":default, "heading_accessibility_bounds_large_px":large}))
assert large >= default * 1.15, "heading bounds did not grow at this fixed screen geometry"
PY_COMPARE
read -r x y < <(python3 - "$out/narrow-login.xml" "$app" <<'PY_FIELD'
import re,sys,xml.etree.ElementTree as ET
n=next(n for n in ET.parse(sys.argv[1]).iter("node") if n.get("package")==sys.argv[2] and
       n.get("class")=="android.widget.EditText" and n.get("password")=="false")
x,y,r,b=map(int,re.findall(r"\d+",n.attrib["bounds"]))
print((x+r)//2,(y+b)//2)
PY_FIELD
)
wait_for_isolation 'narrow-input-before-'
# No password and no submit tap. This deliberately does not attempt authentication.
adb shell input tap "$x" "$y"
adb shell input text invalid-local-test
adb shell input keyevent KEYCODE_BACK
found=0
for attempt in {1..8}; do
  capture_accessibility "$out/narrow-input.xml"
  if check_login "$out/narrow-input.xml" invalid-local-test 960 > "$out/narrow-input-check.txt" 2>&1; then
    found=1
    break
  fi
  sleep 2
done
[[ "$found" == 1 ]] || { cat "$out/narrow-input-check.txt" >&2; exit 1; }
adb exec-out screencap -p > "$out/narrow-input.png"
wait_for_isolation 'narrow-'
adb logcat -b crash -d > "$out/narrow-crash.txt"
! grep -Fq "$app" "$out/narrow-crash.txt"
adb shell pidof "$app" >/dev/null
echo 'PASS: 320dp / configured large font, intact login controls and synthetic input; no submit or authentication.' | tee "$out/narrow-summary.txt"


# No real credentials or server. This build's API is fixed to HTTPS loopback
# port 9, so the synthetic submission checks the visible transport-error path.
# Do this only after and separately from the no-submission navigation/font gates.
wait_for_isolation 'error-before-'
adb shell am force-stop "$app"
adb shell settings put system font_scale 1.0
adb shell am start -W -n "$app/.MainActivity" | tee "$out/error-launch.txt"
grep -Eq 'Status: ok' "$out/error-launch.txt"

error_target() {
  python3 - "$1" "$app" "$2" <<'PY_ERROR'
import re,sys,xml.etree.ElementTree as ET
path, package, step = sys.argv[1:]
nodes=[n for n in ET.parse(path).iter("node") if n.get("package")==package]
def one(predicate):
    found=[n for n in nodes if predicate(n)]
    assert len(found)==1, len(found)
    return found[0]
def coordinates(node):
    x,y,r,b=map(int,re.findall(r"\d+",node.get("bounds","")))
    assert 0<=x<r<=960 and 0<=y<b<=1920
    return (x+r)//2,(y+b)//2
one(lambda n:n.get("class")=="android.widget.TextView" and n.get("text")=="Willkommen zurück")
edit=lambda n: n.get("class")=="android.widget.EditText" and n.get("enabled")=="true"
if step=="email":
    print(*coordinates(one(lambda n:edit(n) and n.get("password")=="false" and not n.get("text"))))
elif step=="password":
    one(lambda n:edit(n) and n.get("password")=="false" and n.get("text")=="qa-offline@example.invalid")
    print(*coordinates(one(lambda n:edit(n) and n.get("password")=="true" and not n.get("text"))))
elif step=="submit":
    one(lambda n:edit(n) and n.get("password")=="false" and n.get("text")=="qa-offline@example.invalid")
    one(lambda n:edit(n) and n.get("password")=="true")
    print(*coordinates(one(lambda n:n.get("class")=="android.widget.Button" and n.get("text")=="Anmelden"
                           and n.get("enabled")=="true" and n.get("clickable")=="true")))
elif step=="failed":
    one(lambda n:n.get("class")=="android.widget.Button" and n.get("text")=="Anmelden" and n.get("enabled")=="true")
    error_messages={"failed to fetch","load failed","network request failed",
                    "networkerror when attempting to fetch resource.","die anmeldung konnte nicht abgeschlossen werden."}
    message=one(lambda n:n.get("class")=="android.widget.TextView"
                and (n.get("text") or "").strip().lower() in error_messages)
    coordinates(message)
    print("PASS: transport error visible; app remains on login and submitting is available again.")
else:
    raise ValueError("unexpected test step")
PY_ERROR
}
wait_for_error_target() {
  local step="$1" attempt
  for attempt in {1..10}; do
    capture_accessibility "$out/error-$step.xml"
    if error_target "$out/error-$step.xml" "$step" > "$out/error-$step-result.txt" 2> "$out/error-$step-check.txt"; then
      adb exec-out screencap -p > "$out/error-$step.png"
      return 0
    fi
    sleep 2
  done
  cat "$out/error-$step-check.txt" >&2
  return 1
}
wait_for_error_target email
read -r x y < "$out/error-email-result.txt"
adb shell input tap "$x" "$y"
adb shell input text 'qa-offline@example.invalid'
adb shell input keyevent KEYCODE_BACK
wait_for_error_target password
read -r x y < "$out/error-password-result.txt"
adb shell input tap "$x" "$y"
adb shell input text 'synthetic-only-pass'
adb shell input keyevent KEYCODE_BACK
wait_for_error_target submit
wait_for_isolation 'error-submit-'
read -r x y < "$out/error-submit-result.txt"
adb shell input tap "$x" "$y"
wait_for_error_target failed
wait_for_isolation 'error-after-'
adb logcat -b crash -d > "$out/error-crash.txt"
! grep -Fq "$app" "$out/error-crash.txt"
adb shell pidof "$app" >/dev/null
cat "$out/error-failed-result.txt"
