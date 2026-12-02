# Grev Home architecture

Grev Home has four layers. Each one has a single job and talks only to the layer next to it.

```text
+------------------------------------------------------------------+
|  Apps (Calendar, Chores, Lists, Meals, Photos, YouTube Kitchen,  |
|        Timers, Smart Home, ...)  - signed bundles from Grev Store |
+------------------------------------------------------------------+
|  Grev Home app (web app: JavaScript modules, type-checked in CI)                               |
|  boot hand-off, lock screen, front page + tiles, store, settings  |
+------------------------------------------------------------------+
|  GrevOS Agent (C# / .NET system service)                       |
|  local API, profiles, data, app installs, updates, grev.dad sync, |
|  Wi-Fi, brightness, volume, power, screen schedule                |
+------------------------------------------------------------------+
|  GrevOS (Debian + linux-surface kernel)                       |
|  Plymouth boot screen, cage kiosk, Chromium, systemd, iptsd       |
+------------------------------------------------------------------+
                              |
                              v  (when online)
          grev.dad (api/home/*), calendar providers, Home Assistant
```

## GrevOS

The operating system. A minimal Debian install with the linux-surface kernel for Surface Pro 7 hardware
support, no desktop environment, and an auto-login `grevhome` user whose only session is `cage` running
Chromium in kiosk mode, pointed at the Grev Home app served by the agent. Details in [GREVOS.md](GREVOS.md).

## GrevOS Agent

A C# / .NET service running under systemd. C# matches Grevstation, so the grev.dad client, the store package
contracts and the profile model can follow the same patterns (and later be shared as a library).

The agent owns:

- **Local API** on `127.0.0.1` only (HTTP + WebSocket for live updates). The Grev Home app and apps never touch the
  system directly.
- **Profiles and household**: GrevIDs, member settings, PINs (hashed), links to grev.dad.
- **Data**: a local SQLite database plus per-app data folders under `/var/lib/grevhome`.
- **Apps**: installs, updates, removal and signature checks for Grev Store bundles.
- **System**: Wi-Fi (NetworkManager), brightness, volume, power, screen on/off schedule.
- **Sync**: grev.dad, calendar providers and other online sources, with offline queues.
- **Updates**: its own updates, Grev Home app updates and OS package updates.

The agent runs with only the privileges it needs; the few root-level actions (Wi-Fi, brightness, updates)
go through narrowly scoped polkit rules or a tiny helper, never a general "run as root".

## Grev Home app

A web app (JavaScript modules, type-checked in CI) served by the agent and shown full-screen by Chromium. It owns everything the family
sees outside of an app: the lock screen, the front page and its tiles, the app switcher, notifications,
timers overlay, the store page and settings. Details in [GREV_HOME_APP.md](GREV_HOME_APP.md).

## Apps

Each feature is an app: a signed bundle with a manifest, web UI, optional tiles and declared permissions.
Apps run inside the Grev Home app in sandboxed frames and reach data only through the agent's API, limited to the
permissions in their manifest. Built-in apps use the same format as store apps.

## Data and offline rules

- The device works fully offline. Online services add sync, they are never required to use the screen.
- Local data is the source of truth for the device; grev.dad holds the linked copy for phones and other
  devices.
- Every sync is resumable; changes made offline are queued and replayed.
- Unlinking grev.dad, a calendar or Home Assistant never deletes local data without asking.

## Repository layout

```text
os/        GrevOS setup scripts, Plymouth theme, systemd units, image build config
agent/     GrevOS Agent (C# / .NET) and its tests
grev-home/ Grev Home app (JavaScript modules) and its tests
apps/      Built-in apps, each in its own folder with a manifest
store/     Store catalogue tooling, bundle signing
docs/      Plans and design documents
.github/   CI: build and test everything, build bundles and the OS image, publish releases
```

## Security basics

- Agent API listens on localhost only and requires a per-boot token that only the Grev Home app receives.
- App bundles are signed; unsigned or tampered bundles are refused.
- Device credentials for grev.dad and OAuth tokens for calendars are stored encrypted on the device.
- The lock screen is a Grev Home app feature, not an OS login. It protects members' private data from other
  members, not the device from someone with physical access; disk encryption is a later option.
