#!/usr/bin/env bash
# Runs inside the newly installed Debian system at the end of the GrevOS installer.
# Installs the GrevOS packages that came on the USB, then tidies up.
set -euo pipefail

here=/opt/grevos-install
log=/var/log/grevos-install.log
model=""
[ -f "$here/model" ] && model="$(cat "$here/model")"

echo "GrevOS installer: model '${model:-unknown}'" | tee -a "$log"
GREVOS_MODEL="$model" bash "$here/install.sh" --from "$here/debs" 2>&1 | tee -a "$log"

cp "$here/VERSION" /etc/grevos-installer-version
rm -rf "$here"
echo "GrevOS installer: done" | tee -a "$log"
