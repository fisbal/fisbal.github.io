#!/bin/bash
# Android self-update test (run inside the emulator job of update-test.yml).
# Round 1: the installed app finds a newer build, downloads it and installs it; Android asks once (we tap "Update").
# Round 2: the app now owns its updates, so the next update installs with no question at all.
set -u
FEED="http://10.0.2.2:8000/update.json"
ACT="$PKG/com.martinb.shell.MainActivity"
UPD="(Update|Mettre à jour)"  # the bar speaks the page's language
python3 -m http.server 8000 --directory feed >/dev/null 2>&1 &
for i in $(seq 30); do curl -sf http://127.0.0.1:8000/update.json >/dev/null && break; sleep 1; done

updated() { adb shell dumpsys package "$PKG" | grep -m1 lastUpdateTime | tr -d '\r '; }
state() { adb shell dumpsys package "$PKG" | grep -E "versionCode|lastUpdateTime|installerPackageName|firstInstallTime" | tr -d '\r' | tr -s ' '; }
installer() { adb shell dumpsys package "$PKG" | grep -m1 -o "installerPackageName=[^ ]*" | tr -d '\r'; }
wait_log() { for i in $(seq "$2"); do adb logcat -d -s MBUpdate:* | grep -q "$1" && return 0; sleep 2; done; return 1; }
tap_text() {
  for i in $(seq "${2:-30}"); do
    adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb pull /sdcard/ui.xml ui.xml >/dev/null 2>&1
    XY=$(python3 - "$1" <<'PY'
import re, sys
xml = open("ui.xml", encoding="utf-8", errors="ignore").read()
for m in re.finditer(r'<node [^>]*>', xml):
    n = m.group(0)
    t = re.search(r' text="([^"]*)"', n); b = re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', n)
    if t and b and re.fullmatch(sys.argv[1], t.group(1).strip(), re.I):
        x1, y1, x2, y2 = map(int, b.groups())
        if y2 - y1 < 16: continue  # scrolled out of sight
        print((x1 + x2) // 2, (y1 + y2) // 2); break
PY
)
    if [ -n "$XY" ]; then adb exec-out screencap -p > android-confirm.png; adb shell input tap $XY; echo "tapped $1 at $XY"; return 0; fi
    sleep 2
  done
  return 1
}

adb install -r app.apk || exit 1
adb shell appops set "$PKG" REQUEST_INSTALL_PACKAGES allow
echo "installed: $(updated) $(installer)" | tee android-result.txt
# Just after the start the emulator has no network for a few seconds, and the app asks for updates only once when it opens.
for i in $(seq 30); do adb shell 'printf "GET /update.json HTTP/1.0\r\n\r\n" | nc -w 3 10.0.2.2 8000' 2>/dev/null | grep -q '"build"' && { echo "network ready ($i)"; break; }; sleep 2; done

has_text() {
  for i in $(seq "$2"); do
    adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb pull /sdcard/ui.xml ui.xml >/dev/null 2>&1 && grep -qE "text=\"$1" ui.xml && return 0
    sleep 2
  done
  return 1
}
why() {
  echo "--- on the screen: $(adb shell dumpsys window | grep -m1 mCurrentFocus | tr -d '\r')"
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb pull /sdcard/ui.xml ui.xml >/dev/null 2>&1 && grep -oE ' text="[^"]+"' ui.xml | head -30
  adb logcat -d -b crash | tail -30
  adb logcat -d | grep -E "ANR in|Input dispatching timed out|FATAL|Untrusted touch|not responding" | tail -10
}
fail() { why; adb logcat -d -s MBUpdate:* | tee -a android-result.txt; adb exec-out screencap -p > android-fail.png; echo "FAIL $1" | tee -a android-result.txt; exit 1; }

# ---- Round 0: an install that does not finish must give the button back (it once stayed on "Installation…" for ever)
adb logcat -c
adb shell am start -n "$ACT" --es mbUpdateUrl "$FEED" --ez mbUpdateAsk true
wait_log "downloaded build" 90 || fail "round 0: no download"
tap_text "$UPD" || fail "round 0: no update button"
# A slow emulator can lose a tap while the page is still opening: the button then stays, and a person would press it again.
if ! wait_log "installing" 8; then
  echo "the first tap did not start the install"; why
  tap_text "$UPD" 5 || fail "round 0: the install did not start and the button is gone"
fi
wait_log "install status -1" 30 || fail "round 0: Android did not ask"
tap_text "(Cancel|Annuler)" || fail "round 0: no Cancel"
has_text "(Update not finished|Mise à jour pas terminée)" 20 || fail "round 0: refused, but the bar does not say so"
adb exec-out screencap -p > android-update-stopped.png
adb logcat -c
tap_text "$UPD" || fail "round 0: the button did not come back"
wait_log "install status -1" 30 || fail "round 0: the second try did not ask"
has_text "(Cancel|Annuler)" 20 || fail "round 0: Android's question is not on the screen"
adb shell input keyevent KEYCODE_HOME; sleep 2
adb shell am start -n "$ACT"
wait_log "did not complete" 50 || fail "round 0: question left unanswered, still waiting"
has_text "(Update not finished|Mise à jour pas terminée)" 10 || fail "round 0: the bar did not come back"
tap_text "$UPD" || fail "round 0: no button after an unanswered question"
has_text "(Cancel|Annuler)" 20 || fail "round 0: the third try did not ask"
tap_text "(Cancel|Annuler)"
echo "Round 0 OK: refused and unanswered installs can be tried again" | tee -a android-result.txt

# ---- Table Games OS: no update while at a table (the restart would close it for everyone)
if [ "$PKG" = com.martinb.tablegamesos ]; then
  adb shell am force-stop "$PKG"; adb logcat -c
  # the page says that it must keep running, exactly as it does when a table is open (20 s after the start)
  adb shell am start -n "$ACT" --es mbUpdateUrl "$FEED" --ez mbUpdateTable true
  wait_log "update bar shown" 60 || fail "table: no update bar before"
  wait_log "update bar hidden" 60 || fail "table: the update bar stays"
  has_text "$UPD\"" 2 && fail "table: the update is offered at a table"
  echo "Table OK: no update offered at a table" | tee -a android-result.txt
fi
adb shell am force-stop "$PKG"

# ---- Round 1
adb logcat -c
T0=$(updated)
adb shell am start -n "$ACT" --es mbUpdateUrl "$FEED" --ez mbUpdateAuto true
wait_log "downloaded build" 90 || { adb logcat -d -s MBUpdate:* | tee -a android-result.txt; echo "FAIL: no download" | tee -a android-result.txt; exit 1; }
sleep 1; adb exec-out screencap -p > android-update-ready.png
wait_log "installing" 30 || { echo "FAIL: install not started" | tee -a android-result.txt; exit 1; }
tap_text "(Update|Install|Mettre à jour|Installer)" || echo "no confirm screen found" | tee -a android-result.txt
for i in $(seq 60); do [ "$(updated)" != "$T0" ] && break; sleep 2; done
adb logcat -d -s MBUpdate:* | tee -a android-result.txt
T1=$(updated)
[ "$T1" != "$T0" ] || { echo "FAIL round 1: app not updated" | tee -a android-result.txt; exit 1; }
echo "Round 1 OK: updated ($T1), $(installer)" | tee -a android-result.txt
[ "$(installer)" = "installerPackageName=$PKG" ] || { echo "FAIL: app is not the owner of its updates" | tee -a android-result.txt; exit 1; }

# ---- Round 2: must be silent (no tap)
sleep 3
echo "before round 2: $(state)" | tee -a android-result.txt
adb logcat -c
adb shell am start -n "$ACT" --es mbUpdateUrl "$FEED" --ez mbUpdateAuto true
wait_log "installing .* silently" 90 || { adb logcat -d -s MBUpdate:* | tee -a android-result.txt; echo "FAIL round 2: not silent" | tee -a android-result.txt; exit 1; }
for i in $(seq 60); do [ "$(updated)" != "$T1" ] && break; sleep 2; done
adb logcat -d -s MBUpdate:* | tee -a android-result.txt
echo "after round 2: $(state)" | tee -a android-result.txt
[ "$(updated)" != "$T1" ] || { echo "FAIL round 2: app not updated" | tee -a android-result.txt; exit 1; }
adb logcat -d -s MBUpdate:* | grep -q "install status -1" && { echo "FAIL round 2: Android asked the user" | tee -a android-result.txt; exit 1; }
echo "Round 2 OK: silent update ($(updated))" | tee -a android-result.txt
