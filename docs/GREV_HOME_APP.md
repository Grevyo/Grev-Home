# Grev Home app, tiles and apps

The Grev Home app is what the family sees and uses on top of GrevOS: everything outside an individual app. It is touch-first,
readable from across a kitchen, and fully themeable.

## Screens

### Boot screen
Part of GrevOS, not the app: shown by Plymouth from power-on until the Grev Home app is ready. GrevOS logo, themeable.

### First-run setup
Shown once on a new device: language, Wi-Fi, household name, the first family member, optional grev.dad
link, and screen schedule.

### Lock screen
The resting screen.

- Large clock and date, weather, the next few calendar events, optional photo background.
- Running timers stay visible.
- Unlock per member (tap your avatar, then PIN if you set one) or open **family mode** for shared things.
- Everything is shared with the Family account unless a member marks it private (events, lists, notes, their own calendar links). Private items only show after that member unlocks.
- Each member is an admin, an adult or a child (Settings → Admin, which only admins see). Their routines (account settings, or set by an admin) put when they work or are at school on the calendar and the lock screen. Where work and school overlap, the calendar blends them into one striped block; its Filter button turns that off, or hides work, school or any kind of event.
- The bar along the top of every page has the time, Wi-Fi, the battery when it isn't charging, and notifications. Tap those for the notifications, volume and brightness. ← and → go back and forward through the pages.
- Tap your name in that bar for account settings: name, colour, birthday, a 4, 6 or 8 digit PIN or a password, and how long without a touch before the screen locks. Locking sooner, with Lock or the power button, shows the lock screen, and their picture opens without the PIN until that time is up.

### Front page
After unlocking, a panel down the left leads to Home, the categories (Plans, Kitchen, Family, House, Apps), Settings
and Lock. It stays there on every screen.

- Home shows a few tiles worth a glance: clock, weather, coming up, chores and dinner.
- Everything else is on its category's page.
- Edit adds, removes and moves the tiles on Home and on each category's page, and the buttons on the side bar. While editing, tap a tile for its own choices. The family's are shared; each member can also have their own.

### App view
An app opens full-screen inside the Grev Home app. Swipe or tap Home to go back. Timers and notifications still
show on top.

### Store
Browse, install, update and remove apps (see [GREV_STORE.md](GREV_STORE.md)).

### Settings
Wi-Fi, brightness, volume, screen schedule, household members, grev.dad link, themes, updates, about and
Device health (battery charge and wear, temperatures with the 24-hour high, storage, memory, and each recent stop:
shut down properly or lost power/crashed, with the temperature and battery just before). Admin-only sections are protected by an admin member's PIN.
Admin has an Open terminal button (admin PIN) that opens a terminal over Grev Home as the kiosk user;
`su - grev` with the admin password gives sudo.

## Tiles

A tile is a small live view that an app provides for the front page or lock screen.

- **Live tiles** show information: today's events, weather, next meal, shopping list count, a light switch.
- **Launch tiles** open an app (or a specific page in it).
- Each tile declares the sizes it supports and how often it refreshes.
- Tiles get their data from the agent, so they keep working offline with the last known data.

Examples:

| Tile | From app | Sizes |
|---|---|---|
| Today | Calendar | wide, large |
| Next up | Calendar | small, wide |
| Weather | Weather | small, wide |
| Clock | Clock | small, wide, large |
| Shopping list | Lists | small, wide |
| Tonight's dinner | Meals | small, wide |
| Chore stars | Chores | wide |
| Kitchen lights | Smart Home | small |
| Timers | Timers | small, wide |

## App model

Every feature is an app, including the built-in ones. An app is a signed bundle containing:

```text
manifest.json     id, name, version, icon, colour, tiles, permissions, entry page
icon.png          transparent icon, same rule as Grevstation's store artwork
ui/               the app's web UI
tiles/            optional tile views
```

Example manifest:

```json
{
  "id": "dad.grev.home.calendar",
  "name": "Calendar",
  "version": "1.0.0",
  "colour": "#3A7BD5",
  "entry": "ui/index.html",
  "scope": "household",
  "permissions": ["calendar", "profiles.read", "network"],
  "tiles": [
    { "id": "today", "sizes": ["wide", "large"], "entry": "tiles/today.html", "refreshSeconds": 60 },
    { "id": "next-up", "sizes": ["small", "wide"], "entry": "tiles/next-up.html", "refreshSeconds": 60 }
  ]
}
```

### Rules

- Apps run in sandboxed frames inside the Grev Home app and only reach data through the agent API.
- An app can only use the permissions in its manifest (calendar, lists, photos, smart home, network,
  notifications, timers, profiles).
- App data is stored by the agent per app, and per member where the app is member-scoped.
- **Household apps** (like Grevstation's Global Apps) are installed once and shared by everyone.
  **Member apps** (like Grevstation's Profile Apps) are installed for one member.
- Built-in apps are pre-installed store apps; they update through the store like any other.

### Apps in Grev Home now

Each one is a tile on its category's page, and can be added to Home (Edit on the home page).

| App | What it does |
|---|---|
| Today | The day at a glance from everything below; after 7pm, tomorrow. Read aloud; the assistant answers "good morning" |
| Calendar | Family calendar, events made on the screen, [connected accounts](CALENDARS.md) (iCloud, Google, Outlook) and iCal links. Birthdays, countdowns, reminders and days off school show on it too |
| Internet | The default browser (Firefox at first; another from GrevStore can be made the default) |
| GrevStore apps | Web apps (YouTube, Netflix, Facebook…) and Firefox open signed in as whoever unlocked: each member keeps their own sign-ins, "Family" has shared ones. Flathub apps share one set, except Discord, which each member has their own of. Removing a member deletes theirs |
| Lists | Shopping by aisle with one-tap "the usual" from what the family adds most, to-dos. **On my phone** shows a code that opens the list on a phone for a day; ticks made at the shop are kept there and sent when it's back on the home Wi-Fi |
| Meals | A week planner that checks each meal against Home supplies and says what needs doing, building meals, recipes from other websites, step-by-step cooking with timers, packed lunches, and a saved YouTube Kitchen video of the meal |
| Chores | Chores with points, rewards bought with points (a grown-up approves) |
| Home supplies | Fridge, freezer, cupboards, toiletries, baby, cleaning, medicine and more: what's low, what to use soon |
| Timers | Named cooking and family timers, and a stopwatch; the assistant sets, checks and stops them ("pasta timer for 8 minutes", "how long is left?") |
| Routines | Set up mornings, bedtimes and anything else that repeats; everyone gets their own in their chores, with points and streak rewards |
| Pocket money | Weekly pocket money, money in and out (a grown-up approves) and savings goals |
| Family votes | A question, everyone taps an answer; a tea vote offers the family's own meals, and its winner can go on tonight's dinner |
| Guests | Guest Wi-Fi with a code phones scan to join, notes for babysitters, who to call, tonight's dinner and routines |
| School | Each child's homework (tick it off), packed lunch or school dinner each weekday, holidays and INSET days; shows in Today, on the lock screen and in the assistant |
| Family hub | Notes (pinned ones on the lock screen; a note for one person shows 💌 on their picture and opens when they unlock), reminders, countdowns, bin days, school bags, contacts, recipes, plants, parcels, bills and medicines (PIN), which can remind at set times: the screen says who for, not what. Each is under Plans, Kitchen, Family or House |
| Backups | Settings → Backups: the family's things are copied on the screen every night and kept for a week, or whenever someone taps **Back up now**. An admin can put one back. Photos and files aren't in them, and they don't help if the screen itself is lost |
| Photos | Photos and videos on the screen and Immich albums; they also play on the lock screen. "On this day" shows photos from today's date in past years, on Photos and Today |
| Files | For admins: family files and read-only USB sticks |
| Birthdays | Each member's birthday (Settings → Family): a countdown a fortnight before, "Happy birthday" and confetti on the day, and the assistant knows ages |
| Weather | Current, hourly and weekly weather; tips (umbrella, frost, sun cream, drying day) on Today and the lock screen, tomorrow's in the evening, and an alert when rain is on the way |
| Radio, TV, YouTube Kitchen, Smart home, GrevStore, Emergency, Settings | |

### Planned apps

| App | Stage | What it does |
|---|---|---|
| Clock | 3 | Clock, date, world clocks |
| Weather | 3 | Current, hourly and weekly weather |
| Calendar | 5 | Family calendar with Google, Outlook and iCloud sync |
| Chores | 7 | Chore charts and rewards |
| Lists | 7 | Shopping and to-do lists, synced with grev.dad |
| Meals | 7 | Weekly meal planner linked to Lists |
| Photos | 8 | Slideshow and albums |
| YouTube Kitchen | 8 | Touch-friendly YouTube player for cooking |
| Timers | 8 | Named kitchen timers with alarms |
| Smart Home | 9 | Home Assistant lights, heating, plugs, cameras, scenes |

## Themes

A theme sets colours, fonts, wallpapers, the lock screen style and the boot screen. Themes are packages in
the Grev Store, so they install and update the same way as apps. Members can pick their own theme for
their front page; the lock screen uses the household theme.
