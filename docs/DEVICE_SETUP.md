# Install Grevbian on the Surface Pro 7

This guide wipes a Surface Pro 7 and installs **Grevbian**, the Debian 13 edition of GrevOS, with the Grev Home app built in. You
download one file from grev.dad, write it to a USB stick and start the Surface from it. The Grevbian
installer works by touch and needs no keyboard and no internet. Installing takes about 10 minutes.

> **This wipes Windows completely.** Back up anything you want first. Getting Windows back later means
> reinstalling it from Microsoft's Surface recovery image.

## What you need

- The Surface Pro 7 and its charger (keep it plugged in throughout).
- A USB stick, 2 GB or bigger (it will be wiped).
- Another computer to make the USB stick.

No keyboard and no Wi-Fi are needed to install: the installer works by touch and everything it needs is on
the stick. (GrevOS 0.2.1 and older used the Debian installer screens, which needed a keyboard and Wi-Fi.)

## 1. Back up (in Windows)

1. Copy off any files you want to keep.
2. Note the exact model and serial: **Settings -> System -> About**.
3. If BitLocker / device encryption is on, nothing is needed since the disk will be wiped, but note the
   recovery key from https://account.microsoft.com/devices/recoverykey in case you ever restore Windows.

## 2. Make the Grevbian USB stick (on another computer)

1. Download Grevbian: open **https://grev.dad/projects/grevos** and press **Download Grevbian**
   (`Grevbian-installer-amd64.iso`, the latest release from
   [GitHub](https://github.com/Grevyo/Grev-Home/releases/latest)). The direct link is
   https://grev.dad/download/grevos.iso.
2. Write it to the USB stick with **Rufus** (Windows; either **ISO image** or **DD image** mode works) or
   **balenaEtcher** (any OS). Rufus names the stick **Grevbian v<version>**.

To check the download, compare its SHA256 with https://grev.dad/download/grevos.sha256
(in PowerShell: `Get-FileHash Grevbian-installer-amd64.iso`).

## 3. Set up the Surface firmware (UEFI)

1. Shut the Surface down fully.
2. Hold **Volume Up**, press and release **Power**, keep holding Volume Up until the Surface UEFI screen
   appears.
3. **Battery Limit:** go to **Boot configuration -> Advanced options** and turn on
   **Enable Battery Limit Mode**. This keeps the battery at about 50% while plugged in, which protects it
   on a screen that is always on.
4. **Secure Boot:** go to **Security -> Secure Boot -> Change configuration** and choose **None**.
   Grevbian uses the linux-surface kernel for touch and pen support, and that kernel is not signed by
   Microsoft, so it will not start with Secure Boot on.
5. **Boot order:** go to **Boot configuration** and drag **USB Storage** to the top.
6. Choose **Exit -> Restart now**.

If a menu name differs on your firmware version, look for the same setting nearby; note any differences
in the "Notes from our install" section at the bottom of this page.

## 4. Install Grevbian

Plug in the USB stick. If the Surface does not start from the stick on its own, shut it down, hold
**Volume Down**, press **Power**, and release Volume Down when the Surface logo appears.

1. A boot menu in large text appears for a few seconds and starts **Install Grevbian** by itself. (The second
   entry, "other devices, safe graphics", is for computers where the screen stays black.)
2. The GrevOS boot screen, then the **Install Grevbian** screen. Everything here works by touch:
   - the Surface's built-in drive is already chosen (if there is more than one drive, tap the right one;
     the USB stick is never offered);
   - **Admin password (optional):** tap it to type with the on-screen keyboard. It is only for looking
     after the Surface from a computer (SSH, user `grev`); the family never needs it. Leave it empty to
     skip, and SSH log-in stays off;
   - if the battery is low it says so: plug in the charger.
3. Tap **Install Grevbian**, then **Erase and install** on the "Erase this device?" screen. This is where
   Windows is erased.
4. A progress bar shows each step (preparing the drive, copying Grevbian, setting up the bootloader). It
   takes about 10 minutes and downloads nothing.
5. **Grevbian is installed:** tap **Restart now**, and take the USB stick out when the screen goes dark. The
   Surface starts the installed Grevbian next even if the stick is still in.

What the installer sets for you: English (UK), British keyboard, London time zone, computer name `grevos`,
the whole drive for Grevbian, no root log-in (the `grev` account uses `sudo`), the linux-surface kernel with
touch on a Surface (Debian's kernel on other devices).

## 5. First start

After the restart you should see:

1. the GrevOS boot screen (no Linux text);
2. the Grev Home **Welcome** screen, full screen, with no desktop;
3. first-run setup: Wi-Fi (pick your network and type its password on the on-screen keyboard), household name, your name/colour/PIN,
   and your town for the weather;
4. the lock screen, then the front page after tapping your picture.

Touch works from the installer onwards.

## 6. Check the hardware

If you set an admin password in step 4, log in over SSH from another computer on the same Wi-Fi:

```sh
ssh grev@grevos.local
```

(or use the IP address: on the Surface press **Ctrl + Alt + F2**, log in as `grev` and run
`ip -brief address`). Then run the Grevbian hardware check:

```sh
uname -r    # should end in "-surface"
git clone https://github.com/Grevyo/Grev-Home.git
sudo ./Grev-Home/os/check-hardware.sh
```

It checks the kernel, touch daemon, touchscreen, Wi-Fi, brightness, battery (and that Battery Limit is
holding it near 50%), sound and free disk space, and prints PASS / WARN / FAIL for each.

## If something goes wrong

- **Get a text console:** press **Ctrl + Alt + F2** on a USB keyboard and log in as `grev`
  (**Ctrl + Alt + F1** goes back to Grev Home). SSH also keeps working.
- **See what the installer did:** `less /var/log/grevos-install.log`. If the installer screen says it
  failed, take a photo of the message; the full log is in the same place on the USB system
  (**Ctrl + Alt + F2** there too).
- **See what happened since starting:** `journalctl -b -u grevos-agent -u grevos-kiosk`.
- **Restart Grev Home without rebooting:** `sudo systemctl restart grevos-kiosk`.
- **Check the agent:** `curl http://127.0.0.1:8470/api/health` should print `{"ok":true}`.
- **Start setup again from scratch:** `sudo systemctl stop grevos-agent && sudo rm -rf /var/lib/grevos/* && sudo systemctl start grevos-agent && sudo systemctl restart grevos-kiosk`.
- **Boot menu:** hold **Shift** (or press **Esc**) while the Surface starts to show the GRUB menu, which is
  hidden normally. "Advanced options" there has the standard Debian kernel, which starts even with Secure
  Boot on.
- **Black screen or "verification failed" after installing:** Secure Boot is still on. Go back to step 3
  and set it to **None**.
- **Touch doesn't respond in the installer:** wait a few seconds after the screen appears (the touch
  service starts just after it). A USB mouse or the Type Cover's touchpad also works.
- **The screen stays black after the boot menu (not a Surface):** start again and choose
  **Install Grevbian (other devices, safe graphics)**.

Write anything unexpected in "Notes from our install" below.

## Done when

- [ ] Battery Limit is on and Secure Boot is set to None in the UEFI
- [ ] The Surface boots from the internal SSD into the GrevOS boot screen, with no Windows left
- [ ] Grev Home's Welcome screen appears and responds to touch
- [ ] `uname -r` ends in `-surface`
- [ ] `sudo ./Grev-Home/os/check-hardware.sh` shows PASS for kernel, touch, Wi-Fi, brightness and battery
- [ ] You can SSH in from another computer (if you set an admin password)
- [ ] Settings → Updates says Grevbian is up to date (updates arrive by themselves from then on: [UPDATES.md](UPDATES.md))

## For developers: Grevbian on an existing Debian 13 install

A machine already running Debian 13 (minimal, no desktop) can be turned into Grevbian without the USB:

```sh
curl -fLO https://github.com/Grevyo/Grev-Home/releases/latest/download/install.sh
sudo bash install.sh
sudo reboot
```

On a Surface, `install.sh` adds the linux-surface repository and installs `grevos-hardware-surface` too.
`sudo bash install.sh --from DIR` installs `.deb` files from a folder (for example a CI build) instead.

## Notes from our install

Record anything that differed from this guide here (firmware menu names, extra steps, hardware that did
not work), so the next install gets it right.

- _Nothing recorded yet._
