P=com.martinb.virusfix
ui() { adb shell uiautomator dump /sdcard/u.xml >/dev/null 2>&1 || true; adb exec-out cat /sdcard/u.xml 2>/dev/null || true; }
pic() { adb exec-out screencap -p > $1.png; python3 -c "from PIL import Image;import base64,io,sys;b=io.BytesIO();Image.open('$1.png').convert('RGB').resize((216,480)).save(b,'JPEG',quality=45);print('SCREEN $1 '+base64.b64encode(b.getvalue()).decode())"; }
look() { for i in $(adb shell pidof $1); do adb forward tcp:9333 localabstract:webview_devtools_remote_$i; echo "PAGE $1 $(curl -s -m 10 http://localhost:9333/json | grep -E '"(title|url)"' | tr -d '\n')"; done; }
adb shell settings put global hide_error_dialogs 1; adb install -r old.apk; adb shell pm grant $P android.permission.POST_NOTIFICATIONS
[ $1 = settled ] && sleep 90
adb shell uptime
adb shell am start -W -n $P/com.martinb.shell.MainActivity; sleep 8; ok=0
for i in $(seq 1 12); do ui | grep -q "First scan to do" && { ok=1; break; }; sleep 2; done
echo "RESULT $1 first=$ok"; adb logcat -d | grep -E "MBShell|W VirusFix"; adb logcat -b events -d | grep -E "wm_(relaunch|create|destroy)|configuration_changed" | grep -E "martinb|configuration" | tail -6
if [ $ok = 0 ]; then pic first; look $P; adb logcat -d | grep -E "VirusFix *:" | tail -5; adb install -r control.apk
  C=$(adb shell pm list packages | grep martinb | grep -v virusfix | head -1 | cut -d: -f2 | tr -d '\r')
  adb shell am force-stop $P; adb shell am start -W -n $C/com.martinb.shell.MainActivity; sleep 20; ui | tr '>' '\n' | grep -oE 'text="[^"]{3,40}"' | head -5; pic control; look $C
  adb shell am force-stop $C; adb shell am start -W -a android.intent.action.VIEW -d "data:text/html,<h1>hello</h1>" org.chromium.webview_shell; sleep 15; pic shell; look org.chromium.webview_shell
  adb shell am force-stop org.chromium.webview_shell; sleep 60; adb shell uptime; adb shell am start -W -n $P/com.martinb.shell.MainActivity; sleep 20; ui | grep -q "First scan to do" && echo "LATER ok" || { echo "LATER blank"; pic later; look $P; }
fi
exit 0
