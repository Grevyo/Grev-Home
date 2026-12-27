// @ts-check
// Settings: display, Wi-Fi, family members, location and about. Admin-only changes ask for an admin PIN.
import { api, setMemberSession } from '../api.js';
import { h, toast, avatar, textField, choosePin, colourPicker, dateText, formatTime } from '../ui.js';
import { dateField, timeField } from '../pickers.js';
import { state, go, refreshStatus, resetIdle } from '../main.js';
import { wifiCard } from './wifi.js';
import { connectCalendar } from './calendar-connect.js';
import { adminApproval } from '../admin.js';
import { LOCK_TIMES } from './account.js';
import { aiSettings } from './ai-settings.js';
import { grevDadCard } from './grevdad.js';
import { smartHomeSettings } from './smarthome.js';
import { connectionsCard, remoteCard } from './connections.js';
import { screenCard, brightnessCard, soundCard, touchSoundsCard, bluetoothCard, powerCard } from './device-settings.js';
import { appearanceCard, lockScreenCard, photoSettings } from './look-settings.js';

const ROLES = /** @type {['admin' | 'adult' | 'child', string][]} */ ([['admin', 'Admin'], ['adult', 'Adult'], ['child', 'Child']]);

const roleName = (/** @type {import('../main.js').Member} */ m) => (ROLES.find(([role]) => role === m.role) || ['', ''])[1];

/** @param {import('../main.js').Member} member @param {() => void} done */
function memberSheet(member, done) {
  const draft = { name: member.name, colour: member.colour, role: /** @type {string} */ (member.role), pin: /** @type {string | null} */ (null) };
  const layer = h('div', { class: 'assistant-layer centre' });
  const name = textField({ value: draft.name, placeholder: 'Name', maxLength: 40, onChange: (v) => { draft.name = v; } });
  const sheet = h('div', { class: 'sheet' });
  const save = async () => {
    if (!draft.name.trim()) { toast('Enter a name.'); return; }
    const approval = await adminApproval();
    if (!approval) return;
    try {
      await api.editMember(member.grevId, { ...draft, ...approval });
      const status = await refreshStatus();
      if (state.member && status) state.member = status.members.find((m) => m.grevId === state.member?.grevId) || null;
      layer.remove();
      toast(`${draft.name} saved`);
      done();
    } catch (e) { toast(/** @type {Error} */ (e).message); }
  };
  const paint = () => sheet.replaceChildren(h('h2', null, member.name), name.el,
    colourPicker(draft.colour, (c) => { draft.colour = c; }),
    h('div', { class: 'choices' }, ...ROLES.map(([role, label]) => h('button', { class: draft.role === role ? 'choice on' : 'choice', onClick: () => { draft.role = role; paint(); } }, label))),
    h('p', { class: 'muted' }, 'Admins approve changes with their PIN. Children get pocket money, school and points.'),
    h('div', { class: 'row' },
      h('button', { onClick: async () => { const pin = await choosePin(); if (pin) { draft.pin = pin; paint(); } } }, member.hasPin ? 'New PIN or password' : 'Set a PIN or password'),
      member.hasPin ? h('button', { onClick: () => { draft.pin = ''; paint(); } }, 'Remove it') : '',
      h('span', { class: 'muted' }, draft.pin === null ? '' : draft.pin ? 'Changes when you save' : 'Removed when you save')),
    h('div', { class: 'row actions' }, h('button', { class: 'primary', onClick: save }, 'Save'), h('button', { class: 'ghost', onClick: () => layer.remove() }, 'Cancel')));
  paint();
  layer.append(sheet);
  document.body.append(layer);
}

/** The parts of Settings: id, then picture and name. @type {[string, string][]} */
export const SECTIONS = [
  ['display', '🔆  Display'],
  ['sound', '🔊  Sound'],
  ['wifi', '📶  Wi-Fi'],
  ['bluetooth', '🎧  Bluetooth'],
  ['family', '👪  Family'],
  ['calendars', '📅  Calendars'],
  ['holiday', '🏖️  Holiday mode'],
  ['bedtime', '🌙  Bedtime'],
  ['presence', '🏠  Who’s home'],
  ['location', '📍  Location'],
  ['grevdad', '🔗  grev.dad'],
  ['connections', '🖥️  Connections'],
  ['ai', '✨  Local AI'],
  ['smarthome', '💡  Smart home'],
  ['photos', '🖼️  Photos'],
  ['files', '🗂️  Files'],
  ['updates', '⬆️  Updates'],
  ['backups', '🛟  Backups'],
  ['about', 'ℹ️  About'],
  ['power', '⏻  Power'],
];

/** Opens one part of the settings. @param {string} id */
export function openSettings(id) { go('settings', id); }

/** @param {HTMLElement} root */
export function renderSettings(root) {
  const sections = [...SECTIONS];
  /** Headings in the list, before the part each group starts with. @type {Record<string, string>} */
  const GROUPS = { display: 'Screen and sound', wifi: 'Connections', family: 'Family and home', ai: 'Extras', updates: 'This device' };
  // In those groups: Connections and Smart home sit with Wi-Fi and Bluetooth.
  const ORDER = ['display', 'sound', 'wifi', 'bluetooth', 'connections', 'smarthome', 'family', 'calendars', 'holiday', 'bedtime', 'presence', 'location', 'grevdad', 'ai', 'photos', 'files', 'updates', 'backups', 'about', 'power'];
  sections.sort((a, b) => ORDER.indexOf(a[0]) - ORDER.indexOf(b[0]));
  let current = sections.some(([id]) => id === state.part) ? state.part : 'display';
  /** @type {(() => void) | null} */
  let paneCleanup = null;
  const nav = h('nav');
  const pane = h('div', { class: 'pane' });

  const show = () => {
    if (paneCleanup) { paneCleanup(); paneCleanup = null; }
    nav.replaceChildren(...sections.flatMap(([id, label]) => [GROUPS[id] ? h('span', { class: 'nav-group' }, GROUPS[id]) : '',
      h('button', { class: id === current ? 'active' : '', onClick: () => { current = state.part = id; show(); } }, label)]));
    pane.replaceChildren(...renderPane(current));
  };

  /** @param {string} id @returns {HTMLElement[]} */
  function renderPane(id) {
    const status = /** @type {NonNullable<typeof state.status>} */ (state.status);
    switch (id) {
      case 'display': {
        const formatButton = (/** @type {'12h' | '24h'} */ f) => h('button', {
          class: status.timeFormat === f ? 'primary' : '',
          onClick: async () => { await api.setTimeFormat(f); await refreshStatus(); show(); },
        }, f === '24h' ? '24-hour (14:30)' : '12-hour (2:30 pm)');
        return [
          brightnessCard(),
          screenCard(),
          h('div', { class: 'card' }, h('h2', null, 'Clock'), h('div', { class: 'row' }, formatButton('24h'), formatButton('12h'))),
          h('div', { class: 'card' }, h('h2', null, 'Dates'), h('div', { class: 'choices' },
            ...[['words', '31 December'], ['dmy', 'dd/mm/yyyy'], ['mdy', 'mm/dd/yyyy'], ['ymd', 'yyyy-mm-dd']].map(([f, text]) =>
              h('button', { class: status.dateFormat === f ? 'choice on' : 'choice', onClick: async () => {
                try { await api.setDateFormat(f); await refreshStatus(); show(); } catch (e) { toast(/** @type {Error} */ (e).message); }
              } }, text)))),
          appearanceCard(),
          lockScreenCard(),
        ];
      }

      case 'sound': return [soundCard(), touchSoundsCard()];
      case 'bluetooth': return [bluetoothCard()];
      case 'power': return [powerCard()];

      case 'wifi': {
        const card = wifiCard();
        paneCleanup = card.cleanup;
        return [h('div', { class: 'card' }, h('h2', null, 'Wi-Fi'), card.el)];
      }

      case 'family': {
        return [h('div', { class: 'card' }, h('h2', null, status.household || 'Family'),
          ...status.members.map((m) => h('div', { class: 'list-item' }, avatar(m), h('span', { style: { flex: '1' } }, m.name,
            h('span', { class: 'muted' }, `  · ${roleName(m)}`),
            m.birthday ? h('span', { class: 'muted' }, `  · 🎂 ${birthdayText(m.birthday)}`) : ''),
            h('button', { onClick: () => birthdaySheet(m, show) }, m.birthday ? '🎂 Birthday' : '🎂 Add birthday'))),
          h('p', { class: 'muted' }, 'Admins add people and choose their roles in the Admin tab, once they have unlocked as themselves.'))];
      }

      case 'calendars': {
        const list = h('div', { class: 'card' }, h('h2', null, 'Calendars'), h('p', { class: 'muted' }, 'Loading…'));
        const paintList = async () => {
          try {
            const sources = await api.calendarSources();
            const who = (/** @type {string | null} */ id) => (status.members.find((m) => m.grevId === id) || { name: 'Family' }).name;
            list.replaceChildren(h('h2', null, 'Calendars'),
              ...(sources.length ? sources.map((/** @type {any} */ s) => h('div', { class: 'list-item' },
                h('span', { style: { flex: '1' } }, s.private ? '🔒 ' : '', s.name, h('span', { class: 'muted' }, `  · ${who(s.memberId)} · ${s.eventCount} events · ${s.isFile ? 'imported file' : s.host}${s.canEdit ? '' : ' · read-only'}`),
                  h('div', { class: s.lastError ? 'error-text' : 'muted small-text' },
                    s.lastError || (s.lastSync ? `Updated ${`${dateText(new Date(s.lastSync), { day: 'numeric', month: 'short', year: 'numeric' })}, ${formatTime(new Date(s.lastSync), status.timeFormat)}`}` : 'Not downloaded yet'))),
                s.private || (state.member && s.memberId === state.member.grevId) ? h('button', { onClick: async () => {
                  try { await api.setCalendarPrivate(s.id, !s.private); toast(s.private ? 'Shared with the family' : 'Only you can see it now'); } catch (e) { toast(/** @type {Error} */ (e).message); }
                  paintList();
                } }, s.private ? 'Share' : 'Make private') : '',
                s.isFile ? '' : h('button', { onClick: async () => { try { await api.syncCalendarSource(s.id); toast('Updated'); } catch (e) { toast(/** @type {Error} */ (e).message); } paintList(); } }, 'Update'),
                h('button', { class: 'danger', onClick: async () => { await api.removeCalendarSource(s.id); toast(`${s.name} removed`); paintList(); } }, 'Remove')))
                : [h('p', { class: 'muted' }, 'No other calendars yet. Events added on this screen are kept on this screen.')]));
          } catch (e) { list.replaceChildren(h('p', { class: 'muted' }, /** @type {Error} */ (e).message)); }
        };
        paintList();

        const data = { name: '', url: '', memberId: /** @type {string | null} */ (state.member ? state.member.grevId : null) };
        const name = textField({ placeholder: 'Name, e.g. Work or School', maxLength: 40, onChange: (v) => { data.name = v; } });
        const url = textField({ placeholder: 'Secret iCal address (https://… or webcal://…)', maxLength: 2000, onChange: (v) => { data.url = v; } });
        /** @param {{ memberId: string | null }} of */
        const whoChoices = (of) => {
          const choices = h('div', { class: 'choices' });
          const paintWho = () => choices.replaceChildren(
            h('button', { class: of.memberId === null ? 'choice on' : 'choice', onClick: () => { of.memberId = null; paintWho(); } }, 'Family'),
            ...status.members.map((m) => h('button', { class: of.memberId === m.grevId ? 'choice on' : 'choice', onClick: () => { of.memberId = m.grevId; paintWho(); } },
              h('span', { class: 'dot', style: { background: m.colour } }), m.name)));
          paintWho();
          return choices;
        };
        const file = { memberId: data.memberId };
        const found = h('div');
        const look = async () => {
          try {
            /** @type {{ root: string, path: string, name: string, drive: string }[]} */
            const files = await api.calendarFiles();
            found.replaceChildren(...(files.length ? files.map((f) => h('div', { class: 'list-item' }, h('span', { style: { flex: '1' } }, f.name, h('span', { class: 'muted' }, `  · ${f.drive}`)),
              h('button', { onClick: async () => {
                try {
                  const added = await api.importCalendarFile({ root: f.root, path: f.path, memberId: file.memberId });
                  toast(`${added.name} imported: ${added.eventCount} events`);
                  show();
                } catch (e) { toast(/** @type {Error} */ (e).message); }
              } }, 'Import'))) : [h('p', { class: 'muted' }, 'No calendar files found. Plug in a USB stick with the file on it and look again.')]));
          } catch (e) { toast(/** @type {Error} */ (e).message); }
        };
        const fileCard = h('div', { class: 'card' }, h('h2', null, 'Import a calendar file'),
          h('p', { class: 'muted' }, 'Copies the events of a calendar file (.ics) on a USB stick. Importing the same file again replaces them.'),
          h('label', null, 'Whose calendar?'), whoChoices(file), found,
          h('div', { class: 'row' }, h('span', { class: 'spacer' }), h('button', { class: 'primary', onClick: look }, 'Look for files')));
        const addCard = h('div', { class: 'card' }, h('h2', null, 'Add a calendar link'),
          h('p', { class: 'muted' }, 'Shows a Google, Outlook or iCloud calendar here. It is read-only on the screen and updates every 15 minutes.'),
          h('div', { class: 'kv how' },
            h('span', null, 'Google'), h('span', null, 'calendar.google.com → Settings → your calendar → “Secret address in iCal format”'),
            h('span', null, 'Outlook'), h('span', null, 'outlook.com → Settings → Calendar → Shared calendars → Publish a calendar → ICS link'),
            h('span', null, 'iCloud'), h('span', null, 'Calendar app → share the calendar → Public Calendar → copy the link'),
            h('span', null, '⚽ Fixtures'), h('span', null, 'Most clubs and leagues have “Add to calendar” or “Sync fixtures” on their website: choose the iCal or Outlook link and copy it'),
            h('span', null, '🏫 Term dates'), h('span', null, 'Search your council or school website for “term dates calendar”: copy the iCal (.ics) link')),
          h('div', { class: 'choices' }, ...[['⚽ Fixtures', 'Fixtures'], ['🏫 Term dates', 'School term dates']].map(([label, called]) =>
            h('button', { class: 'choice', onClick: () => { name.set(called); data.name = called; } }, label))),
          name.el, url.el, h('label', null, 'Whose calendar?'), whoChoices(data),
          h('div', { class: 'row' }, h('span', { class: 'spacer' }), h('button', { class: 'primary', onClick: async () => {
            if (!data.name.trim() || !data.url.trim()) { toast('Enter a name and the address.'); return; }
            try {
              const added = await api.addCalendarSource(data);
              toast(added.lastError ? added.lastError : `${added.name} added: ${added.eventCount} events`);
              show();
            } catch (e) { toast(/** @type {Error} */ (e).message); }
          } }, 'Add calendar')));
        const nations = h('div', { class: 'choices' });
        const paintNations = (/** @type {string} */ now) => nations.replaceChildren(...[['england-and-wales', 'England and Wales'], ['scotland', 'Scotland'], ['northern-ireland', 'Northern Ireland']].map(([id, label]) =>
          h('button', { class: now === id ? 'choice on' : 'choice', onClick: async () => { try { await api.setNation(id); paintNations(id); } catch (e) { toast(/** @type {Error} */ (e).message); } } }, label)));
        api.bankHolidays().then((b) => paintNations(b.nation), () => paintNations(''));
        const bankCard = h('div', { class: 'card' }, h('h2', null, 'Bank holidays'),
          h('p', { class: 'muted' }, 'They aren’t put on the calendar. When you tap a work or school day on one, it says so and offers 🏦 Bank holiday first.'), nations);
        return [list, connectCalendar(status.members, show), addCard, fileCard, bankCard];
      }

      case 'holiday': {
        const away = status.holiday || null;
        const d = new Date();
        const key = (/** @type {Date} */ x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
        const draft = { from: away ? away.from : key(d), to: away ? away.to : key(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7)), note: away ? away.note || '' : '' };
        const save = async (/** @type {boolean} */ on) => {
          try { await api.setHoliday(on ? { away: true, ...draft } : { away: false }); await refreshStatus(); toast(on ? 'Holiday mode is on 🏖️' : 'Welcome home! Holiday mode is off'); show(); }
          catch (e) { toast(/** @type {Error} */ (e).message); }
        };
        return [h('div', { class: 'card' }, h('h2', null, '🏖️ Holiday mode'),
          h('p', { class: 'muted' }, 'While you’re away: chores and routines pause (streaks don’t break), reminders and alarms wait, the Dots stay quiet, and the lock screen shows a note.'),
          away ? h('p', null, h('b', null, `On: ${dateText(new Date(away.from), { weekday: 'short', day: 'numeric', month: 'short' })} to ${dateText(new Date(away.to), { weekday: 'short', day: 'numeric', month: 'short' })}`), away.note ? ` · ${away.note}` : '') : null,
          h('div', { class: 'times' },
            h('div', null, h('label', null, 'First day away'), dateField({ title: 'First day away', value: draft.from, onChange: (v) => { if (v) draft.from = v; } }).el),
            h('div', null, h('label', null, 'Last day away'), dateField({ title: 'Last day away', value: draft.to, onChange: (v) => { if (v) draft.to = v; } }).el)),
          h('label', null, 'Note for the lock screen (optional)'),
          textField({ value: draft.note, placeholder: 'e.g. Back on Saturday', maxLength: 120, onChange: (v) => { draft.note = v; } }).el,
          h('div', { class: 'row actions' },
            away ? h('button', { onClick: () => save(false) }, '🏠 We’re back') : null, h('span', { class: 'spacer' }),
            h('button', { class: 'primary', onClick: () => save(true) }, away ? 'Save' : 'Turn on'))),
        h('div', { class: 'card' }, h('h2', null, '🧳 Packing lists'),
          h('p', { class: 'muted' }, 'A packing list for each of you and one for the house, to tick off as you pack. Made again next time with everything unticked, so anything you add is remembered.'),
          h('div', { class: 'row actions' }, h('span', { class: 'spacer' }), h('button', { class: 'primary', onClick: async () => {
            try { const lists = await api.packingLists(); toast(`${lists.length} packing lists ready`); go('organiser', 'lists'); }
            catch (e) { toast(/** @type {Error} */ (e).message); }
          } }, '🧳 Make the packing lists')))];
      }

      case 'bedtime': {
        const now = status.bedtime || null;
        const draft = { time: now ? now.time : '19:30', dim: now ? now.dim : true, announce: now ? now.announce : false };
        const save = async (/** @type {boolean} */ on) => {
          try { await api.setBedtime(on ? { on: true, ...draft } : { on: false }); await refreshStatus(); toast(on ? `Bedtime is ${draft.time} 🌙` : 'Bedtime is off'); show(); }
          catch (e) { toast(/** @type {Error} */ (e).message); }
        };
        /** @param {string} label @param {'dim' | 'announce'} key */
        const toggle = (label, key) => {
          const b = h('button', { class: draft[key] ? 'choice on' : 'choice', onClick: () => { draft[key] = !draft[key]; b.className = draft[key] ? 'choice on' : 'choice'; } }, label);
          return b;
        };
        return [h('div', { class: 'card' }, h('h2', null, '🌙 Bedtime'),
          h('p', { class: 'muted' }, 'At bedtime the screen offers the bedtime routine. Saying “Goodnight” to a Dot puts the screen to sleep and says what’s first tomorrow, any time.'),
          now ? h('p', null, h('b', null, `On at ${formatTime(new Date(`2000-01-01T${now.time}`), status.timeFormat)}`)) : null,
          h('label', null, 'Bedtime'), timeField({ title: 'Bedtime', value: draft.time, onChange: (v) => { if (v) draft.time = v; } }),
          h('div', { class: 'choices' }, toggle('🔅 Dim the screen', 'dim'), toggle('📢 The Dots say it’s bedtime', 'announce')),
          h('div', { class: 'row actions' },
            now ? h('button', { onClick: () => save(false) }, 'Turn off') : null, h('span', { class: 'spacer' }),
            h('button', { class: 'primary', onClick: () => save(true) }, now ? 'Save' : 'Turn on')))];
      }

      case 'presence': {
        const card = h('div', { class: 'card' }, h('h2', null, '🏠 Who’s home'), h('p', { class: 'muted' }, 'Loading…'));
        const actionsCard = h('div', { class: 'card' });
        const ago = (/** @type {string | null} */ t) => { if (!t) return ''; const m = Math.round((Date.now() - Date.parse(t)) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`; };
        /** Picks someone's phone from what's on the Wi-Fi now. @param {import('../main.js').Member} m */
        const pickPhone = async (m) => {
          const layer = h('div', { class: 'assistant-layer centre' });
          const list = h('div', { class: 'record-list' }, h('p', { class: 'muted' }, 'Looking at the Wi-Fi…'));
          layer.append(h('div', { class: 'sheet' }, h('h2', null, `${m.name}’s phone`),
            h('p', { class: 'muted' }, 'Turn the phone’s Wi-Fi off and on again, then tap Look again: it’ll be at the top. A phone that uses a private address keeps the same one on your Wi-Fi, so that’s fine.'),
            list,
            h('div', { class: 'row actions' }, h('button', { class: 'ghost', onClick: () => layer.remove() }, 'Cancel'), h('span', { class: 'spacer' }),
              h('button', { onClick: () => look(true) }, '🔄 Look again'))));
          const look = async (/** @type {boolean} */ scan) => {
            list.replaceChildren(h('p', { class: 'muted' }, 'Looking at the Wi-Fi…'));
            try {
              const devices = await api.presenceDevices(scan);
              list.replaceChildren(...(devices.length ? devices.map((d) => {
                const whose = d.whose ? status.members.find((x) => x.grevId === d.whose) : null;
                return h('div', { class: 'record-row' }, h('span', { class: 'icon' }, '📱'),
                  h('div', { class: 'record-main' }, h('div', { class: 'medium' }, d.ip), h('div', { class: 'small' }, [`Joined ${ago(d.firstSeen)}`, whose ? `${whose.name}’s` : ''].filter(Boolean).join(' · '))),
                  h('button', { class: 'primary', onClick: async () => { try { await api.linkPhone(m.grevId, d.mac); layer.remove(); toast(`${m.name}’s phone is linked`); paint(); } catch (e) { toast(/** @type {Error} */ (e).message); } } }, 'This one'));
              }) : [h('p', { class: 'muted' }, 'Nothing on the Wi-Fi yet. Try again in a minute.')]));
            } catch (e) { list.replaceChildren(h('p', { class: 'muted' }, /** @type {Error} */ (e).message)); }
          };
          document.body.append(layer);
          look(true);
        };
        const paint = async () => {
          try {
            const { people, actions } = await api.presence();
            card.replaceChildren(h('h2', null, '🏠 Who’s home'),
              h('p', { class: 'muted' }, 'Link each person’s phone and Grev Home knows who’s in from the Wi-Fi: no app to install. It shows on the lock screen.'),
              h('div', { class: 'record-list' }, ...status.members.map((m) => {
                const p = people.find((x) => x.grevId === m.grevId);
                return h('div', { class: 'record-row' }, avatar(m),
                  h('div', { class: 'record-main' }, h('div', { class: 'medium' }, m.name),
                    h('div', { class: 'small' }, !p || !p.mac ? 'No phone linked' : p.home ? '🏠 Home' : `🚶 Out${p.lastSeen ? ` · last seen ${ago(p.lastSeen)}` : ''}`)),
                  p && p.mac ? h('button', { class: 'ghost', onClick: async () => { await api.linkPhone(m.grevId, null).catch(() => {}); paint(); } }, 'Unlink') : null,
                  h('button', { onClick: () => pickPhone(m) }, p && p.mac ? 'Change' : '📱 Link phone'));
              })));
            const draft = { allOut: actions.allOut || '', firstHome: actions.firstHome || '' };
            actionsCard.replaceChildren(h('h2', null, 'When people come and go'),
              h('p', { class: 'muted' }, 'Say what to do, as you’d ask it. Leave blank for nothing.'),
              h('label', null, 'When the last person goes out'),
              textField({ value: draft.allOut, placeholder: 'e.g. turn off the lights and turn the heating down to 16', maxLength: 300, onChange: (v) => { draft.allOut = v; } }).el,
              h('label', null, 'When the first person gets home'),
              textField({ value: draft.firstHome, placeholder: 'e.g. turn on the hall light', maxLength: 300, onChange: (v) => { draft.firstHome = v; } }).el,
              h('div', { class: 'row actions' }, h('span', { class: 'spacer' }), h('button', { class: 'primary', onClick: async () => {
                try { await api.setPresenceActions({ allOut: draft.allOut || null, firstHome: draft.firstHome || null }); toast('Saved'); } catch (e) { toast(/** @type {Error} */ (e).message); }
              } }, 'Save')));
          } catch (e) { card.replaceChildren(h('h2', null, '🏠 Who’s home'), h('p', { class: 'muted' }, /** @type {Error} */ (e).message)); }
        };
        paint();
        return [card, actionsCard];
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
        const leave = h('div', { class: 'card' }, h('h2', null, '🚗 Leave-by alerts'), h('p', { class: 'muted' }, 'Loading…'));
        api.travel().then(({ on }) => leave.replaceChildren(h('h2', null, '🚗 Leave-by alerts'),
          h('p', { class: 'muted' }, 'For an event with a place, the screen and the Dots say when it’s time to leave: the drive from home, plus five minutes. To work out the drive, the place goes to OpenStreetMap (nothing else about the event does).'),
          !status.location ? h('p', null, 'Choose your location above first: the drive is worked out from there.') : null,
          h('div', { class: 'choices' },
            h('button', { class: on ? 'choice on' : 'choice', onClick: async () => { await api.setTravel(true).catch(() => {}); show(); } }, 'On'),
            h('button', { class: on ? 'choice' : 'choice on', onClick: async () => { await api.setTravel(false).catch(() => {}); show(); } }, 'Off')))).catch(() => {});
        return [h('div', { class: 'card' }, h('h2', null, 'Location'),
          h('p', { class: 'muted' }, status.location ? `Current: ${status.location.name}` : 'No location set. It is used for the weather and leave-by alerts.'),
          field.el, results), leave];
      }

      case 'grevdad': {
        const card = h('div', { class: 'card' }, h('h2', null, 'grev.dad'), h('p', { class: 'muted' }, 'Loading…'));
        if (state.member) paneCleanup = grevDadCard(card, state.member.grevId);
        else card.replaceChildren(h('h2', null, 'grev.dad'), h('p', null, 'Everyone links their own grev.dad account. Lock the screen, unlock as yourself, then come back here.'));
        // A link from when the whole screen could have one keeps working until it's removed.
        const old = h('div');
        api.grevdad().then((info) => { if (info.linked) { old.className = 'card'; grevDadCard(old); } }).catch(() => {});
        return [card, old];
      }

      case 'connections': return [connectionsCard(), remoteCard()];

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
        return [lockScreenCard(), card];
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
        paneCleanup = () => { stopped = true; clearTimeout(timer); };
        /** @param {any} info */
        const paint = (info) => {
          const u = info.updater;
          const busy = info.busy;
          const statusLine = busy ? `${u.message}…`
            : u && u.state === 'failed' ? u.message
            : info.checkError ? info.checkError
            : info.available ? `Grevbian ${info.latest.version} is ready to install.`
            : u && u.state === 'done' ? `Last update: ${u.message}`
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
            h('div', { class: 'row' }, h('b', { class: 'medium-text' }, 'Install updates at night'), h('span', { class: 'spacer' }),
              h('div', { class: 'segmented' }, ...[true, false].map((on) => h('button', { class: info.auto === on ? 'active' : '', onClick: async () => {
                try { paint(await api.setAutoUpdate(on)); } catch (e) { toast(/** @type {Error} */ (e).message); }
              } }, on ? 'On' : 'Off')))),
            h('p', { class: 'muted small-text' }, 'Grev Home tells you when an update is ready.'),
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
          if (info.busy) return;
          const checked = await api.checkUpdates();
          if (!stopped) paint(checked);
        }).catch((e) => card.replaceChildren(h('h2', null, 'Software update'), h('p', { class: 'muted' }, e.message)));
        return [card];
      }

      case 'backups': return [backupsCard()];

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
          h('p', { class: 'muted' }, 'Grev Home on Grevbian, a GrevOS edition'), kv)];
      }
      default:
        return [];
    }
  }

  root.append(h('div', { class: 'screen' },
    h('div', { class: 'topbar' }, h('span', { class: 'title' }, 'Settings')),
    h('div', { class: 'settings' }, nav, pane)));
  show();
  return () => { if (paneCleanup) paneCleanup(); };
}

/**
 * Admin → People: who's in the family and their roles, time-outs, adding someone, and the terminal.
 * @param {() => void} show paints it again
 * @returns {HTMLElement[]}
 */
export function adminPeople(show) {
  const status = /** @type {NonNullable<typeof state.status>} */ (state.status);
  const list = h('div', { class: 'card' }, h('h2', null, 'People and roles'),
    ...status.members.map((m) => h('div', { class: 'list-item' }, avatar(m), h('span', { style: { flex: '1' } }, m.name,
      m.hasPin ? h('span', { class: 'muted' }, '  · PIN') : ''),
      h('span', { class: 'muted' }, roleName(m)),
      h('button', { onClick: () => memberSheet(m, show) }, '✏️ Edit'),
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

  const data = { name: '', colour: '#8B5CF6', pin: /** @type {string | null} */ (null), role: 'child' };
  const name = textField({ placeholder: 'Name', maxLength: 40, onChange: (v) => { data.name = v; } });
  const pinLabel = h('span', { class: 'muted' }, 'No PIN');
  const roles = h('div', { class: 'choices' });
  const paintRoles = () => roles.replaceChildren(...ROLES.map(([role, label]) => h('button', { class: data.role === role ? 'choice on' : 'choice', onClick: () => { data.role = role; paintRoles(); } }, label)));
  paintRoles();
  const addCard = h('div', { class: 'card' }, h('h2', null, 'Add a family member'), name.el, colourPicker(data.colour, (c) => { data.colour = c; }), roles,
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
  /** @param {string | HTMLElement} picture @param {string} who @param {number} now @param {(minutes: number) => Promise<any>} set */
  const timeOut = (picture, who, now, set) => {
    const at = LOCK_TIMES.findIndex(([minutes]) => minutes === now);
    const step = (/** @type {number} */ by, /** @type {string} */ sign) => h('button', { disabled: !LOCK_TIMES[at + by], 'aria-label': by < 0 ? 'Sooner' : 'Later', onClick: async () => {
      try {
        await set(LOCK_TIMES[at + by][0]);
        const latest = await refreshStatus();
        if (state.member && latest) state.member = latest.members.find((/** @type {import('../main.js').Member} */ m) => m.grevId === state.member?.grevId) || null;
        resetIdle();
        timeOuts.replaceWith(timeOuts = timeOutCard());
      } catch (e) { toast(/** @type {Error} */ (e).message); }
    } }, sign);
    return h('div', { class: 'list-item' }, picture, h('span', { style: { flex: '1' } }, who), step(-1, '−'), h('b', { class: 'time-out' }, LOCK_TIMES[at] ? LOCK_TIMES[at][1] : `${now} minutes`), step(1, '+'));
  };
  const timeOutCard = () => {
    const latest = /** @type {NonNullable<typeof state.status>} */ (state.status);
    return h('div', { class: 'card' }, h('h2', null, 'Time-outs'),
      h('p', { class: 'muted' }, 'How long each person can leave the screen before it locks. It stays on while an app is open.'),
      timeOut('🏠', 'Family', latest.familyAutoLock, api.setFamilyAutoLock),
      ...latest.members.map((m) => timeOut(avatar(m), m.name, m.autoLock, (minutes) => api.setAutoLock(m.grevId, minutes))));
  };
  let timeOuts = timeOutCard();
  return [list, timeOuts, addCard, h('div', { class: 'card', style: { alignItems: 'flex-start' } },
      h('h3', null, '⌨️  Terminal'),
      h('p', { class: 'muted' }, 'Opens a terminal over Grev Home, for fixing things by hand. Type "su - grev" and the admin password from installing GrevOS for admin rights (sudo). Type "exit" or tap the Grev Home logo at the top to close it.'),
      h('button', { class: 'primary', onClick: async () => {
        const approval = await adminApproval();
        if (!approval) return;
        try { await api.openTerminal(approval); toast('Opening the terminal…'); }
        catch (e) { toast(/** @type {Error} */ (e).message); }
      } }, 'Open terminal'))];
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
  /** @type {string | null} */
  let day = m.birthday && m.birthday.startsWith('--') ? `2000${m.birthday.slice(1)}` : m.birthday;
  const date = dateField({ title: 'Birthday', value: day, max: new Date().toISOString().slice(0, 10), onChange: (v) => { day = v; } });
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
    date.el, h('div', { class: 'chips' }, yearToggle),
    h('div', { class: 'row actions' },
      h('button', { class: 'primary', onClick: () => {
        if (!day) { toast('Choose the birthday.'); return; }
        save(keepYear ? day : `--${day.slice(5)}`);
      } }, 'Save'),
      m.birthday ? h('button', { class: 'danger', onClick: () => save(null) }, 'Remove') : '',
      h('button', { class: 'ghost', onClick: () => layer.remove() }, 'Cancel'))));
  document.body.append(layer);
}

/** Backups: one each night, made and put back here. */
function backupsCard() {
  const card = h('div', { class: 'card' }, h('h2', null, 'Backups'), h('p', { class: 'muted' }, 'Loading…'));
  /** @typedef {{ id: string, at: string, bytes: number, byHand: boolean }} Backup */
  const when = (/** @type {Backup} */ b) => {
    const at = new Date(b.at);
    return `${dateText(at, { weekday: 'long', day: 'numeric', month: 'long' })}, ${formatTime(at, state.status ? state.status.timeFormat : '24h')}`;
  };
  /** @param {Backup} b */
  const putBack = (b) => {
    const layer = h('div', { class: 'assistant-layer centre' });
    layer.append(h('div', { class: 'sheet' }, h('h2', null, 'Put this backup back?'), h('p', null, when(b)),
      h('p', { class: 'muted' }, 'Everything goes back to how it was then: lists, calendar, chores, notes, people and settings. Anything added or connected since goes. How things are now is backed up first, so you can change your mind.'),
      h('div', { class: 'row actions' }, h('button', { class: 'ghost', onClick: () => layer.remove() }, 'Cancel'), h('span', { class: 'spacer' }),
        h('button', { class: 'danger', onClick: async () => {
          layer.remove();
          const approval = await adminApproval();
          if (!approval) return;
          try {
            await api.restoreBackup(b.id, approval);
            // Grev Home restarts, and the page opens again by itself (changes.js).
            card.replaceChildren(h('h2', null, 'Backups'), h('p', { class: 'muted' }, 'Putting it back… Grev Home opens again in a moment.'));
          } catch (e) { toast(/** @type {Error} */ (e).message); }
        } }, 'Put it back'))));
    document.body.append(layer);
  };
  const load = async () => {
    /** @type {Backup[]} */
    let all;
    try { all = await api.backups(); } catch (e) { toast(/** @type {Error} */ (e).message); return; }
    const now = h('button', { class: 'primary', onClick: async () => {
      now.setAttribute('disabled', '');
      try { await api.makeBackup(); toast('Backed up'); } catch (e) { toast(/** @type {Error} */ (e).message); }
      load();
    } }, 'Back up now');
    card.replaceChildren(h('div', { class: 'row' }, h('h2', null, 'Backups'), h('span', { class: 'spacer' }), now),
      h('p', { class: 'muted' }, 'Grev Home backs up the family’s things each night and keeps a week of them, for when something gets deleted by mistake. They’re kept on this screen, so they can’t help if it’s lost or broken. Photos and files aren’t in them.'),
      all.length ? h('div', { class: 'record-list' }, ...all.map((b) => h('div', { class: 'record-row' },
        h('div', { class: 'record-main' }, h('div', { class: 'medium' }, when(b)), h('div', { class: 'small' }, `${b.byHand ? 'Made by hand' : 'Made overnight'} · ${(b.bytes / 1e6).toFixed(1)} MB`)),
        h('button', { onClick: () => putBack(b) }, 'Put back')))) : h('p', { class: 'muted' }, 'None yet. The first is made tonight.'));
  };
  load();
  return card;
}
