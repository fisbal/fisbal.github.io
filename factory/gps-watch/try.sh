#!/bin/sh
# Runs the touch tests on the connected (virtual) watch and brings the screenshots back to ./shots
D=factory/gps-watch/app/build/outputs/apk
adb install -r "$D/debug/app-debug.apk" && adb install -r "$D/androidTest/debug/app-debug-androidTest.apk" || exit 1
adb shell input keyevent KEYCODE_WAKEUP
adb shell svc power stayon true
adb shell am instrument -w com.martinb.gpsos.test/androidx.test.runner.AndroidJUnitRunner | tee out.txt
adb logcat -d -s KelaliTest AndroidRuntime:E | tail -40
adb pull /sdcard/Android/data/com.martinb.gpsos/files/screens shots
grep -q "^OK (" out.txt
