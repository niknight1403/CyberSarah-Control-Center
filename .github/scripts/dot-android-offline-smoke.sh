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
found=0
for attempt in {1..18}; do
  adb exec-out screencap -p > "$out/login.png"
  timeout 10 adb shell uiautomator dump /sdcard/cybersarah-ui.xml >/dev/null 2>&1 || true
  adb exec-out cat /sdcard/cybersarah-ui.xml > "$out/login.xml" 2>/dev/null || true
  tesseract "$out/login.png" stdout -l deu+eng 2>/dev/null > "$out/login.txt" || true
  if grep -Fqi 'Passwort' "$out/login.xml" "$out/login.txt" &&
     grep -Fqi 'Anmelden' "$out/login.xml" "$out/login.txt"; then
    found=1
    break
  fi
  sleep 3
done
adb logcat -b crash -d > "$out/crash.txt"
! grep -Fq "$app" "$out/crash.txt"
adb shell pidof "$app" >/dev/null
test "$found" = 1
echo 'PASS: fresh offline APK displayed its unauthenticated password sign-in form.'
