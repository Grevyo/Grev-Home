// @ts-check
// Guests: one page for visitors and babysitters. The guest Wi-Fi with a code their phone camera joins, notes a
// grown-up leaves (bedtimes, allergies, where things are), who to call, tonight's dinner and the children's routines.
import { api } from '../api.js';
import { h, toast, textField } from '../ui.js';
import { state, go } from '../main.js';
import { adminApproval } from '../admin.js';
import { qrCanvas, wifiText } from '../qr.js';

const SECURITY = /** @type {[string, string][]} */ ([['WPA', 'Password (WPA)'], ['none', 'Open, no password'], ['WEP', 'Old (WEP)']]);

/** @param {HTMLElement} root */
export function renderGuests(root) {
  const status = /** @type {NonNullable<typeof state.status>} */ (state.status);
  /** @type {{ wifi: { name: string, password: string, security: string } | null, notes: string | null } | null} */
  let guest = null;
  /** @type {any[]} */
  let contacts = [];
  /** @type {any[]} */
  let routines = [];
  /** @type {string | null} */
  let dinner = null;
  let stopped = false;
  const body = h('div', { class: 'guests-body' });

  async function load() {
    try {
      const [g, c, r, b] = await Promise.all([api.guest(), api.records('contact'), api.records('routine'), api.briefing('tomorrow=false')]);
      guest = g;
      const order = ['Emergency', 'Doctor', 'Family'];
      contacts = c.records.map((/** @type {any} */ x) => x.record).filter((/** @type {any} */ x) => x.extra.phone && order.includes(x.extra.role))
        .sort((/** @type {any} */ a, /** @type {any} */ b2) => order.indexOf(a.extra.role) - order.indexOf(b2.extra.role));
      routines = r.records.map((/** @type {any} */ x) => x.record);
      const meal = b.items.find((/** @type {any} */ i) => i.kind === 'dinner' && i.icon === '🍽️');
      dinner = meal ? meal.text.replace(/^Dinner: /, '') : null;
    } catch (e) { toast(/** @type {Error} */ (e).message); }
    if (!stopped) paint();
  }

  function wifiCard() {
    const wifi = guest && guest.wifi;
    if (!wifi) {
      return h('div', { class: 'card guest-wifi unset' }, h('h2', null, '📶 Guest Wi-Fi'),
        h('p', { class: 'muted' }, 'Add your guest Wi-Fi and visitors can join it by pointing their phone camera at the screen.'),
        h('button', { class: 'primary', onClick: edit }, 'Add the guest Wi-Fi'));
    }
    const code = qrCanvas(wifiText(wifi.name, wifi.password, wifi.security), 300);
    return h('div', { class: 'card guest-wifi' },
      code ? h('div', { class: 'guest-qr' }, code) : null,
      h('div', { class: 'guest-wifi-text' },
        h('h2', null, '📶 Join the Wi-Fi'),
        h('p', { class: 'muted' }, 'Point your phone camera at the code, or type:'),
        h('div', { class: 'guest-label' }, 'Network'), h('div', { class: 'guest-value' }, wifi.name),
        wifi.security !== 'none' && wifi.password ? h('div', { class: 'guest-label' }, 'Password') : null,
        wifi.security !== 'none' && wifi.password ? h('div', { class: 'guest-value mono' }, wifi.password) : null));
  }

  function paint() {
    if (!guest) { body.replaceChildren(h('p', { class: 'muted' }, 'Loading…')); return; }
    body.replaceChildren(...[
      h('h1', { class: 'guest-welcome' }, `Welcome${status.household ? ` to ${status.household}` : ''} 👋`),
      h('div', { class: 'guest-columns' },
        h('div', { class: 'guest-col' },
          wifiCard(),
          guest.notes ? h('div', { class: 'card guest-notes' }, h('h2', null, '📝 Good to know'), h('div', { class: 'guest-notes-text' }, guest.notes)) : null,
          dinner || routines.length ? h('div', { class: 'card' }, h('h2', null, '🌙 Tonight'),
            dinner ? h('div', { class: 'guest-line' }, h('span', { class: 'today-icon' }, '🍽️'), h('span', null, `Dinner is ${dinner}`)) : null,
            ...routines.map((r) => {
              const m = r.memberId ? status.members.find((x) => x.grevId === r.memberId) : null;
              return h('button', { class: 'guest-line action', onClick: () => go('routines') },
                h('span', { class: 'today-icon' }, r.extra.emoji || '🌅'),
                h('span', { style: { flex: '1' } }, `${m ? `${m.name}'s ` : ''}${r.title}${r.extra.time ? ` at ${r.extra.time}` : ''}`),
                h('span', { class: 'muted' }, 'Steps →'));
            })) : null),
        h('div', { class: 'guest-col' },
          h('div', { class: 'emergency-banner guest-999' },
            h('div', { class: 'em-number' }, '999'),
            h('div', null, h('div', { class: 'medium' }, 'In an emergency'), h('div', { class: 'small' }, 'Fire, police or ambulance. Say the address and stay on the line.'))),
          h('div', { class: 'card' }, h('h2', null, '📞 Who to call'),
            ...(contacts.length ? contacts.map((c) => h('div', { class: 'guest-contact' },
              h('div', null, h('div', { class: 'medium' }, c.title), h('div', { class: 'small muted' }, c.extra.role)),
              h('div', { class: 'em-phone' }, c.extra.phone)))
              : [h('p', { class: 'muted' }, 'Add contacts in Family hub → Contacts and mark them Emergency, Doctor or Family to show them here.')])))),
    ].filter((x) => x !== null));
  }

  async function edit() {
    if (!guest) return;
    const wifi = guest.wifi || { name: '', password: '', security: 'WPA' };
    let security = wifi.security;
    const name = textField({ value: wifi.name, placeholder: 'Wi-Fi name', maxLength: 32 });
    const password = textField({ value: wifi.password, placeholder: 'Wi-Fi password', maxLength: 63 });
    const notes = textField({ value: guest.notes || '', placeholder: 'Bedtimes, allergies, where the spare key is…', maxLength: 2000, multiline: true });
    const layer = h('div', { class: 'assistant-layer centre' });
    const choices = h('div', { class: 'chips' });
    const paintChoices = () => {
      choices.replaceChildren(...SECURITY.map(([id, label]) =>
        h('button', { class: security === id ? 'chip active' : 'chip', onClick: () => { security = id; paintChoices(); } }, label)));
      password.el.style.display = security === 'none' ? 'none' : '';
    };
    paintChoices();
    layer.append(h('div', { class: 'sheet guest-sheet' },
      h('h2', null, '👋 The guest page'),
      h('p', { class: 'muted' }, 'Use your guest network if you have one: anyone looking at the screen can see this.'),
      h('label', null, 'Guest Wi-Fi'), name.el, choices, password.el,
      h('label', null, 'Notes for guests and babysitters'), notes.el,
      h('div', { class: 'row actions' },
        h('button', { class: 'primary', onClick: async () => {
          const approval = await adminApproval();
          if (!approval) return;
          try {
            guest = await api.setGuest({ wifiName: name.get(), wifiPassword: password.get(), wifiSecurity: security, notes: notes.get(), ...approval });
            layer.remove();
            paint();
            toast('Saved');
          } catch (e) { toast(/** @type {Error} */ (e).message); }
        } }, 'Save'),
        h('button', { class: 'ghost', onClick: () => layer.remove() }, 'Cancel'))));
    document.body.append(layer);
  }

  root.append(h('div', { class: 'screen' },
    h('div', { class: 'topbar' }, h('button', { onClick: () => go('home') }, '← Home'), h('span', { class: 'title' }, 'Guests'), h('span', { class: 'spacer' }),
      h('button', { onClick: edit }, '✏️ Edit')),
    body));
  paint();
  load();
  return () => { stopped = true; };
}
