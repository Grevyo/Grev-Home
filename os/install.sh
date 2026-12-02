#!/usr/bin/env bash
# Turns a fresh Debian 13 minimal install into GrevOS.
#
#   sudo ./os/install.sh                 # download the latest GrevOS release from GitHub
#   sudo ./os/install.sh --from DIR      # install .deb files from a folder instead
#   sudo ./os/install.sh --version 0.1.0 # a specific release
#
# On a Microsoft Surface it also adds the linux-surface repository and installs touch support.
set -euo pipefail

repo="Grevyo/Grev-Home"
from=""
version=""
while [ $# -gt 0 ]; do
    case "$1" in
        --from) from="$2"; shift 2 ;;
        --version) version="$2"; shift 2 ;;
        -h|--help) sed -n '2,9p' "$0"; exit 0 ;;
        *) echo "Unknown option: $1" >&2; exit 2 ;;
    esac
done

say() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31mGrevOS install stopped: %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || fail "run it with sudo."
# shellcheck disable=SC1091
. /etc/os-release
[ "${ID:-}" = "debian" ] || fail "GrevOS is built on Debian; this system is ${PRETTY_NAME:-unknown}."
case "${VERSION_ID:-}" in
    13|14) ;;
    *) fail "GrevOS needs Debian 13 or newer (this is ${PRETTY_NAME:-unknown})." ;;
esac

export DEBIAN_FRONTEND=noninteractive
say "Updating package lists"
apt-get update
apt-get install -y ca-certificates curl gpg

model="${GREVOS_MODEL:-$(cat /sys/class/dmi/id/product_name 2>/dev/null || true)}"
surface=no
case "$model" in *Surface*) surface=yes ;; esac

if [ "$surface" = "yes" ] && [ ! -f /etc/apt/sources.list.d/linux-surface.list ]; then
    say "Adding the linux-surface repository for $model"
    curl -fsSL https://raw.githubusercontent.com/linux-surface/linux-surface/master/pkg/keys/surface.asc \
        | gpg --dearmor --yes -o /etc/apt/trusted.gpg.d/linux-surface.gpg
    echo "deb [arch=amd64] https://pkg.surfacelinux.com/debian release main" > /etc/apt/sources.list.d/linux-surface.list
    apt-get update
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
if [ -n "$from" ]; then
    say "Using GrevOS packages from $from"
    cp "$from"/*.deb "$work/"
else
    if [ -n "$version" ]; then
        url="https://github.com/$repo/releases/download/v$version/grevos-packages.tar.gz"
    else
        url="https://github.com/$repo/releases/latest/download/grevos-packages.tar.gz"
    fi
    say "Downloading GrevOS packages"
    curl -fL --retry 3 -o "$work/grevos-packages.tar.gz" "$url"
    tar -xzf "$work/grevos-packages.tar.gz" -C "$work"
fi

packages=("$work"/grevos-agent_*.deb "$work"/grev-home_*.deb "$work"/grevos-kiosk_*.deb "$work"/grevos-branding_*.deb "$work"/grevos_*.deb)
if [ "$surface" = "yes" ]; then
    packages+=("$work"/grevos-hardware-surface_*.deb)
fi
for package in "${packages[@]}"; do
    [ -f "$package" ] || fail "missing package $(basename "$package")."
done

say "Installing GrevOS"
apt-get install -y --no-install-recommends "${packages[@]}"

say "GrevOS is installed"
echo "Restart now to boot into Grev Home:  sudo reboot"
if [ "$surface" = "yes" ] && command -v mokutil >/dev/null 2>&1 && mokutil --sb-state 2>/dev/null | grep -q enabled; then
    echo "Secure Boot is on: if a blue 'MOK management' screen appears after restarting, choose"
    echo "Enroll MOK -> Continue -> Yes, enter the password 'surface', then Reboot."
fi
