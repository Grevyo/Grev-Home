#!/usr/bin/env bash
# Builds the Grevbian installer USB image (Grevbian is the Debian edition of GrevOS): a complete system that starts from a USB stick, shows the
# touch installer (Grev Home in installer mode) and copies itself onto the device. Nothing is downloaded
# while installing.
#
#   sudo os/live/build-live.sh <folder with the GrevOS .deb files> <output .iso>
#
# Runs on Debian 13 as root (CI uses a privileged debian:trixie container). Needs: mmdebstrap,
# squashfs-tools, xorriso, grub-efi-amd64-bin, grub-common, mtools, dosfstools, curl, gpg, fonts-dejavu-core.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
debs="$(cd "$1" && pwd)"
out="$2"
version="${GREVOS_VERSION:-$(tr -d '[:space:]' < "$here/../VERSION")}"
# The label Rufus and Windows show for the USB stick, e.g. "Grevbian v0.2.13" (ISO 9660 allows 32 characters).
volume="Grevbian"
suite=trixie
mirror=http://deb.debian.org/debian

[ "$(id -u)" -eq 0 ] || { echo "Run as root."; exit 1; }
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
rootfs="$work/rootfs"
iso="$work/iso"
mkdir -p "$iso/live" "$iso/boot/grub/fonts" "$iso/EFI/BOOT" "$iso/.disk" "$work/debs"
cp "$debs"/*.deb "$work/debs/"
ls "$work/debs"

echo "==> linux-surface package key"
curl -fsSL https://raw.githubusercontent.com/linux-surface/linux-surface/master/pkg/keys/surface.asc \
    | gpg --dearmor > "$work/linux-surface.gpg"

# Runs inside mmdebstrap, after the base system and the packages below are installed ($1 = the new system).
cat > "$work/customize.sh" <<'CUSTOMIZE'
#!/bin/bash
set -euxo pipefail
root="$1"; work="$2"; overlay="$3"
in_root() { chroot "$root" env DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8 "$@"; }

# linux-surface: kernel with Surface touch, pen and battery support, and the touch daemon.
install -m 0644 "$work/linux-surface.gpg" "$root/etc/apt/trusted.gpg.d/linux-surface.gpg"
echo "deb [arch=amd64] https://pkg.surfacelinux.com/debian release main" > "$root/etc/apt/sources.list.d/linux-surface.list"
in_root apt-get update -qq
in_root apt-get install -y -qq --no-install-recommends linux-image-surface iptsd libwacom-surface

# GrevOS itself.
mkdir -p "$root/tmp/grevos-debs"
cp "$work"/debs/*.deb "$root/tmp/grevos-debs/"
in_root sh -c 'apt-get install -y -qq --no-install-recommends /tmp/grevos-debs/*.deb'
rm -rf "$root/tmp/grevos-debs"

# Language, time zone and keyboard (British English; changeable later).
sed -i 's/^# *en_GB.UTF-8 UTF-8/en_GB.UTF-8 UTF-8/' "$root/etc/locale.gen"
in_root locale-gen
echo 'LANG=en_GB.UTF-8' > "$root/etc/default/locale"
ln -sf /usr/share/zoneinfo/Europe/London "$root/etc/localtime"
echo 'Europe/London' > "$root/etc/timezone"
cat > "$root/etc/default/keyboard" <<'EOF'
XKBMODEL="pc105"
XKBLAYOUT="gb"
XKBVARIANT=""
XKBOPTIONS=""
BACKSPACE="guess"
EOF

# Name, admin account (password set by the installer, locked until then) and network.
echo grevos > "$root/etc/hostname"
printf '127.0.0.1\tlocalhost\n127.0.1.1\tgrevos\n::1\tlocalhost ip6-localhost ip6-loopback\n' > "$root/etc/hosts"
in_root adduser --disabled-password --gecos "GrevOS admin" grev >/dev/null
in_root adduser grev sudo >/dev/null
in_root passwd -l grev >/dev/null
in_root systemctl enable NetworkManager >/dev/null 2>&1 || true
# Remote login (SSH) starts when someone connects, rather than waiting all day.
in_root systemctl enable ssh.socket >/dev/null 2>&1 || in_root systemctl enable ssh >/dev/null 2>&1 || true

# The installer parts (removed again by the installer when it copies the system to the disk).
cp -a "$overlay"/. "$root"/
chmod 0755 "$root"/usr/lib/grevos/installer/*
in_root systemctl enable grevos-autoinstall.service

# Boot: live-boot in the initramfs for the USB stick, the GrevOS boot screen, quiet start.
in_root update-initramfs -u -k all
in_root apt-get clean
rm -rf "$root"/var/lib/apt/lists/* "$root"/tmp/* "$root"/var/log/*.log
: > "$root/etc/machine-id"
# DNS: NetworkManager writes /etc/resolv.conf when it connects. Don't leave the build machine's file or a link
# to systemd-resolved (not installed) behind, or nothing can be looked up.
rm -f "$root/etc/resolv.conf"
CUSTOMIZE
chmod +x "$work/customize.sh"

echo "==> Building the GrevOS system ($suite)"
mmdebstrap --variant=important --components="main contrib non-free non-free-firmware" \
    --include="systemd-sysv,systemd-timesyncd,udev,dbus,polkitd,locales,tzdata,keyboard-configuration,console-setup,ca-certificates,curl,gpg,jq,sudo,openssh-server,network-manager,wpasupplicant,initramfs-tools,live-boot,live-boot-initramfs-tools,linux-image-amd64,firmware-linux-free,firmware-misc-nonfree,firmware-intel-graphics,firmware-intel-misc,wireless-regdb,firmware-iwlwifi,firmware-intel-sound,firmware-sof-signed,firmware-realtek,intel-microcode,amd64-microcode,grub-efi-amd64,efibootmgr,gdisk,parted,dosfstools,e2fsprogs,squashfs-tools,zstd,plymouth,plymouth-label" \
    --customize-hook="$work/customize.sh \"\$1\" $work $here/rootfs" \
    "$suite" "$rootfs" \
    "deb $mirror $suite main contrib non-free non-free-firmware" \
    "deb $mirror $suite-updates main contrib non-free non-free-firmware" \
    "deb http://security.debian.org/debian-security $suite-security main contrib non-free non-free-firmware"

echo "==> Kernels"
surface_kernel="$(find "$rootfs/boot" -maxdepth 1 -name 'vmlinuz-*surface*' | sort -V | tail -n1)"
debian_kernel="$(find "$rootfs/boot" -maxdepth 1 -name 'vmlinuz-*-amd64' ! -name '*surface*' | sort -V | tail -n1)"
[ -n "$surface_kernel" ] && [ -n "$debian_kernel" ] || { echo "Kernels missing: '$surface_kernel' '$debian_kernel'"; exit 1; }
cp "$surface_kernel" "$iso/live/vmlinuz"
cp "$rootfs/boot/initrd.img-${surface_kernel##*/vmlinuz-}" "$iso/live/initrd.img"
cp "$debian_kernel" "$iso/live/vmlinuz-debian"
cp "$rootfs/boot/initrd.img-${debian_kernel##*/vmlinuz-}" "$iso/live/initrd-debian.img"
echo "Surface kernel: ${surface_kernel##*/}, Debian kernel: ${debian_kernel##*/}"
# What takes the room in the start-up file (a big initramfs is slow to load from a USB stick).
ls -l "$iso"/live/vmlinuz* "$iso"/live/initrd*
chroot "$rootfs" lsinitramfs -l "/boot/initrd.img-${surface_kernel##*/vmlinuz-}" 2>/dev/null \
    | awk '{ split($NF, p, "/"); d = p[1] "/" p[2] "/" p[3] "/" p[4]; size[d] += $5 } END { for (d in size) printf "%8.1f MB  %s\n", size[d] / 1048576, d }' \
    | sort -rn | head -n 15 || true

echo "==> Compressing the system"
# Leave out what's in /proc, /sys, /dev, /run and /tmp, but keep the folders: the system mounts onto them.
mksquashfs "$rootfs" "$iso/live/filesystem.squashfs" -comp zstd -Xcompression-level 19 -b 1M -noappend -quiet \
    -wildcards -e 'proc/*' 'sys/*' 'dev/*' 'run/*' 'tmp/*'
du -h "$iso/live/filesystem.squashfs"

echo "==> Boot menu"
echo "Grevbian $version installer" > "$iso/.disk/grevos-installer"
echo "Grevbian $version installer" > "$iso/.disk/info"
# Large menu text: the Surface screen is 2736x1824, where GRUB's normal font is tiny.
grub-mkfont -s 48 -o "$iso/boot/grub/fonts/grevos.pf2" /usr/share/fonts/truetype/dejavu/DejaVuSans.ttf
cp "$here/grub.cfg" "$iso/boot/grub/grub.cfg"
# The EFI loader finds the USB stick by a file, not by label or ID, so it still works after Rufus copies the
# files onto a FAT32 stick ("ISO mode") as well as when the image is written as is ("DD mode").
cat > "$work/embedded.cfg" <<'EOF'
search --no-floppy --set=root --file /.disk/grevos-installer
set prefix=($root)/boot/grub
configfile ($root)/boot/grub/grub.cfg
EOF
grub-mkstandalone -O x86_64-efi -o "$iso/EFI/BOOT/BOOTX64.EFI" \
    --modules="part_gpt part_msdos fat iso9660 search search_fs_file configfile normal linux all_video gfxterm font echo test reboot" \
    "boot/grub/grub.cfg=$work/embedded.cfg"
# The FAT boot image for the El Torito / GPT boot entry: the loader plus room to spare.
efi_mb=$(( $(stat -c %s "$iso/EFI/BOOT/BOOTX64.EFI") / 1048576 + 4 ))
dd if=/dev/zero of="$work/efiboot.img" bs=1M count="$efi_mb" status=none
mkfs.vfat -n GREVOS-EFI "$work/efiboot.img" >/dev/null
mmd -i "$work/efiboot.img" ::/EFI ::/EFI/BOOT
mcopy -i "$work/efiboot.img" "$iso/EFI/BOOT/BOOTX64.EFI" ::/EFI/BOOT/

echo "==> Writing $out"
mkdir -p "$(dirname "$out")"
rm -f "$out"
xorriso -as mkisofs -o "$out" -iso-level 3 -full-iso9660-filenames -joliet -joliet-long -rational-rock \
    -volid "$volume" \
    -append_partition 2 0xef "$work/efiboot.img" -appended_part_as_gpt \
    -e --interval:appended_partition_2:all:: -no-emul-boot \
    "$iso"
xorriso -indev "$out" -pvd_info 2>/dev/null | grep '^Volume Id' | grep -F ": $volume" \
    || { echo "The image's volume label is not $volume"; exit 1; }
echo "Built $out ($(du -h "$out" | cut -f1))"
