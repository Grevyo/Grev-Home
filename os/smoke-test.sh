#!/usr/bin/env bash
# Installs the built GrevOS packages into a clean Debian 13 container and checks they work.
# Run inside the container:  bash os/smoke-test.sh /dist
set -euo pipefail
dist="$1"
export DEBIAN_FRONTEND=noninteractive

step() { printf '\n==> %s\n' "$*"; }
check() { # description, command...
    local description="$1"; shift
    if "$@"; then echo "PASS  $description"; else echo "FAIL  $description"; exit 1; fi
}

step "Installing GrevOS packages (not the Surface package; it needs the linux-surface repository)"
apt-get update -qq
apt-get install -y -qq --no-install-recommends \
    "$dist"/grevos-agent_*.deb "$dist"/grev-home_*.deb "$dist"/grevos-kiosk_*.deb \
    "$dist"/grevos-branding_*.deb "$dist"/grevos_*.deb curl >/dev/null

step "Checking the installed system"
check "grevos user exists" getent passwd grevos
check "grevhome kiosk user exists" getent passwd grevhome
check "agent service is enabled" test -L /etc/systemd/system/multi-user.target.wants/grevos-agent.service
check "kiosk service is enabled" test -L /etc/systemd/system/graphical.target.wants/grevos-kiosk.service
check "cage is installed" command -v cage
check "chromium is installed" command -v chromium
check "video plays on the graphics chip (VA-API driver for Intel)" test -f /usr/lib/x86_64-linux-gnu/dri/iHD_drv_video.so
check "camera start-up is enabled, and does nothing without the driver" sh -c 'test -L /etc/systemd/system/multi-user.target.wants/grevos-camera.service && /usr/lib/grevos/kiosk/camera-on | grep -q "Left as it is"'
check "kiosk start script is executable" test -x /usr/lib/grevos/kiosk/start-kiosk
check "built-in screen watcher is executable" test -x /usr/lib/grevos/kiosk/internal-display-only
check "plymouth script plugin is available" sh -c 'ls /usr/lib/*/plymouth/script.so >/dev/null 2>&1'
check "GrevOS boot screen is the default theme" sh -c 'plymouth-set-default-theme | grep -qx grevos'
check "grevos-release names Grevbian" grep -q '^NAME="Grevbian"' /etc/grevos-release
check "Grev Home app files installed" test -f /usr/share/grev-home/index.html

step "Starting the GrevOS Agent as its service user"
install -d -m 0755 -o grevos -g grevos /run/grevos-apps
install -d -m 2750 -o grevos -g grevos-remote /run/grevos-apps/private
runuser -u grevos -- env GREVOS_DATA=/var/lib/grevos GREVOS_WEBROOT=/usr/share/grev-home /usr/lib/grevos/agent/grevos-agent >/tmp/agent.log 2>&1 &
for _ in $(seq 1 30); do
    curl -fs http://127.0.0.1:8470/api/health >/dev/null 2>&1 && break
    sleep 1
done
check "agent answers /api/health" curl -fs http://127.0.0.1:8470/api/health

page="$(curl -fs http://127.0.0.1:8470/)"
token="$(printf '%s' "$page" | sed -n 's/.*name="grevos-token" content="\([0-9A-F]*\)".*/\1/p')"
check "Grev Home page is served with a token" test -n "$token"
no_token_code="$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8470/api/status)"
check "API refuses calls without the token" test "$no_token_code" = 401
status="$(curl -fs -H "X-GrevOS-Token: $token" http://127.0.0.1:8470/api/status)"
check "status reports first-run setup pending" sh -c "printf '%s' '$status' | grep -q '\"setupComplete\":false'"
system="$(curl -fs -H "X-GrevOS-Token: $token" http://127.0.0.1:8470/api/system)"
check "system info reports Grevbian" sh -c "printf '%s' '$system' | grep -q '\"osName\":\"Grevbian\"'"
setup="$(curl -fs -H "X-GrevOS-Token: $token" -H 'Content-Type: application/json' \
    -d '{"householdName":"Smoke Test","memberName":"Grev","colour":"#2FC7FF"}' http://127.0.0.1:8470/api/setup)"
check "first-run setup completes" sh -c "printf '%s' '$setup' | grep -q '\"isAdmin\":true'"
check "data is stored in /var/lib/grevos" test -f /var/lib/grevos/grevos.db

check "kiosk can read the remote-control request" runuser -u grevhome -- test -r /run/grevos-apps/private/remote.json
check "unrelated users cannot read the remote-control request" runuser -u nobody -- test ! -r /run/grevos-apps/private/remote.json
step "Video compatibility"
runuser -u grevos -- mkdir -p /var/lib/grevos/files/Videos
ffmpeg -loglevel error -f lavfi -i testsrc2=size=160x90:rate=10 -t 1 -c:v mpeg4 /var/lib/grevos/files/Videos/test.mov
curl -fs -H "X-GrevOS-Token: $token" 'http://127.0.0.1:8470/api/media/local?path=Videos%2Ftest.mov&compatible=true' -o /tmp/converted.mp4
check "the compatibility stream contains moving video" test "$(ffprobe -v error -select_streams v:0 -count_frames -show_entries stream=nb_read_frames -of csv=p=0 /tmp/converted.mp4)" = 10
# The lock screen shows everything on the device, so a copy that plays smoothly is made of it in the background.
curl -fs -X PUT -H "X-GrevOS-Token: $token" -H 'Content-Type: application/json' -d '{"on":true}' http://127.0.0.1:8470/api/photos/kept >/dev/null
kept=""
for _ in $(seq 1 90); do
    kept="$(find /var/lib/grevos/kept -name '*.mp4' 2>/dev/null | head -1 || true)" # files come and go while it's made
    [ -n "$kept" ] && break
    sleep 2
done
check "a smooth copy of the video is kept" test "$(ffprobe -v error -select_streams v:0 -show_entries stream=codec_name -of csv=p=0 "$kept")" = h264

step "GrevStore"
check "Firefox ESR is the built-in browser" command -v firefox-esr
check "Flatpak is installed" command -v flatpak
check "XWayland is installed (for Flathub apps)" command -v Xwayland
check "PipeWire is installed for app sound" sh -c 'command -v pipewire && command -v wireplumber'
check "the catalogue is installed and lists apps" jq -e '.apps | length > 5' /usr/share/grevos/store/catalogue.json
check "the processor is quick to speed up" grep -q 'balance_performance' /usr/lib/tmpfiles.d/grevos-power.conf
check "the app installer is executable" test -x /usr/lib/grevos/store/grevos-store
check "the app launcher is executable" test -x /usr/lib/grevos/kiosk/app-launcher
check "apps get a frame with a Home button and a keyboard" sh -c 'test -x /usr/lib/grevos/kiosk/app-frame && test -x /usr/lib/grevos/kiosk/app-bars && command -v sway && command -v waybar && command -v wtype && command -v squeekboard && command -v gsettings'
check "Grev Home's bars around apps have what they need" python3 -c "import gi; [gi.require_version(*v) for v in (('Gtk', '3.0'), ('GtkLayerShell', '0.1'), ('WebKit2', '4.1'))]; from gi.repository import GtkLayerShell, WebKit2"
check "the frame's settings are valid" sh -c 'jq -e . /usr/share/grevos/app-frame/bar.json >/dev/null && test -s /usr/share/grevos/app-frame/sway.conf && test -s /usr/share/grevos/app-frame/panel.css'
check "install and remove units are installed" sh -c 'test -f /lib/systemd/system/grevos-store-install@.service && test -f /lib/systemd/system/grevos-store-remove@.service'
check "polkit lets the agent start only the GrevStore units" grep -q 'grevos-store-(install|remove)@' /usr/share/polkit-1/rules.d/50-grevos-agent.rules
check "the app installer refuses apps outside the catalogue" sh -c '/usr/lib/grevos/store/grevos-store install notanapp; test $? = 2'
check "the app installer refuses web apps (nothing to install)" sh -c '/usr/lib/grevos/store/grevos-store install netflix; test $? = 2'
check "the app installer refuses odd ids" sh -c '/usr/lib/grevos/store/grevos-store install ../../etc; test $? = 2'
curl -fs -H "X-GrevOS-Token: $token" -o /tmp/store.json http://127.0.0.1:8470/api/store
check "apps on Flathub have an id the installer takes" sh -c '/usr/lib/grevos/store/grevos-store remove org.example.NotAnApp && jq -e ".state == \"removed\"" /var/lib/grevos-store/org.example.NotAnApp.json'
check "the agent lists the catalogue" jq -e '[.apps[].id] | index("netflix") != null and index("firefox") != null' /tmp/store.json

# The launcher, as the kiosk user, with a stand-in for Firefox (there is no screen here).
fake="$(mktemp -d)"
mkdir -p "$fake/bin" "$fake/requests" "$fake/status"
printf '#!/bin/sh\necho "$@" > %s/args\necho $$ > %s/pid\nexec sleep 300\n' "$fake" "$fake" > "$fake/bin/firefox-esr"
printf '#!/bin/sh\necho foot "$@" > %s/args\necho $$ > %s/pid\nexec sleep 300\n' "$fake" "$fake" > "$fake/bin/foot"
chmod 0755 "$fake/bin/firefox-esr" "$fake/bin/foot"
chown -R grevhome "$fake"
runuser -u grevhome -- env HOME=/home/grevhome PATH="$fake/bin:$PATH" GREVOS_APP_REQUESTS="$fake/requests/request.json" \
    GREVOS_APP_STATUS_DIR="$fake/status" /usr/lib/grevos/kiosk/app-launcher >/tmp/launcher.log 2>&1 &
launcher=$!
request() { # id action app [profile]
    printf '{"id":"%s","action":"%s","app":"%s","profile":"%s"}' "$1" "$2" "${3:-}" "${4:-family}" > "$fake/requests/request.tmp"
    mv "$fake/requests/request.tmp" "$fake/requests/request.json"
    for _ in $(seq 1 20); do [ "$(jq -r .request "$fake/status/apps.json" 2>/dev/null)" = "$1" ] && return 0; sleep 0.5; done
    return 1
}
for _ in $(seq 1 20); do [ -f "$fake/status/apps.json" ] && break; sleep 0.5; done
check "the launcher starts and reports Grev Home showing" sh -c "jq -e '.state == \"idle\"' $fake/status/apps.json >/dev/null"
request r1 open netflix
check "opening Netflix starts Firefox on Netflix" sh -c "jq -e '.state == \"running\" and .app == \"netflix\"' $fake/status/apps.json >/dev/null && grep -q 'https://www.netflix.com/' $fake/args"
check "Firefox gets a Netflix profile that plays protected video" grep -q 'media.eme.enabled", true' /home/grevhome/.local/share/grevos-apps/netflix/firefox/user.js
request r2 open notanapp
check "the launcher refuses apps outside the catalogue and keeps Netflix open" sh -c "jq -e '.state == \"running\" and .app == \"netflix\" and (.message | length > 0)' $fake/status/apps.json >/dev/null"
request r2b open netflix gh-0a1b2c3d4e5f
check "Netflix reopens with one member's own sign-ins" sh -c "jq -e '.state == \"running\" and .app == \"netflix\"' $fake/status/apps.json >/dev/null && grep -q 'netflix/people/gh-0a1b2c3d4e5f/firefox' $fake/args"
request r2c open netflix ../../etc
check "the launcher refuses odd profiles" sh -c "jq -e '(.message | length > 0)' $fake/status/apps.json >/dev/null"
request r2d forget-member "" gh-0a1b2c3d4e5f
check "a removed member's sign-ins are deleted" sh -c "! test -e /home/grevhome/.local/share/grevos-apps/netflix/people/gh-0a1b2c3d4e5f && jq -e '.state == \"idle\"' $fake/status/apps.json >/dev/null"
check "the terminal (foot) is installed" sh -c 'test -x /usr/bin/foot'
request r2e terminal
check "an admin's terminal opens over Grev Home" sh -c "jq -e '.state == \"running\" and .app == \"terminal\"' $fake/status/apps.json >/dev/null && grep -q '^foot' $fake/args"
# shellcheck disable=SC2016 # an address that looks like a command must stay an address
printf '{"id":"r2f","action":"article","profile":"family","url":"https://news.example.com/a,b(1)?x=1&y=$(id)"}' > "$fake/requests/request.tmp"
mv "$fake/requests/request.tmp" "$fake/requests/request.json"
for _ in $(seq 1 20); do [ "$(jq -r .request "$fake/status/apps.json")" = r2f ] && break; sleep 0.5; done
check "an article from the news opens as it's written, and forgets everything" sh -c "jq -e '.state == \"running\" and .app == \"article\"' $fake/status/apps.json >/dev/null && grep -qF 'https://news.example.com/a,b(1)?x=1&y=\$(id)' $fake/args && grep -q privatebrowsing.autostart /home/grevhome/.local/share/grevos-apps/article/firefox/user.js"
printf '{"id":"r2g","action":"article","profile":"family","url":"http://192.168.1.1/"}' > "$fake/requests/request.tmp"
mv "$fake/requests/request.tmp" "$fake/requests/request.json"
for _ in $(seq 1 20); do [ "$(jq -r .request "$fake/status/apps.json")" = r2g ] && break; sleep 0.5; done
check "a page on the home network isn't opened as an article" sh -c "jq -e '(.message | length > 0)' $fake/status/apps.json >/dev/null"
request r2h full-screen
check "full screen says why when it can't (there is no screen here)" sh -c "jq -e '.request == \"r2h\" and (.message | length > 0)' $fake/status/apps.json >/dev/null"
request r2i resume
check "playing again says so when nothing is playing" sh -c "jq -e '.request == \"r2i\" and (.message | length > 0)' $fake/status/apps.json >/dev/null"
request r3 close
check "closing the app shows Grev Home again" sh -c "jq -e '.state == \"idle\"' $fake/status/apps.json >/dev/null && ! kill -0 \$(cat $fake/pid) 2>/dev/null"
kill "$launcher" 2>/dev/null || true

step "Remote control and live TV"
mkdir -p "$fake/run"
chown grevhome "$fake/run"
chmod 0700 "$fake/run"
echo '{"username":"grev","password":"smoketest1"}' > "$fake/requests/remote.json"
screen() { # program: in the kiosk's compositor, without a real screen
    runuser -u grevhome -- env HOME=/home/grevhome XDG_RUNTIME_DIR="$fake/run" GREVOS_REMOTE_REQUEST="$fake/requests/remote.json" \
        WLR_BACKENDS=headless WLR_LIBINPUT_NO_DEVICES=1 WLR_RENDERER=pixman cage -- "$@"
}
screen /usr/lib/grevos/kiosk/remote-control >/tmp/remote.log 2>&1 &
remote=$!
for _ in $(seq 1 30); do (exec 3<>/dev/tcp/127.0.0.1/5900) 2>/dev/null && break; sleep 1; done
# Answers a VNC viewer, and only offers encrypted sign-ins (129 and 5: RSA-AES)
offered="$(exec 3<>/dev/tcp/127.0.0.1/5900; head -c 12 <&3 >/dev/null; printf 'RFB 003.008\n' >&3; timeout 5 head -c 3 <&3 | od -An -tu1 | xargs)"
echo "Sign-ins offered: $offered"
check "a VNC viewer can sign in, encrypted" test "$offered" = "2 129 5"
echo null > "$fake/requests/remote.new"
mv "$fake/requests/remote.new" "$fake/requests/remote.json"
sleep 7
check "switching remote control off stops it" sh -c '! pgrep -x wayvnc'
kill "$remote" 2>/dev/null || true
pkill -u grevhome -x cage || true
printf '%s' '<body><script>document.body.append("live TV: " + document.createElement("video").canPlayType("application/vnd.apple.mpegurl"))</script>' > "$fake/tv.html"
chromium --headless --no-sandbox --disable-gpu --dump-dom "file://$fake/tv.html" > /tmp/tv.txt 2>/dev/null || true
cat /tmp/tv.txt
check "Chromium plays live TV" grep -qE 'live TV: (maybe|probably)' /tmp/tv.txt

echo
echo "All GrevOS smoke tests passed."
