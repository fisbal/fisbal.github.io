#!/usr/bin/env bash
# Runs inside the emulator step of .github/workflows/partners-test.yml.
set -u
T=com.martinb.techfix; V=com.martinb.virusfix; A=com.martinb.shell.MainActivity; fail=0; mkdir -p shots
dump() { adb shell uiautomator dump /sdcard/u.xml >/dev/null 2>&1; adb exec-out cat /sdcard/u.xml 2>/dev/null; }
# The question about the emulator's own launcher can already be there before error windows are hidden below, and it stays on
# top of both apps: it is answered "Wait". The same question about one of our apps is left alone, so the test still fails.
ui() { local x b; x=$(dump); if grep -qE "Pixel Launcher isn.{1,6}t responding" <<<"$x"; then b=($(tr '>' '\n' <<<"$x" | grep -F 'text="Wait"' | grep -oE 'bounds="[^"]+"' | grep -oE '[0-9]+')); [ ${#b[@]} = 4 ] && adb shell input tap $(((b[0]+b[2])/2)) $(((b[1]+b[3])/2)) </dev/null; sleep 1; x=$(dump); fi; printf '%s' "$x"; }
want() { for i in $(seq 1 20); do ui | grep -qE "$1" && { echo "ok   $2"; adb exec-out screencap -p > "shots/$3.png"; return 0; }; sleep 2; done; echo "::error::$2: not seen"; adb exec-out screencap -p > "shots/$3.png"; ui | grep -oE 'text="[^"]+"' | head -40; fail=1; }
tap() { for i in 1 2 3 4 5 6; do b=$(ui | tr '>' '\n' | grep -F "$1" | grep -oE 'bounds="\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]"' | tail -1 | grep -oE '[0-9]+' | tr '\n' ' '); if [ -n "$b" ]; then set -- "$1" $b; adb shell input tap $((($2+$4)/2)) $((($3+$5)/2)); return 0; fi; sleep 2; done; echo "::error::no button $1"; fail=1; }
# The emulator's own launcher sometimes "isn't responding" just after the start, and that question covers every app. A crash or freeze of ours is looked for in the log at the end.
adb shell settings put global hide_error_dialogs 1; adb shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS >/dev/null 2>&1; adb logcat -c
adb install -r techfix.apk; adb install -r real.apk; for p in $T $V; do adb shell pm grant $p android.permission.POST_NOTIFICATIONS; done # both ask at the first start, and that question covers the screen
adb shell am start -W -n $T/$A --es mbOpen security; sleep 6
want "looks for viruses in the apps" "TechFix recognises the real VirusFix" 1-techfix
tap "Scan with VirusFix"; want "No threat found|to look at|apps checked" "VirusFix opens and scans" 2-scan
adb shell dumpsys activity activities | grep -E "ResumedActivity" | grep -q $V && echo "ok   VirusFix is in front" || { echo "::error::VirusFix not in front"; fail=1; }
ui | grep -q "$T" && ui | grep -q "Uninstall" && { echo "::error::VirusFix reports TechFix"; fail=1; } || echo "ok   VirusFix does not report TechFix"
tap 'text="Home"'; sleep 2; for i in 1 2 3; do adb shell input swipe 500 1700 500 500 300; sleep 1; done
want "Open TechFix" "VirusFix shows TechFix" 3-team; tap "Open TechFix"; sleep 4
adb shell dumpsys activity activities | grep -E "ResumedActivity" | grep -q $T && echo "ok   TechFix is in front" || { echo "::error::TechFix not in front"; fail=1; }
# The system makes the window again while VirusFix starts (a new text size does that): the word must not get lost.
for d in 0.3 1 2 3; do
  adb shell am force-stop $V; adb shell pm clear $V; adb shell pm grant $V android.permission.POST_NOTIFICATIONS
  adb shell am start -n $V/$A --es mbOpen scan; sleep $d; adb shell settings put system font_scale 1.15
  want "No threat found|to look at|apps checked" "VirusFix scans when its window is made again after $d s" 5-again-$d; adb shell settings put system font_scale 1.0; sleep 2
done
adb logcat -d | grep "MBShell" | tail -5
adb uninstall $V; adb install other.apk; adb shell am force-stop $T; adb shell am start -W -n $T/$A --es mbOpen security; sleep 6
want "not the real one" "TechFix warns about a VirusFix signed by somebody else" 4-fake
# Only our two apps count: the emulator's launcher sometimes crashes by itself.
adb logcat -d | grep -A12 "FATAL EXCEPTION" | grep -A10 "Process: com.martinb" && { echo "::error::a crash was logged"; fail=1; }
adb logcat -d | grep -E "ANR in com.martinb" && { echo "::error::one of the two apps froze"; fail=1; }
exit $fail
