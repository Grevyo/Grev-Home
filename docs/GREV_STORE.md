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
opens the catalogue; added apps get their own tile (under Apps) and open beside Grev Home's side bar.

| Kind | Examples | How it is added | How it opens |
|---|---|---|---|
| Built in | Firefox ESR (Grevbian's browser) | Already installed; only added to the home screen | A normal Firefox window |
| Web app | Netflix, YouTube, BBC iPlayer, Disney+, Prime Video, Spotify | Nothing to install | Firefox without its toolbars, one profile per app (sign-ins stay separate; Widevine is on so Netflix plays) |
| Flathub app | Brave, FreeTube, Tux Paint, GCompris | `grevos-store-install@<id>.service` (root) runs `flatpak install` from Flathub | `flatpak run` |

**Trust.** The catalogue is `store/catalogue.json`, shipped in the grevos-agent package as
`/usr/share/grevos/store/catalogue.json`. It is the only list of apps that can be added. The agent (user
`grevos`) can only start the two `grevos-store-*@<id>` units (polkit), and the root script accepts only ids
whose catalogue entry is a Flathub app. Adding and removing need an admin's PIN; opening an added app does not.

**Opening apps.** The agent can't start programs in the kiosk, so it writes a request to
`/run/grevos-apps/request.json` (only it can write there). The launcher inside the kiosk session
(`/usr/lib/grevos/kiosk/app-launcher`, user `grevhome`) checks the catalogue, starts the app, and reports in
`/run/grevos-kiosk/apps.json` (only it can write there).

**Beside Grev Home.** The kiosk is a window manager (sway) with Grev Home filling the screen. An open app is a page of Grev
Home (`views/app.js`): the page says where it has room (`/run/grevos-apps/view.json`), and the launcher puts the app's window
there, so the side bar and top bar stay. Other open apps wait out of sight with their sound still playing, and are listed on the
side bar under what's pinned. When a sheet, the keyboard, an alarm or the lock screen needs the space, the app is out of sight
until it's done. If sway can't start, Grev Home runs in cage instead and an app covers it.

**Back and forward.** The arrows on the top bar go through a web app's own pages first (a small script in Firefox, `grevos.cfg`,
says when it has any), then Grev Home's. A **swipe up from the bottom edge** goes to the home page; **✕** closes the app.

**The keyboard** in apps is squeekboard with Grev Home's keys and colours. It opens when a text box is tapped, or with **⌨️**.

**Sound.** Apps play through PipeWire, which the kiosk session now runs.
