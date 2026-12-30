#!/bin/bash
# On an emulator: does an installed app take the version signed with the new key, keep its data, and then refuse the old key?
set -u
P=$1; API=$(adb shell getprop ro.build.version.sdk | tr -d '\r'); bad=0
say() { echo "::notice title=Android API $API::$*"; }
no() { echo "::error title=Android API $API::$*"; bad=1; }
adb root >/dev/null 2>&1; adb wait-for-device
adb uninstall $P >/dev/null 2>&1
put() { timeout 240 adb install -r "$1" 2>&1 | tr '\n' ' '; }
mark() { adb shell "cat /data/data/$P/files/mark 2>/dev/null" | tr -d '\r'; }
r=$(put old.apk); [[ $r == *Success* ]] || no "published app does not install: $r"
adb shell "mkdir -p /data/data/$P/files && echo kept > /data/data/$P/files/mark"
r=$(put new.apk); [[ $r == *Success* ]] && say "new key installs over the published app" || no "new key refused over the published app: $r"
[ "$(mark)" = kept ] && say "data kept" || no "data lost"
r=$(put new.apk); [[ $r == *Success* ]] && say "next update with the new key installs" || no "second update refused: $r"
r=$(put old.apk)
if [ "$API" -ge 28 ]; then [[ $r == *Success* ]] && no "a fake update signed with the old public key still installs" || say "fake update with the old key refused: ${r:0:160}"
else [[ $r == *Success* ]] && say "Android $API can't change keys: the old key still works there, as before" || no "$r"; fi
if [ "$API" -ge 28 ]; then r=$(put fake.apk); [[ $r == *Success* ]] && no "a fake key vouched for by the old public key installs" || say "fake key with the old key's word refused: ${r:0:160}"; fi
put new.apk | grep -q Success || no "the app can't be updated any more after the refused fakes"
[ "$(mark)" = kept ] || no "data lost at the end"
adb shell monkey -p $P -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1; sleep 15
adb shell pidof $P >/dev/null && say "the app starts" || no "the app does not start"
exit $bad
