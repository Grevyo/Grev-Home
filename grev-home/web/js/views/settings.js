// @ts-check
// Settings: display, Wi-Fi, family members, location and about. Admin-only changes ask for an admin PIN.
import { api } from '../api.js';
import { h, toast, avatar, textField, openPinPad, colours } from '../ui.js';
import { state, go, refreshStatus } from '../main.js';
import { wifiCard } from './wifi.js';

/** @param {HTMLElement} root */
export function renderSettings(root) {
  const sections = [
    ['display', '🔆  Display'],
    ['wifi', '📶  Wi-Fi'],
    ['family', '👪  Family'],
    ['location', '📍  Location'],
    ['about', 'ℹ️  About'],
  ];
  let current = 'display';
  /** @type {(() => void) | null} */
  let paneCleanup = null;
  const nav = h('nav');
  const pane = h('div', { class: 'pane' });

  const show = () => {
    if (paneCleanup) { paneCleanup(); paneCleanup = null; }
    nav.replaceChildren(...sections.map(([id, label]) =>
      h('button', { class: id === current ? 'active' : '', onClick: () => { current = id; show(); } }, label)));
    pane.replaceChildren(...renderPane(current));
  };

  /**
   * Ask an admin to approve a change.
   * @returns {Promise<{ adminGrevId: string, adminPin: string | null } | null>}
   */
  async function adminApproval() {
    const status = /** @type {NonNullable<typeof state.status>} */ (state.status);
    const admin = state.member && state.member.isAdmin ? state.member : status.members.find((m) => m.isAdmin);
    if (!admin) return null;
    if (!admin.hasPin) return { adminGrevId: admin.grevId, adminPin: null };
    const pin = await openPinPad({
      title: `${admin.name}, enter your PIN`,
      check: async (p) => { try { await api.unlock(admin.grevId, p); return null; } catch (e) { return /** @type {Error} */ (e).message; } },
    });
    return pin ? { adminGrevId: admin.grevId, adminPin: pin } : null;
  }

  /** @param {string} id @returns {HTMLElement[]} */
  function renderPane(id) {
    const status = /** @type {NonNullable<typeof state.status>} */ (state.status);
    switch (id) {
      case 'display': {
        const slider = /** @type {HTMLInputElement} */ (h('input', { type: 'range', min: '5', max: '100', step: '1' }));
        const label = h('span', { class: 'muted' }, '…');
        api.brightness().then((b) => {
          slider.value = String(b.percent);
          label.textContent = b.available ? `${b.percent}%` : 'Brightness control is not available on this device.';
          slider.disabled = !b.available;
        }).catch((e) => { label.textContent = e.message; });
        let pending = 0;
        slider.addEventListener('input', () => {
          label.textContent = `${slider.value}%`;
          clearTimeout(pending);
          pending = setTimeout(() => api.setBrightness(Number(slider.value)).catch((e) => toast(e.message)), 120);
        });
        const formatButton = (/** @type {'12h' | '24h'} */ f) => h('button', {
          class: status.timeFormat === f ? 'primary' : '',
          onClick: async () => { await api.setTimeFormat(f); await refreshStatus(); show(); },
        }, f === '24h' ? '24-hour (14:30)' : '12-hour (2:30 pm)');
        return [
          h('div', { class: 'card' }, h('h2', null, 'Brightness'), slider, label),
          h('div', { class: 'card' }, h('h2', null, 'Clock'), h('div', { class: 'row' }, formatButton('24h'), formatButton('12h'))),
        ];
      }

      case 'wifi': {
        const card = wifiCard();
        paneCleanup = card.cleanup;
        return [h('div', { class: 'card' }, h('h2', null, 'Wi-Fi'), card.el)];
      }

      case 'family': {
        const list = h('div', { class: 'card' }, h('h2', null, status.household || 'Family'),
          ...status.members.map((m) => h('div', { class: 'list-item' }, avatar(m), h('span', { style: { flex: '1' } }, m.name,
            m.isAdmin ? h('span', { class: 'muted' }, '  · admin') : '', m.hasPin ? h('span', { class: 'muted' }, '  · PIN') : ''),
            h('button', { class: 'danger', onClick: async () => {
              const approval = await adminApproval();
              if (!approval) return;
              try { await api.removeMember(m.grevId, approval); await refreshStatus(); toast(`${m.name} removed`); show(); }
              catch (e) { toast(/** @type {Error} */ (e).message); }
            } }, 'Remove'))));

        const data = { name: '', colour: colours[1], pin: /** @type {string | null} */ (null), isAdmin: false };
        const name = textField({ placeholder: 'Name', maxLength: 40, onChange: (v) => { data.name = v; } });
        const swatches = h('div', { class: 'colours' });
        const paint = () => swatches.replaceChildren(...colours.map((c) => h('button', { class: c === data.colour ? 'selected' : '', style: { background: c }, onClick: () => { data.colour = c; paint(); } })));
        paint();
        const pinLabel = h('span', { class: 'muted' }, 'No PIN');
        const adminToggle = h('button', { onClick: () => { data.isAdmin = !data.isAdmin; adminToggle.textContent = data.isAdmin ? '✓ Admin' : 'Not admin'; } }, 'Not admin');
        const addCard = h('div', { class: 'card' }, h('h2', null, 'Add a family member'), name.el, swatches,
          h('div', { class: 'row' },
            h('button', { onClick: async () => { const pin = await openPinPad({ title: 'Choose a PIN' }); if (pin) { data.pin = pin; pinLabel.textContent = 'PIN set'; } } }, 'Set a PIN'),
            pinLabel, adminToggle, h('span', { class: 'spacer' }),
            h('button', { class: 'primary', onClick: async () => {
              if (!data.name.trim()) { toast('Enter a name.'); return; }
              const approval = await adminApproval();
              if (!approval) return;
              try {
                await api.addMember({ name: data.name, colour: data.colour, pin: data.pin, isAdmin: data.isAdmin, ...approval });
                await refreshStatus();
                toast(`${data.name} added`);
                show();
              } catch (e) { toast(/** @type {Error} */ (e).message); }
            } }, 'Add')));
        return [list, addCard];
      }

      case 'location': {
        const results = h('div');
        const field = textField({ placeholder: 'Search for your town', maxLength: 60, onChange: async (q) => {
          results.replaceChildren(h('p', { class: 'muted' }, 'Searching…'));
          try {
            const places = await api.places(q);
            results.replaceChildren(...places.map((/** @type {any} */ p) => h('div', { class: 'list-item' }, h('span', { style: { flex: '1' } }, p.name),
              h('button', { onClick: async () => { await api.setLocation(p); await refreshStatus(); toast('Location saved'); show(); } }, 'Choose'))));
            if (!places.length) results.replaceChildren(h('p', { class: 'muted' }, 'No places found.'));
          } catch (e) { results.replaceChildren(h('p', { class: 'muted' }, /** @type {Error} */ (e).message)); }
        } });
        return [h('div', { class: 'card' }, h('h2', null, 'Location'),
          h('p', { class: 'muted' }, status.location ? `Current: ${status.location.name}` : 'No location set. It is used for the weather.'),
          field.el, results)];
      }

      case 'about': {
        const kv = h('div', { class: 'kv' }, h('span', null, 'Loading…'));
        api.system().then((s) => kv.replaceChildren(...[
          ['System', `${s.osName} ${s.osVersion}`], ['GrevOS Agent', s.agentVersion], ['Device', s.device],
          ['Kernel', s.kernel], ['Name', s.hostname],
          ['Battery', s.battery ? `${s.battery.percent}% (${s.battery.status})` : 'None'],
          ['Up for', `${Math.floor(s.uptimeSeconds / 3600)} h ${Math.floor((s.uptimeSeconds % 3600) / 60)} min`],
        ].flatMap(([k, v]) => [h('span', null, k), h('span', null, v)]))).catch((e) => kv.replaceChildren(h('span', null, e.message)));
        return [h('div', { class: 'card', style: { alignItems: 'flex-start' } },
          h('img', { src: 'assets/grevos-logo.png', alt: 'GrevOS', style: { height: '90px' } }),
          h('p', { class: 'muted' }, 'Grev Home app on GrevOS'), kv)];
      }
      default:
        return [];
    }
  }

  root.append(h('div', { class: 'screen' },
    h('div', { class: 'topbar' }, h('button', { onClick: () => go('home') }, '← Home'), h('span', { class: 'title' }, 'Settings')),
    h('div', { class: 'settings' }, nav, pane)));
  show();
  return () => { if (paneCleanup) paneCleanup(); };
}
