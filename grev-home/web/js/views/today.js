// @ts-check
// Today: the family's day at a glance, put together by the agent from the calendar, weather, meals, chores, bins,
// reminders, countdowns and home supplies. After 7pm it shows tomorrow. "Read it out" speaks it, where the screen
// has a voice.
import { api } from '../api.js';
import { h, toast } from '../ui.js';
import { state, go } from '../main.js';
import { organiserScreen } from './organiser.js';
import { openViewer, memoryItems, memoryYears } from './photos.js';

/** @typedef {{ kind: string, icon: string, text: string, time: string | null, memberId: string | null, go: string | null }} BriefingItem */

const GROUPS = /** @type {[string, string, string[]][]} */ ([
  ['plan', 'The plan', ['event', 'reminder']],
  ['home', 'At home', ['school', 'bag', 'dinner', 'chores', 'bins']],
  ['coming', 'Coming up', ['birthday', 'coming']],
  ['supplies', 'Supplies', ['supplies']],
]);

/** Says something through the screen's own speaker, where it has a voice. @param {string} text */
export function readAloud(text) {
  if (!('speechSynthesis' in window)) return;
  speechSynthesis.cancel();
  const words = new SpeechSynthesisUtterance(text);
  words.lang = 'en-GB';
  const voice = speechSynthesis.getVoices().find((v) => v.lang === 'en-GB') || null;
  if (voice) words.voice = voice;
  speechSynthesis.speak(words);
}

/** @param {HTMLElement} root */
export function renderToday(root) {
  const status = /** @type {NonNullable<typeof state.status>} */ (state.status);
  /** @type {boolean | null} null: let the agent choose (tomorrow after 7pm) */
  let tomorrow = null;
  /** @type {any} */
  let briefing = null;
  /** @type {any[]} Immich photos from today's date in past years */
  let memories = [];
  let stopped = false;
  const body = h('div', { class: 'today-body' });
  const switcher = h('div', { class: 'segmented' });
  const speak = h('button', { onClick: readOut }, '🔊 Read it out');
  const canSpeak = 'speechSynthesis' in window;

  async function load() {
    try {
      const query = new URLSearchParams();
      if (state.member) query.set('memberId', state.member.grevId);
      if (tomorrow !== null) query.set('tomorrow', String(tomorrow));
      briefing = await api.briefing(query.toString());
    } catch (e) { toast(/** @type {Error} */ (e).message); }
    if (!stopped) paint();
    if (!memories.length) {
      try { memories = (await api.onThisDay()).memories || []; } catch { memories = []; }
      if (!stopped && memories.length) paint();
    }
  }

  function memoryStrip() {
    if (!memories.length || (briefing && briefing.tomorrow)) return null;
    const items = memoryItems(memories);
    const thumbs = items.filter((i) => i.kind === 'image').slice(0, 6);
    if (!thumbs.length) return null;
    return h('section', { class: 'today-memories' },
      h('h3', null, `📸 On this day · ${memoryYears(memories)}`),
      h('div', { class: 'today-memory-row' }, ...thumbs.map((t) => h('button', { class: 'today-memory', onClick: () => openViewer(items, items.indexOf(t)) },
        h('img', { src: api.immichImageSrc(t.id), alt: '', loading: 'lazy' }))),
      items.length > thumbs.length ? h('button', { class: 'today-memory more', onClick: () => openViewer(items, 0, { slideshow: true }) }, `▶ All ${items.length}`) : ''));
  }

  /** @param {BriefingItem} item */
  function open(item) {
    if (item.kind === 'chores') { organiserScreen('chores'); return; }
    const [screen, part] = (item.go || '').split('/');
    if (screen) go(/** @type {any} */ (screen), part);
  }

  /** @param {BriefingItem} item */
  function row(item) {
    const m = item.memberId ? status.members.find((x) => x.grevId === item.memberId) : null;
    return h('button', { class: `today-item ${item.kind}`, style: m ? { borderLeftColor: m.colour } : {}, onClick: () => open(item) },
      item.time ? h('span', { class: 'today-time' }, item.time) : '',
      h('span', { class: 'today-icon' }, item.icon),
      h('span', { class: 'today-text' }, item.text),
      m ? h('span', { class: 'today-who', style: { background: m.colour } }, m.name) : '');
  }

  function paint() {
    if (!briefing) { body.replaceChildren(h('p', { class: 'muted' }, 'Loading…')); return; }
    const isTomorrow = !!briefing.tomorrow;
    switcher.replaceChildren(
      h('button', { class: isTomorrow ? '' : 'active', onClick: () => { tomorrow = false; load(); } }, 'Today'),
      h('button', { class: isTomorrow ? 'active' : '', onClick: () => { tomorrow = true; load(); } }, 'Tomorrow'));
    /** @type {BriefingItem[]} */
    const items = briefing.items;
    const weather = items.find((i) => i.kind === 'weather');
    const sections = GROUPS.map(([id, name, kinds]) => {
      const mine = items.filter((i) => kinds.includes(i.kind));
      if (id === 'plan' && mine.length === 0) {
        return h('section', { class: 'today-group' }, h('h3', null, name),
          h('button', { class: 'today-item empty', onClick: () => go('calendar') }, h('span', { class: 'today-icon' }, '🌤️'),
            h('span', { class: 'today-text' }, `Nothing on the calendar ${isTomorrow ? 'tomorrow' : 'today'}. A free day!`)));
      }
      return mine.length ? h('section', { class: 'today-group' }, h('h3', null, name), ...mine.map(row)) : null;
    }).filter((x) => x !== null);
    body.replaceChildren(...[
      h('div', { class: 'today-hero' },
        h('div', null, h('h1', null, briefing.greeting), h('div', { class: 'today-date' }, briefing.date)),
        weather ? h('button', { class: 'today-weather', onClick: () => go('weather') }, h('span', { class: 'today-weather-icon' }, weather.icon), h('span', null, weather.text)) : null),
      memoryStrip(),
      h('div', { class: 'today-columns' }, ...sections),
    ].filter((x) => x !== null));
  }

  function readOut() { if (briefing) readAloud(briefing.spoken); }

  root.append(h('div', { class: 'screen' },
    h('div', { class: 'topbar' }, h('span', { class: 'title' }, 'Today'), h('span', { class: 'spacer' }),
      canSpeak ? speak : '', switcher),
    body));
  paint();
  load();
  // Keep it current while it's left open (it turns to tomorrow at 7pm, and to the new day at midnight).
  const refresh = setInterval(load, 5 * 60 * 1000);
  return () => { stopped = true; clearInterval(refresh); if (canSpeak) speechSynthesis.cancel(); };
}
