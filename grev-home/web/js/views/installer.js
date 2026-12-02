// @ts-check
// The Grevbian installer, shown when Grev Home runs from the Grevbian USB stick: pick the disk (usually done for you),
// an optional admin password, one clear "this erases the device" check, then progress and restart.
import { api } from '../api.js';
import { h, toast, textField } from '../ui.js';

/** @param {number} bytes */
const size = (bytes) => bytes >= 1e12 ? `${(bytes / 1e12).toFixed(1)} TB` : `${Math.round(bytes / 1e9)} GB`;

/** @param {any} disk */
const diskName = (disk) => {
  const where = disk.kind === 'nvme' ? 'Built-in drive' : disk.removable ? 'USB / removable drive' : 'Drive';
  return `${where} · ${size(disk.sizeBytes)}${disk.model ? ` · ${disk.model}` : ''}`;
};

/** @param {HTMLElement} root */
export function renderInstaller(root) {
  const screen = h('div', { class: 'screen setup installer' });
  root.append(screen);
  /** @type {any} */
  let info = null;
  /** @type {string | null} */
  let disk = null;
  let password = '';
  let step = 'welcome';
  let timer = 0;
  let stopped = false;

  const card = (/** @type {any[]} */ ...children) => h('div', { class: 'card', style: { gap: '26px' } }, ...children);

  const paint = () => {
    if (!info) { screen.replaceChildren(card(h('p', { class: 'muted' }, 'Looking at this device…'))); return; }
    const status = info.status;
    if (info.busy || (status && status.state !== 'failed' && status.state !== 'done' && step === 'installing')) step = 'installing';
    if (status && status.state === 'done') step = 'done';
    if (status && status.state === 'failed' && step === 'installing') step = 'failed';
    screen.replaceChildren(...(views[step] || views.welcome)());
  };

  /** @type {Record<string, () => any[]>} */
  const views = {
    welcome: () => {
      const disks = info.disks;
      const battery = info.battery;
      const lowBattery = battery && battery.percent >= 0 && battery.percent < 30 && /discharging/i.test(battery.status);
      const pw = textField({ placeholder: 'Admin password (optional)', password: true, maxLength: 64, value: password, onChange: (v) => { password = v; } });
      return [
        h('img', { class: 'logo', src: 'assets/grevbian-logo.png', alt: 'Grevbian' }),
        card(
          h('h1', null, `Install Grevbian ${info.version}`),
          h('p', { class: 'lead' }, info.model && info.model !== 'unknown' ? `on this ${info.model}` : 'on this device'),
          disks.length === 0
            ? h('p', { class: 'error-text big-text' }, 'No drive was found to install Grevbian on.')
            : disks.length === 1
              ? h('div', { class: 'choice on static' }, '💾  ', diskName(disks[0]))
              : h('div', { class: 'stack' }, h('p', { class: 'muted' }, 'Install on:'),
                ...disks.map((/** @type {any} */ d) => h('button', { class: `choice${d.path === disk ? ' on' : ''}`, onClick: () => { disk = d.path; paint(); } }, '💾  ', diskName(d)))),
          h('div', { class: 'stack' },
            pw.el,
            h('p', { class: 'muted small-text' }, 'Only needed to look after the device from a computer (SSH, user "grev"). Leave it empty to skip. Wi-Fi and your family are set up on the screen after it restarts.')),
          lowBattery ? h('p', { class: 'error-text big-text' }, `🔌  The battery is at ${battery.percent}%. Plug in the charger before installing.`) : '',
          h('div', { class: 'row' },
            h('button', { class: 'ghost', onClick: async () => { try { await api.installerPower(false); } catch (e) { toast(/** @type {Error} */ (e).message); } } }, 'Turn off'),
            h('span', { class: 'spacer' }),
            h('button', { class: 'primary big', disabled: !disk, onClick: () => {
              if (password && password.length < 8) { toast('The admin password needs at least 8 characters, or leave it empty.'); return; }
              step = 'confirm'; paint();
            } }, 'Install Grevbian'))),
      ];
    },

    confirm: () => {
      const target = info.disks.find((/** @type {any} */ d) => d.path === disk);
      return [card(
        h('div', { class: 'warning-icon' }, '⚠️'),
        h('h1', null, 'Erase this device?'),
        h('p', { class: 'lead' }, `Everything on ${target ? `the ${target.kind === 'nvme' ? 'built-in drive' : target.removable ? 'USB drive' : 'drive'} (${size(target.sizeBytes)})` : 'the drive'} is deleted, including Windows, files and photos. This can't be undone.`),
        h('div', { class: 'row' },
          h('button', { class: 'big', onClick: () => { step = 'welcome'; paint(); } }, 'Go back'),
          h('span', { class: 'spacer' }),
          h('button', { class: 'danger big filled', onClick: async () => {
            try { info = await api.startInstall(/** @type {string} */ (disk), password || null); step = 'installing'; paint(); poll(1000); }
            catch (e) { toast(/** @type {Error} */ (e).message); }
          } }, 'Erase and install')))];
    },

    installing: () => {
      const status = info.status || { message: 'Starting', percent: 0 };
      return [
        h('img', { class: 'logo', src: 'assets/grevbian-logo.png', alt: 'Grevbian' }),
        card(
          h('h1', null, 'Installing Grevbian…'),
          h('div', { class: 'install-bar' }, h('i', { style: { width: `${Math.max(2, Math.min(100, status.percent || 0))}%` } })),
          h('p', { class: 'lead' }, `${status.message}…`),
          h('p', { class: 'muted small-text' }, 'This takes a few minutes. Keep the USB stick in and the charger plugged in.'))];
    },

    done: () => [
      h('img', { class: 'logo', src: 'assets/grevbian-logo.png', alt: 'Grevbian' }),
      card(
        h('div', { class: 'warning-icon' }, '✅'),
        h('h1', null, 'Grevbian is installed'),
        h('p', { class: 'lead' }, 'Restart to start Grev Home. You can take the USB stick out when the screen goes dark.'),
        h('div', { class: 'row' },
          h('span', { class: 'spacer' }),
          h('button', { class: 'primary big', onClick: async () => { try { await api.installerPower(true); } catch (e) { toast(/** @type {Error} */ (e).message); } } }, 'Restart now')))],

    failed: () => [card(
      h('div', { class: 'warning-icon' }, '❌'),
      h('h1', null, 'Grevbian could not be installed'),
      h('p', { class: 'lead' }, info.status ? info.status.message : 'Something went wrong.'),
      h('p', { class: 'muted small-text' }, 'Nothing else has changed on the USB stick. Try again, or take a photo of this screen and ask for help.'),
      h('div', { class: 'row' },
        h('button', { class: 'ghost', onClick: async () => { try { await api.installerPower(false); } catch (e) { toast(/** @type {Error} */ (e).message); } } }, 'Turn off'),
        h('span', { class: 'spacer' }),
        h('button', { class: 'primary big', onClick: () => { step = 'welcome'; paint(); } }, 'Try again')))],
  };

  /** @param {number} delay */
  const poll = (delay) => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (stopped) return;
      try { info = await api.installer(); paint(); } catch { /* keep the last screen */ }
      if (step === 'installing') poll(1500);
    }, delay);
  };

  (async () => {
    paint();
    for (;;) {
      try { info = await api.installer(); break; } catch { await new Promise((r) => setTimeout(r, 1500)); }
    }
    disk = info.recommendedDisk || (info.disks.length === 1 ? info.disks[0].path : null);
    paint();
    if (step === 'installing') poll(1500);
  })();

  return () => { stopped = true; clearTimeout(timer); };
}
