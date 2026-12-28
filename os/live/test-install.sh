#!/usr/bin/env bash
# shellcheck disable=SC2016 # remote commands are single-quoted on purpose: they expand in the VM
# Installs GrevOS from the installer USB image into a UEFI virtual machine, boots the installed system and
# checks Grev Home is running. Used by CI before a release.
#
#   os/live/test-install.sh <Grevbian-installer.iso> <output-dir>
#
# Nobody can touch the screen in CI, so the installer is started with grevos.autoinstall=/dev/vda on the
# kernel command line: it presses "Erase and install" through the GrevOS Agent's API, exactly like the
# installer screen, waits for the install, then turns the VM off.
# Needs: qemu-system-x86, ovmf, xorriso, sshpass, socat, KVM.
set -euo pipefail

iso="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
out="$2"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
work="$(mktemp -d)"
password="grevos-test"
ovmf_code=/usr/share/OVMF/OVMF_CODE_4M.fd
ovmf_vars=/usr/share/OVMF/OVMF_VARS_4M.fd

# shellcheck disable=SC2329 # called by the EXIT trap
cleanup() {
    if [ -n "${vm_pid:-}" ]; then kill "$vm_pid" 2>/dev/null || true; fi
    rm -rf "$work"
}
trap cleanup EXIT

# The same kernel the USB stick starts by default (linux-surface).
xorriso -osirrox on -indev "$iso" \
    -extract /live/vmlinuz "$work/vmlinuz" \
    -extract /live/initrd.img "$work/initrd.img" >/dev/null 2>&1
cp "$ovmf_vars" "$work/vars.fd"
qemu-img create -f qcow2 "$work/disk.qcow2" 20G >/dev/null

machine=(-enable-kvm -machine q35 -cpu host -m 4096 -smp 2
    -drive "if=pflash,format=raw,readonly=on,file=$ovmf_code"
    -drive "if=pflash,format=raw,file=$work/vars.fd"
    -drive "file=$work/disk.qcow2,if=virtio")
readable() { sed 's/\x1b\[[0-9;?]*[A-Za-z]//g' "$1" | tr -cd '\11\12\15\40-\176' | tr '\r' '\n' | grep -v '^\s*$'; }

echo "==> Installing GrevOS from the USB image (the log is saved as install.log)"
append="boot=live grevos.installer grevos.autoinstall=/dev/vda grevos.autoinstall.password=$password console=ttyS0,115200n8"
if ! timeout 45m qemu-system-x86_64 "${machine[@]}" -vga std \
    -cdrom "$iso" -kernel "$work/vmlinuz" -initrd "$work/initrd.img" -append "$append" \
    -netdev user,id=net0 -device virtio-net-pci,netdev=net0 \
    -display none -serial "file:$out/install.log" -no-reboot; then
    echo "The installer VM did not finish. Last lines of install.log:"
    readable "$out/install.log" | tail -n 120
    exit 1
fi
if ! grep -q "GrevOS autoinstall finished" "$out/install.log"; then
    echo "The installer did not finish. Last lines of install.log:"
    readable "$out/install.log" | tail -n 120
    exit 1
fi
readable "$out/install.log" | grep -oE 'GrevOS autoinstall: .*' | awk '!seen[$0]++' | tail -n 15 || true
echo "Installer finished."

echo "==> Booting the installed system"
qemu-system-x86_64 "${machine[@]}" -vga std -global VGA.vgamem_mb=64 \
    -netdev user,id=net0,hostfwd=tcp:127.0.0.1:2222-:22 -device virtio-net-pci,netdev=net0 \
    -audiodev none,id=sound -device intel-hda -device hda-duplex,audiodev=sound -device virtio-multitouch-pci -qmp "unix:$work/qmp.sock,server,nowait"     -display none -serial "file:$out/boot.log" -monitor "unix:$work/monitor.sock,server,nowait" &
vm_pid=$!

ssh_vm() {
    sshpass -p "$password" ssh -p 2222 -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null \
        -o ConnectTimeout=5 -o LogLevel=ERROR grev@127.0.0.1 "$@"
}
for _ in $(seq 1 60); do ssh_vm true 2>/dev/null && break; sleep 5; done
ssh_vm true || { echo "Could not reach the installed system over SSH"; readable "$out/boot.log" | tail -n 60; exit 1; }

status=0
check() { # description, remote command
    if ssh_vm "$2" >/dev/null 2>&1; then echo "PASS  $1"; else echo "FAIL  $1"; status=1; fi
}
for _ in $(seq 1 24); do ssh_vm 'curl -fs http://127.0.0.1:8470/api/health' >/dev/null 2>&1 && break; sleep 5; done
check "Grevbian release file is installed" 'grep -q "^NAME=\"Grevbian\"" /etc/grevos-release'
check "installed by the GrevOS installer" 'test -s /etc/grevos-installer-version'
check "the installer parts were removed" '! test -e /usr/lib/grevos/installer && ! systemctl cat grevos-install.service && ! test -e /etc/systemd/system/grevos-agent.service.d/installer.conf'
check "not running from the USB stick any more" '! grep -qw grevos.installer /proc/cmdline && ! test -d /run/live'
check "GrevOS Agent is running" 'systemctl is-active --quiet grevos-agent'
check "GrevOS Agent answers" 'curl -fs http://127.0.0.1:8470/api/health'
check "Grev Home shows the first-run setup, not the installer" 't=$(curl -s http://127.0.0.1:8470/ | grep -o "[0-9A-F]\{48\}" | head -n1)
    curl -fs -H "X-GrevOS-Token: $t" http://127.0.0.1:8470/api/status | grep -q "\"installer\":false"'
check "starts in graphical mode" 'test "$(systemctl get-default)" = graphical.target'
check "Grev Home kiosk is running" 'systemctl is-active --quiet grevos-kiosk'
check "keeps the picture on the built-in screen" 'pgrep -f internal-display-only'
check "keeps the clock right (NTP)" 'systemctl is-active --quiet systemd-timesyncd'
check "GrevOS boot screen is the default" 'grep -q grevos /etc/plymouth/plymouthd.conf'
check "Surface sound firmware is installed" 'ls /lib/firmware/intel/sof/sof-icl.ri* >/dev/null && test -d /usr/share/alsa/ucm2'
check "boots with UEFI" 'test -d /sys/firmware/efi'
check "panel self refresh is off (Surface screen freezes)" 'grep -qw i915.enable_psr=0 /proc/cmdline'
check "Intel graphics firmware is installed" 'ls /lib/firmware/i915/icl_dmc_ver1_09.bin* >/dev/null'
check "has its own machine id" 'test -s /etc/machine-id'
check "uses Debian's kernel on a non-Surface device" 'uname -r | grep -qv surface'
check "NetworkManager manages the network" 'nmcli -t -f STATE general | grep -q "^connected"'
check "can look up web addresses (DNS)" 'getent hosts geocoding-api.open-meteo.com'
check "reaches the internet over HTTPS" 'curl -fsS -m 20 -o /dev/null "https://geocoding-api.open-meteo.com/v1/search?name=London&count=1"'
check "place search works through Grev Home" 't=$(curl -s http://127.0.0.1:8470/ | grep -o "[0-9A-F]\{48\}" | head -n1)
    curl -fs -m 30 -H "X-GrevOS-Token: $t" "http://127.0.0.1:8470/api/places?q=London" | grep -q latitude'
check "power button: tap locks, hold turns off" 'grep -q "^HandlePowerKey=ignore" /usr/lib/systemd/logind.conf.d/90-grevos.conf'
check "GrevOS Agent can read the power button" 'id -nG grevos | grep -qw input'
check "nightly updates are on, and can be switched off" "systemctl is-enabled --quiet grevos-update.timer || exit 1
    echo '$password' | sudo -S -p '' sh -c 'touch /var/lib/grevos/manual-updates; systemctl start grevos-update-nightly.service; rm /var/lib/grevos/manual-updates'
    test \"\$(systemctl show -P ConditionResult grevos-update-nightly.service)\" = no"
# GrevStore: the launcher in the kiosk, PipeWire, the root installer's allow-list, and a real app opening over
# Grev Home (Firefox, built in) and closing again.
check "GrevStore app launcher is running in the kiosk" 'pgrep -u grevhome -f /usr/lib/grevos/kiosk/app-launcher'
check "the launcher reports Grev Home showing" 'jq -e ".state == \"idle\"" /run/grevos-kiosk/apps.json'
check "PipeWire plays sound in the kiosk session" 'pgrep -u grevhome -x pipewire && pgrep -u grevhome -x wireplumber'
check "Grev Home can set the volume" 't=$(curl -s http://127.0.0.1:8470/ | grep -o "[0-9A-F]\{48\}" | head -n1)
    curl -fs -X PUT -H "X-GrevOS-Token: $t" -H "Content-Type: application/json" -d "{\"volume\":30,\"muted\":false}" http://127.0.0.1:8470/api/sound >/dev/null || exit 1
    for _ in $(seq 1 15); do jq -e ".volume == 30" /run/grevos-kiosk/sound.json && exit 0; sleep 1; done; exit 1'
ssh_vm 'ps -u grevhome -o etime,args | grep -E "[s]ound-level|[w]pctl"; tail -n +1 /run/grevos-apps/sound.json /run/grevos-kiosk/sound.json' 2>&1 | sed 's/^/    /' || true
check "the resolution can be changed, and goes back by itself" 't=$(curl -s http://127.0.0.1:8470/ | grep -o "[0-9A-F]\{48\}" | head -n1)
    for _ in $(seq 1 15); do test -f /run/grevos-kiosk/screen.json && break; sleep 1; done
    now() { jq -c .current /run/grevos-kiosk/screen.json; }
    was=$(now); other=$(jq -c "first(.current as \$now | .modes[] | select(.width < \$now.width and .width >= 1024) | {width, height, refresh})" /run/grevos-kiosk/screen.json)
    curl -fs -X PUT -H "X-GrevOS-Token: $t" -H "Content-Type: application/json" -d "$other" http://127.0.0.1:8470/api/screen >/dev/null || exit 1
    for _ in $(seq 1 10); do test "$(now)" = "$other" && break; sleep 1; done; test "$(now)" = "$other" || exit 1
    for _ in $(seq 1 30); do test "$(now)" = "$was" && exit 0; sleep 1; done; exit 1'
ssh_vm "cat /run/grevos-kiosk/screen.json; echo '$password' | sudo -S -p '' journalctl -b --no-pager -o cat | grep -iE 'wlr|drm|grevos-kiosk|screen can' | tail -n 15" 2>&1 | cut -c1-400 | sed 's/^/    /' || true
check "the Bluetooth service can be reached" 'test -x /usr/bin/bluetoothctl && systemctl is-enabled --quiet bluetooth'
check "the agent may start the app installer, which refuses apps outside the catalogue" "echo '$password' | sudo -S -p '' -u grevos systemctl start grevos-store-install@notanapp.service 2>&1 | grep -q 'control process exited'"
# A finger on the VM's touchscreen: from one place to another, in hundredths of the screen.
touch_vm() { # x1 y1 x2 y2
    python3 - "$work/qmp.sock" "$@" <<'PY' || true
import json, socket, sys, time
x1, y1, x2, y2 = (float(v) for v in sys.argv[2:])
s = socket.socket(socket.AF_UNIX); s.settimeout(10); s.connect(sys.argv[1]); f = s.makefile("rw")
def call(name, **arguments):
    f.write(json.dumps({"execute": name, "arguments": arguments}) + "\n"); f.flush()
    while True:
        answer = json.loads(f.readline())
        if "error" in answer: print(answer)
        if "error" in answer or "return" in answer: return
f.readline(); call("qmp_capabilities")
def mtt(kind, axis="x", value=0, finger=1):
    return {"type": "mtt", "data": {"type": kind, "slot": 0, "tracking-id": finger, "axis": axis, "value": value}}
def move(x, y): return [mtt("update"), mtt("data", "x", int(x * 327.67)), mtt("data", "y", int(y * 327.67))]
button = lambda down: {"type": "btn", "data": {"button": "touch", "down": down}}
call("input-send-event", events=[mtt("begin"), button(True)] + move(x1, y1)[1:])
steps = 10 if (x1, y1) != (x2, y2) else 1
for i in range(1, steps + 1):
    time.sleep(0.03)
    call("input-send-event", events=move(x1 + (x2 - x1) * i / steps, y1 + (y2 - y1) * i / steps))
time.sleep(0.05)
call("input-send-event", events=[mtt("end", finger=-1), button(False)])
PY
}
picture() { # name
    rm -f "$work/app.ppm"
    echo "screendump $work/app.ppm" | socat - "UNIX-CONNECT:$work/monitor.sock" >/dev/null || true
    sleep 2
    [ -f "$work/app.ppm" ] || return 0
    python3 -c "from PIL import Image; import sys; Image.open(sys.argv[1]).save(sys.argv[2])" \
        "$work/app.ppm" "$out/$1.png" 2>/dev/null || cp "$work/app.ppm" "$out/$1.ppm"
}
open_firefox='t=$(curl -s http://127.0.0.1:8470/ | grep -o "[0-9A-F]\{48\}" | head -n1)
    curl -fs -H "X-GrevOS-Token: $t" -H "Content-Type: application/json" -d "{\"side\":[{\"id\":\"home\",\"icon\":\"🏡\",\"name\":\"Home\"}]}" http://127.0.0.1:8470/api/apps/firefox/open >/dev/null || exit 1
    for _ in $(seq 1 30); do pgrep -u grevhome -f "firefox-esr --no-remote" >/dev/null && jq -e ".state == \"running\"" /run/grevos-kiosk/apps.json && exit 0; sleep 1; done; exit 1'
firefox_minimised='for _ in $(seq 1 20); do pgrep -u grevhome -f "firefox-esr --no-remote" >/dev/null && jq -e ".state == \"idle\" and .open[0].app == \"firefox\"" /run/grevos-kiosk/apps.json && exit 0; sleep 1; done; exit 1'
check "GrevStore opens Firefox over Grev Home" "$open_firefox"
sleep 15 # let Firefox draw its window
picture grevos-firefox
check "Firefox is in a frame with a Home button and a keyboard" 'pgrep -u grevhome -x sway && pgrep -u grevhome -f kiosk/app-bars && ! pgrep -u grevhome -x waybar && pgrep -u grevhome -x squeekboard'
check "Firefox is still open, and the launcher knows" 'pgrep -u grevhome -f "firefox-esr --no-remote" && jq -e ".state == \"running\" and .app == \"firefox\"" /run/grevos-kiosk/apps.json'
osk_visible="echo '$password' | sudo -S -p '' -u grevhome env XDG_RUNTIME_DIR=/run/user/\$(id -u grevhome) busctl --user get-property sm.puri.OSK0 /sm/puri/OSK0 sm.puri.OSK0 Visible"
check "the on-screen keyboard opens by itself for a text box" "$osk_visible | grep -q true"
touch_vm 48.6 7 48.6 7
sleep 4
picture grevos-keyboard
check "tapping Keyboard hides it" "$osk_visible | grep -q false"
touch_vm 5 3 5 3
check "tapping Grev Home minimises the app" "$firefox_minimised"
sleep 2
picture grevos-minimised
check "Firefox comes back" "$open_firefox"
sleep 3
picture grevos-restored
touch_vm 5 3 5 3
check "it still takes taps" "$firefox_minimised"
check "Firefox comes back again" "$open_firefox"
sleep 3
touch_vm 50 99 50 55
check "swiping up from the bottom edge minimises the app" "$firefox_minimised"
check "Firefox comes back a third time" "$open_firefox"
sleep 5
check "closing the app shows Grev Home again" 't=$(curl -s http://127.0.0.1:8470/ | grep -o "[0-9A-F]\{48\}" | head -n1)
    curl -fs -X POST -H "X-GrevOS-Token: $t" http://127.0.0.1:8470/api/apps/close >/dev/null || exit 1
    for _ in $(seq 1 20); do ! pgrep -u grevhome -f "firefox-esr --no-remote" >/dev/null && jq -e ".state == \"idle\"" /run/grevos-kiosk/apps.json && exit 0; sleep 1; done; exit 1'
ssh_vm 'journalctl -t grevos-apps --no-pager | tail -n 10' 2>&1 | sed 's/^/    /' || true

# A web app, opened by a family member: it can play the usual kind of video, and Back on its bar works. Its page is on this
# machine (10.0.2.2 in the VM), and asks for /first-probably whenever it shows, if Firefox can play that video.
mkdir "$work/web"
cat > "$work/web/index.html" <<'HTML'
<title>First</title><a href="second.html" style="position:fixed;inset:0;font-size:40px">First page</a>
<script>addEventListener('pageshow', () => setTimeout(() => fetch('/first-' + document.createElement('video').canPlayType('video/mp4; codecs="avc1.42E01E, mp4a.40.2"')), 2000));</script>
HTML
echo '<title>Second</title><h1>Second page</h1>' > "$work/web/second.html"
python3 -m http.server 9000 --directory "$work/web" >"$out/web.log" 2>&1 &
web_pid=$!
ssh_vm 'cat > /tmp/web-app' <<'VM' || true
t=$(curl -s http://127.0.0.1:8470/ | grep -o "[0-9A-F]\{48\}" | head -n1)
who=$(curl -fs -H "X-GrevOS-Token: $t" -H "Content-Type: application/json" -d '{"householdName":"Test","memberName":"Sam","colour":"#FF9F1C"}' \
    http://127.0.0.1:8470/api/setup | jq -r ".grevId | ascii_downcase")
home=/home/grevhome
mapfile -d "" -t screen < <(grep -zE "^(WAYLAND_DISPLAY|XDG_RUNTIME_DIR|DBUS_SESSION_BUS_ADDRESS)=" "/proc/$(pgrep -u grevhome -f kiosk/app-launcher | head -n1)/environ")
setsid runuser -u grevhome -- env "${screen[@]}" HOME="$home" GREVOS_APP_KIND=web GREVOS_APP_WHO="$who" GREVOS_APP_NEXT="$home/next" /usr/lib/grevos/kiosk/app-frame \
    firefox-esr --no-remote --profile "$home/.local/share/grevos-apps/firefox/firefox" http://10.0.2.2:9000/ </dev/null >/dev/null 2>&1 &
VM
ssh_vm "echo '$password' | sudo -S -p '' bash /tmp/web-app" || true
web_shows() { # description, what the page asked for, how many times
    for _ in $(seq 1 30); do
        if [ "$(grep -c "GET $2 " "$out/web.log")" -ge "$3" ]; then echo "PASS  $1"; return; fi
        sleep 1
    done
    echo "FAIL  $1"; status=1; sed 's/^/    /' "$out/web.log"
}
web_shows "Firefox can play H.264 video with AAC sound" /first-probably 1
picture grevos-web-app
# Its page is white, so the side bar's dark colours near the bottom of the picture show whether it's there.
if python3 -c "from PIL import Image; import sys; p = Image.open(sys.argv[1]).convert('RGB').getpixel
sys.exit(not (all(max(p((x, y))) < 60 for x in (3, 112) for y in (450, 700)) and min(p((200, 700))) > 150))" "$work/app.ppm"; then
    echo "PASS  Grev Home's side bar is beside it"
else
    echo "FAIL  Grev Home's side bar is beside it"; status=1
fi
touch_vm 50 60 50 60
web_shows "a link in a web app opens" /second.html 1
sleep 3
touch_vm 28 6 28 6
web_shows "tapping Back goes back a page" /first-probably 2
touch_vm 19 6 19 6
check "tapping the logo closes the web app" 'for _ in $(seq 1 20); do pgrep -u grevhome -f "firefox-esr --no-remote" >/dev/null || exit 0; sleep 1; done; exit 1'
kill "$web_pid" 2>/dev/null || true
check "Grev Home can start the updater" 't=$(curl -s http://127.0.0.1:8470/ | grep -o "[0-9A-F]\{48\}" | head -n1)
    curl -fs -X POST -H "X-GrevOS-Token: $t" http://127.0.0.1:8470/api/updates/install >/dev/null || exit 1
    for _ in $(seq 1 30); do test -f /var/lib/grevos-update/status.json && exit 0; sleep 2; done; exit 1'
ssh_vm 'cat /etc/grevos-release; uname -r; df -h /; systemctl --failed --no-pager; systemctl --no-pager status grevos-kiosk | head -n 12' || true

sleep 20 # let Chromium draw the page
echo "screendump $work/screen.ppm" | socat - "UNIX-CONNECT:$work/monitor.sock" >/dev/null || true
sleep 2
if [ -f "$work/screen.ppm" ]; then
    python3 -c "from PIL import Image; import sys; Image.open(sys.argv[1]).save(sys.argv[2])" \
        "$work/screen.ppm" "$out/grevos-screen.png" 2>/dev/null || cp "$work/screen.ppm" "$out/grevos-screen.ppm"
    echo "Saved a screenshot of the installed system."
fi

echo "==> Network details"
ssh_vm 'ls -l /etc/resolv.conf; cat /etc/resolv.conf; date -u; nmcli -t -f DEVICE,STATE,CONNECTION device' 2>&1 | sed 's/^/    /' || true
ssh_vm 't=$(curl -s http://127.0.0.1:8470/ | grep -o "[0-9A-F]\{48\}" | head -n1); curl -s -m 30 -H "X-GrevOS-Token: $t" "http://127.0.0.1:8470/api/places?q=London" | head -c 300; echo' 2>&1 | sed 's/^/    places: /' || true
# The updater started above may really be installing a newer release (a CI build sorts below the release it
# follows). Restarting in the middle of that cancels the restart, so let it finish first.
for _ in $(seq 1 120); do
    ssh_vm 'jq -e ".state | IN(\"checking\", \"downloading\", \"installing\") | not" /var/lib/grevos-update/status.json' >/dev/null 2>&1 && break
    sleep 5
done
ssh_vm 'cat /var/lib/grevos-update/status.json' 2>&1 | sed 's/^/    update: /' || true
echo "==> Restarting the installed system (it must start every time, not only the first)"
first_boot="$(ssh_vm 'cat /proc/sys/kernel/random/boot_id' 2>/dev/null || true)"
ssh_vm "echo '$password' | sudo -S -p '' systemctl reboot" >/dev/null 2>&1 || true
# Wait for a new boot, not just for SSH: right after the reboot command the old system can still answer
# while it shuts down.
for _ in $(seq 1 72); do
    sleep 5
    now_boot="$(ssh_vm 'cat /proc/sys/kernel/random/boot_id' 2>/dev/null || true)"
    [ -n "$now_boot" ] && [ "$now_boot" != "$first_boot" ] && break
done
check "starts again after a restart" "test -n '$first_boot' && test \"\$(cat /proc/sys/kernel/random/boot_id)\" != '$first_boot'"
for _ in $(seq 1 24); do ssh_vm 'curl -fs http://127.0.0.1:8470/api/health' >/dev/null 2>&1 && break; sleep 5; done
check "GrevOS Agent answers after a restart" 'curl -fs http://127.0.0.1:8470/api/health'
check "Grev Home kiosk is running after a restart" 'systemctl is-active --quiet grevos-kiosk'
ssh_vm 'systemctl --failed --no-pager; journalctl -b -p warning --no-pager | tail -n 25' 2>&1 | sed 's/^/    /' || true
[ "$status" -eq 0 ] && echo "GrevOS installed and started correctly."
exit "$status"
