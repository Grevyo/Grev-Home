#!/usr/bin/env bash
# Builds the GrevOS Debian packages.
#
#   os/build-packages.sh <agent-publish-dir> <grev-home-web-dir> <output-dir>
#
# The version comes from GREVOS_VERSION, or os/VERSION. Output: one .deb per package, a
# grevos-packages.tar.gz with all of them, and a flat apt repository index (Packages, Release).
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
agent_dir="$(cd "$1" && pwd)"
web_dir="$(cd "$2" && pwd)"
out_dir="$3"
version="${GREVOS_VERSION:-$(tr -d '[:space:]' < "$here/VERSION")}"

mkdir -p "$out_dir"
out_dir="$(cd "$out_dir" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

echo "Building GrevOS packages $version"

build() { # package-name
    local name="$1" root="$work/$1"
    rm -rf "$root"
    cp -a "$here/packages/$name" "$root"

    case "$name" in
        grevos-agent)
            mkdir -p "$root/usr/lib/grevos/agent"
            cp -a "$agent_dir/." "$root/usr/lib/grevos/agent/"
            chmod 0755 "$root/usr/lib/grevos/agent/grevos-agent"
            # The GrevStore catalogue: the only apps the agent, grevos-store and the kiosk's launcher accept.
            mkdir -p "$root/usr/share/grevos/store"
            jq -e '.apps | length > 0' "$here/../store/catalogue.json" >/dev/null
            cp "$here/../store/catalogue.json" "$root/usr/share/grevos/store/catalogue.json"
            # The apps registered with Google and Microsoft for calendar sign-in (docs/CALENDARS.md). Empty: not offered.
            jq -n --arg google "${GOOGLE_CLIENT_ID:-}" --arg secret "${GOOGLE_CLIENT_SECRET:-}" --arg outlook "${OUTLOOK_CLIENT_ID:-}" \
                '{googleClientId: $google, googleClientSecret: $secret, outlookClientId: $outlook}' > "$root/usr/share/grevos/oauth.json"
            ;;
        grev-home)
            mkdir -p "$root/usr/share/grev-home"
            cp -a "$web_dir/." "$root/usr/share/grev-home/"
            ;;
    esac

    # Fill in the version everywhere it appears (control files and /etc/grevos-release).
    grep -rl '@VERSION@' "$root" | while read -r file; do sed -i "s/@VERSION@/$version/g" "$file"; done

    # Permissions: directories 755, files 644, maintainer scripts and programs 755.
    find "$root" -type d -exec chmod 0755 {} +
    find "$root" -type f -exec chmod 0644 {} +
    for script in postinst prerm postrm preinst; do
        [ -f "$root/DEBIAN/$script" ] && chmod 0755 "$root/DEBIAN/$script"
    done
    [ -f "$root/usr/lib/grevos/kiosk/start-kiosk" ] && chmod 0755 "$root/usr/lib/grevos/kiosk/start-kiosk" "$root/usr/lib/grevos/kiosk/kiosk-session" "$root/usr/lib/grevos/kiosk/internal-display-only" "$root/usr/lib/grevos/kiosk/app-launcher" "$root/usr/lib/grevos/kiosk/app-frame" "$root/usr/lib/grevos/kiosk/app-bars" "$root/usr/lib/grevos/kiosk/sound-level" "$root/usr/lib/grevos/kiosk/dot-speaker" "$root/usr/lib/grevos/kiosk/screen-mode" "$root/usr/lib/grevos/kiosk/remote-control" "$root/usr/lib/grevos/kiosk/camera-on"
    [ -f "$root/usr/lib/grevos/agent/grevos-agent" ] && chmod 0755 "$root/usr/lib/grevos/agent/grevos-agent"
    [ -f "$root/usr/lib/grevos/update/grevos-update" ] && chmod 0755 "$root/usr/lib/grevos/update/grevos-update" "$root/usr/lib/grevos/store/grevos-store"
    [ -f "$root/usr/lib/grevos/usb/grevos-usb-mount" ] && chmod 0755 "$root/usr/lib/grevos/usb/grevos-usb-mount"

    local size
    size=$(du -sk --exclude=DEBIAN "$root" | cut -f1)
    echo "Installed-Size: $size" >> "$root/DEBIAN/control"

    local arch
    arch=$(sed -n 's/^Architecture: //p' "$root/DEBIAN/control")
    dpkg-deb --root-owner-group -Zxz --build "$root" "$out_dir/${name}_${version}_${arch}.deb" >/dev/null
    echo "  ${name}_${version}_${arch}.deb"
}

for package in grevos-agent grev-home grevos-kiosk grevos-branding grevos-hardware-surface grevos; do
    build "$package"
done

(
    cd "$out_dir"
    tar -czf grevos-packages.tar.gz ./*.deb
    sha256sum grevos-packages.tar.gz > grevos-packages.tar.gz.sha256
    dpkg-scanpackages --multiversion . /dev/null > Packages 2>/dev/null
    gzip -9 -k -f Packages
    if command -v apt-ftparchive >/dev/null 2>&1; then
        apt-ftparchive -o APT::FTPArchive::Release::Origin=GrevOS -o APT::FTPArchive::Release::Label=GrevOS release . > Release
    fi
)
echo "Done: $out_dir"
