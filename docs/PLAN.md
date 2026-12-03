# Grev Home / GrevOS plan

This is the roadmap for the Grev Home / GrevOS project: GrevOS is the operating system, Grev Home is the
app the family uses on it. Each stage ends in something that works on the real
Surface Pro 7, and each has a clear "done" check. Stages are built in order; later stages may be reordered
once the earlier ones are in use.

## Decisions so far

| Topic | Decision |
|---|---|
| Name | Project **Grev Home / GrevOS**: **GrevOS** is the operating system, **Grev Home** is the app on it |
| First device | Microsoft Surface Pro 7 (Intel 10th gen), wall mounted, touch only |
| Operating system | **GrevOS**, a custom minimal Linux: Debian stable base (decided 2026-12-02, see [GREVOS_FOUNDATIONS.md](GREVOS_FOUNDATIONS.md)) + linux-surface kernel, no desktop. Not Windows, not Android (Android builds lack the Surface touch driver) |
| Battery | Kept in, with UEFI **Battery Limit** mode on (holds charge around 50% for 24/7 use). Removal only revisited if the battery shows wear |
| Accounts | grev.dad, using the same model as Grevstation: local profiles with a permanent GrevID, optionally linked to grev.dad |
| Apps | Everything is an app with tiles, installed through the **Grev Store**, same lifecycle as Grevstation |
| Offline | Works without internet. Local data is the source of truth; grev.dad and calendar providers sync when online |
| Repo | Everything lives in `Grevyo/Grev-Home`: GrevOS build, GrevOS Agent, Grev Home app, apps, CI |

## Status

| Stage | Status |
|---|---|
| 0 - Groundwork | Done |
| 1 - Prepare the Surface Pro 7 | GrevOS 0.2.1 installer image built and tested in a virtual machine (installs with no extra questions, boots into Grev Home); download from https://grev.dad/projects/grevos, guide in [DEVICE_SETUP.md](DEVICE_SETUP.md); waiting for the device |
| 2 - GrevOS kiosk | Built: Debian packages, kiosk session, boot screen. Tested in CI on Debian 13; needs a test on the Surface |
| 3 - GrevOS Agent and Grev Home app | Built: agent, first-run setup, lock screen, front page tiles, settings. Tested in CI and in a browser; needs a test on the Surface |
| 4 - grev.dad link | Done: GrevOS project page and downloads on grev.dad/projects, and updates through grev.dad (nightly and from Settings, see [UPDATES.md](UPDATES.md)). Screen linking built: Settings → grev.dad shows a code, a member approves it at grev.dad/link, and anyone in the family can send YouTube videos to the screen from grev.dad/grevos. Linking each member's profile to their own grev.dad account still to do |
| 5 - Smart calendar | Built: family calendar (agenda, week, month), touch editor with repeats, Google/Outlook/iCloud calendar links (iCal, read-only, every 15 minutes, kept offline), "Coming up" tile, and [two-way iCloud, Google and Outlook accounts](CALENDARS.md) |
| 6 - Grev Store | Not started |
| 7 - Family organising | Built: shared lists (shopping quick-add, tick, clear), chores with points and a weekly leaderboard, weekly meal plan; front page Chores, Dinner and Lists tiles |
| 8 - Lock, idle and kitchen | Started: kitchen timers (several at once, alarm, keep the screen awake while running). lock screen shows the next events and tonight's dinner; night mode (22:00-06:30) dims the lock screen and backlight; YouTube Kitchen (saved cooking videos in the official embed, with a timers panel beside the video; the screen stays awake while a video plays); running timers show on every screen. Photo slideshow still to do |
| 9 - Smart home | Not started |
| 10 - One-press installer and updates | Built: touch installer on the USB stick (works by touch, no keyboard or internet, one "Erase and install" check; from 0.2.2, see [INSTALLER.md](INSTALLER.md)) and updates through grev.dad. Secure Boot and rollback of a failed update still to do |
| 11 onwards | Not started |

## Stage 0 - Groundwork

- Old Grev-Home repo deleted (its history lives in Grevstation) and a fresh `Grevyo/Grev-Home` created.
- These plan documents committed.
- grev.dad namespace decided (see [GREV_DAD.md](GREV_DAD.md)): Grev Home uses `api/home/*`, never the existing
  `api/grev-home/*` paths, which belong to Grevstation.
- Repo skeleton: `os/`, `agent/`, `grev-home/`, `apps/`, `store/`, `docs/`, `.github/workflows/`.

**Done when:** the repo exists with the plan, skeleton folders and a CI workflow that runs on every push.

## Stage 1 - Prepare the Surface Pro 7

Hands-on steps on the device, written up step by step in [DEVICE_SETUP.md](DEVICE_SETUP.md).

- Back up anything wanted from Windows; note the Windows product key is stored in firmware.
- UEFI (Volume Up + Power): turn on **Battery Limit**, set boot order to USB first.
- Secure Boot: enrol the linux-surface signing key, or turn Secure Boot off for the first builds.
- Install Debian minimal from USB, then the linux-surface kernel and `iptsd` (touch/pen daemon).
- Verify: touch, pen, Wi-Fi, brightness, battery level, speakers, sleep/wake of the screen.

**Done when:** the Surface boots Debian with working touch and Wi-Fi, and a hardware check script passes.

## Stage 2 - GrevOS kiosk

- Dedicated `grevhome` user with auto-login, no desktop environment.
- `cage` (single-app Wayland compositor) runs one full-screen browser showing the Grev Home app.
- Plymouth **boot screen** with the GrevOS logo; kernel text hidden.
- systemd services: restart the Grev Home app if it crashes, watchdog, nightly screen off/on schedule.
- On-screen keyboard for the rare text entry (Wi-Fi password, search).
- Everything shipped as **Debian packages** (`grevos-kiosk`, `grevos-branding`, ...) built by CI, plus a signed
  GrevOS apt repository. On a fresh Debian install, `sudo apt install grevos` turns it into GrevOS
  (see [INSTALLER.md](INSTALLER.md)).

**Done when:** power on goes GrevOS boot screen -> Grev Home app with no Linux text or desktop visible, and killing the
Grev Home app brings it straight back.

## Stage 3 - GrevOS Agent and Grev Home app foundation

- **GrevOS Agent** (C# / .NET, runs as a system service): Wi-Fi, brightness, volume, power, screen
  schedule, updates, app installs, local data storage. Exposes a local-only API to the Grev Home app.
- **Grev Home app** (web app: JavaScript modules, type-checked in CI): front page with tiles, lock screen, settings, app switching.
- First built-in tiles: clock, date, weather.
- Local profiles: create the household and family members (GrevID per member, like Grevstation).
- First-run setup on the device: language, Wi-Fi, household name, first member.

**Done when:** a fresh device walks through first-run, shows a front page with clock and weather tiles, and
settings can change Wi-Fi and brightness.

## Stage 4 - grev.dad link

- Link the device to grev.dad as a **household device**, and link each member to their grev.dad account.
- Profile name, avatar and colour come from grev.dad when linked; local profiles still work unlinked.
- Device credential stored securely on the device; unlinking never deletes local data.
- grev.dad side: `api/home/*` endpoints, household table, device credentials (see [GREV_DAD.md](GREV_DAD.md)).

**Done when:** a member can sign in with their grev.dad account on the screen, and pulling the network cable
leaves everything working.

## Stage 5 - Smart calendar (the first real app)

- Connect Google, Outlook/Microsoft 365 and iCloud calendars (OAuth where available, ICS links as fallback).
- Colour-coded by family member; day, week, month and agenda views sized for touch.
- Add and edit events on the screen.
- Front page tiles: "Today", "Next up", per-member agenda.
- Calendar data cached locally so it still shows offline.

**Done when:** the family's real calendars show on the wall, stay in sync both ways, and survive a night
without internet.

## Stage 6 - Grev Store on Grev Home

- Store page on the device: browse, install, update and remove apps, same lifecycle states as Grevstation.
- Built-in apps (Calendar, Weather, Clock) become store packages like any other.
- Signed app bundles published from this repo's releases; the agent verifies signatures before installing.
- grev.dad hosts the shared catalogue for both products (see [GREV_STORE.md](GREV_STORE.md)).

**Done when:** an app can be installed, updated and removed from the store on the device, and an unsigned
bundle is refused.

## Stage 7 - Family organising apps

- **Chores**: charts per member, rewards/stars, recurring chores.
- **Lists**: shopping and to-do lists, shared with grev.dad so they can be edited from a phone.
- **Meals**: weekly meal planner, linked to the shopping list.

**Done when:** the three apps are in the store, each with front page tiles, and lists sync with grev.dad.

## Stage 8 - Lock screen, idle and kitchen mode

- **Lock screen**: clock, weather, next events and a photo; unlock per member by PIN, or open family mode.
- **Photos**: slideshow when idle, from grev.dad uploads or a shared folder.
- **YouTube Kitchen**: a simple touch YouTube player (official embed) for cooking videos.
- **Timers**: multiple named kitchen timers with alarms, visible from any screen.
- Night mode: dim, then screen off on schedule; wake on touch.

**Done when:** the screen idles into a photo slideshow, a timer can run while a YouTube video plays, and the
screen sleeps and wakes on its schedule.

## Stage 9 - Smart home

- Home Assistant integration: lights, heating, plugs, cameras, scenes.
- Smart home tiles on the front page (e.g. "Kitchen lights", "Heating 20 C").
- Works directly with Home Assistant on the local network; no cloud needed.

**Done when:** lights and heating can be controlled from front page tiles with Home Assistant reachable only
on the local network.

## Stage 10 - One-press GrevOS installer and updates

- GitHub Actions builds a complete GrevOS system image (Debian + linux-surface + the GrevOS packages:
  GrevOS Agent, Grev Home app, built-in apps) and wraps it in a **GrevOS installer USB image**.
- One-press install for anyone: write the file to a USB stick, boot it, press **Install GrevOS**; the device
  restarts into the Grev Home first-run setup. Touch works in the installer. Details in
  [INSTALLER.md](INSTALLER.md).
- Installer download published on Releases and on grev.dad once tested.
- Over-the-air updates for the OS packages, the GrevOS Agent, the Grev Home app and store apps, with rollback if an update
  fails to boot.

**Done when:** someone else can turn a blank Surface Pro 7 into a working Grev Home from one USB stick and
one button press, and a bad update rolls itself back.

## Stage 11 - Hardware finish

- Wall mount or frame, cable routing, power supply placement.
- Heat check with the device in its mount running 24/7.
- Battery health check after a month on Battery Limit.

**Done when:** the screen is on the wall, tidy, cool and running continuously.

## Later ideas

Voice control, notifications from grev.dad (messages, friend activity), a doorbell camera pop-up, a second
screen in another room, Grevstation status (who is playing what), custom themes shared on grev.dad.

## Open questions

- Which calendars does the family use (Google, Outlook, iCloud)?
- Is Home Assistant already running, or should Stage 9 include setting it up?
- Where will the screen hang, and is there a socket nearby?
- Should members unlock with a PIN, or is an open family screen fine for most things?
