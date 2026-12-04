# Grev Home / GrevOS (Grevbian)

A wall-mounted family smart screen, made of two parts:

| Name | What it is |
|---|---|
| **GrevOS** | The family of Grev operating systems. **Grevbian** (Debian 13) is the first edition: a custom minimal Linux with its own boot screen, the GrevOS Agent system service, Wi-Fi, updates and app installs |
| **Grev Home** | The app the family uses on top of GrevOS: lock screen, front page and tiles, apps, Grev Store and settings |

Grev Home starts as a smart family calendar and grows into a home hub: chores, lists, meals, weather,
photos, a kitchen YouTube player, timers and smart home controls. Everything is touch-first, signed in with
grev.dad, and extended through the same **Grev Store** model as Grevstation.

The first device is a Microsoft Surface Pro 7 running GrevOS (minimal Linux + the linux-surface kernel),
booting straight into the Grev Home app with no desktop, no Windows and no login prompt.

## Install

There are two ways to get Grev Home. Both end in the same Grev Home screen; they differ in who sets up
the operating system.

### Option 1: Grevbian (recommended)

Grevbian is the complete system (the Debian 13 edition of GrevOS): Grev Home built in, the GrevOS boot screen and touch support
for the Surface. It is one download and one install.

1. Open **https://grev.dad/projects/grevos** and press **Download Grevbian** (`Grevbian-installer-amd64.iso`).
2. Write it to a USB stick with Rufus or balenaEtcher.
3. Start the device from the USB stick. The Grevbian installer opens by itself and works by touch: tap
   **Install Grevbian**, then **Erase and install**. No keyboard or internet needed.
4. Tap **Restart now**. The device starts Grev Home, where you set up Wi-Fi and your family.

Full guide for the Surface Pro 7, including the UEFI settings: [docs/DEVICE_SETUP.md](docs/DEVICE_SETUP.md).

### Option 2: Debian first, then the Grev Home app

For a machine where you want to install Debian yourself (your own partitions, dual boot, a device GrevOS
does not support yet), or for developers.

1. Install **Debian 13** from the official netinst image, https://www.debian.org/distrib/netinst.
   In "Software selection", untick the desktop environments and tick only **SSH server** and
   **standard system utilities**.
2. Log in and install Grev Home:

   ```sh
   sudo apt install -y curl
   curl -fLO https://github.com/Grevyo/Grev-Home/releases/latest/download/install.sh
   sudo bash install.sh
   sudo reboot
   ```

`install.sh` installs the same GrevOS packages the GrevOS installer uses (Grev Home app, GrevOS Agent, kiosk
session and boot screen), so the machine ends up the same as Option 1. On a Surface it also adds the
linux-surface kernel.

### Updates

Both options install new GrevOS releases from grev.dad every night, unless you switch that off in **Settings → Updates**.
Grev Home also says when one is ready, so you can install it straight away. See [docs/UPDATES.md](docs/UPDATES.md).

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
- [Install Grevbian](docs/DEVICE_SETUP.md) - step-by-step guide to install Grevbian on the Surface Pro 7
- [Grev Home app, tiles and apps](docs/GREV_HOME_APP.md) - lock screen, front page, tiles, store and the app model
- [Grev Store](docs/GREV_STORE.md) - the shared store for Grevstation and Grev Home
- [grev.dad](docs/GREV_DAD.md) - accounts, household devices and the API namespace
