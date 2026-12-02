# Stage 1 - Prepare the Surface Pro 7

This guide turns a Surface Pro 7 running Windows into a Debian machine with working touch, ready for Stage 2
(GrevOS kiosk). Follow it on the device. It takes about an hour.

This manual setup is only for the first development device. Once Stage 10 is done, everyone else installs
GrevOS with the one-press installer USB instead (see [INSTALLER.md](INSTALLER.md)).

> **This wipes Windows completely.** Back up anything you want first. Getting Windows back later means
> reinstalling it from Microsoft's Surface recovery image.

## What you need

- The Surface Pro 7 and its charger (keep it plugged in throughout).
- A USB stick, 4 GB or bigger (it will be wiped).
- A USB keyboard. The touchscreen does not work in the Debian installer. The Type Cover may work, but a USB
  keyboard is the safe choice. The Surface Pro 7 has one USB-A and one USB-C port, so the stick and the
  keyboard can be plugged in at the same time (use a small hub or a USB-C stick/adapter if needed).
- Another computer to make the USB stick.
- Your home Wi-Fi name and password.

## 1. Back up and note details (in Windows)

1. Copy off any files you want to keep.
2. Note the exact model and serial: **Settings -> System -> About**.
3. If BitLocker / device encryption is on, nothing is needed since the disk will be wiped, but note the
   recovery key from https://account.microsoft.com/devices/recoverykey in case you ever restore Windows.

## 2. Make the Debian USB stick (on another computer)

1. Download the **Debian netinst** ISO for `amd64` from https://www.debian.org/distrib/netinst
   (the current stable release, Debian 13 "trixie" or newer).
2. Write it to the USB stick with **Rufus** (Windows, choose "DD image" mode if asked) or
   **balenaEtcher** (any OS).

## 3. Set up the Surface firmware (UEFI)

1. Shut the Surface down fully.
2. Hold **Volume Up**, press and release **Power**, keep holding Volume Up until the Surface UEFI screen
   appears.
3. **Battery Limit:** go to **Boot configuration -> Advanced options** and turn on
   **Enable Battery Limit Mode**. This keeps the battery at about 50% while plugged in, which protects it
   on a screen that is always on.
4. **Secure Boot:** go to **Security -> Secure Boot -> Change configuration** and choose
   **Microsoft & 3rd party CA**. Debian's bootloader is signed by Microsoft's third-party authority, so
   Secure Boot can stay on. (If anything refuses to boot later, choosing **None** turns Secure Boot off.)
5. **Boot order:** go to **Boot configuration** and drag **USB Storage** to the top.
6. Choose **Exit -> Restart now**.

If a menu name differs on your firmware version, look for the same setting nearby; note any differences
in the "Notes from our install" section at the bottom of this page.

## 4. Install Debian

Plug in the USB stick and the USB keyboard. If the Surface does not boot from the stick on its own, shut
it down, hold **Volume Down**, press **Power**, and release Volume Down when the Surface logo appears.

In the Debian installer, choose **Install** (the text installer is fine) and use these answers:

| Question | Answer |
|---|---|
| Language, location, keyboard | English, United Kingdom, British English (or your preference) |
| Network | Your Wi-Fi. The Surface Pro 7 Wi-Fi works in the installer |
| Hostname | `grevos` |
| Domain name | Leave blank |
| Root password | Leave **blank** (this gives your user `sudo` instead) |
| Full name / username | `Grev` / `grev` (this is the admin account, not the kiosk account) |
| Password | A strong password, kept somewhere safe |
| Partitioning | **Guided - use entire disk**, the internal SSD, **All files in one partition** |
| Confirm | Yes, write the changes (this is where Windows is erased) |
| Software selection | Untick **Debian desktop environment** and **GNOME**. Tick **SSH server** and **standard system utilities** only |
| GRUB | Install to the internal disk |

When it finishes, remove the USB stick and let it restart. You should get a text login prompt. Log in as
`grev`.

## 5. Add the linux-surface kernel and touch support

These commands come from the linux-surface project's install guide
(https://github.com/linux-surface/linux-surface/wiki/Installation-and-Setup). Check it for any changes
before running them.

```sh
# Tools needed for the steps below
sudo apt update
sudo apt install -y wget gpg

# Trust the linux-surface package signing key
wget -qO - https://raw.githubusercontent.com/linux-surface/linux-surface/master/pkg/keys/surface.asc \
  | gpg --dearmor | sudo dd of=/etc/apt/trusted.gpg.d/linux-surface.gpg

# Add the linux-surface package repository
echo "deb [arch=amd64] https://pkg.surfacelinux.com/debian release main" \
  | sudo tee /etc/apt/sources.list.d/linux-surface.list

# Install the Surface kernel, touch daemon and Secure Boot key
sudo apt update
sudo apt install -y linux-image-surface linux-headers-surface libwacom-surface iptsd
sudo apt install -y linux-surface-secureboot-mok
sudo update-grub
```

The `linux-surface-secureboot-mok` package sets up a key so the Surface kernel can boot with Secure Boot on.

```sh
sudo reboot
```

On restart a blue **MOK management** screen appears (only this once):

1. Choose **Enroll MOK -> Continue -> Yes**.
2. Enter the password **`surface`** (this is the linux-surface project's fixed password for this step).
3. Choose **Reboot**.

If you set Secure Boot to **None** in step 3, this screen does not appear and nothing is needed.

## 6. Check the hardware

Log in as `grev` and confirm the Surface kernel is running:

```sh
uname -r    # should end in "-surface"
```

Then run the GrevOS hardware check from this repo:

```sh
sudo apt install -y git
git clone https://github.com/Grevyo/Grev-Home.git
cd Grev-Home
sudo ./os/check-hardware.sh
```

It checks the kernel, touch daemon, touchscreen, Wi-Fi, brightness, battery (and that Battery Limit is
holding it near 50%), sound and free disk space, and prints PASS / WARN / FAIL for each.

Touch can also be checked by hand: there is no desktop yet, but `sudo libinput debug-events` prints lines
when you touch the screen (press Ctrl+C to stop).

## 7. Allow remote access (optional but recommended)

SSH was installed in step 4, so from another computer on the same network you can log in with:

```sh
ssh grev@grevos.local
```

(or use the IP address shown by `ip -brief address` on the Surface). This makes Stage 2 much easier: you
can paste commands from your PC instead of typing on the Surface.

## 8. Install GrevOS

With the hardware check passing, turn the Debian install into GrevOS. From the `Grev-Home` folder cloned in
step 6 (over SSH is easiest):

```sh
cd ~/Grev-Home
git pull
sudo ./os/install.sh
sudo reboot
```

`os/install.sh` downloads the latest GrevOS release from GitHub and installs the GrevOS packages:
the GrevOS Agent, the Grev Home app, the kiosk session and the GrevOS boot screen. On a Surface it also makes
sure the linux-surface repository is set up and installs `grevos-hardware-surface`.

After the restart you should see:

1. the GrevOS boot screen (no Linux text);
2. the Grev Home **Welcome** screen, full screen, with no desktop;
3. first-run setup: Wi-Fi, household name, your name/colour/PIN, and your town for the weather;
4. the lock screen, then the front page after tapping your picture.

### If something goes wrong

- **Get a text console:** press **Ctrl + Alt + F2** on a USB keyboard and log in as `grev`
  (**Ctrl + Alt + F1** goes back to Grev Home). SSH also keeps working.
- **See what happened:** `journalctl -b -u grevos-agent -u grevos-kiosk` shows the agent's and kiosk's logs.
- **Restart Grev Home without rebooting:** `sudo systemctl restart grevos-kiosk`.
- **Check the agent:** `curl http://127.0.0.1:8470/api/health` should print `{"ok":true}`.
- **Start setup again from scratch:** `sudo systemctl stop grevos-agent && sudo rm -rf /var/lib/grevos/* && sudo systemctl start grevos-agent && sudo systemctl restart grevos-kiosk`.
- **Boot menu:** hold **Shift** (or press **Esc**) while the Surface starts to show the GRUB menu, which is
  hidden normally.

Write anything unexpected in "Notes from our install" below.

## Done when

- [ ] Battery Limit is on in the UEFI
- [ ] Debian boots from the internal SSD with no Windows left
- [ ] `uname -r` ends in `-surface`
- [ ] `sudo ./os/check-hardware.sh` shows PASS for kernel, touch, Wi-Fi, brightness and battery
- [ ] You can SSH in from another computer
- [ ] After `sudo ./os/install.sh` and a restart, the Surface boots into the Grev Home welcome screen

Then move on to **Stage 2 - GrevOS kiosk** in [PLAN.md](PLAN.md).

## Notes from our install

Record anything that differed from this guide here (firmware menu names, extra steps, hardware that did
not work), so the next install and the Stage 10 image build get it right.

- _Nothing recorded yet._
