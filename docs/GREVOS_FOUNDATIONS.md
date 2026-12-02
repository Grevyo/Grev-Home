# What GrevOS is built on

GrevOS is not written from scratch. Like most appliance operating systems, it is a carefully chosen base
Linux plus a small set of proven open-source projects, configured so the device only ever shows GrevOS and
the Grev Home app. This page records the base system decision, the projects GrevOS uses, and the ideas it
borrows from.

## Base system: Debian stable (decided)

| Option | Surface Pro 7 support | For a wall appliance | Verdict |
|---|---|---|---|
| **Debian stable** (13 "trixie") | Official linux-surface packages | Very stable, slow-changing, small minimal install, long security support, easy to build images from | **Chosen** |
| Ubuntu LTS | Official linux-surface packages | Stable, but heavier by default (snaps, extra services) to strip back | Good fallback |
| Fedora | Official linux-surface packages | New release every ~6 months, so more upgrade churn on a device that should just run | Not for v1 |
| Arch | Official linux-surface packages | Rolling updates; a bad update can break the wall screen | No |
| NixOS | Community Surface support | Fully reproducible and rollback-friendly, but a big learning curve and not the linux-surface project's main target | Maybe later |
| Buildroot / Yocto (embedded build systems) | Would mean maintaining Surface kernel patches ourselves | The most "custom OS", but far more work for little gain on a PC-class device | No |
| Android (Android-x86, Bliss OS) | No Surface touch driver | Touch broken or unreliable | No |
| ChromeOS Flex | Not designed for custom apps or branding | Cannot be customised into GrevOS | No |

**Why Debian:** the linux-surface project publishes Debian packages for its kernel and touch daemon, Debian
stable changes slowly (exactly what a device on the wall needs), a minimal install has nothing we don't
want, and image builders like `mkosi` and `debos` produce Debian images in GitHub Actions for Stage 10.

**Decision status:** decided on 2026-12-02: GrevOS is built on Debian stable. Everything above the base
(the GrevOS Agent, the Grev Home app, apps) does not depend on this choice, so if it ever needs revisiting,
switching to Ubuntu or an image-based system only changes the `os/` folder.

## Projects GrevOS builds on

| Project | What it does in GrevOS | Link |
|---|---|---|
| Debian | Base system and package updates | https://www.debian.org |
| linux-surface | Linux kernel with Surface hardware support (touch, pen, battery, buttons) | https://github.com/linux-surface/linux-surface |
| iptsd | Turns the Surface touchscreen and pen data into touch input | https://github.com/linux-surface/iptsd |
| systemd | Starts everything in order, restarts anything that crashes, schedules tasks | https://systemd.io |
| Plymouth | The GrevOS boot screen from power-on | https://gitlab.freedesktop.org/plymouth/plymouth |
| cage | Wayland "kiosk" compositor: shows exactly one full-screen app, no desktop | https://github.com/cage-kiosk/cage |
| Chromium | Displays the Grev Home app full-screen | https://www.chromium.org |
| NetworkManager | Wi-Fi, driven by the GrevOS Agent | https://networkmanager.dev |
| PipeWire | Sound for timers, alarms and video | https://pipewire.org |
| .NET | Runtime for the GrevOS Agent (same language as Grevstation) | https://dotnet.microsoft.com |
| SQLite | Local database for profiles, lists, settings and caches | https://sqlite.org |
| mkosi or debos | Builds the complete GrevOS install image in CI (Stage 10) | https://github.com/systemd/mkosi, https://github.com/go-debos/debos |

Alternatives kept in reserve: **Ubuntu Frame** (Canonical's kiosk display server) instead of cage, and
**WPE WebKit / cog** (a browser engine made for embedded screens) instead of Chromium if Chromium proves too
heavy.

## Ideas GrevOS borrows

- **Skylight-style family calendars** (the starting point, via NetworkChuck's DIY build): one shared,
  always-on screen for the family's plans.
- **ChromeOS:** the OS is invisible; you only ever see the app, updates happen quietly in the background.
- **Home Assistant OS and FullPageOS:** a single-purpose Linux that boots straight into one full-screen app.
- **Games consoles and Grevstation:** a branded boot screen, a profile-aware lock screen, tiles on a front
  page, and a trusted store instead of installing random software.
- **Phones and tablets:** apps are sandboxed, ask for permissions, and update themselves.

## What makes it GrevOS

The base and projects above are standard. The GrevOS parts are ours:

- the GrevOS boot screen and branding;
- the GrevOS Agent (system service and local API);
- the Grev Home app (lock screen, front page, tiles, apps, store, settings);
- the GrevOS app format and Grev Store;
- the grev.dad household link;
- the setup scripts and image build that put it all together.
