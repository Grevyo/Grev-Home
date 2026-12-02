# Grev Home / GrevOS

A wall-mounted family smart screen, made of two parts:

| Name | What it is |
|---|---|
| **GrevOS** | The operating system: a custom minimal Linux with its own boot screen, the GrevOS Agent system service, Wi-Fi, updates and app installs |
| **Grev Home** | The app the family uses on top of GrevOS: lock screen, front page and tiles, apps, Grev Store and settings |

Grev Home starts as a smart family calendar and grows into a home hub: chores, lists, meals, weather,
photos, a kitchen YouTube player, timers and smart home controls. Everything is touch-first, signed in with
grev.dad, and extended through the same **Grev Store** model as Grevstation.

The first device is a Microsoft Surface Pro 7 running GrevOS (minimal Linux + the linux-surface kernel),
booting straight into the Grev Home app with no desktop, no Windows and no login prompt.

## Part of the Grev family

| Product | What it is | Runs on |
|---|---|---|
| **Grevstation** | Controller-first console shell for gaming PCs | Windows |
| **Grev Home / GrevOS** | Touch-first family smart screen: the Grev Home app on GrevOS | GrevOS (Surface Pro 7 first) |
| **grev.dad** | Accounts, profiles, friends, cloud data, Grev Store catalogue | Cloudflare (web) |

Grevstation and Grev Home share the same ideas: local profiles with a permanent GrevID that can be linked to
grev.dad, one trusted Grev Store, and the same app lifecycle. A family member should feel at home on both.

## Plans

- [Plan and stages](docs/PLAN.md) - the roadmap, stage by stage, with what "done" means for each
- [Architecture](docs/ARCHITECTURE.md) - how GrevOS, the GrevOS Agent, the Grev Home app and the apps fit together
- [GrevOS](docs/GREVOS.md) - the operating system image for the Surface Pro 7
- [What GrevOS is built on](docs/GREVOS_FOUNDATIONS.md) - base system choice, open-source projects used, and the ideas behind it
- [Packages and one-press installer](docs/INSTALLER.md) - GrevOS as Debian packages and the USB installer for other users
- [Stage 1 device setup](docs/DEVICE_SETUP.md) - step-by-step guide to prepare the Surface Pro 7
- [Grev Home app, tiles and apps](docs/GREV_HOME_APP.md) - lock screen, front page, tiles, store and the app model
- [Grev Store](docs/GREV_STORE.md) - the shared store for Grevstation and Grev Home
- [grev.dad](docs/GREV_DAD.md) - accounts, household devices and the API namespace
