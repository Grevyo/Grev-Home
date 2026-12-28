// @ts-check
// What's going on behind a tile that opens something: today's date on Calendar, what's left on Lists, a running timer.
// Each tile also has its own choices of what to say (tiles.js shows them when it's held).
import { api } from './api.js';
import { h, formatTime } from './ui.js';
import { state } from './main.js';
import { startOfDay, addDays, dayKey, eventStart, eventEnd, loadEvents, parseDay } from './cal.js';
import { isPlaying, nowPlaying } from './player.js';
import { boardPicture } from './views/whiteboard.js';
import { timerSummaries } from './views/kitchen.js';

/** @typedef {{ icon?: Node | string, text?: string, on?: boolean, photo?: string }} Live what to show instead of the tile's own; on: it's happening now; photo: a picture to fill it with */
/** @typedef {Record<string, string>} Look */
/** @typedef {import('./tile-look.js').Choice} Choice */
/** @typedef {{ every: number, now: (look: Look) => Promise<Live> | Live, choices?: (look: Look) => Choice[] }} LiveTile every: how often to look, in seconds */
/** @param {number} n @param {string} one @param {string} [many] */
const some = (n, one, many) => `${n} ${n === 1 ? one : many || `${one}s`}`;
/** The first few, then how many more. @param {string[]} names @param {number} [most] */
const few = (names, most = 3) => names.slice(0, most).join(', ') + (names.length > most ? ` +${names.length - most}` : '');

/** A page from a tear-off calendar. @param {string} top @param {string | number} big @param {string} [colour] */
export const page = (top, big, colour) => h('span', { class: 'tear-off' }, h('b', { style: colour ? { background: colour } : {} }, top), h('span', null, String(big)));

const members = () => (state.status ? state.status.members : []);
const nameOf = (/** @type {string} */ id) => (members().find((m) => m.grevId === id) || { name: '' }).name;
const clock = (/** @type {Date} */ date) => formatTime(date, state.status ? state.status.timeFormat : '24h');
/** The things picked from a choice of several, or null for all of them. @param {Look} look @param {string} what */
export const picked = (look, what) => (look[what] ? look[what].split(',') : null);
/** Choosing people. @param {string} title @param {[string, string][]} [more] @returns {Choice} */
export const whoChoice = (title, more = []) => ['who', title, [['', 'Everyone'], ...members().map((m) => /** @type {[string, string]} */ ([m.grevId, m.name])), ...more], 'many'];
/** @param {Look} look @param {string | null} id */
const wants = (look, id) => { const who = picked(look, 'who'); return !who || (!!id && who.includes(id)); };
/** @param {number} pence */
const pounds = (pence) => `£${(pence / 100).toFixed(2)}`;
/** Today's plans that aren't over, and tomorrow's first if there are none. */
async function plans() {
  const today = startOfDay(new Date());
  return (await loadEvents(today, addDays(today, 2))).filter((e) => !e.shift && eventEnd(e).getTime() > Date.now());
}

/** What was there last time, for choosing from. @type {{ lists: any[], devices: any[], stations: import('./player.js').Station[] }} */
export const known = { lists: [], devices: [], stations: [] };
const PAGES = { blue: '#2f6fd0', green: '#2f9a5f', purple: '#7a4fc0', orange: '#d97a22', black: '#2b3048' };

/** The next record of one kind that's due. @param {string} kind @returns {LiveTile} */
const due = (kind) => ({
  every: 300,
  choices: () => [['tell', 'Underneath', [['', 'What’s next'], ['off', 'What it’s for']]]],
  now: async ({ tell }) => {
    const next = tell === 'off' ? [] : (await api.comingUp(30)).filter((/** @type {any} */ x) => x.record.kind === kind);
    if (!next.length) return {};
    const { days } = next[0];
    const all = next.filter((/** @type {any} */ x) => x.days === days).map((/** @type {any} */ x) => x.record.title);
    return { text: `${few(all, 2)} ${days < 0 ? '(overdue)' : days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`}`, on: days <= 1 };
  },
});

/** @type {Record<string, LiveTile>} */
export const LIVE = {
  reminders: due('reminder'),
  bins: due('bin'),
  plants: due('plant'),
  parcels: due('parcel'),
  alarms: {
    every: 300,
    choices: () => [['tell', 'Underneath', [['', 'When they ring'], ['off', 'What it’s for']]]],
    now: async ({ tell }) => {
      const on = tell === 'off' ? [] : (await api.records('alarm')).records.map((/** @type {any} */ x) => x.record).filter((/** @type {any} */ r) => !r.done && r.extra.time);
      return on.length ? { text: few(on.map((/** @type {any} */ r) => r.extra.time).sort()) } : {};
    },
  },
  today: {
    every: 300,
    choices: () => [['tell', 'Underneath', [['', 'What it’s for'], ['plans', 'Plans and chores today'], ['next', 'The next plan'], ['weather', 'The weather'], ['home', 'Dinner and bins']]]],
    now: async ({ tell }) => {
      if (!tell) return {};
      if (tell === 'next') { const [e] = await plans(); return e ? { text: e.allDay ? e.title : `${clock(eventStart(e))} ${e.title}`, on: true } : { text: 'Nothing planned' }; }
      /** @type {{ kind: string, icon: string, text: string }[]} */
      const items = (await api.briefing('tomorrow=false')).items;
      const of = (/** @type {string[]} */ ...kinds) => items.filter((i) => kinds.includes(i.kind));
      if (tell === 'weather') return of('weather').length ? { icon: of('weather')[0].icon, text: of('weather')[0].text } : {};
      if (tell === 'home') return { text: of('bins', 'dinner').slice(0, 2).map((i) => `${i.icon} ${i.text}`).join(' · ') || 'Nothing to say' };
      return { text: [of('event').length ? some(of('event').length, 'plan') : 'No plans', ...of('chores').map((i) => i.text.split(' to do')[0])].join(' · '), on: true };
    },
  },
  calendar: {
    every: 60,
    choices: () => [['tell', 'Underneath', [['', 'What it’s for'], ['next', 'What’s next'], ['count', 'How much is on today']]],
      ['page', 'Colour of the page', [['', 'Red'], ['blue', 'Blue'], ['green', 'Green'], ['purple', 'Purple'], ['orange', 'Orange'], ['black', 'Black']]],
      ['top', 'On top of the page', [['', 'The day'], ['month', 'The month']]]],
    now: async ({ tell, page: colour, top }) => {
      const now = new Date();
      const icon = page(now.toLocaleDateString('en-GB', top ? { month: 'short' } : { weekday: 'short' }), now.getDate(), PAGES[/** @type {keyof typeof PAGES} */ (colour)]);
      if (!tell) return { icon };
      const coming = await plans().catch(() => []);
      const today = coming.filter((e) => eventStart(e) < addDays(startOfDay(now), 1));
      if (tell === 'count') return { icon, text: today.length ? `${some(today.length, 'thing')} on today` : 'Nothing on today', on: !!today.length };
      const [e] = coming;
      return { icon, text: e ? `${e.allDay ? '' : `${clock(eventStart(e))} `}${e.title}` : 'Nothing planned', on: !!e };
    },
  },
  news: {
    every: 300,
    choices: () => [['tell', 'Underneath', [['', 'The top headline'], ['count', 'How many stories'], ['off', 'What it’s for']]]],
    now: async ({ tell }) => {
      if (tell === 'off' || !state.member) return {}; // only ever on their own page
      const { edition, working } = await api.news();
      if (working) return { text: 'Putting it together…', on: true };
      const found = edition ? edition.topics.filter((/** @type {any} */ t) => t.stories.length) : [];
      if (!found.length) return edition ? { text: 'Nothing new' } : {};
      return { text: tell === 'count' ? some(found.reduce((/** @type {number} */ n, /** @type {any} */ t) => n + t.stories.length, 0), 'story', 'stories') : found[0].headline };
    },
  },
  'week-ahead': {
    every: 600,
    choices: () => [['tell', 'Underneath', [['', 'What it’s for'], ['count', 'Plans in the next week'], ['busy', 'The busiest day'], ['clash', 'Anything that clashes']]]],
    now: async ({ tell }) => {
      if (!tell) return {};
      const today = startOfDay(new Date());
      if (tell === 'clash') {
        const clashing = await api.calendarClashes(today.toISOString(), addDays(today, 7).toISOString());
        return clashing.length ? { text: `⚠️ ${clashing[0].text}${clashing.length > 1 ? ` (+${clashing.length - 1})` : ''}`, on: true } : { text: 'Nothing clashes this week' };
      }
      const all = (await loadEvents(today, addDays(today, 7))).filter((e) => !e.shift);
      if (!all.length) return { text: 'Nothing planned' };
      if (tell === 'count') return { text: `${some(all.length, 'plan')} this week`, on: true };
      /** @type {Record<string, number>} */
      const days = {};
      for (const e of all) { const day = dayKey(eventStart(e)); days[day] = (days[day] || 0) + 1; }
      const [day, n] = Object.entries(days).sort((a, b) => b[1] - a[1])[0];
      return { text: `${parseDay(day).toLocaleDateString('en-GB', { weekday: 'long' })}: ${some(n, 'plan')}`, on: true };
    },
  },
  'weather-page': {
    every: 600,
    choices: () => [['tell', 'Underneath', [['', 'The weather now'], ['range', 'High and low'], ['rain', 'Chance of rain'], ['tomorrow', 'Tomorrow'], ['wear', 'What to wear'], ['sun', 'Sunrise and sunset']]]],
    now: async ({ tell }) => {
      const r = await api.weather();
      if (!r) return {};
      const [today, next] = r.days;
      const said = /** @type {Record<string, () => string>} */ ({
        range: () => `↑ ${Math.round(today.max)}°  ↓ ${Math.round(today.min)}°`, rain: () => `💧 ${today.rainChance || 0}% chance of rain`, wear: () => (r.tips || [])[0] || r.now.summary,
        tomorrow: () => `Tomorrow ${Math.round(next.max)}° · ${next.summary}`, sun: () => `🌅 ${clock(new Date(today.sunrise))}  🌇 ${clock(new Date(today.sunset))}`,
      })[tell];
      return { icon: tell === 'tomorrow' && next ? next.icon : r.now.icon, text: said && today && (next || tell !== 'tomorrow') ? said() : `${Math.round(r.now.temperature)}° · ${r.now.summary}` };
    },
  },
  lists: {
    every: 60,
    choices: () => [['tell', 'Underneath', [['', 'How many are left'], ['things', 'What’s left'], ['off', 'What it’s for']]],
      ['which', 'Which lists', [['', 'All of them'], ...known.lists.map((l) => /** @type {[string, string]} */ ([l.id, `${l.icon || ''} ${l.name}`]))], 'many']],
    now: async (look) => {
      const which = picked(look, 'which');
      known.lists = await api.lists();
      if (look.tell === 'off') return {};
      const left = known.lists.filter((l) => l.open && (!which || which.includes(l.id)));
      if (!left.length) return { text: 'Nothing left to get' };
      if (look.tell === 'things') {
        const items = (await Promise.all(left.slice(0, 3).map((l) => api.listItems(l.id)))).flat().filter((/** @type {any} */ i) => !i.done);
        return { text: few(items.map((/** @type {any} */ i) => i.text), 5), on: true };
      }
      return { text: left.slice(0, 2).map((l) => `${l.name}: ${l.open}`).join(' · '), on: true };
    },
  },
  stock: {
    every: 300,
    choices: () => [['tell', 'Underneath', [['', 'How much is running low'], ['low', 'What’s running low'], ['soon', 'What to use up soon'], ['off', 'What it’s for']]]],
    now: async ({ tell }) => {
      if (tell === 'off') return {};
      /** @type {any[]} */
      const items = (await api.inventory()).items.map((/** @type {any} */ x) => x.item);
      if (tell === 'soon') {
        const by = dayKey(addDays(new Date(), 4));
        const soon = items.filter((i) => i.expires && i.quantity > 0 && i.expires.slice(0, 10) <= by).sort((a, b) => a.expires.localeCompare(b.expires));
        return soon.length ? { text: `Use soon: ${few(soon.map((i) => i.name))}`, on: true } : { text: 'Nothing to use up' };
      }
      const low = items.filter((i) => i.quantity <= 0 || (i.min !== null && i.quantity <= i.min));
      return !low.length ? {} : { text: tell ? `Low: ${few(low.map((i) => i.name))}` : `${some(low.length, 'thing')} running low`, on: true };
    },
  },
  tomorrow: {
    every: 600,
    choices: () => [['tell', 'Underneath', [['', 'What’s planned, or an idea'], ['prep', 'What to do tonight'], ['off', 'What it’s for']]], ['fill', 'Picture', [['', 'Icon'], ['on', 'A photo of it']]]],
    now: async ({ tell, fill }) => {
      const { planned, ideas } = await api.tomorrowMeals();
      const idea = planned || (ideas || [])[0];
      if (!idea) return {};
      const photo = fill && idea.photo ? idea.photo : undefined;
      if (tell === 'off') return { photo };
      const tonight = [idea.defrost.length ? `🧊 Take out ${few(idea.defrost, 2)}` : '', idea.prep || ''].filter(Boolean).join(' · ');
      return { photo, text: tell ? tonight || 'Nothing to do tonight' : planned ? planned.text : `How about ${idea.title}?`, on: !!planned || (!!tell && !!tonight) };
    },
  },
  timers: {
    every: 1,
    choices: () => [['tell', 'Running timers', [['', 'The next to finish'], ['all', 'All of them'], ['off', 'Hide']]]],
    now: ({ tell }) => {
      const all = timerSummaries();
      const [timer] = all;
      if (!timer || tell === 'off') return {};
      return { icon: h('span', { class: timer.done ? 'live-time ringing' : 'live-time' }, timer.text), text: [timer.label, ...(tell ? all.slice(1, 4).map((t) => `${t.label} ${t.text}`) : [])].join(' · '), on: true };
    },
  },
  videos: {
    every: 600,
    choices: () => [['tell', 'Underneath', [['', 'What it’s for'], ['newest', 'The newest video'], ['count', 'How many are saved']]], ['fill', 'Picture', [['', 'Icon'], ['on', 'The newest video’s picture']]]],
    now: async ({ tell, fill }) => {
      if (!tell && !fill) return {};
      const all = [...await api.videos()].sort((a, b) => String(b.added).localeCompare(String(a.added)));
      return all.length ? { photo: fill ? all[0].thumbnail : '', text: tell === 'newest' ? all[0].title : tell === 'count' ? `${some(all.length, 'video')} saved` : undefined } : {};
    },
  },
  whiteboard: {
    every: 120,
    choices: () => [['fill', 'Picture', [['', 'What’s on it'], ['off', 'Icon']]]],
    now: async ({ fill }) => ({ photo: fill ? undefined : await boardPicture() || undefined }),
  },
  voice: {
    every: 60,
    choices: () => [['tell', 'Underneath', [['', 'How many are waiting'], ['who', 'Who they’re for'], ['off', 'What it’s for']]], whoChoice('Waiting for', [['all', 'The whole family']])],
    now: async (look) => {
      if (look.tell === 'off') return {};
      const who = picked(look, 'who');
      const waiting = (await api.records('note')).records.map((/** @type {any} */ x) => x.record).filter((/** @type {any} */ n) => n.extra.voice && !n.done && (!who || who.includes(n.extra.to || 'all')));
      if (!waiting.length) return {};
      return { text: look.tell ? `For ${few([...new Set(/** @type {string[]} */ (waiting.map((/** @type {any} */ n) => nameOf(n.extra.to) || 'everyone')))])}` : `${some(waiting.length, 'message')} waiting`, on: true };
    },
  },
  feelings: {
    every: 300,
    choices: () => [['tell', 'Underneath', [['', 'Who hasn’t said today'], ['off', 'What it’s for']]], whoChoice('Whose')],
    now: async (look) => {
      const children = members().filter((m) => (picked(look, 'who') ? wants(look, m.grevId) : m.role === 'child'));
      if (look.tell === 'off' || !children.length) return {};
      const { said } = await api.feelings(1);
      const left = children.filter((m) => !said.includes(m.grevId)).map((m) => m.name);
      return left.length ? { text: `How is ${few(left, 2)}?`, on: true } : { text: 'Everyone’s said today' };
    },
  },
  rewards: {
    every: 60,
    choices: () => [['tell', 'Underneath', [['', 'How many are owed'], ['names', 'Who’s owed what'], ['off', 'What it’s for']]], whoChoice('Whose rewards')],
    now: async (look) => {
      if (look.tell === 'off') return {};
      /** @type {any[]} */
      const owed = (await api.owedRewards()).filter((/** @type {any} */ r) => wants(look, r.memberId));
      const n = owed.reduce((sum, r) => sum + r.count, 0);
      return n ? { text: look.tell ? few(owed.map((r) => `${nameOf(r.memberId)}: ${r.reward}`), 2) : `${some(n, 'reward')} to give`, on: true } : {};
    },
  },
  routines: {
    every: 120,
    choices: () => [['tell', 'Underneath', [['', 'What it’s for'], ['next', 'The next one today'], ['count', 'How many there are']]]],
    now: async ({ tell }) => {
      if (!tell) return {};
      if (tell === 'count') return { text: some((await api.routines()).length, 'routine') };
      const now = new Date();
      /** @type {any[]} */
      const today = await api.chores(dayKey(now));
      const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      const next = today.filter((r) => r.routine && r.routine.time && r.routine.time > time).sort((a, b) => a.routine.time.localeCompare(b.routine.time))[0];
      if (!next) return { text: 'No more today' };
      return { icon: next.routine.emoji || undefined, text: `${clock(new Date(`${dayKey(now)}T${next.routine.time}`))} ${next.title}`, on: true };
    },
  },
  school: {
    every: 300,
    choices: () => [['tell', 'Underneath', [['', 'Homework to do'], ['due', 'What’s due next'], ['lunch', 'Today’s lunches'], ['menu', 'What’s for school lunch'], ['break', 'Days until the holidays'], ['off', 'What it’s for']]], whoChoice('Whose')],
    now: async (look) => {
      const { tell } = look;
      if (tell === 'off') return {};
      const data = await api.school();
      const today = dayKey(new Date());
      if (tell === 'break') {
        const next = data.breaks.filter((/** @type {any} */ b) => b.to >= today).sort((/** @type {any} */ a, /** @type {any} */ b) => a.from.localeCompare(b.from))[0];
        if (!next) return { text: 'No holidays added yet' };
        const days = Math.round((parseDay(next.from).getTime() - parseDay(today).getTime()) / 86400000);
        return { text: days > 0 ? `${next.title} in ${some(days, 'day')}` : `${next.title} 🎉`, on: true };
      }
      if (tell === 'menu') {
        // Today's until lunch is over, then the next day's.
        const next = data.menu.find((/** @type {any} */ m) => m.date > today || (m.date === today && new Date().getHours() < 14));
        return next ? { text: `${next.date === today ? 'Today' : parseDay(next.date).toLocaleDateString('en-GB', { weekday: 'long' })}: ${next.food}`, on: true } : { text: 'No menu added yet' };
      }
      if (tell === 'lunch') {
        const lunches = data.lunches.filter((/** @type {any} */ l) => l.day === new Date().getDay() && wants(look, l.memberId));
        return lunches.length ? { text: lunches.map((/** @type {any} */ l) => `${nameOf(l.memberId)}: ${{ packed: 'packed lunch', school: 'school dinner', home: 'at home' }[l.lunch] || l.lunch}`).join(' · '), on: true } : { text: 'No lunches today' };
      }
      const left = data.homework.filter((/** @type {any} */ x) => !x.done && wants(look, x.memberId));
      if (!left.length) return {};
      const next = left.sort((/** @type {any} */ a, /** @type {any} */ b) => a.due.localeCompare(b.due))[0];
      return { text: tell ? `${next.subject}, ${parseDay(next.due).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' })}: ${next.title}` : `${left.length} homework to do`, on: true };
    },
  },
  money: {
    every: 300,
    choices: () => [['tell', 'Underneath', [['', 'What’s there'], ['goal', 'Saving up'], ['pay', 'The next pay day'], ['off', 'What it’s for']]],
      ['whose', 'Whose money', [['', 'Whoever’s signed in'], ...members().map((m) => /** @type {[string, string]} */ ([m.grevId, m.name]))]]],
    now: async ({ tell, whose }) => {
      const id = whose || (state.member && state.member.grevId);
      if (!id || tell === 'off') return {};
      const { accounts, goals } = await api.money();
      const account = accounts.find((/** @type {any} */ a) => a.memberId === id);
      if (!account) return {};
      const name = whose ? nameOf(whose) : '';
      if (tell === 'goal') {
        const goal = goals.find((/** @type {any} */ g) => g.memberId === id && !g.reached);
        return goal ? { icon: goal.emoji || undefined, text: `${goal.title}: ${pounds(goal.saved)} of ${pounds(goal.target)}`, on: true } : { text: 'Not saving for anything yet' };
      }
      if (tell === 'pay') {
        const days = (account.payDay - new Date().getDay() + 7) % 7;
        return account.weekly ? { text: `${pounds(account.weekly)} ${days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`}`, on: true } : { text: 'No pocket money set' };
      }
      return account.balance || whose ? { text: `${name ? `${name} has` : 'You have'} ${pounds(account.balance)}`, on: true } : {};
    },
  },
  votes: {
    every: 60,
    choices: () => [['tell', 'Underneath', [['', 'The question'], ['leading', 'What’s winning'], ['left', 'Who hasn’t voted'], ['off', 'What it’s for']]]],
    now: async ({ tell }) => {
      const open = tell === 'off' ? null : (await api.polls()).find((/** @type {any} */ p) => !p.closed);
      if (!open) return {};
      const waiting = members().filter((m) => !open.votes.some((/** @type {any} */ v) => v.memberId === m.grevId)).map((m) => m.name);
      const text = tell === 'leading' ? (open.leading.length ? `Winning: ${open.leading.map((/** @type {number} */ i) => open.options[i]).join(' and ')}` : 'No votes yet')
        : tell === 'left' ? (waiting.length ? `Still to vote: ${few(waiting)}` : 'Everyone has voted') : open.question;
      return { icon: open.emoji || undefined, text, on: true };
    },
  },
  wishes: {
    every: 600,
    choices: () => [['tell', 'Underneath', [['', 'What it’s for'], ['count', 'How many ideas']]], whoChoice('Whose')],
    now: async (look) => {
      if (!look.tell) return {};
      const n = (await api.records('wish')).records.filter((/** @type {any} */ x) => !x.record.done && wants(look, x.record.memberId)).length;
      return { text: n ? some(n, 'gift idea') : 'No ideas yet', on: !!n };
    },
  },
  hub: {
    every: 300,
    choices: () => [['tell', 'Underneath', [['', 'What it’s for'], ['bin', 'The next bin day'], ['reminder', 'The next reminder'], ['plant', 'Plants to water'], ['parcel', 'Parcels on the way']]]],
    now: async ({ tell }) => {
      if (!tell) return {};
      const next = (await api.comingUp(30)).filter((/** @type {any} */ x) => x.record.kind === tell);
      if (!next.length) return { text: { bin: 'No bin days soon', reminder: 'No reminders soon', plant: 'Nothing to water', parcel: 'No parcels due' }[tell] };
      const { days, record } = next[0];
      const all = next.filter((/** @type {any} */ x) => x.days === days).map((/** @type {any} */ x) => x.record.title);
      return { icon: record.extra.emoji || { bin: '🗑️', reminder: '⏰', plant: '🪴', parcel: '📦' }[tell], text: `${few(all, 2)} ${days < 0 ? '(overdue)' : days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`}`, on: days <= 1 };
    },
  },
  smarthome: {
    every: 30,
    choices: ({ tell }) => [['tell', 'Underneath', [['', 'Lights that are on'], ['open', 'What’s open or unlocked'], ['warm', 'How warm it is'], ['one', 'One device'], ['off', 'What it’s for']]],
      .../** @type {Choice[]} */ (tell === 'one' ? [['device', 'Device', known.devices.length ? known.devices.map((d) => /** @type {[string, string]} */ ([d.entityId, d.name])) : [['', 'No devices yet']]]] : [])],
    now: async ({ tell, device }) => {
      if (tell === 'off') return {};
      /** @type {any[]} */
      const all = (await api.smartHomeDevices()).devices;
      known.devices = [...all].sort((a, b) => Number(b.favourite) - Number(a.favourite)).slice(0, 40);
      const heat = (/** @type {any} */ d) => `${d.name} ${Math.round(d.temperature * 10) / 10}°`;
      if (tell === 'one') {
        const d = device ? all.find((x) => x.entityId === device) : known.devices[0];
        return d ? { text: d.temperature !== null ? heat(d) : `${d.name}: ${d.state}${d.unit ? ` ${d.unit}` : ''}`, on: ['on', 'open', 'playing', 'unlocked'].includes(d.state) } : {};
      }
      if (tell === 'warm') { const warm = all.filter((d) => d.temperature !== null); return warm.length ? { icon: '🌡️', text: few(warm.map(heat), 2) } : {}; }
      if (tell === 'open') { const open = all.filter((d) => ['open', 'unlocked'].includes(d.state)); return open.length ? { icon: '🚪', text: `Open: ${few(open.map((d) => d.name))}`, on: true } : all.length ? { text: 'Everything’s shut' } : {}; }
      const lights = all.filter((d) => d.entityId.startsWith('light.') && d.state === 'on').length;
      return lights ? { icon: h('span', { class: 'live-bulb' }, '💡'), text: `${some(lights, 'light')} on`, on: true } : {};
    },
  },
  dots: {
    every: 60,
    choices: () => [['tell', 'Underneath', [['', 'What it’s for'], ['on', 'Which are on'], ['away', 'Any that are off']]]],
    now: async ({ tell }) => {
      if (!tell) return {};
      /** @type {{ dots: any[] }} */
      const { dots } = await api.dots();
      if (!dots.length) return {};
      const [on, away] = [true, false].map((is) => dots.filter((d) => d.online === is).map((d) => d.settings.name));
      return tell === 'on' ? { text: on.length ? `On: ${few(on)}` : 'None are on', on: !!on.length } : { text: away.length ? `Off: ${few(away)}` : 'All on', on: !!away.length };
    },
  },
  photos: {
    every: 3600,
    choices: () => [['fill', 'Picture', [['', 'Icon'], ['today', 'A photo from this day in other years']]]],
    now: async ({ fill }) => {
      if (!fill) return {};
      const found = ((await api.onThisDay()).memories || []).flatMap((/** @type {any} */ m) => m.assets.filter((/** @type {any} */ a) => a.type === 'image').map((/** @type {any} */ a) => ({ id: a.id, years: m.yearsAgo })));
      const one = found[new Date().getHours() % (found.length || 1)];
      return one ? { photo: api.immichImageSrc(one.id), text: one.years === 1 ? 'A year ago today' : `${one.years} years ago today` } : {};
    },
  },
  radio: {
    every: 2,
    choices: () => {
      if (!known.stations.length) api.radioFavourites().then((s) => { known.stations = s; }, () => {});
      return [['tell', 'Underneath', [['', 'What’s playing'], ['off', 'What it’s for']]],
        ['plays', 'When it’s tapped', [['', 'Open Radio'], ...known.stations.map((s) => /** @type {[string, string]} */ ([s.id, `▶ ${s.name}`]))]]];
    },
    now: ({ tell }) => {
      const station = tell !== 'off' && isPlaying() && nowPlaying();
      return station ? { icon: h('span', { class: 'live-bars' }, h('i'), h('i'), h('i'), h('i')), text: station.name, on: true } : {};
    },
  },
};
