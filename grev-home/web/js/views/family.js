// @ts-check
// Household records: the message board, countdowns and birthdays, contacts, household info, rewards, plants,
// parcels, and (behind an admin's PIN) bills and medicines. One screen drives them all from the kind's fields.
import { api, unlocked } from '../api.js';
import { h, toast, textField, avatar, dateText } from '../ui.js';
import { dateField, numberField, timeField } from '../pickers.js';
import { emojiChoices } from '../emoji.js';
import { state, go } from '../main.js';
import { adminApproval } from '../admin.js';
import { qrCanvas } from '../qr.js';
import { drawingOf, voiceOf, heard, wordsOf } from '../note-media.js';
import { tileMoments } from '../tile-moments.js';
import { setScene } from '../tile-scenes.js';

/**
 * @typedef {{ id: string, kind: string, title: string, body: string | null, date: string | null, repeat: string, amount: number | null,
 *   memberId: string | null, pinned: boolean, done: boolean, extra: Record<string, string>, created: string, updated: string }} FamilyRecord
 * @typedef {{ key: string, label: string, kind?: 'text' | 'number' | 'choice' | 'emoji' | 'colour' | 'days' | 'member' | 'time' | 'times', options?: string[], max?: number }} ExtraField
 * @typedef {{ name: string, icon: string, blurb: string, add: string, titleLabel: string, titleMax?: number, body?: string,
 *   date?: string, dateRequired?: boolean, repeat?: boolean, amount?: string, money?: boolean, member?: string, pin?: boolean,
 *   extra?: ExtraField[], doneLabel?: string, locked?: boolean, empty: string }} KindInfo
 */

/** Weekdays as the agent numbers them (0 is Sunday), Monday first. */
const WEEKDAYS = /** @type {[string, string][]} */ ([['1', 'Mon'], ['2', 'Tue'], ['3', 'Wed'], ['4', 'Thu'], ['5', 'Fri'], ['6', 'Sat'], ['0', 'Sun']]);

const NOTE_COLOURS = ['#F7D046', '#FF9F1C', '#FF5C7A', '#3EE08F', '#2FC7FF', '#C9A7FF'];

/** @type {Record<string, KindInfo>} */
export const KINDS = {
  note: {
    name: 'Message board', icon: '📌', blurb: 'Notes for the whole family', add: '+ Note', titleLabel: 'Message', titleMax: 300,
    member: 'From', pin: true, date: 'Take down after (optional)',
    extra: [{ key: 'to', label: 'For (everyone, or just one person)', kind: 'member' }, { key: 'colour', label: 'Colour', kind: 'colour', options: NOTE_COLOURS }],
    empty: 'No notes yet. Leave one for the family.',
  },
  countdown: {
    name: 'Countdowns', icon: '🎂', blurb: 'Birthdays, holidays, big days', add: '+ Countdown', titleLabel: "What, e.g. Mia's birthday",
    date: 'Date', dateRequired: true, repeat: true, member: 'Whose (optional)',
    extra: [{ key: 'emoji', label: 'Picture', kind: 'emoji', options: ['🎂', '🎄', '✈️', '🎉', '💍', '🏖️', '🎃', '🎓', '⚽', '📅'] }],
    empty: 'Add birthdays, holidays and anything worth counting down to.',
  },
  contact: {
    name: 'Contacts', icon: '📇', blurb: 'Doctor, school, family, trades', add: '+ Contact', titleLabel: 'Name', body: 'Notes',
    extra: [
      { key: 'role', label: 'Who they are', kind: 'choice', options: ['Family', 'Emergency', 'Doctor', 'School', 'Trades', 'Friends', 'Other'] },
      { key: 'phone', label: 'Phone', max: 30 }, { key: 'email', label: 'Email', max: 80 }, { key: 'address', label: 'Address', max: 160 },
    ],
    empty: 'Keep important numbers here: the doctor, school, plumber, grandparents.',
  },
  info: {
    name: 'Household info', icon: '📋', blurb: 'Bin day, guest Wi-Fi, how-tos', add: '+ Info', titleLabel: 'Title, e.g. Bin day', body: 'Details',
    extra: [{ key: 'emoji', label: 'Picture', kind: 'emoji', options: ['🗑️', '📶', '🔥', '🚰', '🔌', '🐾', '🚗', '🔑', '📋', '🧺'] }],
    empty: 'Write down things everyone needs to know: bin days, the guest Wi-Fi, where the stopcock is.',
  },
  reward: {
    name: 'Rewards', icon: '🎁', blurb: 'Rewards to give, and points to spend', add: '+ Reward', titleLabel: 'Reward, e.g. Pick the film', amount: 'Cost in points',
    extra: [{ key: 'emoji', label: 'Picture', kind: 'emoji', options: ['🎬', '🍦', '🎮', '📱', '🛝', '🍕', '💷', '🧸', '🌙', '🎁'] }],
    empty: 'Add rewards the children can spend their chore points on.',
  },
  plant: {
    name: 'Garden & plants', icon: '🪴', blurb: 'Watering reminders', add: '+ Plant', titleLabel: 'Plant', date: 'Last watered', body: 'Notes',
    extra: [{ key: 'everyDays', label: 'Water every … days', kind: 'number', max: 3 }, { key: 'where', label: 'Where, e.g. Kitchen window', max: 40 }],
    doneLabel: '💧 Watered', empty: 'Add your plants and Grev will remind you when they need water.',
  },
  parcel: {
    name: 'Parcels', icon: '📦', blurb: 'Deliveries on the way', add: '+ Parcel', titleLabel: 'What is coming', date: 'Expected',
    extra: [{ key: 'carrier', label: 'Carrier, e.g. Royal Mail', max: 40 }, { key: 'tracking', label: 'Tracking number', max: 60 }],
    doneLabel: '✅ Arrived', empty: 'Note down parcels you are waiting for.',
  },
  alarm: {
    name: 'Alarms', icon: '⏰', blurb: 'Wake-up and school-run alarms', add: '+ Alarm', titleLabel: 'Label, e.g. Wake up',
    extra: [{ key: 'time', label: 'Time', kind: 'time' }, { key: 'days', label: 'Days (none chosen: every day)', kind: 'days' },
      { key: 'emoji', label: 'Picture', kind: 'emoji', options: ['⏰', '🌅', '🏫', '🚗', '💊', '🍳', '🛏️', '🏃'] }],
    doneLabel: '🔕 Turn off',
    empty: 'Set an alarm and Grev Home rings until someone taps Stop (or Snooze for 9 minutes), even on the lock screen.',
  },
  bag: {
    name: 'School bags', icon: '🎒', blurb: 'PE kit, library books, swimming', add: '+ Something to take', titleLabel: 'What, e.g. PE kit',
    member: 'Whose', body: 'Notes (optional)',
    extra: [{ key: 'days', label: 'Needed on', kind: 'days' }, { key: 'emoji', label: 'Picture', kind: 'emoji', options: ['🎒', '👟', '📚', '🏊', '🎻', '🍎', '💷', '🧥', '⚽', '🩰'] }],
    empty: 'Add what the children need to take on each day, like PE kit on Mondays. The Today screen says what to pack the evening before.',
  },
  reminder: {
    name: 'Reminders', icon: '🔔', blurb: 'A chime and a message at a time', add: '+ Reminder', titleLabel: 'Remind us to…, e.g. Call the dentist',
    date: 'Day', dateRequired: true, repeat: true, member: 'For (optional)', body: 'Details (optional)',
    extra: [{ key: 'time', label: 'Time', kind: 'time' }, { key: 'emoji', label: 'Picture', kind: 'emoji', options: ['🔔', '💊', '📞', '🦷', '🚗', '🎒', '🐾', '💧', '🏃', '🧺'] }],
    empty: 'Set a reminder and Grev Home chimes and shows it at that time, on any screen.',
  },
  bin: {
    name: 'Bin days', icon: '🗑️', blurb: 'Which bins go out when', add: '+ Bin', titleLabel: 'Bin, e.g. Recycling',
    date: 'Next collection', dateRequired: true, repeat: true,
    extra: [{ key: 'colour', label: 'Bin colour', kind: 'colour', options: ['#2F6FED', '#3EE08F', '#6B4423', '#9AA4B2', '#1F1F1F', '#8B5CF6', '#F7D046'] }],
    empty: 'Add your bins and how often they are collected. The lock screen reminds you the evening before.',
  },
  bill: {
    name: 'Bills', icon: '💷', blurb: 'Bills and subscriptions', add: '+ Bill', titleLabel: 'Bill, e.g. Council tax', amount: 'Amount (£)', money: true,
    date: 'Next due', repeat: true, body: 'Notes',
    extra: [{ key: 'provider', label: 'Who it is paid to', max: 60 }, { key: 'account', label: 'Account or reference', max: 60 }],
    doneLabel: '✅ Paid', locked: true, empty: 'Add bills and subscriptions. They are only shown after an admin enters their PIN.',
  },
  wish: {
    name: 'Wishlists', icon: '💝', blurb: 'Gift ideas, kept a surprise', add: '+ Wish', titleLabel: 'What, e.g. Lego Technic car', member: 'Whose wish',
    body: 'Notes, e.g. size or colour (optional)',
    extra: [{ key: 'price', label: 'About how much (optional)', max: 20 }, { key: 'link', label: 'Where to get it (optional)', max: 600 },
      { key: 'emoji', label: 'Picture', kind: 'emoji', options: ['🎁', '🧸', '🎮', '📚', '👕', '👟', '⚽', '🎨', '🎧', '🚲', '💄', '🧩'] }],
    empty: 'Everyone can add what they’d like. Others can mark a wish as bought, and it stays a surprise: whoever wished for it never sees.',
  },
  medication: {
    name: 'Medicines', icon: '💊', blurb: 'Doses and times', add: '+ Medicine', titleLabel: 'Medicine', member: 'For', body: 'Notes',
    extra: [{ key: 'dose', label: 'Dose, e.g. 5ml', max: 40 }, { key: 'times', label: 'When, e.g. with food', max: 60 }, { key: 'stock', label: 'How many left, e.g. 28 tablets', max: 20 },
      { key: 'remind', label: 'Remind us at (the screen says who for, not what)', kind: 'times' }],
    locked: true, empty: 'Add medicines and when to take them. They are only shown after an admin enters their PIN.',
  },
};

/** Open the screen for one kind of record. @param {string} kind */
export function openRecords(kind) { go('records', kind); }

const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
/** @param {string} day */
export const daysFrom = (day) => Math.round((Date.parse(day) - Date.parse(todayKey())) / 86400000);
/** @param {string} day */
const shortDate = (day) => dateText(new Date(day), { weekday: 'short', day: 'numeric', month: 'short' });

/** "today", "tomorrow", "in 5 days", "2 days ago". @param {number} d */
export function inDays(d) {
  return d === 0 ? 'today' : d === 1 ? 'tomorrow' : d === -1 ? 'yesterday' : d > 0 ? `in ${d} days` : `${-d} days ago`;
}

/** @param {string | null} id */
const memberOf = (id) => (state.status && id ? state.status.members.find((m) => m.grevId === id) || null : null);

/**
 * The family's own birthdays in the next so many days, like the countdowns people add. Anyone with a birthday countdown already is left out.
 * @param {number} days @param {FamilyRecord[]} already @returns {{ days: number, due: string, record: FamilyRecord }[]}
 */
export function birthdaysAhead(days, already) {
  const [year, month, day] = todayKey().split('-').map(Number);
  return (state.status ? state.status.members : []).flatMap((m) => {
    if (!m.birthday || already.some((r) => r.kind === 'countdown' && /birthday|\bturns\b/i.test(r.title) && (r.memberId === m.grevId || r.title.toLowerCase().includes(m.name.toLowerCase())))) return [];
    const [born, mm, dd] = m.birthday.split('-').map(Number);
    const next = mm > month || (mm === month && dd >= day) ? year : year + 1;
    const leap = mm === 2 && dd === 29 && new Date(next, 1, 29).getMonth() !== 1;
    const due = `${next}-${leap ? '02-28' : m.birthday.slice(5)}`;
    const left = daysFrom(due);
    // Only a child's age is said.
    const title = m.role === 'child' && born > 1900 ? `${m.name} turns ${next - born}` : `${m.name}’s birthday`;
    return left > days ? [] : [{ days: left, due, record: { id: '', kind: 'countdown', title, body: null, date: due, repeat: 'yearly', amount: null, memberId: m.grevId, pinned: false, done: false, extra: { emoji: '🎂' }, created: '', updated: '' } }];
  });
}

/** A code for a phone to scan, that rings the number: this screen can't make calls. @param {string} name @param {string} number */
function callSheet(name, number) {
  const layer = h('div', { class: 'assistant-layer centre', onClick: (/** @type {Event} */ e) => { if (e.target === layer) layer.remove(); } });
  layer.append(h('div', { class: 'sheet call-sheet' }, h('h2', null, `📞 ${name}`), h('div', { class: 'em-phone' }, number),
    h('div', { class: 'photo-code' }, qrCanvas(`tel:${number.replace(/[^\d+]/g, '')}`, 260)),
    h('p', { class: 'muted' }, 'Point your phone’s camera at the code to ring, or type the number.'),
    h('div', { class: 'row actions' }, h('span', { class: 'spacer' }), h('button', { class: 'primary', onClick: () => layer.remove() }, 'Done'))));
  document.body.append(layer);
}

/** Ask an admin to unlock bills and medicines. @returns {Promise<boolean>} */
async function unlockProtected() {
  const approval = await adminApproval();
  if (!approval) return false;
  try { await api.unlockRecords(approval); return true; } catch (e) { toast(/** @type {Error} */ (e).message); return false; }
}

/** @param {HTMLElement} root */
export function renderRecords(root) {
  const kind = state.part;
  const info = KINDS[kind];
  /** @type {{ record: FamilyRecord, due: string | null }[]} */
  let rows = [];
  /** @type {any} */
  let extras = null;
  /** Rewards still to be given. @type {{ memberId: string, reward: string, count: number, fromId: string | null, for: string[] }[]} */
  let owed = [];
  /** Wishes, to show beside birthdays. @type {FamilyRecord[]} */
  let wishes = [];
  /** Today's doses. @type {{ id: string, memberId: string | null, time: string, taken: boolean }[]} */
  let doses = [];
  const body = h('div', { class: 'organiser-body records-body' });
  const lockButton = h('span');

  async function load() {
    if (info.locked && !unlocked()) {
      body.replaceChildren(h('div', { class: 'locked-panel' }, h('div', { class: 'icon' }, '🔒'), h('h2', null, `${info.name} are locked`),
        h('p', { class: 'muted' }, 'An admin needs to enter their PIN. They lock again after ten minutes.'),
        h('button', { class: 'primary', onClick: async () => { if (await unlockProtected()) load(); } }, 'Unlock')));
      lockButton.replaceChildren();
      return;
    }
    try {
      const data = await api.records(kind);
      if (kind === 'reward') owed = await api.owedRewards();
      if (kind === 'countdown') wishes = (await api.records('wish').catch(() => ({ records: [] }))).records.map((/** @type {any} */ x) => x.record);
      if (kind === 'medication') doses = await api.doses().catch(() => []);
      rows = data.records; extras = data;
      if (kind === 'countdown') {
        rows = [...rows, ...birthdaysAhead(366, rows.map((x) => x.record))].sort((a, b) => Number(b.record.pinned) - Number(a.record.pinned) || (a.due || '9').localeCompare(b.due || '9'));
      }
    } catch (e) {
      if (/** @type {any} */ (e).status === 403) { load(); return; }
      toast(/** @type {Error} */ (e).message);
    }
    lockButton.replaceChildren(info.locked ? h('button', { onClick: async () => { await api.lockRecords(); load(); } }, '🔒 Lock') : '');
    paint();
  }

  function paint() {
    /** @param {(HTMLElement | null)[]} parts */
    const show = (...parts) => body.replaceChildren(.../** @type {HTMLElement[]} */ (parts.filter(Boolean)));
    if (!rows.length) { show(rewardsOwed(), rewardHead(), h('p', { class: 'muted empty' }, info.empty), rewardHistory()); return; }
    if (kind === 'note') {
      show(h('div', { class: 'notes-board' }, ...rows.map(({ record }) => noteCard(record))));
      return;
    }
    show(rewardsOwed(), rewardHead(), h('div', { class: 'record-list' }, ...rows.map(({ record, due }) => recordRow(record, due))), rewardHistory());
  }

  /** @param {FamilyRecord} r */
  function noteCard(r) {
    const who = memberOf(r.memberId);
    const to = r.extra.to ? memberOf(r.extra.to) : null;
    return h('button', { class: `note-card${r.pinned ? ' pinned' : ''}${r.done ? ' read' : ''}`, style: { background: r.extra.colour || NOTE_COLOURS[0] }, onClick: () => editor(r) },
      r.pinned ? h('span', { class: 'pin' }, '📌') : null,
      r.extra.private ? h('div', { class: 'note-to' }, '🔒 Only you') : null,
      to ? h('div', { class: 'note-to' }, `💌 For ${to.name}${r.done ? ' (read)' : ''}`) : null,
      drawingOf(r), h('div', { class: 'note-text' }, wordsOf(r)),
      // One for somebody else is theirs to hear.
      to && state.member?.grevId !== to.grevId && state.member?.grevId !== r.memberId ? (r.extra.voice ? '🎙️ A voice message' : '') : voiceOf(r, () => heard(r, load)),
      h('div', { class: 'note-meta' }, who ? `— ${who.name}` : '', r.date ? ` · until ${shortDate(r.date)}` : ''));
  }

  /** @param {FamilyRecord} r @param {string | null} due */
  function recordRow(r, due) {
    const who = memberOf(r.memberId);
    const d = due ? daysFrom(due) : null;
    /** @type {(string | null)[]} */
    const bits = [];
    if (kind === 'countdown' && due && d !== null) bits.push(`${shortDate(due)} · ${inDays(d)}`);
    if (kind === 'plant') bits.push(due && d !== null ? (d <= 0 ? `Needs water ${d === 0 ? 'today' : `(${-d} days late)`}` : `Water ${inDays(d)}`) : 'No schedule', r.extra.where || null);
    if (kind === 'parcel') bits.push(r.done ? 'Arrived' : due && d !== null ? `Expected ${inDays(d)}` : null, r.extra.carrier || null, r.extra.tracking || null);
    if (kind === 'bill') bits.push(r.amount !== null ? `£${r.amount.toFixed(2)}` : null, due && d !== null ? `due ${inDays(d)}` : null, r.repeat !== 'none' ? r.repeat : null, r.extra.provider || null);
    if (kind === 'contact') bits.push(r.extra.role || null, r.extra.phone || null, r.extra.email || null);
    if (kind === 'reward') bits.push(`${r.amount} points`);
    if (kind === 'alarm') bits.push(r.done ? 'Off' : r.extra.time || null, r.extra.days ? WEEKDAYS.filter(([d]) => r.extra.days.split(',').includes(d)).map(([, label]) => label).join(', ') : 'Every day');
    if (kind === 'bag') bits.push(WEEKDAYS.filter(([d]) => (r.extra.days || '').split(',').includes(d)).map(([, label]) => label).join(', ') || null, who ? who.name : null);
    if (kind === 'wish') {
      const buyer = r.done ? memberOf(r.extra.boughtBy || null) : null;
      bits.push(who ? `For ${who.name}` : 'For anyone', r.extra.price ? (/^\d+(\.\d\d?)?$/.test(r.extra.price) ? `£${r.extra.price}` : r.extra.price) : null, r.done ? `🛍️ Bought${buyer ? ` by ${buyer.name}` : ''}` : null);
    }
    if (kind === 'countdown' && r.memberId && wishes.some((w) => w.memberId === r.memberId)) bits.push(`🎁 ${wishes.filter((w) => w.memberId === r.memberId).length} on their wishlist`);
    if (kind === 'medication') bits.push(who ? `For ${who.name}` : null, r.extra.dose || null, r.extra.times || null, r.extra.stock ? `${/^\d+/.test(r.extra.stock) && parseInt(r.extra.stock, 10) <= 5 ? '⚠️ only ' : ''}${r.extra.stock} left` : null);
    if (kind === 'info' && r.body) bits.push(r.body.length > 90 ? `${r.body.slice(0, 90)}…` : r.body);
    const icon = r.extra.emoji || info.icon;
    const urgent = d !== null && !r.done && ((kind === 'plant' && d <= 0) || (kind === 'bill' && d <= 3) || (kind === 'countdown' && d <= 7));
    return h('div', { class: r.done ? 'record-row done' : urgent ? 'record-row urgent' : 'record-row' },
      kind === 'countdown' && d !== null ? h('div', { class: 'countdown-days' }, h('b', null, String(Math.max(0, d))), d === 1 ? 'day' : 'days') : h('span', { class: 'icon' }, icon),
      h('button', { class: 'record-main', onClick: () => (r.id ? editor(r) : toast('That’s from their profile: change it in Settings → Family.')) },
        h('div', { class: 'medium' }, `${kind === 'countdown' ? `${icon} ` : ''}${r.title}`),
        h('div', { class: 'small' }, bits.filter(Boolean).join(' · ')),
        kind === 'contact' && r.extra.address ? h('div', { class: 'small' }, r.extra.address) : null),
      who && kind !== 'medication' ? avatar(who) : null,
      kind === 'contact' && r.extra.phone ? h('button', { onClick: () => callSheet(r.title, r.extra.phone) }, '📞 Call') : null,
      ...(kind === 'medication' ? doses.filter((d) => d.id === r.id).map((d) => h('button', { class: d.taken ? 'choice on' : 'choice', 'aria-pressed': String(d.taken), onClick: async () => {
        try { await api.takeDose(d.id, d.time, !d.taken); } catch (e) { toast(/** @type {Error} */ (e).message); }
        load();
      } }, `${d.taken ? '✓ Taken' : 'Take'} ${d.time}`)) : []),
      kind === 'reward' ? h('button', { class: 'primary', onClick: () => spend(r) }, 'Spend') : null,
      // Only someone else, unlocked, can mark a wish bought: whoever wished for it never knows.
      kind === 'wish' && state.member && state.member.grevId !== r.memberId
        ? h('button', { class: r.done ? '' : 'primary', onClick: async () => {
          try { await api.completeRecord(r.id); toast(r.done ? `${r.title}: not bought` : `${r.title}: bought 🤫`); } catch (e) { toast(/** @type {Error} */ (e).message); }
          load();
        } }, r.done ? '↩ Not bought' : '🛍️ Bought it') : null,
      info.doneLabel && !(kind === 'parcel' && r.done) ? (() => {
        const label = kind === 'alarm' && r.done ? '🔔 Turn on' : /** @type {string} */ (info.doneLabel);
        return h('button', { onClick: async () => { await api.completeRecord(r.id); toast(`${r.title}: ${label}`); load(); } }, label);
      })() : null);
  }

  // ---- rewards: those still to be given, points balances, spending and history ----
  function rewardsOwed() {
    if (kind !== 'reward') return null;
    return h('div', { class: 'rewards-owed' }, h('h2', null, '🎁 To give'),
      owed.length ? h('div', { class: 'record-list' }, ...owed.map((o) => {
        const who = memberOf(o.memberId);
        const from = o.fromId ? memberOf(o.fromId) : null;
        return h('div', { class: 'record-row' }, who ? avatar(who) : null,
          h('div', { class: 'record-main' }, h('div', { class: 'medium' }, o.reward, o.count > 1 ? h('b', { class: 'stack' }, `×${o.count}`) : null),
            h('div', { class: 'small' }, `${who ? who.name : 'Someone'} · ${o.for.join(', ')}`)),
          h('button', { onClick: () => chooseGiver(o) }, ...(from ? ['From ', avatar(from), from.name] : ['Who’s it from?'])),
          h('button', { class: 'primary', onClick: async () => {
            try { await api.gaveReward(o.memberId, o.reward); toast(`${who ? who.name : 'They'} had ${o.reward}`); } catch (e) { toast(/** @type {Error} */ (e).message); }
            load();
          } }, o.count > 1 ? '✓ Gave one' : '✓ Given'));
      })) : h('p', { class: 'muted' }, 'Nothing to give. Rewards show here when they’re earned or bought with points.'));
  }
  /** @param {{ memberId: string, reward: string, fromId: string | null }} o */
  function chooseGiver(o) {
    const layer = h('div', { class: 'assistant-layer centre' });
    const choose = (/** @type {string | null} */ id) => async () => {
      layer.remove();
      try { await api.rewardFrom(o.memberId, o.reward, id); } catch (e) { toast(/** @type {Error} */ (e).message); }
      load();
    };
    layer.append(h('div', { class: 'sheet' }, h('h2', null, o.reward), h('p', { class: 'muted' }, 'Who’s it from?'),
      h('div', { class: 'choices' }, ...(state.status ? state.status.members : []).filter((m) => m.grevId !== o.memberId)
        .map((m) => h('button', { class: m.grevId === o.fromId ? 'choice on' : 'choice', onClick: choose(m.grevId) }, avatar(m), m.name)),
        h('button', { class: o.fromId ? 'choice' : 'choice on', onClick: choose(null) }, 'Anyone')),
      h('div', { class: 'row actions' }, h('button', { class: 'ghost', onClick: () => layer.remove() }, 'Cancel'))));
    document.body.append(layer);
  }
  function rewardHead() {
    if (kind !== 'reward' || !extras || !state.status) return null;
    const balances = /** @type {{ memberId: string, earned: number, spent: number, balance: number }[]} */ (extras.balances);
    return h('div', { class: 'points-row' }, ...balances.filter((b) => b.earned > 0 || memberOf(b.memberId)?.role === 'child').map((b) => {
      const m = memberOf(b.memberId);
      return m ? h('div', { class: 'points-card' }, avatar(m, true), h('div', { class: 'medium' }, m.name), h('div', { class: 'big' }, String(b.balance)), h('div', { class: 'small' }, 'points to spend')) : null;
    }).filter(Boolean));
  }
  function rewardHistory() {
    if (kind !== 'reward' || !extras || !extras.redemptions.length) return null;
    return h('div', { class: 'reward-history' }, h('h3', null, 'Spent recently'),
      ...extras.redemptions.slice(0, 10).map((/** @type {any} */ x) => h('div', { class: 'small history-line' },
        `${dateText(new Date(x.at), { day: 'numeric', month: 'short' })} · ${memberOf(x.memberId)?.name || 'Someone'} · ${x.reward} (${x.points} points)`,
        h('button', { class: 'ghost small-button', onClick: async () => {
          const approval = await adminApproval(); if (!approval) return;
          try { await api.undoRedeem(x.id, approval); toast('Points given back'); load(); } catch (e) { toast(/** @type {Error} */ (e).message); }
        } }, 'Undo'))));
  }
  /** @param {FamilyRecord} reward */
  function spend(reward) {
    const members = (state.status ? state.status.members : []).filter((m) => m.role === 'child');
    const layer = h('div', { class: 'assistant-layer centre' });
    const close = () => layer.remove();
    layer.append(h('div', { class: 'sheet' }, h('h2', null, `${reward.extra.emoji || '🏆'} ${reward.title}`), h('p', { class: 'muted' }, `Costs ${reward.amount} points. Who is spending?`),
      h('div', { class: 'choices' }, ...(members.length ? members : (state.status ? state.status.members : [])).map((m) => h('button', { class: 'choice', onClick: async () => {
        close();
        const approval = await adminApproval(); if (!approval) return;
        try { await api.redeem(reward.id, m.grevId, approval); toast(`🎉 ${m.name}: ${reward.title}!`); load(); } catch (e) { toast(/** @type {Error} */ (e).message); }
      } }, avatar(m), m.name))),
      h('div', { class: 'row actions' }, h('button', { class: 'ghost', onClick: close }, 'Cancel'))));
    document.body.append(layer);
  }

  // ---- editor ----
  /** @param {FamilyRecord | null} record */
  function editor(record) {
    const data = {
      title: record ? record.title : '', body: record ? record.body : null, date: record ? record.date : (kind === 'plant' || kind === 'reminder' ? todayKey() : null),
      repeat: record ? record.repeat : (kind === 'countdown' ? 'yearly' : kind === 'bill' ? 'monthly' : kind === 'bin' ? 'fortnightly' : 'none'),
      amount: record ? record.amount : null, memberId: record ? record.memberId : (kind === 'note' && state.member ? state.member.grevId : null),
      pinned: record ? record.pinned : false, extra: /** @type {Record<string, string>} */ ({ ...(record ? record.extra : {}) }),
    };
    if (kind === 'note' && !data.extra.colour) data.extra.colour = NOTE_COLOURS[Math.floor(Math.random() * NOTE_COLOURS.length)];
    if (kind === 'reminder' && !record) data.extra.time = `${String((new Date().getHours() + 1) % 24).padStart(2, '0')}:00`; // without one it never chimes
    const layer = h('div', { class: 'assistant-layer centre' });
    const close = () => layer.remove();
    /** @type {(HTMLElement | null)[]} */
    const fields = [];
    fields.push(textField({ value: data.title, placeholder: info.titleLabel, maxLength: info.titleMax || 80, onChange: (v) => { data.title = v; } }).el);
    if (info.amount) {
      fields.push(h('label', null, info.amount), numberField({ title: info.amount, value: data.amount, decimals: info.money, unit: (n) => (info.money ? `£${n.toFixed(2)}` : String(n)),
        onChange: (n) => { data.amount = n; } }));
    }
    if (info.date) {
      fields.push(h('label', null, info.date), dateField({ title: info.date, value: data.date, optional: !info.dateRequired, onChange: (v) => { data.date = v; } }).el);
    }
    if (info.repeat) {
      const repeats = h('div', { class: 'choices' });
      const paint = () => repeats.replaceChildren(...[['none', 'Once'], ['weekly', 'Every week'], ['fortnightly', 'Every 2 weeks'], ['monthly', 'Every month'], ['yearly', 'Every year']].map(([k, label]) =>
        h('button', { class: data.repeat === k ? 'choice on' : 'choice', onClick: () => { data.repeat = k; paint(); } }, label)));
      paint();
      fields.push(h('label', null, 'Repeats'), repeats);
    }
    for (const f of info.extra || []) {
      if (f.kind === 'time') {
        fields.push(h('label', null, f.label), timeField({ title: f.label, value: /^\d\d:\d\d$/.test(data.extra[f.key]) ? data.extra[f.key] : null, onChange: (v) => { data.extra[f.key] = v || ''; } }));
        continue;
      }
      if (f.kind === 'times') {
        const box = h('div', { class: 'remind-times' });
        const times = () => (data.extra[f.key] || '').split(',').filter(Boolean);
        const keep = (/** @type {string[]} */ all) => { data.extra[f.key] = all.join(','); };
        const paint = () => box.replaceChildren(...times().map((t, i) => h('div', { class: 'row' },
          timeField({ title: f.label, value: t, onChange: (v) => { const all = times(); all[i] = v || all[i]; keep(all); } }),
          h('button', { class: 'ghost', 'aria-label': `No reminder at ${t}`, onClick: () => { keep(times().filter((_, n) => n !== i)); paint(); } }, '✕'))),
        times().length < 8 ? h('button', { class: 'choice', onClick: () => { keep([...times(), ['08:00', '20:00', '13:00', '18:00', '10:00', '16:00', '22:00', '06:00', '12:00'].find((t) => !times().includes(t)) || '08:00']); paint(); } }, '+ Add a time') : '');
        paint();
        fields.push(h('label', null, f.label), box);
        continue;
      }
      if (f.kind === 'number') {
        fields.push(h('label', null, f.label), numberField({ title: f.label, value: Number(data.extra[f.key]) || null, min: 1, max: 10 ** (f.max || 3) - 1, none: 'Not set', onChange: (n) => { data.extra[f.key] = n === null ? '' : String(n); } }));
        continue;
      }
      if (f.kind === 'days') {
        const box = h('div', { class: 'choices' });
        const chosen = () => new Set((data.extra[f.key] || '').split(',').filter(Boolean));
        const paint = () => box.replaceChildren(...WEEKDAYS.map(([d, label]) => h('button', {
          class: chosen().has(d) ? 'choice on' : 'choice',
          onClick: () => { const set = chosen(); if (set.has(d)) set.delete(d); else set.add(d); data.extra[f.key] = WEEKDAYS.map(([x]) => x).filter((x) => set.has(x)).join(','); paint(); },
        }, label)));
        paint();
        fields.push(h('label', null, f.label), box);
        continue;
      }
      if (f.kind === 'member' && state.status) {
        const box = h('div', { class: 'choices' });
        const paint = () => box.replaceChildren(
          h('button', { class: !data.extra[f.key] ? 'choice on' : 'choice', onClick: () => { data.extra[f.key] = ''; paint(); } }, 'Everyone'),
          ...(/** @type {NonNullable<typeof state.status>} */ (state.status)).members.map((m) => h('button', {
            class: data.extra[f.key] === m.grevId ? 'choice on' : 'choice', onClick: () => { data.extra[f.key] = m.grevId; paint(); },
          }, avatar(m), m.name)));
        paint();
        fields.push(h('label', null, f.label), box);
        continue;
      }
      if (f.kind === 'emoji') {
        fields.push(h('label', null, f.label), emojiChoices({ value: data.extra[f.key], suggested: f.options || [], onPick: (e) => { data.extra[f.key] = e; } }));
        continue;
      }
      if (f.kind === 'choice' || f.kind === 'colour') {
        const box = h('div', { class: f.kind === 'colour' ? 'choices swatches' : 'choices' });
        const paint = () => box.replaceChildren(...(f.options || []).map((o) => h('button', {
          class: data.extra[f.key] === o ? 'choice on' : 'choice', style: f.kind === 'colour' ? { background: o } : null,
          onClick: () => { data.extra[f.key] = data.extra[f.key] === o ? '' : o; paint(); },
        }, f.kind === 'colour' ? '' : o)));
        paint();
        fields.push(h('label', null, f.label), box);
      } else {
        fields.push(textField({ value: data.extra[f.key] || '', placeholder: f.label, maxLength: f.max || 60, multiline: (f.max || 0) > 500, onChange: (v) => { data.extra[f.key] = v; } }).el);
      }
    }
    if (info.member && state.status) {
      const people = h('div', { class: 'choices' });
      const paint = () => people.replaceChildren(...(/** @type {NonNullable<typeof state.status>} */ (state.status)).members.map((m) =>
        h('button', { class: data.memberId === m.grevId ? 'choice on' : 'choice', onClick: () => { data.memberId = data.memberId === m.grevId ? null : m.grevId; paint(); } }, avatar(m), m.name)));
      paint();
      fields.push(h('label', null, info.member), people);
    }
    if (info.body) fields.push(textField({ value: data.body || '', placeholder: info.body, maxLength: 1000, multiline: true, onChange: (v) => { data.body = v || null; } }).el);
    if (info.pin) {
      const pin = h('button', { class: data.pinned ? 'choice on' : 'choice', onClick: () => { data.pinned = !data.pinned; pin.className = data.pinned ? 'choice on' : 'choice'; } }, '📌 Pin to the top');
      fields.push(pin);
    }
    if (kind === 'note' && state.member) {
      const only = h('button');
      const paint = () => { only.className = data.extra.private ? 'choice on' : 'choice'; };
      only.append('🔒 Only me');
      only.addEventListener('click', () => { data.extra.private = data.extra.private ? '' : '1'; paint(); });
      paint();
      fields.push(only);
    }
    const save = async () => {
      if (!data.title.trim()) { toast(kind === 'note' ? 'Write the message.' : 'Give it a name.'); return; }
      try {
        if (record) await api.saveRecord(record.id, data); else await api.addRecord(kind, data);
        close(); toast('Saved'); await load();
      } catch (e) { toast(/** @type {Error} */ (e).message); }
    };
    layer.append(h('div', { class: 'sheet record-editor' },
      h('h2', null, record ? `${info.icon} ${kind === 'note' ? 'Note' : record.title}` : `${info.icon} ${info.add.replace('+ ', 'New ')}`),
      ...fields,
      h('div', { class: 'row actions' },
        h('button', { class: 'primary', onClick: save }, 'Save'),
        record ? h('button', { class: 'danger', onClick: async () => {
          try { await api.removeRecord(record.id); } catch (e) { toast(/** @type {Error} */ (e).message); return; }
          close();
          // A bought wish can't come back without giving it away, and a note's drawing or recording goes with it.
          if ((kind === 'wish' && record.done) || record.extra.drawing || record.extra.voice) toast('Removed');
          else {
            const { title, body: words, date, repeat, amount, memberId, pinned, done, extra } = record;
            toast(`${kind === 'note' ? 'Taken down' : `${title} removed`}`, { label: 'Undo', run: async () => {
              try { await api.addRecord(kind, { title, body: words, date, repeat, amount, memberId, pinned, done, extra }); } catch (e) { toast(/** @type {Error} */ (e).message); }
              if (body.isConnected) load();
            } });
          }
          load();
        } }, kind === 'note' ? 'Take down' : 'Delete') : null,
        h('button', { class: 'ghost', onClick: close }, 'Cancel'))));
    document.body.append(layer);
  }

  root.append(h('div', { class: 'screen' },
    h('div', { class: 'topbar' },
      h('span', { class: 'title' }, info.name),
      h('span', { class: 'spacer' }),
      lockButton,
      h('button', { class: 'primary', onClick: () => { if (info.locked && !unlocked()) { load(); return; } editor(null); } }, info.add)),
    body));
  load();
}

/** In an emergency: who to call and the things everyone needs to know. @param {HTMLElement} root */
export function renderEmergency(root) {
  const body = h('div', { class: 'organiser-body emergency-body' });
  const load = async () => {
    try {
      const [contacts, info] = await Promise.all([api.records('contact'), api.records('info')]);
      const order = ['Emergency', 'Doctor', 'Family', 'School', 'Trades', 'Friends', 'Other'];
      const people = /** @type {FamilyRecord[]} */ (contacts.records.map((/** @type {any} */ x) => x.record))
        .filter((c) => c.extra.phone).sort((a, b) => (order.indexOf(a.extra.role || 'Other') - order.indexOf(b.extra.role || 'Other')));
      const notes = /** @type {FamilyRecord[]} */ (info.records.map((/** @type {any} */ x) => x.record));
      body.replaceChildren(
        h('div', { class: 'emergency-banner' },
          h('div', { class: 'em-number' }, '999'),
          h('div', null, h('div', { class: 'medium' }, 'Fire, police, ambulance or coastguard'), h('div', { class: 'small' }, '112 also works across Europe. Stay calm, say where you are, and stay on the line.'))),
        h('div', { class: 'em-row' },
          h('div', { class: 'em-small' }, h('b', null, '111'), h('span', null, 'NHS: urgent but not an emergency')),
          h('div', { class: 'em-small' }, h('b', null, '101'), h('span', null, 'Police: not an emergency')),
          h('div', { class: 'em-small' }, h('b', null, '105'), h('span', null, 'Power cut'))),
        h('h3', { class: 'device-group' }, 'Family contacts'),
        people.length ? h('div', { class: 'em-contacts' }, ...people.map((c) => h('button', { class: 'em-contact', onClick: () => callSheet(c.title, c.extra.phone) },
          h('div', { class: 'small muted' }, c.extra.role || 'Contact'), h('div', { class: 'medium' }, c.title), h('div', { class: 'em-phone' }, `📞 ${c.extra.phone}`))))
          : h('p', { class: 'muted' }, 'Add contacts with phone numbers in Family → Contacts (choose "Emergency" for the most important).'),
        h('h3', { class: 'device-group' }, 'Good to know'),
        notes.length ? h('div', { class: 'record-list' }, ...notes.map((n) => h('div', { class: 'record-row' }, h('span', { class: 'icon' }, n.extra.emoji || '🏠'),
          h('div', { class: 'record-main' }, h('div', { class: 'medium' }, n.title), n.body ? h('div', { class: 'small' }, n.body) : null))))
          : h('p', { class: 'muted' }, 'Add things like where the stopcock and fuse box are in House → Household info.'));
    } catch (e) { toast(/** @type {Error} */ (e).message); }
  };
  root.append(h('div', { class: 'screen' },
    h('div', { class: 'topbar' },
      h('span', { class: 'title' }, 'Emergency'),
      h('span', { class: 'spacer' })),
    body));
  load();
}

/** The family hub: every household tool in one place. @param {HTMLElement} root */
export function renderHub(root) {
  /** Each tile's animation is the one its own tile has on the other pages. @type {Record<string, string>} */
  const motion = { note: 'notes', reminder: 'reminders', alarm: 'alarms', countdown: 'week', wish: 'wishes', bin: 'bins', bag: 'bags', contact: 'contacts', reward: 'rewards', plant: 'plants', parcel: 'parcels', bill: 'bills', medication: 'medicines' };
  const order = ['note', 'reminder', 'alarm', 'countdown', 'wish', 'bin', 'bag', 'contact', 'info', 'reward', 'plant', 'parcel', 'bill', 'medication'];
  const tiles = h('div', { class: 'tiles hub-tiles' },
      h('button', { class: 'tile launch emergency-tile', 'data-tile': 'emergency', onClick: () => go('emergency') },
        h('span', { class: 'icon' }, '🚨'), h('div', { class: 'medium' }, 'Emergency'), h('div', { class: 'small' }, 'Who to call, what to know')),
      h('button', { class: 'tile launch', 'data-tile': 'recipes', onClick: () => go('meals', 'ours') },
        h('span', { class: 'icon' }, '📖'), h('div', { class: 'medium' }, 'Recipes'), h('div', { class: 'small' }, 'Your family’s meals')),
      ...order.map((k) => {
      const info = KINDS[k];
      return h('button', { class: 'tile launch', 'data-tile': motion[k] || k, onClick: () => openRecords(k) },
        h('span', { class: 'icon' }, info.icon), h('div', { class: 'medium' }, info.name), h('div', { class: 'small' }, info.locked ? `🔒 ${info.blurb}` : info.blurb));
    }));
  for (const el of tiles.children) if (el instanceof HTMLElement) setScene(el, el.dataset.tile || '');
  root.append(h('div', { class: 'screen' },
    h('div', { class: 'topbar' },
      h('span', { class: 'title' }, 'Family hub'),
      h('span', { class: 'spacer' })),
    tiles));
  return tileMoments(tiles);
}
