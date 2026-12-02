# GrevOS packages and the one-press installer

The goal: anyone with a supported device downloads one file, writes it to a USB stick, boots from it and
presses **Install GrevOS**. A few minutes later the device restarts into the Grev Home first-run setup. No
Debian installer questions, no terminal, no extra downloads.

Two pieces make that work: GrevOS is shipped as **Debian packages**, and those packages are baked into a
**GrevOS installer USB image** built by GitHub Actions.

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

### What the user sees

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

### How it works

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
| GrevOS system image build in CI | **Stage 10** |
| GrevOS installer USB with the one-press **Install GrevOS** screen | **Stage 10** |
| Download on grev.dad | **Stage 10**, after the installer is tested on the Surface Pro 7 |
