# GrevOS packages and the one-press installer

The goal: anyone with a supported device downloads one file, writes it to a USB stick, boots from it and
presses **Install GrevOS**. A few minutes later the device restarts into the Grev Home first-run setup. No
Debian installer questions, no terminal, no extra downloads.

Two pieces make that work: GrevOS is shipped as **Debian packages**, and those packages are baked into a
**GrevOS installer USB image** built by GitHub Actions.

## Today: the GrevOS touch installer (from 0.2.2)

**Download:** https://grev.dad/download/grevbian (the latest `Grevbian-installer-amd64.iso` from this repo's
Releases). Step-by-step guide: [DEVICE_SETUP.md](DEVICE_SETUP.md).

The USB stick is a complete GrevOS system that installs itself:

- **Build** (CI `iso` job, [os/live/build-live.sh](../os/live/build-live.sh), in a `debian:trixie`
  container): `mmdebstrap` builds Debian 13 with the linux-surface kernel and `iptsd` (touch), Debian's
  kernel as a fallback, firmware, and the GrevOS packages from the same build. It is compressed into
  `/live/filesystem.squashfs` and wrapped in a UEFI image with a large-font GRUB menu. The EFI loader
  finds the stick by the file `/.disk/grevos-installer`, so the image works written with Rufus (ISO or
  DD mode) or balenaEtcher. Volume label: `GrevOS v<version>`.
- **Start:** the menu boots `boot=live grevos.installer`. The system runs from the stick (`live-boot`),
  the kiosk starts as usual, and because of `grevos.installer` the GrevOS Agent reports installer mode, so
  Grev Home shows the installer instead of the first-run setup.
- **Install screen** ([installer.js](../grev-home/web/js/views/installer.js), `/api/installer`): device
  model, the drive (the built-in one chosen; the stick it started from is never offered), optional admin
  password with the on-screen keyboard, battery warning, one "Erase this device?" check, progress, Restart.
- **Install** ([grevos-install](../os/live/rootfs/usr/lib/grevos/installer/grevos-install), run as root by
  `grevos-install.service`, which a polkit rule on the stick lets the agent start): GPT with a 512 MB EFI
  partition and an ext4 system partition; copies the squashfs onto it; new machine id and SSH host keys;
  removes the installer parts and `live-boot`; keeps the linux-surface kernel on a Surface and Debian's
  elsewhere; sets the `grev` password or locks the account; installs GRUB (boot entry "GrevOS" plus the
  fallback `EFI/BOOT/BOOTX64.EFI`) and sets it as the next boot. Progress goes to
  `/run/grevos-install/status.json`, the log to `/var/log/grevos-install.log` (copied to the installed
  system).
- **Unattended:** `grevos.autoinstall=/dev/DISK [grevos.autoinstall.password=…]
  [grevos.autoinstall.then=poweroff|reboot|stay]` on the kernel command line runs the same install with no
  one at the screen.

Before every release, CI (`install-test` job, [os/live/test-install.sh](../os/live/test-install.sh)) installs
GrevOS from the image into a UEFI virtual machine with `grevos.autoinstall`, boots the installed system and
checks the agent, kiosk, boot screen, network, updates, that the installer parts are gone and that Grev Home
shows the first-run setup, and saves a screenshot.

Still to do from the plan below: Secure Boot (today: set it to **None** on a Surface), and rollback if an
update fails to start.

## 1. GrevOS as Debian packages

Every part of GrevOS is a normal `.deb` package, built by CI from this repo. That means the installer,
updates and manual installs all use the same thing.

| Package | Contents |
|---|---|
| `grevos` | Metapackage: installing it pulls in everything below, plus the right Debian and linux-surface packages |
| `grevos-agent` | The GrevOS Agent (self-contained .NET build) and its systemd service |
| `grev-home` | The Grev Home app (built web files), served by the agent |
| `grevos-kiosk` | `grevhome` kiosk user, auto-login, cage + Chromium session, watchdog and restart units |
| `grevos-branding` | Plymouth boot screen theme, GRUB theme, GrevOS logos, os-release name "GrevOS" |
| `grevos-apps-builtin` | Built-in Grev Store apps (Clock, Weather, Calendar, ...) |
| `grevos-hardware-surface` | Surface tuning: linux-surface kernel and `iptsd` dependencies, Surface power and touch settings |

### The GrevOS package repository

- CI builds the packages on every release tag and publishes a signed apt repository (for example on GitHub
  Pages: `https://grevyo.github.io/Grev-Home/apt`).
- GrevOS devices use it for updates, alongside Debian's and linux-surface's repositories.
- A plain Debian machine can also become GrevOS by hand:
  `sudo apt install grevos` after adding the repository. This is how the first Surface (set up manually in
  Stage 1) gets GrevOS from Stage 2 onwards, so the packages are used and tested long before the installer
  exists.

## 2. The GrevOS installer USB

### Stage 10: the touch installer

The installer image above is replaced by a fully offline, touch-friendly one.

#### What the user sees

1. Download `GrevOS-Installer-<version>.img` from this repo's Releases (or from grev.dad).
2. Write it to a USB stick with balenaEtcher or Rufus.
3. Plug it into the device and boot from it (on a Surface: hold Volume Down, press Power).
4. The GrevOS boot screen, then a touch-friendly installer screen with:
   - detected device (e.g. "Surface Pro 7") and the target disk;
   - a clear warning that everything on the device will be erased;
   - one button: **Install GrevOS**.
5. Progress bar, then "Remove the USB stick" and an automatic restart.
6. The device boots into GrevOS and the Grev Home first-run setup (language, Wi-Fi, household, first
   member, optional grev.dad link).

Touch works in the installer because the installer itself runs GrevOS (with the linux-surface kernel),
unlike the standard Debian installer.

#### How it works

The approach is the same as console and Chromebook recovery drives:

1. **Build the GrevOS system image** in CI with `mkosi`: Debian stable + linux-surface + the `grevos`
   packages, already installed and configured. Nothing is downloaded during install.
2. **Build the installer USB image**: a small GrevOS live system that contains the compressed system image
   and boots into the installer screen (a page of the Grev Home app in installer mode, driven by the GrevOS
   Agent).
3. **Install** = the agent partitions the internal disk (EFI + system + data), writes the system image,
   expands it to fill the disk, gives the device a fresh unique identity (machine-id, SSH host keys, device
   id for grev.dad), installs the bootloader and sets the GrevOS boot entry first.
4. **First boot** runs the Grev Home first-run setup; nothing personal is in the image.

### Supported devices

| Device | Status |
|---|---|
| Surface Pro 7 | First target, tested |
| Other Surface models supported by linux-surface | Later, listed once tested |
| Generic x86-64 PCs with a touchscreen | Later, using the standard Debian kernel instead of linux-surface |

The installer only offers to install on a device in this list, or after a clear "untested device" warning.

### Secure Boot

- The installer and installed system boot with Debian's Microsoft-signed bootloader.
- The linux-surface kernel needs its signing key enrolled once (the blue MOK screen with password
  `surface`). The installer explains this step on screen before restarting; alternatively the guide shows
  how to set Secure Boot to **None** in the Surface UEFI.
- Later option: sign GrevOS kernels with our own key, so only one GrevOS key is ever enrolled.

### Before installing on a Surface

The installer screen and the download page remind the user to:

- back up anything on the device (it is erased);
- turn on **Battery Limit** in the Surface UEFI (the installer checks the battery level after install and
  reminds them if it is charging above ~60%).

## When this is built

| Piece | Stage |
|---|---|
| Debian packages for each GrevOS part, and the signed apt repository | From **Stage 2**: each stage ships its work as packages |
| `sudo apt install grevos` on a Debian machine | **Stage 3** onwards |
| GrevOS installer image (Debian installer + GrevOS packages) and the grev.dad download | **Done** (0.2.0), replaced in 0.2.2 |
| GrevOS system image build in CI | **Done** (0.2.2) |
| GrevOS installer USB with the one-press **Install GrevOS** screen | **Done** (0.2.2): touch, offline |
