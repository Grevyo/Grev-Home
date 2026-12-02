#!/usr/bin/env bash
# GrevOS hardware check for the Surface Pro 7 (Stage 1).
# Prints PASS / WARN / FAIL for each part GrevOS needs. Run with sudo for the most complete results.
# Exit code is 1 if anything FAILed, otherwise 0.

set -u

pass=0; warn=0; fail=0
result() { # status, name, detail
    case "$1" in
        PASS) pass=$((pass + 1)); colour='\033[32m' ;;
        WARN) warn=$((warn + 1)); colour='\033[33m' ;;
        FAIL) fail=$((fail + 1)); colour='\033[31m' ;;
    esac
    printf '%b%-4s\033[0m  %-12s %s\n' "$colour" "$1" "$2" "$3"
}

echo "GrevOS hardware check - $(date '+%Y-%m-%d %H:%M')"
model=$(cat /sys/class/dmi/id/product_name 2>/dev/null || echo unknown)
echo "Device: $model"
echo

# Device model
case "$model" in
    *"Surface Pro 7"*) result PASS model "$model" ;;
    *) result WARN model "Expected Surface Pro 7, found: $model" ;;
esac

# Kernel
kernel=$(uname -r)
case "$kernel" in
    *surface*) result PASS kernel "$kernel" ;;
    *) result FAIL kernel "$kernel is not the linux-surface kernel (expected a name ending in -surface)" ;;
esac

# Touch daemon (iptsd runs one instance per touch device, e.g. iptsd@<device>.service)
if systemctl list-units --type=service --state=running --no-legend 'iptsd*' 2>/dev/null | grep -q iptsd; then
    result PASS iptsd "running"
elif compgen -G '/usr/bin/iptsd*' >/dev/null; then
    result FAIL iptsd "installed but not running (check: systemctl list-units 'iptsd*')"
else
    result FAIL iptsd "not installed (sudo apt install iptsd)"
fi

# Touchscreen input device
if grep -qiE 'touch|ipts' /proc/bus/input/devices 2>/dev/null; then
    result PASS touch "$(grep -iE '^N: Name=.*(touch|ipts)' /proc/bus/input/devices | head -1 | sed 's/^N: Name=//')"
else
    result FAIL touch "no touchscreen input device found"
fi

# Wi-Fi
wifi_if=""
for dev in /sys/class/net/wl*; do [ -e "$dev" ] && wifi_if=$(basename "$dev") && break; done
if [ -n "$wifi_if" ]; then
    state=$(cat "/sys/class/net/$wifi_if/operstate" 2>/dev/null)
    if [ "$state" = "up" ]; then
        result PASS wifi "$wifi_if connected"
    else
        result WARN wifi "$wifi_if found but not connected ($state)"
    fi
else
    result FAIL wifi "no wireless interface found"
fi

# Internet
if getent hosts github.com >/dev/null 2>&1; then
    result PASS internet "github.com reachable by name"
else
    result WARN internet "cannot resolve github.com"
fi

# Brightness
backlight=""
for dev in /sys/class/backlight/*; do [ -e "$dev" ] && backlight=$(basename "$dev") && break; done
if [ -n "$backlight" ]; then
    cur=$(cat "/sys/class/backlight/$backlight/brightness"); max=$(cat "/sys/class/backlight/$backlight/max_brightness")
    result PASS brightness "$backlight ($cur of $max)"
else
    result FAIL brightness "no backlight control found"
fi

# Battery, and whether Battery Limit looks active (charge held near 50% while on mains)
bat=""
for dev in /sys/class/power_supply/BAT*; do [ -e "$dev" ] && bat=$dev && break; done
if [ -n "$bat" ]; then
    cap=$(cat "$bat/capacity" 2>/dev/null || echo "?")
    status=$(cat "$bat/status" 2>/dev/null || echo "?")
    result PASS battery "${cap}% ($status)"
    if [ "$cap" != "?" ] && [ "$cap" -gt 60 ]; then
        result WARN batt-limit "charge is ${cap}%; with Battery Limit on it should stay near 50% (check UEFI)"
    elif [ "$cap" != "?" ]; then
        result PASS batt-limit "charge ${cap}% is consistent with Battery Limit"
    fi
else
    result FAIL battery "no battery reported"
fi

# Sound
if [ -d /proc/asound ] && grep -q . /proc/asound/cards 2>/dev/null && ! grep -q 'no soundcards' /proc/asound/cards; then
    result PASS sound "$(head -1 /proc/asound/cards | sed 's/^ *//')"
else
    result FAIL sound "no sound card found"
fi

# Disk space
free_gb=$(df -BG --output=avail / | tail -1 | tr -dc '0-9')
if [ "${free_gb:-0}" -ge 10 ]; then
    result PASS disk "${free_gb} GB free"
else
    result WARN disk "only ${free_gb} GB free"
fi

# Secure Boot state (informational)
if command -v mokutil >/dev/null 2>&1; then
    result PASS secureboot "$(mokutil --sb-state 2>/dev/null | head -1)"
fi

echo
echo "Summary: $pass passed, $warn warnings, $fail failed"
[ "$fail" -eq 0 ]
