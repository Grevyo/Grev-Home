# Grev Home

Grev Home is a wall-mounted family smart screen, and **GrevOS** is the custom operating system it runs on.

It starts as a smart family calendar and grows into a home hub: chores, lists, meals, weather, photos, a
kitchen YouTube player, timers and smart home controls. Everything is touch-first, signed in with grev.dad,
and extended through the same **Grev Store** model as Grevstation.

The first device is a Microsoft Surface Pro 7 running GrevOS (minimal Linux + the linux-surface kernel),
booting straight into the Grev Home shell with no desktop, no Windows and no login prompt.

## Part of the Grev family

| Product | What it is | Runs on |
|---|---|---|
| **Grevstation** | Controller-first console shell for gaming PCs | Windows |
| **Grev Home** | Touch-first family smart screen (GrevOS) | Linux (Surface Pro 7 first) |
| **grev.dad** | Accounts, profiles, friends, cloud data, Grev Store catalogue | Cloudflare (web) |

Grevstation and Grev Home share the same ideas: local profiles with a permanent GrevID that can be linked to
grev.dad, one trusted Grev Store, and the same app lifecycle. A family member should feel at home on both.

## Plans

- [Plan and stages](docs/PLAN.md) - the roadmap, stage by stage, with what "done" means for each
- [Architecture](docs/ARCHITECTURE.md) - how the OS, the system agent, the shell and the apps fit together
- [GrevOS](docs/GREVOS.md) - the operating system image for the Surface Pro 7
- [Shell, tiles and apps](docs/SHELL_AND_APPS.md) - boot, lock screen, front page, tiles and the app model
- [Grev Store](docs/GREV_STORE.md) - the shared store for Grevstation and Grev Home
- [grev.dad](docs/GREV_DAD.md) - accounts, household devices and the API namespace
