# Install GrevOS on the Surface Pro 7

This guide wipes a Surface Pro 7 and installs **GrevOS**: Debian 13 with the Grev Home app built in. You
download one file from grev.dad, write it to a USB stick, boot from it and choose **Install GrevOS**. It
takes about 30-45 minutes, most of it waiting.

> **This wipes Windows completely.** Back up anything you want first. Getting Windows back later means
> reinstalling it from Microsoft's Surface recovery image.

## What you need

- The Surface Pro 7 and its charger (keep it plugged in throughout).
- A USB stick, 2 GB or bigger (it will be wiped).
- A USB keyboard. The touchscreen does not work in the installer (the installer runs the standard Debian
  kernel; touch starts working once GrevOS is installed). The Type Cover may work, but a USB keyboard is
  the safe choice. The Surface Pro 7 has one USB-A and one USB-C port, so the stick and the keyboard can be
  plugged in at the same time (use a small hub or a USB-C stick/adapter if needed).
- Another computer to make the USB stick.
- Your home Wi-Fi name and password. The installer downloads Debian's packages, so it needs internet.

## 1. Back up (in Windows)

1. Copy off any files you want to keep.
2. Note the exact model and serial: **Settings -> System -> About**.
3. If BitLocker / device encryption is on, nothing is needed since the disk will be wiped, but note the
   recovery key from https://account.microsoft.com/devices/recoverykey in case you ever restore Windows.

## 2. Make the GrevOS USB stick (on another computer)

1. Download GrevOS: open **https://grev.dad/projects/grevos** and press **Download GrevOS**
   (`GrevOS-installer-amd64.iso`, the latest release from
   [GitHub](https://github.com/Grevyo/Grev-Home/releases/latest)). The direct link is
   https://grev.dad/download/grevos.iso.
2. Write it to the USB stick with **Rufus** (Windows; if Rufus asks, choose **DD image** mode) or
   **balenaEtcher** (any OS).

To check the download, compare its SHA256 with https://grev.dad/download/grevos.sha256
(in PowerShell: `Get-FileHash GrevOS-installer-amd64.iso`).

## 3. Set up the Surface firmware (UEFI)

1. Shut the Surface down fully.
2. Hold **Volume Up**, press and release **Power**, keep holding Volume Up until the Surface UEFI screen
   appears.
3. **Battery Limit:** go to **Boot configuration -> Advanced options** and turn on
   **Enable Battery Limit Mode**. This keeps the battery at about 50% while plugged in, which protects it
   on a screen that is always on.
4. **Secure Boot:** go to **Security -> Secure Boot -> Change configuration** and choose **None**.
   GrevOS uses the linux-surface kernel for touch and pen support, and that kernel is not signed by
   Microsoft, so it will not start with Secure Boot on.
5. **Boot order:** go to **Boot configuration** and drag **USB Storage** to the top.
6. Choose **Exit -> Restart now**.

If a menu name differs on your firmware version, look for the same setting nearby; note any differences
in the "Notes from our install" section at the bottom of this page.

## 4. Install GrevOS

Plug in the USB stick and the USB keyboard. If the Surface does not boot from the stick on its own, shut
it down, hold **Volume Down**, press **Power**, and release Volume Down when the Surface logo appears.

1. The **GrevOS installer** menu appears. Choose **Install GrevOS (erases this device)** and press Enter.
   (Nothing happens until you choose, so a stick left plugged in can never wipe a device by itself.)
2. The installer asks only these questions; everything else is filled in for you:

   | Question | Answer |
   |---|---|
   | Wireless network | Your home Wi-Fi, then its password |
   | Password for the new user (`grev`), twice | A strong password, kept somewhere safe. This is the admin account for SSH and maintenance; the family never needs it |
   | Disk to use (only if the installer finds more than one) | The internal SSD (about 128/256/512 GB), **not** the USB stick |
   | Write the changes to disks? | **Yes** (this is where Windows is erased) |

3. Wait. The installer sets up Debian 13, downloads its packages, then installs GrevOS: the linux-surface
   kernel, the GrevOS Agent, the Grev Home app, the kiosk session and the GrevOS boot screen.
4. When it says **Installation complete**, remove the USB stick and choose **Continue**.

Already-filled answers, for reference: English (UK), British keyboard, London time zone, computer name
`grevos`, whole disk used, no root login (the `grev` account uses `sudo`), SSH server on, no desktop.

## 5. First start

After the restart you should see:

1. the GrevOS boot screen (no Linux text);
2. the Grev Home **Welcome** screen, full screen, with no desktop;
3. first-run setup: Wi-Fi (it should already show your network as connected from the installer), household name, your name/colour/PIN,
   and your town for the weather;
4. the lock screen, then the front page after tapping your picture.

Touch should work from here on.

## 6. Check the hardware

From another computer on the same Wi-Fi, log in over SSH with the password from step 4:

```sh
ssh grev@grevos.local
```

(or use the IP address: on the Surface press **Ctrl + Alt + F2**, log in as `grev` and run
`ip -brief address`). Then run the GrevOS hardware check:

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
- **See what the installer did:** `less /var/log/grevos-install.log`.
- **See what happened since starting:** `journalctl -b -u grevos-agent -u grevos-kiosk`.
- **Restart Grev Home without rebooting:** `sudo systemctl restart grevos-kiosk`.
- **Check the agent:** `curl http://127.0.0.1:8470/api/health` should print `{"ok":true}`.
- **Start setup again from scratch:** `sudo systemctl stop grevos-agent && sudo rm -rf /var/lib/grevos/* && sudo systemctl start grevos-agent && sudo systemctl restart grevos-kiosk`.
- **Boot menu:** hold **Shift** (or press **Esc**) while the Surface starts to show the GRUB menu, which is
  hidden normally. "Advanced options" there has the standard Debian kernel, which starts even with Secure
  Boot on.
- **Black screen or "verification failed" after installing:** Secure Boot is still on. Go back to step 3
  and set it to **None**.
- **The installer could not find Wi-Fi:** choose **Go back** and pick the network again; the Surface Pro 7
  Wi-Fi works in the installer. A USB Ethernet adapter also works.

Write anything unexpected in "Notes from our install" below.

## Done when

- [ ] Battery Limit is on and Secure Boot is set to None in the UEFI
- [ ] The Surface boots from the internal SSD into the GrevOS boot screen, with no Windows left
- [ ] Grev Home's Welcome screen appears and responds to touch
- [ ] `uname -r` ends in `-surface`
- [ ] `sudo ./Grev-Home/os/check-hardware.sh` shows PASS for kernel, touch, Wi-Fi, brightness and battery
- [ ] You can SSH in from another computer
- [ ] Settings → Updates says GrevOS is up to date (updates arrive by themselves from then on: [UPDATES.md](UPDATES.md))

## For developers: GrevOS on an existing Debian 13 install

A machine already running Debian 13 (minimal, no desktop) can be turned into GrevOS without the USB:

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
