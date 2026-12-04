# GrevOS updates

From GrevOS 0.2.1, a GrevOS device keeps itself up to date through grev.dad. There's no need to reinstall
from USB to get a new version.

## How a release reaches a device

1. **Publish:** push a tag `vX.Y.Z` to `Grevyo/Grev-Home`. The tag is the version; `os/VERSION` is only for test
   builds. CI builds the packages, adds the installer image that passed its tests in a pull request, and publishes a
   GitHub release with `grevos-packages.tar.gz` and its `grevos-packages.tar.gz.sha256`. The image can be a little
   older than the release: a device installed from it updates itself.
2. **Announce:** `https://grev.dad/api/grevos/latest` reads the newest release and returns its version,
   notes, the bundle's download address and its SHA-256. Cached for 5 minutes.
3. **Install:** on the device, `grevos-update` (run as root by `grevos-update.service`):
   - asks grev.dad for the newest version and stops if it isn't newer than what is installed;
   - downloads the bundle, but only from `https://github.com/Grevyo/Grev-Home/releases/download/...`;
   - checks the SHA-256, then installs the packages with apt (the Surface package only where it's installed);
   - writes its progress to `/var/lib/grevos-update/status.json`.

   Installing restarts the GrevOS Agent and the Grev Home screen, which reloads on the new version.

## When it runs

- **When someone taps Update now.** Grev Home says when a release is ready, and Settings → Updates has the button too.
- **Every night** at about 03:30, unless **Install updates at night** is switched off in Settings → Updates
  (`grevos-update.timer`, with up to an hour of random delay so devices don't all update at once). If the device was
  off, it runs at the next start.

The GrevOS Agent runs without root rights; a polkit rule lets it start `grevos-update.service` and nothing else.

## On the device

```sh
systemctl list-timers grevos-update.timer          # when it runs next
sudo systemctl start grevos-update.service         # update now
journalctl -u grevos-update                        # what happened
cat /var/lib/grevos-update/status.json             # last result
```

## Later

- Sign the update bundle (today: HTTPS plus the SHA-256 from grev.dad, and downloads only from this
  repository's releases).
- Update channels (stable / preview) and a setting to choose the update time.
- Updates for Grev Store apps, which arrive without a GrevOS release.
