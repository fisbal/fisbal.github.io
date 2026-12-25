P=com.martinb.virusfix
ui() { adb shell uiautomator dump /sdcard/u.xml >/dev/null 2>&1 || true; adb exec-out cat /sdcard/u.xml 2>/dev/null || true; }
adb install -r $1.apk; adb shell pm grant $P android.permission.POST_NOTIFICATIONS
adb shell am start -W -n $P/com.martinb.shell.MainActivity; sleep 8; ok=0
for i in $(seq 1 12); do ui | grep -q "First scan to do" && { ok=1; break; }; sleep 2; done
adb logcat -d | grep -E "VirusFix *:"
echo "RESULT $1 first=$ok"
if [ $ok = 0 ]; then
  adb logcat -d | grep -iE "chromium|cr_|safebrows|dynamite|webview" | tail -60
  adb shell dumpsys activity activities | grep -iE "mResumed|topResumed|virusfix" | head; adb shell uptime; adb shell top -b -n 1 -m 10
  for i in $(adb shell pidof $P); do adb forward tcp:9333 localabstract:webview_devtools_remote_$i; curl -s -m 10 http://localhost:9333/json; timeout 60 node --experimental-websocket virusfix/tests/webview-look.mjs; done
  adb root; adb wait-for-device; sleep 2; echo "== frozen?"; adb shell 'for p in $(pidof com.google.android.webview:sandboxed_process0:org.chromium.content.app.SandboxedProcessService0:0) $(ps -A -o PID,NAME | grep sandboxed | awk "{print \$1}"); do cat /proc/$p/status | grep -E "State|Name"; cat /proc/$p/wchan; for t in /proc/$p/task/*; do echo $(cat $t/comm) $(cat $t/wchan) $(cat $t/stat | cut -d" " -f3); done; f=/sys/fs/cgroup$(cut -d: -f3 /proc/$p/cgroup | tail -1); cat $f/cgroup.freeze; done'
  # second try: the whole app started again
  adb shell am force-stop $P; adb shell am start -W -n $P/com.martinb.shell.MainActivity >/dev/null; sleep 10; ui | grep -q "First scan to do" && echo "RESTART helps" || echo "RESTART does not help"
fi
exit 0
