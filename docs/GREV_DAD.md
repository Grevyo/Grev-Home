# Grev Home and grev.dad

Grev Home uses grev.dad the same way Grevstation does: grev.dad is the online layer for accounts, profiles,
friends and shared data, and the device keeps working without it.

## Account model (same as Grevstation)

- Each family member is a **local profile** on the device with a permanent **GrevID**.
- A local profile can be **linked** one-to-one to a grev.dad account (the grev.dad user UUID).
- Linking brings in the member's grev.dad display name, avatar and colour; it never changes the GrevID or
  deletes local data, and unlinking leaves the local profile intact.
- Signing in on the screen never needs the internet.

## Household device

Grev Home adds one idea Grevstation does not have: the **household**.

- The device is linked to grev.dad as a household device with its own device credential.
- Members belong to the household. Shared data (family calendar list, shopping lists, chores, meal plan)
  belongs to the household; private data belongs to a member.
- Lists, chores and meals sync with grev.dad so they can be used from a phone browser on grev.dad.
- A household can later have more than one screen.

## API namespace: important

On grev.dad today, everything named `grev-home` belongs to **Grevstation** (it was called Grev Home before
the rename): the `api/grev-home/*` endpoints, `src/grev-home*.ts`, the `grev-home` source id, the
`grevHome` JSON field, and the `verify:grev-home` scripts. Grevstation 0.19 still calls those paths.

So the new Grev Home must **not** use the `grev-home` names. Plan:

1. **Grev Home uses `api/home/*`** and its own source id `home-screen`, with new files named
   `src/home-*.ts`. No collisions with Grevstation, now or later.
2. **Later, optional tidy-up:** grev.dad adds `api/grevstation/*` as the new name for Grevstation's
   endpoints and Grevstation switches to it; `api/grev-home/*` keeps working as an alias until no
   Grevstation build uses it, then is retired. This is a separate change in the Grevstation and grev.dad
   repos and is not needed to build Grev Home.

## Account linking (built)

- **On the screen:** everyone links their own account. Unlock as yourself, then Settings → grev.dad → *Link my account*
  (an admin approves it, since it shows that account the family's shared lists). The screen shows a code such as
  `ABCD-2345` and the address `grev.dad/link`. Anyone can remove their own. The whole screen could have a link before
  0.3.5; it keeps working until it's removed on the same page.
- **On grev.dad:** a signed-in member opens `grev.dad/link` (or the **GrevOS** tab), types the code and
  presses *Link this screen*. The screen notices within a few seconds and collects its device token once.
  grev.dad keeps only a SHA-256 hash of the token.
- **Sending videos:** the GrevOS page on grev.dad lists the family's screens (online, last seen, GrevOS
  version) and has a *Send to screen* box for YouTube links. The screen checks every minute and adds what
  was sent to its YouTube Kitchen, then confirms it, so nothing is lost while the screen is off.
- **Lists:** the screen puts its shared lists (never private ones) on grev.dad whenever they change. Adding or
  ticking something on the GrevOS page goes through the same inbox as videos.
- **Removing:** *Remove link* on the screen, or *Remove* on grev.dad. Either side stops the token working;
  local data on the screen is never deleted.
- grev.dad API (in `src/grevos-devices.ts`): `POST /api/grevos/link/start` and `/link/status` for the
  screen; `GET /api/grevos/device`, `/device/inbox`, `POST /device/inbox/ack` and `/device/unlink` with the
  device token; the website uses `/api/grevos/link/code/{code}`, `/api/grevos/devices` and
  `/api/grevos/devices/{id}/send|remove`.
- On the device: the GrevOS Agent's `GrevDadLinkService` (`/api/grevdad*`), set to another site with
  `GREVOS_GREVDAD_URL` for testing.

## grev.dad work still needed

- Household and household-member tables (D1 migration).
- Member link flow, reusing the existing GrevID <-> grev.dad UUID link rules.
- `api/home/*` endpoints for household, members, lists, chores and meals sync.
- A Grev Home page on grev.dad (`/home`) with the household, devices and shared lists.
- Verification scripts in the same style as the existing ones (`verify:home`).

## Data ownership

| Data | Source of truth | Synced to grev.dad |
|---|---|---|
| Profiles, PINs, device settings | Device | Profile link only; PINs never leave the device |
| Calendars | Calendar providers (Google, Outlook, iCloud) | No; the device syncs with providers directly |
| Lists, chores, meals | Device, with grev.dad copy | Yes, both ways |
| Photos | grev.dad uploads or a local folder | Optional |
| Smart home | Home Assistant on the local network | No |
