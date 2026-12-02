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
check "kiosk start script is executable" test -x /usr/lib/grevos/kiosk/start-kiosk
check "built-in screen watcher is executable" test -x /usr/lib/grevos/kiosk/internal-display-only
check "plymouth script plugin is available" sh -c 'ls /usr/lib/*/plymouth/script.so >/dev/null 2>&1'
check "GrevOS boot screen is the default theme" sh -c 'plymouth-set-default-theme | grep -qx grevos'
check "grevos-release names Grevbian" grep -q '^NAME="Grevbian"' /etc/grevos-release
check "Grev Home app files installed" test -f /usr/share/grev-home/index.html

step "Starting the GrevOS Agent as its service user"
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

echo
echo "All GrevOS smoke tests passed."
