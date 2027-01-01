#!/bin/sh
# Runs the touch tests on the connected (virtual) watch and brings the screenshots back to ./shots
D=factory/gps-watch/app/build/outputs/apk
adb install -r "$D/debug/app-debug.apk" && adb install -r "$D/androidTest/debug/app-debug-androidTest.apk" || exit 1
adb shell input keyevent KEYCODE_WAKEUP
adb shell svc power stayon true
adb shell dumpsys battery unplug # no charging screen over the app
sleep 20 # Wear OS still opens its own screens just after starting
adb shell dumpsys window | grep -E "mCurrentFocus|mFocusedApp"
adb shell am instrument -w com.martinb.gpsos.test/androidx.test.runner.AndroidJUnitRunner | tee out.txt
adb logcat -d -s KelaliTest AndroidRuntime:E | tail -40
adb pull /sdcard/Android/data/com.martinb.gpsos/files/screens shots
# a small sheet of the screenshots inside the log itself: readable where the files can't be downloaded
python3 - <<'P' || true
import glob, io, base64
from PIL import Image
F = sorted(glob.glob('shots/**/*.png', recursive=True), key=lambda f: int(''.join(c for c in f.split('/')[-1].split('-')[0] if c.isdigit()) or 0))
o = Image.new('RGB', (4 * 240, (len(F) + 3) // 4 * 240))
for i, f in enumerate(F): o.paste(Image.open(f).convert('RGB').resize((236, 236)), (i % 4 * 240, i // 4 * 240))
b = io.BytesIO(); o.save(b, 'JPEG', quality=70); s = base64.b64encode(b.getvalue()).decode()
for i in range(0, len(s), 180): print('SHEET', s[i:i + 180])
P
grep -q "^OK (" out.txt
