#!/usr/bin/env bash
# The VPN on a real Android system (emulator with root), against a real WireGuard server on the host.
set -euo pipefail
PKG=com.martinb.virusfix; APK=$1; mkdir -p shots
say() { echo "== $*"; }
fail() { echo "FAILED: $*"; adb shell cat /data/data/$PKG/no_backup/vpn/state.json || true; echo; adb exec-out screencap -p > shots/failed.png || true; adb logcat -d | grep -iE 'martinb|wireguard|AndroidRuntime|VpnService' | grep -v NOT_VPN | tail -40 || true; exit 1; }
screen() { for _ in 1 2 3; do adb shell uiautomator dump /sdcard/u.xml >/dev/null 2>&1 && break; sleep 1; done; adb shell cat /sdcard/u.xml; }
drag() { local s w h; s=$(adb shell wm size | grep -oE '[0-9]+x[0-9]+' | tail -1); w=${s%x*}; h=${s#*x}; adb shell input swipe $((w/2)) $((h*$1/100)) $((w/2)) $((h*$2/100)) 300; sleep 1; }
tap() { # scrolls up, then down, until the thing is in sight
  local i; for i in 0 1 2 3 4 5 6 7 8 9; do tap_now "$@" && return 0; if [ "$i" -lt 3 ]; then drag 35 75; else drag 65 45; fi; done
  screen | grep -oE '<node [^>]*>' | grep -E 'Guard|tunnel|VPN' | head; fail "no '$1' on screen"; }
tap_now() { # taps the first element whose text or description is $1 (and, for a switch, which must be checkable when $2 is given)
  local at; at=$(screen | python3 -c "
import re,sys
x=sys.stdin.read(); w,c=sys.argv[1],sys.argv[2]
low=max(map(int,re.findall(r'bounds=\"\[\d+,\d+\]\[\d+,(\d+)\]',x)),default=0)*(1 if w=='VPN' else .87) # lower is the app's bottom bar
for n in re.findall(r'<node [^>]*>',x):
    g=lambda k:(re.search(k+r'=\"([^\"]*)\"',n) or [0,''])[1]
    if w in (g('text'),g('content-desc')) and (not c or g('checkable')=='true'):
        b=list(map(int,re.findall(r'\d+',g('bounds'))))
        if b[3]-b[1]>12 and (b[1]+b[3])/2<low: print((b[0]+b[2])//2,(b[1]+b[3])//2); break" "$1" "${2:-}")
  [ -n "$at" ] || return 1
  adb shell input tap $at; }
sees() { for _ in $(seq 1 "${2:-12}"); do screen | grep -qF "$1" && return 0; sleep 1; done; screen | grep -o 'text="[^"]*"' | head -60; fail "never saw: $1"; }
lookup() { adb shell "ping -c1 -W2 $1 2>&1" | head -1 || true; }

adb root >/dev/null; sleep 3; adb wait-for-device
adb install -r "$APK" >/dev/null
adb shell pm grant $PKG android.permission.POST_NOTIFICATIONS 2>/dev/null || true
adb shell appops set $PKG ACTIVATE_VPN allow # the yes to Android's own VPN question
adb shell am start -n $PKG/com.martinb.shell.MainActivity >/dev/null
[ -n "${OPEN:-}" ] && { sees "$OPEN" 40; tap "$OPEN"; }
sees "You are not protected on the network" 40
adb exec-out screencap -p > shots/1-off.png

say "Guard on"
tap Guard switch
sees "Before you turn it on"; tap "I agree, turn it on"
sees "Dangerous sites are blocked" 20
adb shell dumpsys connectivity | grep -q "10.111.222.1" || fail "Android has no VPN interface"
R=$(lookup example.com); echo "$R"; echo "$R" | grep -qE '\(([0-9]+\.){3}[0-9]+\)' || fail "normal sites must still resolve"
R=$(lookup isitblocked.org); echo "$R"; echo "$R" | grep -qi 'unknown host' || fail "Quad9's test site must be refused"
sleep 20; echo "world list on the phone: $(adb shell ls /data/data/$PKG/files/worldlist | grep -c txt) of 256 parts"
if [ -n "${LISTED:-}" ]; then echo "listed: $LISTED"; R=$(lookup "$LISTED"); echo "$R" | grep -qi 'unknown host' || fail "a listed site must be refused"; adb shell cat /data/data/$PKG/no_backup/vpn/state.json | grep -q '"by":"list"' || fail "the list did not refuse it"; fi
sees "isitblocked.org" 15
adb exec-out screencap -p > shots/2-guard.png
for i in $(seq 1 25); do lookup "$i.example.com" >/dev/null; done; sleep 2; screen | grep -oE 'text="[^"]*(µs| ms)"' || true

say "An app that keeps calling dangerous sites is named, then cut off"
adb install -r BadApp.apk >/dev/null
BAD=$(adb shell pm list packages -U com.example.badapp | grep -oE 'uid:[0-9]+' | cut -d: -f2)
API=$(adb shell getprop ro.build.version.sdk | tr -d '\r')
adb shell cmd deviceidle whitelist +com.example.badapp >/dev/null # Android keeps never-opened apps offline
as_bad() { adb shell "su $BAD ping -c1 -W2 $1 2>&1" || true; }
R=$(as_bad example.com); echo "uid $BAD: $R"; if echo "$R" | grep -qi 'unknown host'; then fail "the app must start with internet"; fi
as_bad isitblocked.org; sleep 2; adb shell cat /data/data/$PKG/no_backup/vpn/state.json; echo
if [ "$API" -ge 30 ]; then # Android 10 hides which app asked
sleep 62
for _ in 1 2; do as_bad isitblocked.org; sleep 62; done # and Android forgets the addresses it knew (30 s)
adb shell dumpsys notification --noredact | grep -q "cut off from the internet" || fail "no message about the cut"
R=$(as_bad example.com); echo "$R"; echo "$R" | grep -qi 'unknown host' || fail "the app must be cut off"
R=$(lookup example.com); echo "$R"; echo "$R" | grep -qE '\(([0-9]+\.){3}[0-9]+\)' || fail "other apps must keep internet"
adb exec-out screencap -p > shots/2b-cut.png
fi

say "Guard off"
tap Guard switch
sees "You are not protected on the network" 15
if adb shell ip addr | grep -q 10.111.222.1; then fail "the VPN stayed open"; fi

say "Tunnel"
[ -n "${WG_CONF:-}" ] || exit 0
OWNER=$(adb shell stat -c %u:%g /data/data/$PKG/no_backup/vpn | tr -d '\r')
adb push "$WG_CONF" /data/local/tmp/t.conf >/dev/null
adb shell "cp /data/local/tmp/t.conf /data/data/$PKG/no_backup/vpn/tunnel.conf && chown $OWNER /data/data/$PKG/no_backup/vpn/tunnel.conf && restorecon /data/data/$PKG/no_backup/vpn/tunnel.conf; rm /data/local/tmp/t.conf"
sees "Remove the file" 10
tap "Private tunnel" switch
sleep 2; adb shell "ping -c3 -W3 10.9.0.1" || fail "no traffic through the tunnel"
sees "Your connection goes through your VPN server" 20
sudo wg show wgvf
adb exec-out screencap -p > shots/3-tunnel.png

say "A server that stops answering is never shown as on"
sudo wg set wgvf peer "$PHONE_PUB" remove
adb shell am force-stop $PKG; adb shell am start -n $PKG/com.martinb.shell.MainActivity >/dev/null
[ -n "${OPEN:-}" ] && { sees "$OPEN" 40; tap "$OPEN"; }
sees "Remove the file" 40; tap "Private tunnel" switch
sees "Your VPN server is not answering" 40
adb exec-out screencap -p > shots/4-lost.png
tap "Private tunnel" switch
sees "You are not protected on the network" 15
say "Android: ok"
