# Grev Store on Grev Home

Grev Home uses the same Grev Store model as Grevstation, so both products feel like one family: the same
store layout, the same app states, the same actions and the same trust rules. What differs is only what a
package contains: Windows applications on Grevstation, web app bundles and themes on Grev Home.

## What stays the same as Grevstation

These rules come straight from Grevstation's `docs/GREV_STORE.md` and `docs/APP_PLATFORM.md`:

- **One package definition, one source of truth.** Every app has a single trusted package definition with a
  stable package id, category, description, artwork, default tile colour, ownership scope and declared
  capabilities.
- **Trusted only.** The store never installs arbitrary downloads. Every package comes from a trusted,
  signed source.
- **Discovery is not installing.** Tapping a store card opens a product page; installing is a separate,
  explicit action.
- **Same lifecycle states:** Not Installed, Installed, Running, Update Available, Repair Needed, Installing,
  Updating, Repairing, Uninstalling (and Removed from Library for member libraries).
- **Same actions:** Download, Open, Update, Repair, App Settings, Uninstall, Add to / Remove from Library,
  shown only when valid for the app's state.
- **Same artwork rule:** every package ships its transparent icon and default colour inside the package, so
  the store looks right before anything is installed.
- **Same ownership idea:**

| Grevstation | Grev Home | Meaning |
|---|---|---|
| Profile App | Member App | Installed for one person; their data stays theirs |
| Global App | Household App | Installed once on the device; each member can add or hide it |

## What is different on Grev Home

| | Grevstation | Grev Home |
|---|---|---|
| Package contents | Windows installer, run by a package-specific trusted installer | Signed app bundle (web UI + manifest + tiles) or a theme |
| Installed by | Grevstation's trusted installer registry | GrevOS Agent |
| Categories | Gaming, Emulators, Apps, Media, Tools | Family, Kitchen, Home, Media, Themes, Tools |
| Input | Controller first | Touch first |

## Product page

Shows the app name, icon and colour; category; Member or Household app; what the app does; which
permissions it uses (calendar, lists, photos, smart home, network...); which tiles it adds; installed
version and update state; and only the actions valid right now.

## Trust and signing

- Bundles are built and signed by this repo's GitHub Actions and published as release assets.
- The agent checks the signature and the package id before installing or updating.
- A bundle that fails the check is refused, and the store shows Repair Needed for an installed app whose
  files no longer match.
- Updates keep the app's data; uninstall asks before deleting a member's data.

## One catalogue for the Grev family

Today Grevstation's catalogue is compiled into the app. The plan is to move towards one Grev Store
catalogue on grev.dad that serves both products:

1. **Stage 6:** Grev Home's catalogue is a signed `catalogue.json` published from this repo's releases.
2. **Later:** grev.dad serves a combined catalogue with a `platform` field on each package
   (`grevstation-windows`, `grevos`), so grev.dad can show one Grev Store web page for both products,
   and a family member can see on the website what is installed on each device.
3. **Later:** Grevstation reads its catalogue from the same place, keeping its package-specific trusted
   installers.

Each product only ever shows and installs packages for its own platform.

## GrevStore on Grevbian today (0.3)

The first GrevStore offers **native apps**, not signed bundles yet. One icon on the home screen, **GrevStore**,
opens the catalogue; added apps get their own tile (under Apps) and open full screen over Grev Home.

| Kind | Examples | How it is added | How it opens |
|---|---|---|---|
| Built in | Firefox ESR (Grevbian's browser) | Already installed; only added to the home screen | A normal Firefox window |
| Web app | Netflix, YouTube, BBC iPlayer, Disney+, Prime Video, Spotify | Nothing to install | Firefox in kiosk mode, one profile per app (sign-ins stay separate; Widevine is on so Netflix plays) |
| Flathub app | Discord, Steam Link, Moonlight, RetroArch, Brave, and anything else on Flathub | `grevos-store-install@<id>.service` (root) runs `flatpak install` from Flathub | `flatpak run` |

**Trust.** The catalogue is `store/catalogue.json`, shipped in the grevos-agent package as
`/usr/share/grevos/store/catalogue.json`. Beyond it, GrevStore searches Flathub, and any app there can be added by
its Flathub id. The agent (user `grevos`) can only start the two `grevos-store-*@<id>` units (polkit), and the root
script accepts only catalogue apps from Flathub and Flathub ids, always from Flathub itself. Adding and removing need
an admin's PIN; opening an added app does not. Apps update at night with Grevbian, unless night updates are off.

**Opening apps.** The agent can't start programs in the kiosk, so it writes a request to
`/run/grevos-apps/request.json` (only it can write there). The launcher inside the kiosk session
(`/usr/lib/grevos/kiosk/app-launcher`, user `grevhome`) checks the catalogue, starts the app, and reports in
`/run/grevos-kiosk/apps.json` (only it can write there). cage shows the newest window full screen, so the app
covers Grev Home, and Grev Home shows again when it closes or is minimised.

**The frame.** cage can't draw anything over an app, so apps open inside a small window manager (`app-frame`: sway in
a cage window, one for each open app). The top bar and side bar around the app are Grev Home's own: `app-bars` shows the
same page (`/?bars`, see `in-app.js`) behind the app, so its size, theme and buttons can't differ from the rest of Grev
Home. The page says where its bars end, and the app gets the rest. The **Grev Home logo** minimises the app, **Back** and
**Forward** are the app's (in web apps), and two more buttons are for copy and paste and the on-screen keyboard
(squeekboard), which also opens when a text box is tapped. Tapping the time shows the notifications, volume and brightness
over the app. The other buttons minimise the app and open what they're for in Grev Home. Only the app on the screen has
bars running, as the page takes memory. The frame's window only opens once its bars are ready. If they don't start in
eight seconds, plainer ones like them (waybar) are used, and `journalctl -t grevos-apps` says why. If the frame can't start,
the app opens without it.

**Coming back.** Tap the **Grev Home logo** in the bar, or **swipe up from the bottom edge** (the agent watches
the touchscreen), or **tap the power button** (which also locks and turns the screen off). The app is minimised:
it keeps running, with its sound, and is on the side bar under the pinned things, to go back to. Holding its icon until it goes (just over a second) closes it. Only whoever's
sign-ins it has sees it there. The terminal and the calendar sign-in page close instead.

**Sound.** Apps play through PipeWire, which the kiosk session now runs.
