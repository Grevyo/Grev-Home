#!/usr/bin/env bash
# shellcheck disable=SC2016 # remote commands are single-quoted on purpose: they expand in the VM
# Installs GrevOS from the installer image into a UEFI virtual machine, boots the installed
# system and checks Grev Home is running. Used by CI before a release.
#
#   os/iso/test-install.sh <GrevOS-installer.iso> <output-dir>
#
# The answers a person would give (admin password, "write changes to disk?") are passed on the
# installer's kernel command line. Needs: qemu-system-x86, ovmf, xorriso, sshpass, socat, KVM.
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

xorriso -osirrox on -indev "$iso" \
    -extract /install.amd/vmlinuz "$work/vmlinuz" \
    -extract /install.amd/initrd.gz "$work/initrd.gz" >/dev/null 2>&1
cp "$ovmf_vars" "$work/vars.fd"
qemu-img create -f qcow2 "$work/disk.qcow2" 20G >/dev/null

machine=(-enable-kvm -machine q35 -cpu host -m 4096 -smp 2
    -drive "if=pflash,format=raw,readonly=on,file=$ovmf_code"
    -drive "if=pflash,format=raw,file=$work/vars.fd"
    -drive "file=$work/disk.qcow2,if=virtio")

echo "==> Installing GrevOS (the installer log is saved as install.log)"
append="auto=true priority=high preseed/file=/cdrom/grevos/preseed.cfg language=en country=GB locale=en_GB.UTF-8 keymap=gb"
append+=" DEBIAN_FRONTEND=text console=ttyS0,115200n8"
append+=" passwd/user-password=$password passwd/user-password-again=$password"
append+=" partman/confirm=true partman/confirm_nooverwrite=true finish-install/reboot_in_progress=note"
readable_log() { sed 's/\x1b\[[0-9;?]*[A-Za-z]//g' "$out/install.log" | tr -cd '\11\12\15\40-\176' | tr '\r' '\n' | grep -v '\*installer\|(0\*start)\|^\s*$'; }

timeout 75m qemu-system-x86_64 "${machine[@]}" \
    -cdrom "$iso" -kernel "$work/vmlinuz" -initrd "$work/initrd.gz" -append "$append" \
    -netdev user,id=net0 -device virtio-net-pci,netdev=net0 \
    -display none -serial "file:$out/install.log" -no-reboot &
installer_pid=$!
# The text installer prints "Prompt: '?' for help" whenever it stops to ask something. Every
# question should be answered already, so a prompt means the answers file is missing one: stop early.
while kill -0 "$installer_pid" 2>/dev/null; do
    sleep 15
    if [ -f "$out/install.log" ] && grep -q "Prompt: '?' for help" "$out/install.log"; then
        sleep 5
        kill "$installer_pid" 2>/dev/null || true
        echo "The installer stopped to ask a question that the answers file does not cover:"
        readable_log | tail -n 30
        exit 1
    fi
done
if ! wait "$installer_pid"; then
    echo "The installer did not finish. Last lines of install.log:"
    readable_log | tail -n 120
    exit 1
fi
echo "Installer finished."

echo "==> Booting the installed system"
qemu-system-x86_64 "${machine[@]}" -vga std \
    -netdev user,id=net0,hostfwd=tcp:127.0.0.1:2222-:22 -device virtio-net-pci,netdev=net0 \
    -display none -serial "file:$out/boot.log" -monitor "unix:$work/monitor.sock,server,nowait" &
vm_pid=$!

ssh_vm() {
    sshpass -p "$password" ssh -p 2222 -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null \
        -o ConnectTimeout=5 -o LogLevel=ERROR grev@127.0.0.1 "$@"
}
for _ in $(seq 1 60); do ssh_vm true 2>/dev/null && break; sleep 5; done
ssh_vm true || { echo "Could not reach the installed system over SSH"; exit 1; }

status=0
check() { # description, remote command
    if ssh_vm "$2" >/dev/null 2>&1; then echo "PASS  $1"; else echo "FAIL  $1"; status=1; fi
}
for _ in $(seq 1 24); do ssh_vm 'curl -fs http://127.0.0.1:8470/api/health' >/dev/null 2>&1 && break; sleep 5; done
check "GrevOS release file is installed" 'grep -q "^NAME=\"GrevOS\"" /etc/grevos-release'
check "installed by the GrevOS installer" 'test -f /etc/grevos-installer-version'
check "GrevOS Agent is running" 'systemctl is-active --quiet grevos-agent'
check "GrevOS Agent answers" 'curl -fs http://127.0.0.1:8470/api/health'
check "starts in graphical mode" 'test "$(systemctl get-default)" = graphical.target'
check "Grev Home kiosk is running" 'systemctl is-active --quiet grevos-kiosk'
check "GrevOS boot screen is the default" 'grep -q grevos /etc/plymouth/plymouthd.conf'
check "boots with UEFI" 'test -d /sys/firmware/efi'
check "NetworkManager manages the network" 'nmcli -t -f STATE general | grep -q "^connected"'
check "nightly updates are switched on" 'systemctl is-enabled --quiet grevos-update.timer'
# The Update button: the app asks the agent, the agent starts grevos-update.service through polkit, and
# the updater (root) writes its progress. Whether there is anything to install doesn't matter here.
check "Grev Home can start the updater" 't=$(curl -s http://127.0.0.1:8470/ | grep -o "[0-9A-F]\{48\}" | head -n1)
    curl -fs -X POST -H "X-GrevOS-Token: $t" http://127.0.0.1:8470/api/updates/install >/dev/null || exit 1
    for _ in $(seq 1 30); do test -f /var/lib/grevos-update/status.json && exit 0; sleep 2; done; exit 1'
ssh_vm 'cat /etc/grevos-release; cat /var/lib/grevos-update/status.json; echo; systemctl --no-pager status grevos-kiosk | head -n 12' || true

sleep 20 # let Chromium draw the page
echo "screendump $work/screen.ppm" | socat - "UNIX-CONNECT:$work/monitor.sock" >/dev/null || true
sleep 2
if [ -f "$work/screen.ppm" ]; then
    python3 -c "from PIL import Image; import sys; Image.open(sys.argv[1]).save(sys.argv[2])" \
        "$work/screen.ppm" "$out/grevos-screen.png" 2>/dev/null || cp "$work/screen.ppm" "$out/grevos-screen.ppm"
    echo "Saved a screenshot of the installed system."
fi

[ "$status" -eq 0 ] && echo "GrevOS installed and started correctly."
exit "$status"
