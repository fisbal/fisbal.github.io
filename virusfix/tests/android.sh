#!/usr/bin/env bash
# Runs inside the emulator step of .github/workflows/virusfix-test.yml: installs VirusFix OS, then an app that
# pretends to be VirusFix (signed with another key), and checks that it is found by the scan and in the background.
set -eu
P=com.martinb.virusfix; mkdir -p shots; fail=0
raw() { adb shell uiautomator dump /sdcard/u.xml >/dev/null 2>&1 || true; adb exec-out cat /sdcard/u.xml 2>/dev/null || true; }
ui() { # what is on the screen; the test phone's own "Pixel Launcher isn't responding" window is closed first
  local x b; x=$(raw)
  if echo "$x" | grep -q "t responding"; then b=$(echo "$x" | tr '>' '\n' | grep -F 'text="Wait"' | grep -oE 'bounds="\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]"' | grep -oE '[0-9]+' | tr '\n' ' ') || true
    if [ -n "$b" ]; then set -- $b; adb shell input tap $((($1+$3)/2)) $((($2+$4)/2)) >/dev/null; sleep 2; x=$(raw); fi; fi
  echo "$x"; }
shot() { adb exec-out screencap -p > "shots/$1.png"; }
tap() { # taps the first element whose text contains $1
  for i in 1 2 3 4 5 6 7 8; do
    b=$(ui | tr '>' '\n' | grep -F "$1" | grep -oE 'bounds="\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]"' | head -1 | grep -oE '[0-9]+' | tr '\n' ' ') || true
    if [ -n "$b" ]; then set -- "$1" $b; adb shell input tap $((($2+$4)/2)) $((($3+$5)/2)); return 0; fi; sleep 2
  done; echo "::error::no button \"$1\""; echo "on the screen: $(ui | grep -oE ' text="[^"]+"' | head -30 | tr '\n' ' ')"; fail=1; }
want() { for i in $(seq 1 20); do if ui | grep -qE "$1"; then echo "ok   $2"; return 0; fi; sleep 2; done; echo "::error::$2: not seen"; fail=1; }
stuck() { # why the page is not there: the screen, small and as text, what the page says, and how busy the phone is
  ui | head -c 6000; echo; adb exec-out screencap -p > shots/stuck.png
  python3 -c "from PIL import Image;import base64,io;b=io.BytesIO();Image.open('shots/stuck.png').convert('RGB').resize((270,600)).save(b,'JPEG',quality=45);print('SCREEN '+base64.b64encode(b.getvalue()).decode())" || true
  adb shell top -b -n 1 -m 15 || true; adb shell cat /proc/meminfo | head -4
  for i in $(adb shell pidof $P); do adb forward tcp:9333 localabstract:webview_devtools_remote_$i; timeout 90 node --experimental-websocket virusfix/tests/webview-look.mjs || true; done; }
# The test phone's own home screen is often too slow at first. Android's "isn't responding" window then takes the next tap
# or the typed PIN; without that window, everything goes to VirusFix. Real crashes are still found in the log at the end.
adb shell settings put global hide_error_dialogs 1
# Opens the Settings page, and taps again if the tap was lost. (Home shows "Newly installed apps" too, but with its scan button.)
settings() { local i x; for i in 1 2 3 4; do tap "Settings"; sleep 2; x=$(ui); if echo "$x" | grep -q "Newly installed apps" && ! echo "$x" | grep -qE "Scan again|Scan my apps|the warning web"; then return 0; fi; echo "note: Settings tapped again"; done; echo "::error::the Settings page does not open"; fail=1; }
adb install -r main.apk
adb shell pm grant $P android.permission.POST_NOTIFICATIONS || true
adb shell am start -W -n $P/com.martinb.shell.MainActivity; sleep 8; shot 1-home
want "First scan to do" "first screen"
adb logcat -d | grep -E "VirusFix *:|chromium|Render|cr_" | grep -iE "not ready|crash|gone|error|hang" | tail -30
[ $fail = 0 ] || { adb logcat -d | tail -150; stuck; exit 1; }
tap "Scan my apps"; want "No threat found|app\(s\) to look at" "scan of a clean phone finishes"; shot 2-clean
ui | grep -q "No threat found" && echo "ok   nothing reported on a clean phone" || { echo "::error::false alarm on a clean phone"; fail=1; }
settings; adb shell input swipe 500 1500 500 900 300; sleep 1; tap "See what works here"; want "Checks new apps" "limits screen"; adb shell input swipe 500 1700 500 500 300; sleep 1; tap "Test now"; want "checked in" "own test"; shot 3-limits
adb shell dumpsys notification --noredact | grep -q "VirusFix can warn you" && echo "ok   test alert shown" || { echo "::error::no test alert"; fail=1; }
adb shell cmd jobscheduler run -f $P 7301; sleep 8
adb install -r fake.apk
adb shell cmd jobscheduler run -f $P 7301; sleep 10
adb shell dumpsys notification --noredact | grep -q "Fake VirusFix" && echo "ok   alert in the background for the new app" || { echo "::error::no background alert"; fail=1; }
adb shell cmd statusbar expand-notifications; sleep 2; shot 4-alert; adb shell cmd statusbar collapse; sleep 1
tap "Home"; tap "Scan my apps"; want "Pretends to be VirusFix" "the scan finds it"; shot 5-found
tap "Uninstall"; sleep 4; shot 6-uninstall; ui | grep -qiE "uninstall this app|Do you want" && echo "ok   Android's own uninstall dialog opens" || { echo "::error::no uninstall dialog"; fail=1; }
adb shell input keyevent BACK; sleep 2
# Clean-up: which app was on the screen, several removed at once, one that hides its icon, one that comes back.
F=com.example.copycat
tap "Clean up"; want "Allow restricted settings" "the steps for Android restricted settings are shown"; shot 7-restricted; tap "Home"
adb shell appops set $P GET_USAGE_STATS allow
adb shell am start -W -n $F/com.martinb.shell.MainActivity; sleep 5; adb shell am start -W -n $P/com.martinb.shell.MainActivity; sleep 3
tap "Clean up"; want "Which app was that" "clean-up opens"; want "Added in the last 7 days|Look at these first" "new app listed"; shot 7-clean
ui | tr '>' '\n' | grep -A40 "Which app was that" | grep -q 'text="Uninstall"' && echo "ok   the app that was on the screen is named" || { echo "::error::app on the screen not named"; fail=1; }
adb shell cmd jobscheduler run -f $P 7301; sleep 6
adb root; sleep 4; adb wait-for-device; adb shell pm disable $F/com.martinb.shell.MainActivity
adb shell cmd jobscheduler run -f $P 7301; sleep 8
adb shell dumpsys notification --noredact | grep -q "just hid its icon" && echo "ok   alert when an app hides its icon" || { echo "::error::hidden icon not noticed"; fail=1; }
tap "Home"; tap "Clean up"; want "Has no icon" "hidden app listed first"; shot 8-hidden
tap "android.widget.CheckBox"; tap "Remove 1 app"; sleep 3; tap 'text="OK"'; sleep 5
adb shell pm list packages | grep -q $F && { echo "::error::selected app not removed"; fail=1; } || echo "ok   selected app removed"
shot 9-removed
adb shell cmd jobscheduler run -f $P 7301; sleep 6; adb install fake.apk; adb shell cmd jobscheduler run -f $P 7301; sleep 8; BACK=0; adb shell dumpsys notification --noredact | grep -q "came back" && BACK=1
adb shell dumpsys notification --noredact | grep -q "Yes, it was me" && echo "ok   the bodyguard asks if it was you" || { echo "::error::no question"; fail=1; }
adb shell cmd statusbar expand-notifications; sleep 2; shot 10-question; tap "Yes, it was me"; sleep 2; adb shell cmd statusbar collapse; sleep 1
adb shell am start -W -n $P/com.martinb.shell.MainActivity; sleep 2; tap "Home"; tap "Clean up"; sleep 3; for i in 1 2 3; do adb shell input swipe 500 1700 500 500 300; sleep 1; done; want "You said it was you" "the answer is in the journal"; shot 11-journal
if [ $BACK = 1 ]; then echo "ok   alert when a removed app comes back"; else { echo "::error::return not noticed"; fail=1; }; fi
# The owner's proof: with a PIN on the phone, switching the watch off needs it.
on() { adb shell cmd jobscheduler get-job-state $P 7301 | grep -qiE "waiting|ready|active|pending"; }
adb shell locksettings set-pin 1234; settings; adb shell input swipe 500 700 500 1700 200; sleep 1; tap "android.widget.CheckBox"; sleep 3; shot 12-owner
for i in 1 2 3; do ui | grep -q "android.widget.CheckBox" && break; adb shell input keyevent BACK; sleep 2; done
on && echo "ok   the watch stays on without the owner" || { echo "::error::switched off without proof"; fail=1; }
# The PIN is typed once Android's own question is really in front (a busy test phone can need more than a few seconds).
front() { adb shell dumpsys window | grep -m1 mCurrentFocus || true; }
tap "android.widget.CheckBox"; t0=$SECONDS; for i in $(seq 1 30); do front | grep -qE "null|$P" || break; sleep 1; done; echo "PIN question after $((SECONDS-t0)) s: $(front)"; sleep 2; shot 13-pin
adb shell input text 1234; adb shell input keyevent ENTER; t0=$SECONDS; for i in $(seq 1 20); do on || break; sleep 1; done; shot 13-off
if on; then echo "::error::the owner cannot switch it off"; fail=1; front; ui | grep -oE ' text="[^"]+"' | head -40 || true; else echo "ok   the owner can switch it off ($((SECONDS-t0)) s after the PIN)"; fi
adb shell locksettings clear --old 1234
# Ten cold starts: the page must appear every time.
# (The first dumps of a WebView can be empty: Android only builds the readable tree once it was asked for.)
adb logcat -c; n=0
for i in $(seq 1 10); do adb shell am force-stop $P; adb shell am start -W -n $P/com.martinb.shell.MainActivity >/dev/null; sleep 3; for k in 1 2 3 4 5 6 7 8; do if ui | grep -q "Clean up"; then n=$((n+1)); break; fi; sleep 1; done; done
echo "note: self-repairs in these ten starts: $(adb logcat -d | grep -c 'VirusFix.*not ready')"
[ $n = 10 ] && echo "ok   10 cold starts out of 10" || { echo "::error::$n cold starts out of 10"; fail=1; }
# The window is recreated right after the start (here: another text size), before the page had loaded: it must not stay black.
n=0; for i in 1 2 3 4 5 6; do adb shell am force-stop $P; adb shell "am start -n $P/com.martinb.shell.MainActivity >/dev/null; sleep 0.$((i+2)); settings put system font_scale 1.$i"; sleep 4; for k in 1 2 3 4 5 6 7 8; do if ui | grep -q "Clean up"; then n=$((n+1)); break; fi; sleep 1; done; done; adb shell settings put system font_scale 1.0
echo "note: page loaded again after an empty restore: $(adb logcat -d | grep -c 'MBShell.*nothing to restore')"
[ $n = 6 ] && echo "ok   the page is there after the window is recreated" || { echo "::error::black screen after the window is recreated ($n of 6)"; fail=1; }
# The page's own process is stopped on purpose, as Android sometimes does right after an install: the app must open the page in a new one.
# Five times, because the moment differs: sometimes Android can end that process, sometimes it has not finished starting ("ended: false").
adb root >/dev/null; adb wait-for-device; sleep 3; adb logcat -c
for t in 1 2 3 4 5; do
  adb shell am force-stop $P; sleep 2; R=; adb shell am start -n $P/com.martinb.shell.MainActivity >/dev/null
  for i in $(seq 1 100); do R=$(adb shell ps -A -o PID,NAME | grep "sandboxed_process" | awk '{print $1}' | tail -1); [ -n "$R" ] && break; done; adb shell kill -STOP $R
  sleep 4; ui | grep -q "Clean up" && echo "note: the page was already there when its process was stopped"
  want "First scan to do|No threat found|to look at" "a stuck page is opened again ($t)"; shot 14-repaired; adb shell kill -CONT $R 2>/dev/null || true
done
adb logcat -d | grep "VirusFix *:" | tail -20
adb logcat -d | grep -E "FATAL EXCEPTION" -A12 | grep -A10 "Process: com.martinb" && { echo "::error::a crash was logged"; fail=1; } || true
# The Update button: the new version is named, one tap hands it to Android (which asks a question or not), and the app is the new one.
python3 -m http.server 8000 --directory feed >/dev/null 2>&1 & SRV=$!
adb shell appops set $P REQUEST_INSTALL_PACKAGES allow; adb shell am force-stop $P; adb shell am start -W -n $P/com.martinb.shell.MainActivity --es mbUpdateUrl http://10.0.2.2:8000/update.json >/dev/null
sleep 3; tap "Settings"; want "Version 1.0.9999 is ready" "the new version is named before anything is installed"; shot 15-update
tap "Update to 1.0.9999"; for i in $(seq 1 45); do adb shell dumpsys package $P | grep -q "versionCode=10999" && break; if ui | grep -q 'text="Update"'; then echo "note: Android asks"; tap 'text="Update"'; fi; sleep 2; done
adb shell dumpsys package $P | grep -q "versionCode=10999" && echo "ok   the Update button installs the new version" || { echo "::error::not updated"; adb logcat -d -s MBUpdate:* | tail -20; ui | grep -oE ' text="[^"]+"' | head -30; fail=1; }
adb shell am start -W -n $P/com.martinb.shell.MainActivity >/dev/null; want "First scan to do|No threat found|to look at" "the updated app opens"; shot 16-updated; kill $SRV || true
exit $fail
