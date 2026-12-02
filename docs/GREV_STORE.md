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
| Installed by | Grevstation's trusted installer registry | Grev Home Agent |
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
