// @ts-check
// Settings: display, Wi-Fi, family members, location and about. Admin-only changes ask for an admin PIN.
import { api, setMemberSession } from '../api.js';
import { h, toast, avatar, textField, choosePin, colours, closeOverlay } from '../ui.js';
import { state, go, refreshStatus } from '../main.js';
import { wifiCard } from './wifi.js';
import { connectCalendar } from './calendar-connect.js';
import { adminApproval } from '../admin.js';
import { aiSettings } from './ai-settings.js';
import { smartHomeSettings } from './smarthome.js';
import { screenCard, soundCard, bluetoothCard, powerCard } from './device-settings.js';
import { appearanceCard, photoSettings, standbySettings } from './look-settings.js';

const ROLES = /** @type {['admin' | 'adult' | 'child', string][]} */ ([['admin', 'Admin'], ['adult', 'Adult'], ['child', 'Child']]);

/** @param {import('../main.js').Member} member @param {() => void} done */
function roleSheet(member, done) {
  const overlay = /** @type {HTMLElement} */ (document.getElementById('overlay'));
  overlay.replaceChildren(h('div', { class: 'sheet' }, h('h2', null, `${member.name}’s role`),
    h('p', { class: 'muted' }, 'Admins approve changes with their PIN. Children get pocket money, school and points.'),
    h('div', { class: 'choices' }, ...ROLES.map(([role, label]) => h('button', { class: member.role === role ? 'choice on' : 'choice', onClick: async () => {
      closeOverlay();
      const approval = await adminApproval();
      if (!approval) return;
      try {
        await api.setRole(member.grevId, role, approval);
        const status = await refreshStatus();
        if (state.member && status) state.member = status.members.find((m) => m.grevId === state.member?.grevId) || null;
        toast(`${member.name}: ${label}`);
        done();
      } catch (e) { toast(/** @type {Error} */ (e).message); }
    } }, label))),
    h('button', { onClick: closeOverlay }, 'Cancel')));
}

/** @param {HTMLElement} root */
export function renderSettings(root) {
  const sections = [
    ['display', '🔆  Display'],
    ['sound', '🔊  Sound'],
    ['wifi', '📶  Wi-Fi'],
    ['bluetooth', '🎧  Bluetooth'],
    ['family', '👪  Family'],
    ['calendars', '📅  Calendars'],
    ['location', '📍  Location'],
    ['grevdad', '🔗  grev.dad'],
    ['ai', '✨  Local AI'],
    ['smarthome', '💡  Smart home'],
    ['photos', '🖼️  Photos'],
    ['files', '🗂️  Files'],
    ['health', '🩺  Device health'],
    ['updates', '⬆️  Updates'],
    ['about', 'ℹ️  About'],
    ['power', '⏻  Power'],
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
          screenCard(),
          h('div', { class: 'card' }, h('h2', null, 'Clock'), h('div', { class: 'row' }, formatButton('24h'), formatButton('12h'))),
          appearanceCard(),
        ];
      }

      case 'sound': return [soundCard()];
      case 'bluetooth': return [bluetoothCard()];
      case 'power': return [powerCard()];

      case 'wifi': {
        const card = wifiCard();
        paneCleanup = card.cleanup;
        return [h('div', { class: 'card' }, h('h2', null, 'Wi-Fi'), card.el)];
      }

      case 'family': {
        const list = h('div', { class: 'card' }, h('h2', null, status.household || 'Family'),
          ...status.members.map((m) => h('div', { class: 'list-item' }, avatar(m), h('span', { style: { flex: '1' } }, m.name,
            m.hasPin ? h('span', { class: 'muted' }, '  · PIN') : '',
            m.birthday ? h('span', { class: 'muted' }, `  · 🎂 ${birthdayText(m.birthday)}`) : ''),
            h('button', { onClick: () => roleSheet(m, show) }, (ROLES.find(([role]) => role === m.role) || ['', ''])[1]),
            h('button', { onClick: () => birthdaySheet(m, show) }, m.birthday ? '🎂 Birthday' : '🎂 Add birthday'),
            h('button', { class: 'danger', onClick: async () => {
              const approval = await adminApproval();
              if (!approval) return;
              try {
                await api.removeMember(m.grevId, approval);
                // Removed while unlocked as them: carry on as Family (their apps and sign-ins are gone).
                if (state.member && state.member.grevId === m.grevId) { state.member = null; setMemberSession(''); }
                await refreshStatus(); toast(`${m.name} removed`); show();
              }
              catch (e) { toast(/** @type {Error} */ (e).message); }
            } }, 'Remove'))));

        const data = { name: '', colour: colours[1], pin: /** @type {string | null} */ (null), role: 'child' };
        const name = textField({ placeholder: 'Name', maxLength: 40, onChange: (v) => { data.name = v; } });
        const swatches = h('div', { class: 'colours' });
        const paint = () => swatches.replaceChildren(...colours.map((c) => h('button', { class: c === data.colour ? 'selected' : '', style: { background: c }, onClick: () => { data.colour = c; paint(); } })));
        paint();
        const pinLabel = h('span', { class: 'muted' }, 'No PIN');
        const roles = h('div', { class: 'choices' });
        const paintRoles = () => roles.replaceChildren(...ROLES.map(([role, label]) => h('button', { class: data.role === role ? 'choice on' : 'choice', onClick: () => { data.role = role; paintRoles(); } }, label)));
        paintRoles();
        const addCard = h('div', { class: 'card' }, h('h2', null, 'Add a family member'), name.el, swatches, roles,
          h('div', { class: 'row' },
            h('button', { onClick: async () => { const pin = await choosePin(); if (pin) { data.pin = pin; pinLabel.textContent = 'PIN set'; } } }, 'Set a PIN'),
            pinLabel, h('span', { class: 'spacer' }),
            h('button', { class: 'primary', onClick: async () => {
              if (!data.name.trim()) { toast('Enter a name.'); return; }
              const approval = await adminApproval();
              if (!approval) return;
              try {
                await api.addMember({ name: data.name, colour: data.colour, pin: data.pin, role: data.role, ...approval });
                await refreshStatus();
                toast(`${data.name} added`);
                show();
              } catch (e) { toast(/** @type {Error} */ (e).message); }
            } }, 'Add')));
        return [list, addCard];
      }

      case 'calendars': {
        const list = h('div', { class: 'card' }, h('h2', null, 'Calendars'), h('p', { class: 'muted' }, 'Loading…'));
        const paintList = async () => {
          try {
            const sources = await api.calendarSources();
            const who = (/** @type {string | null} */ id) => (status.members.find((m) => m.grevId === id) || { name: 'Family' }).name;
            list.replaceChildren(h('h2', null, 'Calendars'),
              ...(sources.length ? sources.map((/** @type {any} */ s) => h('div', { class: 'list-item' },
                h('span', { style: { flex: '1' } }, s.private ? '🔒 ' : '', s.name, h('span', { class: 'muted' }, `  · ${who(s.memberId)} · ${s.eventCount} events · ${s.host}${s.canEdit ? '' : ' · read-only'}`),
                  h('div', { class: s.lastError ? 'error-text' : 'muted small-text' },
                    s.lastError || (s.lastSync ? `Updated ${new Date(s.lastSync).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}` : 'Not downloaded yet'))),
                s.private || (state.member && s.memberId === state.member.grevId) ? h('button', { onClick: async () => {
                  try { await api.setCalendarPrivate(s.id, !s.private); toast(s.private ? 'Shared with the family' : 'Only you can see it now'); } catch (e) { toast(/** @type {Error} */ (e).message); }
                  paintList();
                } }, s.private ? 'Share' : 'Make private') : '',
                h('button', { onClick: async () => { try { await api.syncCalendarSource(s.id); toast('Updated'); } catch (e) { toast(/** @type {Error} */ (e).message); } paintList(); } }, 'Update'),
                h('button', { class: 'danger', onClick: async () => { await api.removeCalendarSource(s.id); toast(`${s.name} removed`); paintList(); } }, 'Remove')))
                : [h('p', { class: 'muted' }, 'No other calendars yet. Events added on this screen are kept on this screen.')]));
          } catch (e) { list.replaceChildren(h('p', { class: 'muted' }, /** @type {Error} */ (e).message)); }
        };
        paintList();

        const data = { name: '', url: '', memberId: /** @type {string | null} */ (state.member ? state.member.grevId : null) };
        const name = textField({ placeholder: 'Name, e.g. Work or School', maxLength: 40, onChange: (v) => { data.name = v; } });
        const url = textField({ placeholder: 'Secret iCal address (https://… or webcal://…)', maxLength: 2000, onChange: (v) => { data.url = v; } });
        const whoChoices = h('div', { class: 'choices' });
        const paintWho = () => whoChoices.replaceChildren(
          h('button', { class: data.memberId === null ? 'choice on' : 'choice', onClick: () => { data.memberId = null; paintWho(); } }, 'Family'),
          ...status.members.map((m) => h('button', { class: data.memberId === m.grevId ? 'choice on' : 'choice', onClick: () => { data.memberId = m.grevId; paintWho(); } },
            h('span', { class: 'dot', style: { background: m.colour } }), m.name)));
        paintWho();
        const addCard = h('div', { class: 'card' }, h('h2', null, 'Add a calendar link'),
          h('p', { class: 'muted' }, 'Shows a Google, Outlook or iCloud calendar here. It is read-only on the screen and updates every 15 minutes.'),
          h('div', { class: 'kv how' },
            h('span', null, 'Google'), h('span', null, 'calendar.google.com → Settings → your calendar → “Secret address in iCal format”'),
            h('span', null, 'Outlook'), h('span', null, 'outlook.com → Settings → Calendar → Shared calendars → Publish a calendar → ICS link'),
            h('span', null, 'iCloud'), h('span', null, 'Calendar app → share the calendar → Public Calendar → copy the link')),
          name.el, url.el, h('label', null, 'Whose calendar?'), whoChoices,
          h('div', { class: 'row' }, h('span', { class: 'spacer' }), h('button', { class: 'primary', onClick: async () => {
            if (!data.name.trim() || !data.url.trim()) { toast('Enter a name and the address.'); return; }
            try {
              const added = await api.addCalendarSource(data);
              toast(added.lastError ? added.lastError : `${added.name} added: ${added.eventCount} events`);
              show();
            } catch (e) { toast(/** @type {Error} */ (e).message); }
          } }, 'Add calendar')));
        return [list, connectCalendar(status.members, show), addCard];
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

      case 'grevdad': {
        const card = h('div', { class: 'card' }, h('h2', null, 'grev.dad'), h('p', { class: 'muted' }, 'Loading…'));
        let timer = 0;
        let stopped = false;
        paneCleanup = () => { stopped = true; clearTimeout(timer); };
        /** @param {any} info */
        const paint = (info) => {
          clearTimeout(timer);
          const message = info.message ? h('p', { class: 'error-text' }, info.message) : '';
          if (info.linked) {
            const who = info.displayName ? `${info.displayName}${info.username ? ` (@${info.username})` : ''}` : 'a grev.dad account';
            card.replaceChildren(h('h2', null, 'grev.dad'),
              h('div', { class: 'kv' },
                h('span', null, 'Linked to'), h('span', null, who),
                h('span', null, 'Last checked'), h('span', null, info.lastSync ? new Date(info.lastSync).toLocaleString() : 'Not yet')),
              h('p', { class: 'muted small-text' }, 'On your phone, grev.dad/grevos has your shared lists, to add to and tick off while you’re out, and sends cooking videos to the YouTube Kitchen. It all gets here within a minute. Private lists stay on this screen.'),
              h('div', { class: 'row' },
                h('button', { onClick: async () => {
                  try { const r = await api.syncGrevdad(); paint(r.info); toast(r.added ? `${r.added} new video${r.added === 1 ? '' : 's'} added.` : 'Nothing new.'); }
                  catch (e) { toast(/** @type {Error} */ (e).message); }
                } }, 'Check now'),
                h('span', { class: 'spacer' }),
                h('button', { class: 'danger', onClick: async () => {
                  const approval = await adminApproval();
                  if (!approval) return;
                  try { paint(await api.removeGrevdad(approval)); toast('This screen is no longer linked.'); } catch (e) { toast(/** @type {Error} */ (e).message); }
                } }, 'Remove link')));
            return;
          }
          if (info.pending) {
            const p = info.pending;
            card.replaceChildren(h('h2', null, 'Link this screen'),
              h('p', null, 'On your phone or computer, go to'),
              h('p', { class: 'link-url' }, p.verificationUri.replace(/^https?:\/\//, '')),
              h('p', null, 'sign in, and enter this code:'),
              h('p', { class: 'link-code' }, p.userCode),
              h('p', { class: 'muted small-text' }, `Waiting for you to approve it… The code works until ${new Date(p.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`),
              h('div', { class: 'row' }, h('button', { onClick: async () => { try { paint(await api.cancelGrevdadLink()); } catch (e) { toast(/** @type {Error} */ (e).message); } } }, 'Cancel')));
            timer = setTimeout(async () => {
              if (stopped) return;
              try {
                const next = await api.grevdad();
                if (next.linked) toast('Linked to grev.dad.');
                paint(next);
              } catch { paint(info); }
            }, 3000);
            return;
          }
          card.replaceChildren(h('h2', null, 'grev.dad'),
            h('p', null, 'Link this screen to your family’s grev.dad account. Then your phone has your shared lists while you’re out, and can send cooking videos to the YouTube Kitchen.'),
            message,
            h('div', { class: 'row' }, h('button', { class: 'primary', onClick: async () => {
              const approval = await adminApproval();
              if (!approval) return;
              try { paint(await api.linkGrevdad(approval)); } catch (e) { toast(/** @type {Error} */ (e).message); }
            } }, 'Link this screen')));
        };
        api.grevdad().then(paint).catch((e) => card.replaceChildren(h('h2', null, 'grev.dad'), h('p', { class: 'muted' }, e.message)));
        return [card];
      }

      case 'ai': {
        const card = h('div', { class: 'card' }, h('p', { class: 'muted' }, 'Loading…'));
        aiSettings(card);
        return [card];
      }

      case 'smarthome': {
        const card = h('div', { class: 'card' }, h('p', { class: 'muted' }, 'Loading…'));
        smartHomeSettings(card);
        return [card];
      }

      case 'photos': {
        const card = h('div', { class: 'card' }, h('p', { class: 'muted' }, 'Loading…'));
        photoSettings(card);
        const standby = h('div', { class: 'card' }, h('p', { class: 'muted' }, 'Loading…'));
        standbySettings(standby);
        return [standby, card];
      }

      case 'files': {
        return [h('div', { class: 'card' },
          h('h2', null, 'Files'),
          h('p', { class: 'muted' }, 'Photos, videos, documents and music kept on this screen, and USB sticks when one is plugged in. Admins unlock Files with their PIN.'),
          h('div', { class: 'row' }, h('button', { class: 'primary', onClick: () => go('files') }, '🗂️ Open Files'), h('button', { onClick: () => go('photos') }, '🖼️ Open Photos')))];
      }

      case 'updates': {
        const card = h('div', { class: 'card' }, h('h2', null, 'Software update'), h('p', { class: 'muted' }, 'Loading…'));
        let timer = 0;
        let stopped = false;
        let checkedOnce = false;
        paneCleanup = () => { stopped = true; clearTimeout(timer); };
        /** @param {any} info */
        const paint = (info) => {
          const u = info.updater;
          const busy = info.busy;
          const statusLine = busy ? `${u.message}…`
            : u && u.state === 'failed' ? u.message
            : u && u.state === 'done' ? `Last update: ${u.message}`
            : info.checkError ? info.checkError
            : info.available ? `Grevbian ${info.latest.version} is ready to install.`
            : info.latest ? 'Grevbian is up to date.'
            : 'Not checked yet.';
          const checkButton = h('button', { disabled: busy, onClick: async () => {
            checkButton.textContent = 'Checking…';
            try { paint(await api.checkUpdates()); } catch (e) { toast(/** @type {Error} */ (e).message); paint(info); }
          } }, 'Check for updates');
          const installButton = info.available && !busy ? h('button', { class: 'primary', onClick: async () => {
            try { paint(await api.installUpdate()); toast('Updating. The screen restarts when it is done.'); poll(2000); }
            catch (e) { toast(/** @type {Error} */ (e).message); }
          } }, `Update to ${info.latest.version}`) : null;
          card.replaceChildren(h('h2', null, 'Software update'),
            h('div', { class: 'kv' },
              h('span', null, 'This screen'), h('span', null, `Grevbian ${info.current}`),
              h('span', null, 'Newest'), h('span', null, info.latest ? `Grevbian ${info.latest.version}` : '—'),
              h('span', null, 'Status'), h('span', { class: u && u.state === 'failed' && !busy ? 'error-text' : '' }, statusLine)),
            info.available && info.latest.notes ? h('p', { class: 'muted small-text' }, info.latest.notes.slice(0, 400)) : '',
            h('p', { class: 'muted small-text' }, 'Grevbian checks grev.dad every night and installs updates by itself.'),
            h('div', { class: 'row' }, checkButton, h('span', { class: 'spacer' }), installButton));
          if (busy) poll(2000);
        };
        /** @param {number} delay */
        const poll = (delay) => {
          clearTimeout(timer);
          timer = setTimeout(async () => {
            if (stopped) return;
            // While the update installs, the agent restarts: keep trying until it answers again.
            try { paint(await api.updates()); } catch {
              if (!card.querySelector('.restarting')) card.querySelector('h2')?.after(h('p', { class: 'muted restarting' }, 'Restarting…'));
              poll(3000);
            }
          }, delay);
        };
        api.updates().then(async (info) => {
          paint(info);
          if (!info.latest && !info.busy && !checkedOnce) { checkedOnce = true; paint(await api.checkUpdates()); }
        }).catch((e) => card.replaceChildren(h('h2', null, 'Software update'), h('p', { class: 'muted' }, e.message)));
        return [card];
      }

      case 'health': {
        const cards = h('div', { class: 'health' }, h('div', { class: 'card' }, h('p', { class: 'muted' }, 'Loading…')));
        const paint = () => api.deviceHealth().then((d) => cards.replaceChildren(...healthCards(d)))
          .catch((e) => cards.replaceChildren(h('div', { class: 'card' }, h('p', { class: 'muted' }, e.message))));
        paint();
        const timer = setInterval(paint, 30 * 1000);
        paneCleanup = () => clearInterval(timer);
        return [cards];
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
          h('img', { src: 'assets/grevbian-logo.png', alt: 'Grevbian', style: { height: '90px' } }),
          h('p', { class: 'muted' }, 'Grev Home on Grevbian, a GrevOS edition'), kv),
          h('div', { class: 'card', style: { alignItems: 'flex-start' } },
            h('h3', null, '⌨️  Terminal'),
            h('p', { class: 'muted' }, 'Opens a terminal over Grev Home, for fixing things by hand. Type "su - grev" and the admin password from installing GrevOS for admin rights (sudo). Type "exit" or tap Grev Home at the top to close it.'),
            h('button', { class: 'primary', onClick: async () => {
              const approval = await adminApproval();
              if (!approval) return;
              try { await api.openTerminal(approval); toast('Opening the terminal…'); }
              catch (e) { toast(/** @type {Error} */ (e).message); }
            } }, 'Open terminal'))];
      }
      default:
        return [];
    }
  }

  root.append(h('div', { class: 'screen' },
    h('div', { class: 'topbar' }, h('button', { onClick: () => go('back') }, '← Back'), h('span', { class: 'title' }, 'Settings')),
    h('div', { class: 'settings' }, nav, pane)));
  show();
  return () => { if (paneCleanup) paneCleanup(); };
}

/** "3.2 GB". @param {number} bytes */
const size = (bytes) => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`;
/** @param {number} c */
const heat = (c) => (c >= 85 ? 'bad' : c >= 70 ? 'warm' : 'good');

/**
 * Settings → Device health: warnings first, then battery, temperatures, storage and memory, and how it last stopped.
 * @param {any} d the agent's /api/system/health
 */
function healthCards(d) {
  /** @param {string} label @param {number} percent @param {string} tone */
  const bar = (label, percent, tone) => h('div', { class: 'health-bar' }, h('span', null, label),
    h('div', { class: 'track' }, h('div', { class: `fill ${tone}`, style: { width: `${Math.max(2, Math.min(100, percent))}%` } })));
  /** @param {[string, string][]} rows */
  const kv = (rows) => h('div', { class: 'kv' }, ...rows.flatMap(([k, v]) => [h('span', null, k), h('span', null, v)]));
  const when = (/** @type {string} */ at) => new Date(at).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  const cards = [];
  cards.push(h('div', { class: d.warnings.length ? 'card health-warnings' : 'card health-ok' },
    ...(d.warnings.length ? [h('h2', null, '⚠️ Worth a look'), ...d.warnings.map((/** @type {string} */ w) => h('p', null, w))]
      : [h('h2', null, '✅ All looks healthy')])));

  const b = d.battery;
  if (b) {
    // A Surface with Battery Limit on stops at about 50% on the charger: that's on purpose, and kinder to the battery.
    const held = b.onCharger && /not charging/i.test(b.status) && b.percent >= 45 && b.percent <= 60;
    cards.push(h('div', { class: 'card' }, h('h2', null, '🔋 Battery'),
      bar(`${b.percent}% charged`, b.percent, b.percent < 20 ? 'bad' : 'good'),
      b.healthPercent !== null ? bar(`Holds ${b.healthPercent}% of its charge when new`, b.healthPercent, b.healthPercent < 70 ? 'bad' : b.healthPercent < 85 ? 'warm' : 'good') : '',
      kv(/** @type {[string, string][]} */ ([
        ['Charger', b.onCharger === null ? 'Unknown' : b.onCharger ? 'Plugged in' : 'Not plugged in'],
        ['Status', held ? 'Held at about 50% (Battery Limit is on, which is good for a screen always on charge)' : b.status],
        ...(b.cycles ? [['Charge cycles', String(b.cycles)]] : []),
      ]))));
  }

  cards.push(h('div', { class: 'card' }, h('h2', null, '🌡️ Temperature'),
    d.processor !== null ? h('div', { class: `big-temp ${heat(d.processor)}` }, `${Math.round(d.processor)}°C`, h('small', null, ' processor now')) : h('p', { class: 'muted' }, 'No temperature sensors found.'),
    d.processorMax24h !== null ? h('p', { class: 'muted' }, `Hottest in the last 24 hours: ${Math.round(d.processorMax24h)}°C. Above 85°C is too hot; it may slow down or switch itself off.`) : '',
    d.temperatures.length > 1 ? kv(d.temperatures.map((/** @type {any} */ t) => [t.name, `${Math.round(t.celsius)}°C`])) : ''));

  const rows = /** @type {HTMLElement[]} */ ([]);
  if (d.storageTotal) rows.push(bar(`Storage: ${size(d.storageFree)} free of ${size(d.storageTotal)}`, 100 * (1 - d.storageFree / d.storageTotal), d.storageFree * 10 < d.storageTotal ? 'bad' : 'good'));
  if (d.memoryTotal) rows.push(bar(`Memory: ${size(d.memoryTotal - d.memoryAvailable)} in use of ${size(d.memoryTotal)}`, 100 * (1 - d.memoryAvailable / d.memoryTotal), d.memoryAvailable * 10 < d.memoryTotal ? 'bad' : 'good'));
  const up = d.uptimeSeconds;
  cards.push(h('div', { class: 'card' }, h('h2', null, '💾 Storage and memory'), ...rows,
    kv([['Running for', up >= 86400 ? `${Math.floor(up / 86400)} days ${Math.floor((up % 86400) / 3600)} h` : `${Math.floor(up / 3600)} h ${Math.floor((up % 3600) / 60)} min`]])));

  if (d.stops.length) {
    cards.push(h('div', { class: 'card' }, h('h2', null, '⏻ Recent stops'),
      h('p', { class: 'muted' }, 'Each time Grev Home stopped, and how the device was just before.'),
      ...d.stops.map((/** @type {any} */ s) => h('div', { class: 'health-stop' },
        h('span', { class: s.clean ? 'ok' : 'bad' }, s.clean ? '✓ Shut down properly' : '✕ Lost power or crashed'),
        h('span', null, when(s.at)),
        h('span', { class: 'muted' }, [s.last.processor !== null ? `${Math.round(s.last.processor)}°C` : null,
          s.last.battery !== null ? `battery ${s.last.battery}%` : null,
          s.last.onCharger === false ? 'not on charger' : null].filter(Boolean).join(' · '))))));
  }
  return cards;
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "10 June 2018", or "25 December" without the year. @param {string} birthday */
export function birthdayText(birthday) {
  const parts = birthday.replace(/^--/, '').split('-').map(Number);
  const [year, month, day] = parts.length === 3 ? parts : [null, parts[0], parts[1]];
  return `${day} ${MONTH_NAMES[month - 1]}${year ? ` ${year}` : ''}`;
}

/** Set or clear a member's birthday. Without the year, Grev says the day but not the age. @param {any} m @param {() => void} done */
export function birthdaySheet(m, done) {
  let keepYear = !m.birthday || !m.birthday.startsWith('--');
  const date = /** @type {HTMLInputElement} */ (h('input', { type: 'date', class: 'field date', max: new Date().toISOString().slice(0, 10) }));
  if (m.birthday) date.value = m.birthday.startsWith('--') ? `2000${m.birthday.slice(1)}` : m.birthday;
  const layer = h('div', { class: 'assistant-layer centre' });
  const yearToggle = h('button', { class: 'chip' });
  const paintToggle = () => { yearToggle.className = keepYear ? 'chip active' : 'chip'; yearToggle.textContent = keepYear ? '✓ Show their age' : 'Don\'t show their age'; };
  yearToggle.addEventListener('click', () => { keepYear = !keepYear; paintToggle(); });
  paintToggle();
  /** @param {string | null} birthday */
  const save = async (birthday) => {
    try {
      await api.setBirthday(m.grevId, birthday);
      await refreshStatus();
      layer.remove();
      toast(birthday ? `${m.name}'s birthday saved` : `${m.name}'s birthday removed`);
      done();
    } catch (e) { toast(/** @type {Error} */ (e).message); }
  };
  layer.append(h('div', { class: 'sheet' },
    h('h2', null, `🎂 ${m.name}'s birthday`),
    h('p', { class: 'muted' }, 'Today, the lock screen and the assistant celebrate it, and count down to it a fortnight before.'),
    date, h('div', { class: 'chips' }, yearToggle),
    h('div', { class: 'row actions' },
      h('button', { class: 'primary', onClick: () => {
        if (!date.value) { toast('Choose the birthday.'); return; }
        save(keepYear ? date.value : `--${date.value.slice(5)}`);
      } }, 'Save'),
      m.birthday ? h('button', { class: 'danger', onClick: () => save(null) }, 'Remove') : '',
      h('button', { class: 'ghost', onClick: () => layer.remove() }, 'Cancel'))));
  document.body.append(layer);
}
