#!/usr/bin/env bash
# Builds the GrevOS installer image: the official Debian 13 netinst ISO with the GrevOS
# packages, the GrevOS answers (preseed) and a GrevOS boot menu added.
#
#   os/iso/build-iso.sh <packages-dir> <output.iso> [debian-netinst.iso]
#
# Without a Debian ISO it downloads the current Debian 13 netinst and checks its SHA256.
# Needs: xorriso, curl.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
debs="$(cd "$1" && pwd)"
out="$2"
debian_iso="${3:-}"
version="${GREVOS_VERSION:-$(tr -d '[:space:]' < "$here/../VERSION")}"
# The label Rufus and Windows show for the USB stick, e.g. "GrevOS v0.2.1" (ISO 9660 allows 32 characters).
volume="GrevOS v$version"
mirror="https://cdimage.debian.org/debian-cd/current/amd64/iso-cd"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

if [ -z "$debian_iso" ]; then
    echo "Finding the current Debian 13 netinst image"
    curl -fsSL "$mirror/SHA256SUMS" -o "$work/SHA256SUMS"
    name="$(grep -oE 'debian-1[3-9][0-9.]*-amd64-netinst\.iso$' "$work/SHA256SUMS" | head -n1)"
    [ -n "$name" ] || { echo "No netinst image listed at $mirror"; exit 1; }
    debian_iso="${DEBIAN_ISO_CACHE:-$work}/$name"
    if [ ! -f "$debian_iso" ]; then
        echo "Downloading $name"
        mkdir -p "$(dirname "$debian_iso")"
        curl -fL --retry 3 -o "$debian_iso" "$mirror/$name"
    fi
    (cd "$(dirname "$debian_iso")" && grep " $name\$" "$work/SHA256SUMS" | sha256sum -c -)
fi

echo "Checking the Debian image has the expected installer files"
for file in /install.amd/vmlinuz /install.amd/initrd.gz /install.amd/gtk/initrd.gz /boot/grub/grub.cfg; do
    xorriso -indev "$debian_iso" -find "$file" 2>/dev/null | grep -q "'$file'" \
        || { echo "Missing $file in $debian_iso"; exit 1; }
done

echo "Adding GrevOS $version"
xorriso -osirrox on -indev "$debian_iso" -extract /boot/grub/grub.cfg "$work/debian.cfg" >/dev/null 2>&1
chmod u+w "$work/debian.cfg"

stage="$work/grevos"
mkdir -p "$stage/debs"
cp "$debs"/*.deb "$stage/debs/"
cp "$here/preseed.cfg" "$here/late-install.sh" "$here/../install.sh" "$stage/"
echo "$version" > "$stage/VERSION"
ls "$stage/debs"

mkdir -p "$(dirname "$out")"
rm -f "$out"
xorriso -indev "$debian_iso" -outdev "$out" \
    -map "$stage" /grevos \
    -map "$here/grub.cfg" /boot/grub/grub.cfg \
    -map "$work/debian.cfg" /boot/grub/debian.cfg \
    -volid "$volume" \
    -boot_image any replay
xorriso -indev "$out" -pvd_info 2>/dev/null | grep '^Volume Id' | grep -F ": $volume" \
    || { echo "The image's volume label is not $volume"; exit 1; }

echo "Built $out ($(du -h "$out" | cut -f1))"
