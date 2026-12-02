# GrevOS

GrevOS is the operating system for Grev Home screens. It is a minimal Linux built so that the device
feels like an appliance: power on shows the GrevOS boot screen, then the Grev Home app, and nothing else.

## Target device: Surface Pro 7

| Part | Plan |
|---|---|
| CPU / graphics | Intel 10th gen (Ice Lake), Intel graphics; supported by the mainline drivers |
| Touch and pen | linux-surface kernel + `iptsd` daemon |
| Wi-Fi | Intel AX201, supported by the standard Intel driver |
| Brightness, battery | Supported through linux-surface |
| Speakers | Needed for timers and YouTube Kitchen; checked in Stage 1 |
| Cameras | Not needed; not expected to work well on Linux |
| Battery care | UEFI Battery Limit mode on, battery kept in |

Hardware support is confirmed against the linux-surface project's current feature matrix during Stage 1
and recorded in [DEVICE_SETUP.md](DEVICE_SETUP.md).

## Why this OS

- **Not Windows:** too heavy for an appliance, and forced updates and pop-ups interrupt a wall screen.
- **Not Android:** PC builds of Android (Android-x86, Bliss OS) do not include the Surface touch driver, so
  touch would be broken or unreliable.
- **Minimal Debian + linux-surface:** stable base, the best Surface hardware support, and full control over
  what runs and what is shown.

The full comparison of base systems, every project GrevOS uses and the ideas behind it are in
[GREVOS_FOUNDATIONS.md](GREVOS_FOUNDATIONS.md).

## What is on the system

| Piece | Job |
|---|---|
| Debian (stable), minimal | Base system, no desktop environment |
| linux-surface kernel, `iptsd` | Surface Pro 7 hardware support, touch and pen |
| Plymouth with the Grev Home theme | Custom boot screen from power-on |
| `cage` | Single-app Wayland compositor: one full-screen window, no desktop |
| Chromium (kiosk mode) | Shows the Grev Home app |
| NetworkManager | Wi-Fi, controlled by the agent |
| PipeWire | Audio for timers and video |
| GrevOS Agent | The local service everything else talks to |
| systemd units | Start-up order, restarts, watchdog, schedules |

## Boot sequence

1. UEFI -> bootloader (hidden, no menu unless a key is held).
2. Kernel with `quiet splash`; Plymouth shows the Grev Home boot screen.
3. systemd starts NetworkManager, `iptsd`, PipeWire and the GrevOS Agent.
4. The `grevhome` user is logged in automatically on tty1 and starts `cage` with Chromium.
5. Chromium opens the Grev Home app from the agent; the app shows the lock screen (or first-run setup on a new
   device). Plymouth hands over without any text or desktop showing.

## Keeping it running

- Chromium and `cage` restart automatically if they exit or hang (systemd + watchdog).
- The agent restarts on failure and reports crashes to the Grev Home app's diagnostics page.
- Screen schedule: dim, then backlight off at night; on again in the morning or on touch.
- Logs are kept small and rotated so the disk never fills.

## Building it

Two steps, in order:

1. **Setup scripts (Stage 2):** `os/install.sh` turns a fresh Debian minimal install into GrevOS:
   adds the linux-surface repo and kernel, installs the packages above, creates the `grevhome` user, installs
   the Plymouth theme and systemd units, and installs the agent and the Grev Home app.
2. **Image build (Stage 10):** GitHub Actions builds a complete disk image with the same configuration
   (using a reproducible image builder such as `mkosi` or `debos`), published as a release. Flashing it to a
   USB stick installs GrevOS on a new screen.

## Updates

- OS packages: Debian security updates applied automatically at night.
- linux-surface kernel: updated on a slower, tested channel so a bad kernel never reaches the wall.
- Agent, Grev Home app and apps: from this repo's GitHub releases, signed, installed by the agent.
- Stage 10 adds rollback: if the device fails to reach the Grev Home app after an update, it boots the previous
  version.

## Custom branding

- Boot screen: Plymouth theme in `os/plymouth/grevhome/`.
- No Linux text on screen during normal boot or shutdown.
- Lock screen, front page and themes belong to the Grev Home app (see [GREV_HOME_APP.md](GREV_HOME_APP.md)).
