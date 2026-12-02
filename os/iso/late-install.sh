#!/usr/bin/env bash
# Runs inside the newly installed Debian system at the end of the GrevOS installer.
# Installs the GrevOS packages that came on the USB, then tidies up.
set -euo pipefail

here=/opt/grevos-install
log=/var/log/grevos-install.log
model=""
if [ -f "$here/model" ]; then model="$(cat "$here/model")"; fi

# If this fails, show the end of the log on the screen too: the installer itself only says "exit code N".
# shellcheck disable=SC2329 # called by the ERR trap
show_log() { { echo; echo "GrevOS installer failed. End of $log:"; tail -n 60 "$log"; } > /dev/console 2>/dev/null || true; }
trap show_log ERR

echo "GrevOS installer: model '${model:-unknown}'" | tee -a "$log"

# The USB stick isn't reachable from inside the new system, so make sure no package source points at it
# (the installer is set to turn these off already; this is a safety net so apt-get update can't fail on it).
for sources in /etc/apt/sources.list /etc/apt/sources.list.d/*.list; do
    if [ -f "$sources" ]; then sed -i 's|^\(deb\(-src\)\{0,1\} .*cdrom:\)|# \1|' "$sources"; fi
done
for sources in /etc/apt/sources.list.d/*.sources; do
    if [ -f "$sources" ] && grep -q 'cdrom:' "$sources"; then mv "$sources" "$sources.disabled"; fi
done
{ echo "Package sources:"; grep -hv '^\s*#' /etc/apt/sources.list /etc/apt/sources.list.d/* 2>/dev/null | grep -v '^\s*$' || true; } | tee -a "$log"

GREVOS_MODEL="$model" bash "$here/install.sh" --from "$here/debs" 2>&1 | tee -a "$log"

cp "$here/VERSION" /etc/grevos-installer-version
rm -rf "$here"
echo "GrevOS installer: done" | tee -a "$log"
