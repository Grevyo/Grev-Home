// @ts-check
// Calendar app: day, week, month, year and list views, search, and a touch editor for events made on the screen.
// Events from connected accounts can be changed here too; ones from calendar links are read-only.
import { api } from '../api.js';
import { h, avatar, dontTap, toast, textField, formatTime, closeOverlay, dateText, openKeyboard, colourPicker, folds, zoomOf } from '../ui.js';
import { qrCanvas } from '../qr.js';
import { photoImport, tickList } from '../photo-import.js';
import { state, go, onBack } from '../main.js';
import { dateField, numberField, timeField } from '../pickers.js';
import { emojiChoices, pictureOf, withPicture } from '../emoji.js';
import { confirmSheet } from './files.js';
import { timeOn, shiftMinutes, hoursOn } from './work.js';
import { leaveText, openTimeOff } from './timeoff.js';
import { workView } from './work-view.js';
import {
  startOfDay, addDays, startOfWeek, dayKey, parseDay, sameDay, eventStart, eventsOnDay,
  eventColour, personColour, eventWho, eventEnd, timeLabel, loadEvents, duration, FAMILY_COLOUR, EVENT_KINDS, ABSENCES, DAY_OFF_REASONS, absence, atSchool, eventPeople, PEOPLE_GROUPS, guestColour, WEEK, shortDay, daysText, repeatDays,
} from '../cal.js';

/** @typedef {import('../cal.js').CalEvent} CalEvent @typedef {import('../cal.js').CalMember} CalMember @typedef {{ name: string, colour: string, group: string }} SavedPerson */

const REPEATS = [[null, 'Never'], ['daily', 'Every day'], ['weekdays', 'Monday to Friday'], ['weekly', 'Every week'], ['fortnightly', 'Every 2 weeks'], ['monthly', 'Every month'], ['yearly', 'Every year']];

const VIEWS = [['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['year', 'Year'], ['agenda', 'List']];
const ALERTS = [0, 10, 30, 60, 120, 1440]; // minutes before
/** What new people start with, until they're all used. */
const PERSON_COLOURS = ['#14B8A6', '#F4713D', '#E055C8', '#A3C636', '#0E8FC4', '#F7D046', '#6A3BD6', '#D92D3A'];

/** @type {'agenda' | 'day' | 'week' | 'month' | 'year'} */
let view = 'week';
/** Whose events are left out, by member; "family" is the ones for everyone. @type {Set<string>} */
const withoutPeople = new Set();

/** What's left out of this page: a calendar ("screen" is events made here), "work", "school" or "kind:" and a kind of event.
 * "blend" keeps work and school side by side. @returns {Set<string>} */
function hiddenCalendars() {
  try { return new Set(JSON.parse(localStorage.getItem('calendar-hidden') || '[]')); } catch { return new Set(); }
}
/** Dates kept in another app (HomeDates.cs), and where to change them. @type {Record<string, [string, string, () => void]>} */
const KEPT_IN = {
  birthday: ['Settings', 'Settings → Family', () => go('settings')],
  break: ['School', 'School', () => go('school')],
  countdown: ['Countdowns', 'Countdowns', () => go('records', 'countdown')],
  reminder: ['Reminders', 'Reminders', () => go('records', 'reminder')],
};
/** "work" or "school", for the times that come from routines. @param {CalEvent} e */
const routineOf = (e) => (atSchool(e) ? 'school' : e.shift || e.eventId.startsWith('off:') ? 'work' : null);
const sameName = (/** @type {string} */ a, /** @type {string} */ b) => a.trim().toLowerCase() === b.trim().toLowerCase();
const calendarOf = (/** @type {CalEvent} */ e) => routineOf(e) || e.sourceId || 'screen';

/** Diagonal lines of each colour that fade into each other, or one plain colour. @param {string[]} colours */
function stripes(colours) {
  if (colours.length === 1) return colours[0];
  // Each one is brought a little towards the others, so they don't clash.
  const all = colours.reduce((mix, c, n) => `color-mix(in oklab, ${mix}, ${c} ${100 / (n + 1)}%)`);
  const soft = colours.map((c) => `color-mix(in oklab, ${c}, ${all} 15%)`);
  return `repeating-linear-gradient(135deg in oklab, ${soft.map((c, n) => `${c} ${n * 56}px ${n * 56 + 30}px`).join(', ')}, ${soft[0]} ${soft.length * 56}px)`;
}

/** @param {string | null} repeat */
const repeatText = (repeat) => { const days = repeatDays(repeat); return days ? daysText(days) : String((REPEATS.find(([id]) => id === repeat) || REPEATS[0])[1]); };

/** @param {HTMLElement} root */
export function renderCalendar(root) {
  const status = /** @type {NonNullable<typeof state.status>} */ (state.status);
  const members = status.members;
  const format = status.timeFormat;

  view = 'week';
  /** Work View: only who's working, by week or month. */
  let working = false;
  /** Work View has school in it too. */
  let schooling = localStorage.getItem('work-view-school') === 'on';
  let anchor = startOfDay(/^\d{4}-\d\d-\d\d$/.test(state.part) ? new Date(`${state.part}T12:00`) : new Date()); // a day found by searching
  /** @type {CalEvent[]} */
  let events = [];
  let loadToken = 0;
  /** Dinner and the weather, by day. @type {Map<string, { dinner?: string, icon?: string, max?: number }>} */
  let daily = new Map();
  /** What clashes, by event. @type {Map<string, string>} */
  let clashes = new Map();
  const hidden = hiddenCalendars();
  /** The day or week last scrolled to, so it only jumps when that changes. */
  /** How much the day and week are zoomed in, with two fingers. At 1 the whole day fits. */
  let zoom = 1;
  let zoomed = ''; // the view it's for
  let spot = [0, 0]; // where it's scrolled to

  const rangeLabel = h('span', { class: 'title' });
  const viewButtons = h('div', { class: 'segmented' });
  const workButton = h('button', { onClick: () => {
    working = !working;
    if (working && view !== 'week') view = 'month';
    filtering = false;
    paintNames();
    refresh();
  } }, '💼 Work View');
  const schoolButton = h('button', { onClick: () => {
    schooling = !schooling;
    localStorage.setItem('work-view-school', schooling ? 'on' : 'off');
    refresh();
  } }, '🎒 School');
  const photoButton = h('button', { onClick: fromPhoto, 'aria-label': 'Events from a photo' }, '📷 Photo');
  const before = h('button', { onClick: () => move(-1) });
  const after = h('button', { onClick: () => move(1) });
  const body = h('div', { class: 'calendar-body' });
  // Everyone's names, to show or leave out their events.
  const names = h('div', { class: 'calendar-people' });
  const filterButton = h('button', { onClick: () => { filtering = !filtering; paintNames(); } });
  const toolbar = h('div', { class: 'topbar calendar-bar' },
    h('div', { class: 'calendar-top' }, names, h('div', { class: 'work-buttons' }, workButton, schoolButton)),
    h('div', null, before, h('button', { onClick: () => { anchor = startOfDay(new Date()); refresh(); } }, 'Today'), after),
    h('div', null, viewButtons, photoButton, h('button', { class: 'primary', onClick: () => openEditor(null) }, '+ Add'), filterButton));
  /** Shows or leaves out something. @param {string} id */
  const toggle = (id) => {
    if (!hidden.delete(id)) hidden.add(id);
    localStorage.setItem('calendar-hidden', JSON.stringify([...hidden]));
    paintNames();
    refresh();
  };
  let filtering = false;
  // What the filter button opens, under the buttons.
  const filters = h('div', { class: 'choices calendar-filters', hidden: true });
  const FILTERS = [['work', '💼 Work'], ['school', '🏫 School times'], ['kind:', '📅 Events'], ...Object.entries(EVENT_KINDS).map(([id, [icon, name]]) => [`kind:${id}`, `${icon} ${name}`])];
  const paintNames = () => {
    paintPeople();
    const off = FILTERS.filter(([id]) => hidden.has(id)).length;
    filterButton.className = filtering || off ? 'choice on' : 'choice';
    filterButton.setAttribute('aria-expanded', String(filtering));
    filterButton.textContent = `${off ? `Filter · ${off} hidden` : 'Filter'} ${filtering ? '▴' : '▾'}`;
    filters.hidden = !filtering;
    filters.replaceChildren(...FILTERS.map(([id, name]) => h('button', { class: hidden.has(id) ? 'choice off' : 'choice on', 'aria-pressed': String(!hidden.has(id)), onClick: () => toggle(id) }, name)),
      h('button', { class: hidden.has('blend') ? 'choice blend' : 'choice blend on', 'aria-pressed': String(!hidden.has('blend')), onClick: () => toggle('blend') },
        `${hidden.has('blend') ? '' : '✓ '}Blend work and school`),
      h('button', { class: hidden.has('daily') ? 'choice blend' : 'choice blend on', 'aria-pressed': String(!hidden.has('daily')), onClick: () => toggle('daily') },
        `${hidden.has('daily') ? '' : '✓ '}Dinner and weather`),
      h('button', { onClick: find }, '🔍 Find an event'), h('button', { onClick: openCalendars }, '🎨 Calendars and colours'));
  };
  const paintPeople = () => names.replaceChildren(...[...members.map((m) => ({ id: m.grevId, name: m.name, colour: m.colour })), { id: 'family', name: 'Whole family', colour: FAMILY_COLOUR }].map((p) =>
    h('button', { class: withoutPeople.has(p.id) ? 'choice off' : 'choice on', 'aria-pressed': String(!withoutPeople.has(p.id)), onClick: () => {
      if (!withoutPeople.delete(p.id)) withoutPeople.add(p.id);
      paintNames();
      refresh();
    } }, h('span', { class: 'dot', style: { background: p.colour } }), p.name)));
  paintNames();
  /** @param {CalEvent} e */
  const wanted = (e) => {
    const people = eventPeople(e, members);
    if (working) return (routineOf(e) === 'work' || (schooling && routineOf(e) === 'school')) && (people.length ? people.some((m) => !withoutPeople.has(m.grevId)) : !withoutPeople.has('family'));
    return !hidden.has(calendarOf(e)) && (!!routineOf(e) || !hidden.has(`kind:${e.kind || ''}`)) && (people.length ? people.some((m) => !withoutPeople.has(m.grevId)) : !withoutPeople.has('family'));
  };

  /** @param {number} direction */
  function move(direction) {
    if (view === 'month') anchor = new Date(anchor.getFullYear(), anchor.getMonth() + direction, 1);
    else if (view === 'year') anchor = new Date(anchor.getFullYear() + direction, 0, 1);
    else if (view === 'day') anchor = addDays(anchor, direction);
    else if (view === 'week') anchor = addDays(anchor, 7 * direction);
    else anchor = addDays(anchor, 14 * direction);
    refresh();
  }

  function range() {
    if (view === 'month') {
      const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
      const from = startOfWeek(first);
      return { from, to: addDays(from, 42) };
    }
    if (view === 'day') return { from: anchor, to: addDays(anchor, 1) };
    if (view === 'year') return { from: new Date(anchor.getFullYear(), 0, 1), to: new Date(anchor.getFullYear() + 1, 0, 1) };
    if (view === 'week') { const from = startOfWeek(anchor); return { from, to: addDays(from, 7) }; }
    return { from: anchor, to: addDays(anchor, 14) };
  }

  async function refresh() {
    paintChrome();
    const { from, to } = range();
    const token = ++loadToken;
    try {
      const close = view !== 'year' && !working; // a whole year has no room for more than colours
      const [loaded, meals, weather, clashing] = await Promise.all([loadEvents(from, to),
        close && !hidden.has('daily') ? api.meals(dayKey(from), Math.round((to.getTime() - from.getTime()) / 86400000)).catch(() => []) : [],
        close && !hidden.has('daily') ? api.weather().catch(() => null) : null,
        close ? api.calendarClashes(from.toISOString(), to.toISOString()).catch(() => []) : []]);
      if (token !== loadToken) return;
      events = loaded.filter(wanted);
      daily = new Map();
      const on = (/** @type {string} */ day) => { const d = daily.get(day) || {}; daily.set(day, d); return d; };
      for (const m of meals) if (m.slot === 'dinner') on(m.day).dinner = m.text;
      for (const d of (weather && weather.days) || []) Object.assign(on(d.date), { icon: d.icon, max: Math.round(d.max) });
      clashes = new Map(clashing.map((c) => /** @type {[string, string]} */ ([c.eventId, c.text])));
    } catch (e) {
      if (token !== loadToken) return;
      toast(/** @type {Error} */ (e).message);
      events = [];
    }
    paintBody();
  }

  function paintChrome() {
    workButton.className = working ? 'choice on' : 'choice';
    workButton.setAttribute('aria-pressed', String(working));
    schoolButton.className = schooling ? 'choice on' : 'choice';
    schoolButton.setAttribute('aria-pressed', String(schooling));
    schoolButton.hidden = !working;
    photoButton.hidden = filterButton.hidden = working;
    viewButtons.replaceChildren(...VIEWS.filter(([id]) => !working || id === 'week' || id === 'month').map(([id, label]) =>
      h('button', { class: view === id ? 'active' : '', onClick: () => {
        // From this month or year, a closer look starts at today rather than the first.
        const now = startOfDay(new Date());
        if (anchor.getFullYear() === now.getFullYear() && (view === 'year' || (view === 'month' && anchor.getMonth() === now.getMonth()))) anchor = now;
        view = /** @type {any} */ (id);
        refresh();
      } }, label)));
    const step = { day: 'Day', week: 'Week', month: 'Month', year: 'Year', agenda: '2 weeks' }[view];
    before.textContent = `‹ ${step}`;
    after.textContent = `${step} ›`;
    const { from, to } = range();
    const last = addDays(to, -1);
    rangeLabel.textContent = view === 'year' ? String(anchor.getFullYear())
      : view === 'day' ? dayTitle(anchor)
      : view === 'month'
      ? anchor.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })
      : `${dateText(from, { day: 'numeric', month: 'short' })} – ${dateText(last, { day: 'numeric', month: 'short', year: 'numeric' })}`;
  }

  // ---- views ------------------------------------------------------------------------------------

  /** A day's weather and dinner, in small. @param {Date} day @param {boolean} [words] say what's for dinner */
  function dailyLine(day, words) {
    const d = daily.get(dayKey(day));
    if (!d) return '';
    return h('span', { class: 'daily' }, d.icon ? h('span', null, `${d.icon} ${d.max}°`) : '', d.dinner ? h('span', { class: 'daily-dinner' }, words ? `🍽️ ${d.dinner}` : d.dinner) : '');
  }
  /** Marks an event that clashes. @param {CalEvent} e */
  const named = (e) => (clashes.has(e.id) ? `⚠️ ${e.title}` : e.title);

  /** @param {CalEvent} e @param {Date} day */
  function eventRow(e, day) {
    return h('button', { class: e.missed ? 'event missed' : 'event', style: { borderLeftColor: eventColour(e, members) }, onClick: () => openEvent(e) },
      h('span', { class: 'when' }, timeLabel(e, format, day)),
      h('span', { class: 'what' }, named(e),
        h('span', { class: 'meta' }, [eventWho(e, members), e.sourceName, e.location, e.repeat ? '↻' : null].filter(Boolean).join(' · '))));
  }

  /** @param {Date} day */
  function dayTitle(day) {
    const today = startOfDay(new Date());
    const name = sameDay(day, today) ? 'Today' : sameDay(day, addDays(today, 1)) ? 'Tomorrow' : day.toLocaleDateString('en-GB', { weekday: 'long' });
    return `${name} · ${dateText(day, { day: 'numeric', month: 'long' })}`;
  }

  /** The colour of the event, with a stripe for whose it is when that's different, and one on the right for someone from outside the household. @param {CalEvent} e */
  function painted(e) {
    const colour = eventColour(e, members);
    const person = personColour(e, members);
    const guest = guestColour(e);
    return {
      background: colour,
      ...(person === colour ? {} : { borderLeft: `6px solid ${person}` }),
      ...(!guest || guest === colour || guest === person ? {} : { borderRight: `6px solid ${guest}` }),
    };
  }

  /** @param {CalEvent} e @param {Date} day @param {object} [place] */
  function chip(e, day, place) {
    return h('button', { class: `chip-event${e.tentative ? ' maybe' : ''}${e.missed ? ' missed' : ''}`, 'data-event': e.id, style: { ...painted(e), ...place }, onClick: () => openEvent(e) },
      h('span', { class: 'about' }, e.allDay ? '' : h('small', null, place ? timeLabel(e, format, day) : formatTime(eventStart(e), format)), named(e),
        place && e.location ? h('small', null, e.location) : ''));
  }

  /** Work and school at the same time, as one block: the top is whoever starts first, and the hours they share are striped in everyone's colours.
   * Whoever starts at the same time is named side by side.
   * @param {{ e: CalEvent, start: number, end: number }[]} items in the order they start @param {Date} day @param {object} place */
  function blend(items, day, place) {
    const from = items[0].start;
    const long = Math.max(...items.map((i) => i.end)) - from;
    const colour = (/** @type {CalEvent} */ e) => eventColour(e, members);
    const part = (/** @type {number} */ minutes) => `${minutes * 100 / long}%`;
    const changes = [...new Set(items.flatMap((i) => [i.start, i.end]))].sort((a, b) => a - b);
    const starts = [...new Set(items.map((i) => i.start))];
    /** @param {CalEvent} e */
    const name = (e) => {
      const who = members.find((m) => m.grevId === e.memberId);
      const marks = [...new Set((e.absences || []).map((a) => ABSENCES[a.why][0]))];
      return h('button', { class: e.missed ? 'missed' : '', style: { background: colour(e) }, 'aria-label': `${e.title}, ${timeLabel(e, format, day)}`, onClick: () => openEvent(e) },
        h('b', null, who ? [...marks, routineOf(e) === 'school' ? 'School' : 'Work'].join(' ') : e.title, who ? avatar(who) : ''), h('small', null, timeLabel(e, format, day)));
    };
    return h('div', { class: 'blend', style: place },
      ...changes.slice(0, -1).map((start, n) => {
        const there = items.filter((i) => i.start <= start && i.end > start).map((i) => i.e);
        return h('i', { style: { top: part(start - from), height: part(changes[n + 1] - start), background: stripes([...new Set(there.map(colour))]) } });
      }),
      h('div', { class: 'blend-names', style: { gridTemplateRows: starts.map((start, n) => (n + 1 < starts.length ? `minmax(${part(starts[n + 1] - start)}, auto)` : '1fr')).join(' ') } },
        ...starts.map((start) => h('div', null, ...items.filter((i) => i.start === start).map((i) => name(i.e))))));
  }

  /** One day's events: the ones that last all day, and the rest placed by time. @param {Date} day */
  function planDay(day) {
    const list = eventsOnDay(events, day);
    const [from, to] = [day.getTime(), addDays(day, 1).getTime()];
    const whole = list.filter((e) => e.allDay || (eventStart(e).getTime() <= from && eventEnd(e).getTime() >= to));
    const minutes = (/** @type {Date} */ t) => (t.getTime() <= from ? 0 : t.getTime() >= to ? 1440 : t.getHours() * 60 + t.getMinutes());
    const placed = list.filter((e) => !whole.includes(e)).map((e) => {
      const start = Math.min(1400, minutes(eventStart(e)));
      return { e, start, end: Math.max(start + 40, minutes(eventEnd(e))) };
    }).sort((a, b) => a.start - b.start || b.end - a.end);
    /** @type {{ items: typeof placed, start: number, end: number, column: number, group: { columns: number } }[]} */
    const timed = [];
    /** The work and school block being added to. @type {typeof timed[0] | null} */
    let routine = null;
    for (const item of placed) {
      const blends = !!routineOf(item.e) && !hidden.has('blend');
      if (blends && routine && item.start < routine.end) {
        routine.items.push(item);
        routine.end = Math.max(routine.end, item.end);
        continue;
      }
      const block = { items: [item], start: item.start, end: item.end, column: 0, group: { columns: 1 } };
      timed.push(block);
      if (blends) routine = block;
    }
    // Events at the same time go side by side.
    /** @type {number[]} when each column is free again */
    let columns = [];
    let group = { columns: 1 };
    for (const item of timed) {
      if (columns.every((end) => end <= item.start)) { columns = []; group = { columns: 1 }; }
      const free = columns.findIndex((end) => end <= item.start);
      item.column = free < 0 ? columns.length : free;
      columns[item.column] = item.end;
      group.columns = Math.max(group.columns, columns.length);
      item.group = group;
    }
    return { day, whole, timed };
  }

  /** Days side by side, from midnight at the top to midnight at the bottom, with a line at the time now. @param {Date[]} days */
  function timeline(days) {
    const week = days.length > 1;
    const plans = days.map(planDay);
    const today = days.findIndex((day) => sameDay(day, new Date()));
    const grid = { gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` };
    return h('div', { class: week ? 'timeline week' : 'timeline' },
      week || plans[0].whole.length || daily.has(dayKey(days[0])) ? h('div', { class: 'timeline-head', style: grid }, ...plans.map(({ day, whole }, i) => h('div', { 'data-day': dayKey(day) },
        week ? h('button', { class: i === today ? 'day-head today' : 'day-head', onClick: () => { anchor = day; view = 'day'; refresh(); } },
          h('span', null, day.toLocaleDateString('en-GB', { weekday: 'short' })), h('b', null, String(day.getDate())), dailyLine(day)) : dailyLine(day, true),
        h('div', { class: 'all-day' }, ...whole.map((e) => chip(e, day)))))) : '',
      h('div', { class: 'timeline-body' },
        ...Array.from({ length: 24 }, (_, hour) => h('div', { class: 'slot', style: { top: `${hour * 100 / 24}%` } }, h('span', null, hour ? formatTime(new Date(2000, 0, 1, hour), format) : ''))),
        h('div', { class: 'day-events', style: grid }, ...plans.map(({ day, timed }, i) => h('div', {
          'data-day': dayKey(day),
          class: i === today && week ? 'day-column today' : 'day-column',
          onClick: (/** @type {MouseEvent} */ e) => { // an empty hour
            const column = /** @type {HTMLElement} */ (e.currentTarget);
            const box = column.getBoundingClientRect();
            if (e.target === column) openEditor(null, day, Math.min(23, Math.floor((e.clientY - box.top) / box.height * 24)));
          },
        }, ...timed.map(({ items, start, end, column, group: g }) => {
          const place = { top: `${start / 14.4}%`, height: `calc(${(end - start) / 14.4}% - 3px)`, left: `${column * 100 / g.columns}%`, width: `calc(${100 / g.columns}% - 4px)` };
          return items.length > 1 ? blend(items, day, place) : chip(items[0].e, day, place);
        })))),
        today < 0 ? '' : h('div', { class: 'now' }, h('b'))));
  }

  /** Moves the line to the time now. */
  function moveNow() {
    const line = /** @type {HTMLElement | null} */ (body.querySelector('.now'));
    if (!line) return;
    const now = new Date();
    line.style.top = `${(now.getHours() * 60 + now.getMinutes()) / 14.4}%`;
    /** @type {HTMLElement} */ (line.firstChild).textContent = formatTime(now, format);
  }

  function yearView() {
    // Shifts are on most days, so they would hide everything else.
    /** @type {Map<string, string>} day → the colour of its first event */
    const days = new Map();
    const { from, to } = range();
    for (const e of events) {
      if (routineOf(e)) continue;
      const end = eventEnd(e);
      let day = startOfDay(eventStart(e));
      if (day < from) day = from;
      do {
        const key = dayKey(day);
        if (!days.has(key)) days.set(key, eventColour(e, members));
        day = addDays(day, 1);
      } while (day < end && day < to);
    }
    const today = dayKey(new Date());
    return h('div', { class: 'year' }, ...Array.from({ length: 12 }, (_, m) => {
      const first = new Date(anchor.getFullYear(), m, 1);
      const length = new Date(anchor.getFullYear(), m + 1, 0).getDate();
      return h('button', { class: 'year-month', onClick: () => { anchor = first; view = 'month'; refresh(); } },
        h('b', null, first.toLocaleDateString('en-GB', { month: 'long' })),
        h('span', { class: 'year-days' }, ...Array.from({ length }, (_x, i) => {
          const key = dayKey(new Date(anchor.getFullYear(), m, i + 1));
          return h('span', { class: key === today ? 'today' : '', style: { gridColumnStart: i ? '' : String(((first.getDay() + 6) % 7) + 1), background: days.get(key) || '' } }, i + 1);
        })));
    }));
  }

  function agendaView() {
    const days = Array.from({ length: 14 }, (_, i) => addDays(anchor, i));
    const sections = days.map((day) => ({ day, list: eventsOnDay(events, day) })).filter((s) => s.list.length);
    if (!sections.length) {
      return h('div', { class: 'empty' }, h('div', { class: 'icon' }, '📅'), h('p', null, 'Nothing on in these two weeks.'),
        h('button', { class: 'primary', onClick: () => openEditor(null) }, '+ Add an event'));
    }
    return h('div', { class: 'agenda' }, ...sections.map(({ day, list }) =>
      h('section', null, h('h3', { class: sameDay(day, new Date()) ? 'today' : '' }, dayTitle(day), ' ', dailyLine(day, true)), ...list.map((e) => eventRow(e, day)))));
  }

  function weekView() {
    const from = startOfWeek(anchor);
    return timeline(Array.from({ length: 7 }, (_, i) => addDays(from, i)));
  }

  function monthView() {
    const { from } = range();
    const month = anchor.getMonth();
    const heads = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => h('div', { class: 'month-head' }, d));
    const cells = Array.from({ length: 42 }, (_, i) => {
      const day = addDays(from, i);
      // Work and school come last: they're on most days, and would hide everything else.
      // A night shift is on the day it starts, not on the morning it finishes as well.
      const list = eventsOnDay(events, day).filter((e) => !e.shift || e.allDay || eventStart(e) >= day).sort((a, b) => Number(!!routineOf(a)) - Number(!!routineOf(b)));
      const cls = ['cell', day.getMonth() !== month ? 'other' : '', sameDay(day, new Date()) ? 'today' : ''].join(' ');
      const d = daily.get(dayKey(day));
      return h('button', { class: cls, 'data-day': dayKey(day), onClick: () => { anchor = day; view = 'day'; refresh(); } },
        h('span', { class: 'num' }, String(day.getDate()), d && d.dinner ? h('span', { class: 'daily-dinner' }, `🍽️ ${d.dinner}`) : '', d && d.icon ? h('span', { class: 'daily' }, `${d.icon} ${d.max}°`) : ''),
        ...list.slice(0, list.length > 2 ? 1 : 2).map((e) => h('span', { class: e.missed ? 'mini missed' : 'mini', 'data-event': e.id, style: painted(e) }, named(e))),
        list.length > 2 ? h('span', { class: 'more' }, `+${list.length - 1} more`) : null);
    });
    return h('div', { class: 'month' }, ...heads, ...cells);
  }

  function work() {
    const { from } = range();
    // As many weeks as the month needs, so there's more room for each.
    const days = view === 'month' ? (new Date(anchor.getFullYear(), anchor.getMonth() + 1, 1).getTime() - from.getTime()) / 86400000 : 7;
    return workView({ events, members: members.filter((m) => !withoutPeople.has(m.grevId)), first: from, weeks: Math.ceil(Math.round(days) / 7), month: view === 'month' ? anchor.getMonth() : null, title: rangeLabel, format, school: schooling,
      open: openEvent, openDay: (day) => { working = false; anchor = day; view = 'day'; paintNames(); refresh(); } });
  }

  /** Sizes the day or week: to fit, or as much bigger as it's zoomed. */
  function fit() {
    const all = /** @type {HTMLElement | null} */ (body.querySelector('.timeline'));
    const hours = /** @type {HTMLElement | null} */ (body.querySelector('.timeline-body'));
    body.classList.toggle('fits', !!all && zoom === 1);
    if (!all || !hours) return;
    all.style.width = '';
    hours.style.flex = hours.style.height = '';
    if (zoom === 1) return;
    body.classList.add('fits');
    const [width, height] = [all.offsetWidth, hours.offsetHeight];
    body.classList.remove('fits');
    if (view === 'week') all.style.width = `${width * zoom}px`;
    hours.style.flex = 'none';
    hours.style.height = `${height * zoom}px`;
  }
  /** @type {{ apart: number, zoom: number, x: number, y: number } | null} the place between two fingers, as it was before zooming */
  let pinch = null;
  const between = (/** @type {TouchEvent} */ e) => {
    const [a, b] = [e.touches[0], e.touches[1]];
    const [box, by] = [body.getBoundingClientRect(), zoomOf(body)];
    return { apart: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), x: ((a.clientX + b.clientX) / 2 - box.left) / by, y: ((a.clientY + b.clientY) / 2 - box.top) / by };
  };
  body.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 2 || !body.querySelector('.timeline')) return;
    e.preventDefault();
    dontTap();
    const now = between(e);
    pinch = { apart: Math.max(now.apart, 40), zoom, x: (body.scrollLeft + now.x) / zoom, y: (body.scrollTop + now.y) / zoom };
  }, { passive: false });
  body.addEventListener('touchmove', (e) => {
    if (!pinch || e.touches.length !== 2) return;
    if (e.cancelable) e.preventDefault();
    const now = between(e);
    const next = Math.min(6, Math.max(1, pinch.zoom * now.apart / pinch.apart));
    zoom = next < 1.05 ? 1 : next;
    fit();
    body.scrollTo(pinch.x * zoom - now.x, pinch.y * zoom - now.y);
  }, { passive: false });
  for (const end of ['touchend', 'touchcancel']) body.addEventListener(end, () => { pinch = null; });
  body.addEventListener('scroll', () => { if (body.querySelector('.timeline')) spot = [body.scrollLeft, body.scrollTop]; }, { passive: true });

  // ---- moving an event: held for a moment, then dragged to another time or day --------------------

  /** @type {{ e: CalEvent, chip: HTMLElement, ghost: HTMLElement, x: number, y: number, to: { day: string, minutes: number | null } | null } | null} */
  let moving = null;
  let holding = 0;
  /** Where it would go: a day, and a time in the day and week. @param {number} x @param {number} y */
  function place(x, y) {
    if (!moving) return;
    const by = zoomOf(moving.ghost);
    moving.ghost.style.transform = `translate(${(x - moving.x) / by}px, ${(y - moving.y) / by}px)`;
    const over = document.elementsFromPoint(x, y).map((el) => /** @type {HTMLElement | null} */ (el.closest('[data-day]'))).find((el) => el && body.contains(el));
    body.querySelectorAll('.drop-here').forEach((el) => { if (el !== over) el.classList.remove('drop-here'); });
    const label = /** @type {HTMLElement} */ (moving.ghost.querySelector('small') || moving.ghost);
    if (!over) { moving.to = null; return; }
    over.classList.add('drop-here');
    const day = over.dataset.day || '';
    if (moving.e.allDay || !over.classList.contains('day-column')) { moving.to = { day, minutes: null }; return; }
    const box = over.getBoundingClientRect();
    // The top of the event goes where its top is held, to the nearest quarter of an hour.
    const top = moving.chip.getBoundingClientRect().top + y - moving.y;
    const minutes = Math.min(1425, Math.max(0, Math.round((top - box.top) / box.height * 96) * 15));
    moving.to = { day, minutes };
    label.textContent = `${parseDay(day).toLocaleDateString('en-GB', { weekday: 'short' })} ${formatTime(new Date(2000, 0, 1, 0, minutes), format)}`;
  }
  body.addEventListener('pointerdown', (down) => {
    clearTimeout(holding);
    if (!down.isPrimary) { letGo(); return; } // a second finger zooms
    const chipEl = /** @type {HTMLElement | null} */ (down.target instanceof Element ? down.target.closest('[data-event]') : null);
    const e = chipEl && events.find((x) => x.id === chipEl.dataset.event);
    if (!chipEl || !e) return;
    const { clientX: x, clientY: y, pointerId } = down;
    const early = (/** @type {PointerEvent} */ m) => { if (Math.hypot(m.clientX - x, m.clientY - y) > 14) done(); };
    const done = () => { clearTimeout(holding); window.removeEventListener('pointermove', early); for (const end of ['pointerup', 'pointercancel']) window.removeEventListener(end, done); };
    window.addEventListener('pointermove', early);
    for (const end of ['pointerup', 'pointercancel']) window.addEventListener(end, done);
    holding = window.setTimeout(() => {
      done();
      if (!chipEl.isConnected) return;
      dontTap();
      if (!e.editable || e.shift) { toast(e.eventId.startsWith('home:') || e.shift ? 'That comes from somewhere else, so it can’t be dragged. Tap it to see.' : 'That calendar can’t be changed here.'); return; }
      if (e.repeat) { toast('That repeats, so dragging one isn’t possible. Tap it to change them all.'); return; }
      const [box, by] = [chipEl.getBoundingClientRect(), zoomOf(document.body)];
      const ghost = /** @type {HTMLElement} */ (chipEl.cloneNode(true));
      ghost.classList.add('event-ghost');
      Object.assign(ghost.style, { left: `${box.left / by}px`, top: `${box.top / by}px`, width: `${box.width / by}px`, height: `${box.height / by}px` });
      document.body.append(ghost);
      chipEl.classList.add('being-moved');
      moving = { e, chip: chipEl, ghost, x, y, to: null };
      body.setPointerCapture(pointerId);
    }, 450);
  });
  body.addEventListener('pointermove', (m) => { if (moving) place(m.clientX, m.clientY); });
  body.addEventListener('touchmove', (m) => { if (moving && m.cancelable) m.preventDefault(); }, { passive: false });
  function letGo() {
    const was = moving;
    moving = null;
    if (!was) return null;
    was.ghost.remove();
    was.chip.classList.remove('being-moved');
    body.querySelectorAll('.drop-here').forEach((el) => el.classList.remove('drop-here'));
    return was;
  }
  body.addEventListener('pointerup', () => { const was = letGo(); if (was && was.to) moveTo(was.e, was.to); });
  body.addEventListener('pointercancel', letGo);

  /** @param {CalEvent} e @param {{ day: string, minutes: number | null }} to */
  async function moveTo(e, to) {
    const start = eventStart(e);
    const next = parseDay(to.day);
    if (!e.allDay) next.setHours(0, to.minutes === null ? start.getHours() * 60 + start.getMinutes() : to.minutes);
    if (next.getTime() === start.getTime()) return;
    try {
      const stored = e.sourceId ? e : await api.calendarEvent(e.eventId);
      const body = {
        title: e.sourceId ? e.name || e.title : stored.title, allDay: e.allDay, memberId: stored.memberId, repeat: null, location: stored.location, notes: e.sourceId ? null : stored.notes,
        colour: e.sourceId ? null : stored.colour, private: !e.sourceId && stored.private, shift: false, details: e.sourceId ? null : stored.details,
      };
      /** @param {Date} from */
      const at = (from) => {
        if (e.allDay) return { ...body, start: dayKey(from), end: dayKey(addDays(from, Math.max(1, Math.round((eventEnd(e).getTime() - start.getTime()) / 86400000)))) };
        return { ...body, start: from.toISOString(), end: new Date(from.getTime() + eventEnd(e).getTime() - start.getTime()).toISOString() };
      };
      const put = (/** @type {Date} */ from) => (e.sourceId ? api.updateSourceEvent(e.sourceId, e.eventId, at(from)) : api.updateCalendarEvent(e.eventId, at(from)));
      await put(next);
      toast(`Moved to ${dateText(next, { weekday: 'long', day: 'numeric', month: 'short' })}${e.allDay ? '' : `, ${formatTime(next, format)}`}`, { label: '↩︎ Undo', run: async () => {
        try { await put(start); toast('Put back'); } catch (err) { toast(/** @type {Error} */ (err).message); }
        refresh();
      } });
    } catch (err) { toast(/** @type {Error} */ (err).message); }
    refresh();
  }

  function paintBody() {
    letGo();
    const at = spot;
    if (zoomed !== view) { zoomed = view; zoom = 1; }
    body.replaceChildren(working ? '' : h('div', { class: 'range' }, rangeLabel),
      working ? work() : view === 'agenda' ? agendaView() : view === 'day' ? timeline([anchor]) : view === 'week' ? weekView() : view === 'year' ? yearView() : monthView());
    moveNow();
    const head = /** @type {HTMLElement | null} */ (body.querySelector('.timeline-head'));
    body.style.setProperty('--head', `${head ? head.offsetHeight : 0}px`); // long events keep their names in sight below it
    fit();
    if (zoom > 1) body.scrollTo(at[0], at[1]);
  }

  // ---- finding events, and which calendars show -----------------------------------------------------

  function find() {
    openKeyboard({ title: 'Find an event, place or person', maxLength: 60, onDone: async (text) => {
      const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
      if (!words.length) return;
      const today = startOfDay(new Date());
      /** @type {CalEvent[]} */
      let all;
      try { all = await loadEvents(addDays(today, -60), addDays(today, 335)); } catch (e) { toast(/** @type {Error} */ (e).message); return; }
      const found = all.filter((e) => {
        const about = [e.title, e.location, e.notes, e.sourceName, e.organiser, eventWho(e, members), ...(e.categories || []), ...(e.guests || []).map((g) => g.name)].join(' ').toLowerCase();
        return !routineOf(e) && words.every((w) => about.includes(w));
      });
      const soonest = [...found.filter((e) => eventEnd(e) >= today), ...found.filter((e) => eventEnd(e) < today).reverse()].slice(0, 100);
      body.classList.remove('fits');
      body.replaceChildren(
        h('div', { class: 'found row' },
          h('span', { class: 'range' }, found.length ? `“${text.trim()}”: ${found.length} found` : `Nothing called “${text.trim()}” in the last two months or the next eleven.`),
          h('span', { class: 'spacer' }), h('button', { onClick: refresh }, 'Close')),
        h('div', { class: 'agenda' }, ...soonest.map((e) => h('section', null,
          h('h3', null, dateText(eventStart(e), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })), eventRow(e, eventStart(e))))));
      body.scrollTop = 0;
    } });
  }

  /** Each calendar's colour, and whether it shows. */
  async function openCalendars() {
    /** @type {{ id: string, name: string, memberId: string | null, colour: string | null }[]} */
    let sources;
    try { sources = await api.calendarSources(); } catch (e) { toast(/** @type {Error} */ (e).message); return; }
    const overlay = /** @type {HTMLElement} */ (document.getElementById('overlay'));
    let choosing = '';
    const list = h('div', { class: 'calendar-list' });
    /** @param {string} id @param {string} name @param {HTMLElement | string} dot @param {HTMLElement | string} more */
    const row = (id, name, dot, more) => h('div', null, h('div', { class: 'list-item' }, dot, h('span', { class: 'spacer-text' }, name),
      h('button', { class: hidden.has(id) ? 'choice' : 'choice on', onClick: () => {
        toggle(id);
        paint();
      } }, hidden.has(id) ? 'Hidden' : '✓ Shown')), more);
    const paint = () => list.replaceChildren(
      row('screen', 'Added on this screen', '', ''),
      ...sources.map((s) => {
        /** @param {string | null} colour */
        const pick = async (colour) => {
          try { await api.setCalendarColour(s.id, colour); s.colour = colour; choosing = ''; paint(); refresh(); } catch (e) { toast(/** @type {Error} */ (e).message); }
        };
        return row(s.id, s.name,
          h('button', { class: 'round', 'aria-label': `Colour of ${s.name}`, style: { background: eventColour(s, members) }, onClick: () => { choosing = choosing === s.id ? '' : s.id; paint(); } }),
          choosing === s.id ? h('div', { class: 'calendar-colour' },
            h('button', { class: s.colour ? 'choice' : 'choice on', onClick: () => pick(null) }, `${eventWho(s, members)}’s colour`),
            colourPicker(s.colour, pick)) : '');
      }));
    paint();
    overlay.replaceChildren(h('div', { class: 'sheet' }, h('h2', null, 'Calendars'),
      h('p', { class: 'muted' }, sources.length ? 'Tap a colour to change it. Hidden calendars are only left out of this page.' : 'Connect iCloud, Google or Outlook, or import a calendar file, in Settings → Calendars.'),
      list, h('div', { class: 'row' }, h('span', { class: 'spacer' }), h('button', { class: 'primary', onClick: closeOverlay }, 'Done'))));
  }

  /** Events read from a photo of a letter, invite or rota: checked here before they're added. */
  function fromPhoto() {
    photoImport({ kind: 'events', title: '📷 Events from a photo',
      intro: 'Scan this, then take a photo of a school letter, invite or rota. Grev Home reads the events out of it for you to check.',
      ready: (found, show, close, again) => {
        const footer = (/** @type {HTMLElement[]} */ ...more) => h('div', { class: 'row' }, h('span', { class: 'spacer' }), ...more);
        if (!found.events.length) {
          show(h('p', null, 'No events found in that photo.'), footer(h('button', { onClick: close }, 'Close'), h('button', { class: 'primary', onClick: again }, 'Try another')));
          return;
        }
        const { list, button } = tickList(found.events, (e) => [h('strong', null, e.title), h('br'),
          h('span', { class: 'muted' }, [dateText(new Date(`${e.date}T00:00`), { weekday: 'short', day: 'numeric', month: 'short' }),
            e.start ? `${e.start}${e.end ? `–${e.end}` : ''}` : 'All day', e.location, e.notes].filter(Boolean).join(' · '))],
        (n) => `Add ${n} to the calendar`, async (picked) => {
          let added = 0;
          for (const e of picked) {
            const day = new Date(`${e.date}T00:00`);
            const start = e.start ? new Date(`${e.date}T${e.start}`) : day;
            const end = e.start ? (e.end && e.end > e.start ? new Date(`${e.date}T${e.end}`) : new Date(start.getTime() + 3600000)) : addDays(day, 1);
            try {
              await api.addCalendarEvent({ title: e.title, allDay: !e.start, start: e.start ? start.toISOString() : dayKey(day), end: e.start ? end.toISOString() : dayKey(end),
                memberId: null, location: e.location, notes: e.notes, repeat: null });
              added++;
            } catch (err) { toast(/** @type {Error} */ (err).message); break; }
          }
          if (added) toast(`Added ${added} event${added === 1 ? '' : 's'}`);
          close();
          refresh();
        });
        show(h('p', { class: 'muted' }, 'Here’s what it found. Untick anything that’s wrong, then add the rest.'), list, footer(h('button', { onClick: close }, 'Cancel'), button));
      } });
  }

  // ---- event details and editor -------------------------------------------------------------------

  /** @param {CalEvent} e */
  function openEvent(e) {
    const overlay = /** @type {HTMLElement} */ (document.getElementById('overlay'));
    const day = eventStart(e);
    const dayOff = e.eventId.startsWith('off:');
    const kept = e.eventId.startsWith('home:') ? KEPT_IN[e.eventId.split(':')[1]] : null;
    const school = atSchool(e);
    const pattern = dayOff || e.eventId.startsWith('work:');
    const hours = e.was ? { ...e, ...e.was, allDay: false } : e; // the shift or school day they're not at
    const last = hours.allDay ? addDays(eventEnd(hours), -1) : eventEnd(hours);
    const link = e.url ? qrCanvas(e.url, 180) : null;
    const people = eventPeople(e, members);
    // Off sick, didn't go or can't go. Choose who, then why. Once it's everyone, the event is crossed out.
    const going = [
      ...(people.length ? people : members).map((m) => ({ id: m.grevId, name: m.name, colour: m.colour })),
      ...(e.sourceId ? [] : e.guests || []).map((g) => ({ id: `guest:${g.name}`, name: g.name, colour: g.colour || FAMILY_COLOUR })),
    ];
    const everyone = (e.absences || []).find((a) => !a.memberId);
    /** @type {Record<string, string>} */
    const away = Object.fromEntries(everyone ? going.map((p) => [p.id, everyone.why]) : (e.absences || []).map((a) => [a.memberId, a.why]));
    let chosen = going.length === 1 ? [going[0].id] : /** @type {string[]} */ ([]);
    const absences = h('div', { class: 'absences' });
    // How much leave they have left, if it's counted.
    const leaveLeft = h('p', { class: 'muted', hidden: true });
    if (pattern || (e.shift && !school)) api.leave().then((all) => {
      const l = all.find((x) => x.memberId === e.memberId);
      if (l) { leaveLeft.textContent = `🏖️ Annual leave: ${leaveText(l)}`; leaveLeft.hidden = false; }
    }, () => {});
    /** The bank holiday it's on, if it is one: offered first. */
    let holiday = '';
    if (e.shift || dayOff) api.bankHolidays().then(({ days }) => { holiday = days[dayKey(day)] || ''; if (holiday) paintAbsences(); }, () => {});
    /** @param {string} why */
    const mark = async (why) => {
      if (!chosen.length) { toast('Tap who it is first.'); return; }
      const set = chosen.every((id) => away[id] === why) ? null : why;
      try {
        if (dayOff) { // a day taken off without saying why: its shifts come back, with the reason
          await api.setDayOff(/** @type {string} */ (e.memberId), dayKey(day), false);
          const shifts = (await loadEvents(day, addDays(day, 1))).filter((x) => x.eventId === `work:${e.memberId}` && sameDay(eventStart(x), day));
          for (const x of shifts) await api.setAbsence(x.id, (x.was || x).start, e.memberId, why);
          closeOverlay();
          refresh();
          return;
        }
        if (everyone) {
          await api.setAbsence(e.id, hours.start, null, null);
          for (const id of Object.keys(away)) if (!chosen.includes(id)) await api.setAbsence(e.id, hours.start, id, away[id]);
          e.absences = null;
        }
        for (const id of chosen) {
          await api.setAbsence(e.id, hours.start, id, set);
          if (set) away[id] = set; else delete away[id];
        }
        if (e.shift) { closeOverlay(); refresh(); return; } // it moves to or from the top of the day
        if (going.length > 1) chosen = [];
      } catch (err) { toast(/** @type {Error} */ (err).message); }
      paintAbsences();
      refresh();
    };
    const paintAbsences = () => absences.replaceChildren(
      going.length > 1 ? h('p', { class: 'muted' }, 'Can’t someone make it? Tap who, then why.') : '',
      going.length > 1 ? h('div', { class: 'choices' },
        h('button', { class: chosen.length === going.length ? 'choice on' : 'choice', onClick: () => { chosen = chosen.length === going.length ? [] : going.map((p) => p.id); paintAbsences(); } }, 'Everyone'),
        ...going.map((p) => h('button', { class: chosen.includes(p.id) ? 'choice on' : 'choice', onClick: () => {
          chosen = chosen.includes(p.id) ? chosen.filter((id) => id !== p.id) : [...chosen, p.id];
          paintAbsences();
        } }, h('span', { class: 'dot', style: { background: p.colour } }), away[p.id] ? h('s', null, p.name) : p.name, away[p.id] ? ABSENCES[away[p.id]][0] : ''))) : '',
      holiday ? h('p', { class: 'muted' }, `🏦 It’s a bank holiday: ${holiday}`) : '',
      h('div', { class: 'choices' }, ...Object.keys(ABSENCES).filter((why) => !DAY_OFF_REASONS.includes(why) || e.shift || dayOff).sort((a, b) => (holiday ? Number(b === 'bank') - Number(a === 'bank') : 0)).map((why) =>
        h('button', { class: chosen.length && chosen.every((id) => away[id] === why) ? 'choice on' : 'choice', onClick: () => mark(why) }, absence(why, e).join(' ')))));
    paintAbsences();
    // A clash, and who's taking a child: for this day, or every time when it repeats.
    const clash = h('div', { class: 'clash-part' });
    const children = people.filter((m) => /** @type {any} */ (m).role === 'child');
    const adults = members.filter((m) => m.role !== 'child');
    let taking = e.taking;
    let always = !!e.repeat;
    const paintClash = () => {
      const text = clashes.get(e.id);
      const canTake = children.length && !kept && !pattern && !e.shift && !dayOff && adults.length && !people.some((m) => adults.some((a) => a.grevId === m.grevId));
      /** @param {string | null} who */
      const take = async (who) => {
        try {
          await api.setTaking(e.id, hours.start, who, always);
          taking = who;
          e.taking = who;
          const now = await api.calendarClashes(eventStart(e).toISOString(), new Date(Math.max(eventEnd(e).getTime(), eventStart(e).getTime() + 60000)).toISOString());
          const mine = now.find((c) => c.eventId === e.id);
          if (mine) clashes.set(e.id, mine.text); else clashes.delete(e.id);
        } catch (err) { toast(/** @type {Error} */ (err).message); }
        paintClash();
        refresh();
      };
      clash.replaceChildren(
        text ? h('div', { class: 'clash' }, h('span', null, `⚠️ ${text}`), h('button', { onClick: async () => {
          try { await api.clashIsFine(e.id, hours.start); clashes.delete(e.id); paintClash(); refresh(); } catch (err) { toast(/** @type {Error} */ (err).message); }
        } }, 'That’s fine')) : '',
        canTake ? h('p', { class: 'muted' }, `🚗 Who’s taking ${children.map((m) => m.name).join(' and ')}?`) : '',
        canTake ? h('div', { class: 'choices' }, ...adults.map((m) => h('button', { class: taking === m.grevId ? 'choice on' : 'choice', onClick: () => take(taking === m.grevId ? null : m.grevId) },
          h('span', { class: 'dot', style: { background: m.colour } }), m.name)),
          e.repeat ? h('button', { class: always ? 'choice on' : 'choice', 'aria-pressed': String(always), onClick: () => { always = !always; paintClash(); } }, '🔁 Every time') : '') : '');
    };
    paintClash();
    const answers = /** @type {Record<string, string>} */ ({ yes: '✓', no: '✗', maybe: '?' });
    overlay.replaceChildren(h('div', { class: 'sheet' },
      h('div', { class: 'swatch', style: { background: eventColour(e, members) } }),
      h('h2', null, e.title),
      h('p', null, `${dateText(day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}${last > day && !sameDay(day, last) ? ` – ${dateText(last, { weekday: 'long', day: 'numeric', month: 'long' })}` : ''} · ${timeLabel(hours, format)}${e.tentative ? ' · Not certain yet' : ''}`),
      e.location ? h('p', { class: 'muted' }, `📍 ${e.location}`) : null,
      e.notes ? h('p', { class: 'muted notes' }, e.notes) : null,
      e.organiser ? h('p', { class: 'muted' }, `Organised by ${e.organiser}`) : null,
      e.guests && e.guests.length ? h('p', { class: 'muted' }, `👥 ${e.guests.map((g) => (g.answer ? `${g.name} ${answers[g.answer]}` : g.name)).join(', ')}`) : null,
      e.categories && e.categories.length ? h('p', { class: 'muted' }, `🏷️ ${e.categories.join(', ')}`) : null,
      e.alerts && e.alerts.some((m) => m >= 0) ? h('p', { class: 'muted' }, `🔔 ${e.alerts.map((m) => (m ? `${duration(m)} before` : 'When it starts')).join(', ')}`) : null,
      link ? h('div', { class: 'row' }, h('div', { class: 'guest-qr' }, link), h('span', { class: 'muted' }, 'Scan to open its link on a phone.')) : null,
      h('p', { class: 'muted' }, kept ? `From ${kept[1]}.` : pattern || school ? `From ${eventWho(e, members)}’s routines, in account settings.`
        : !e.sourceId ? `${eventWho(e, members)}${e.repeat ? ` · 🔁 ${repeatText(e.repeat)}` : ''}`
          : `From the “${e.sourceName}” calendar (${eventWho(e, members)}).${e.editable ? '' : ' It can’t be changed here.'}`),
      clash,
      kept ? null : absences,
      leaveLeft,
      h('div', { class: 'row' },
        e.was ? h('button', { onClick: () => mark(away[chosen[0]]) }, school ? 'Going after all' : 'Working after all') : pattern ? h('button', { onClick: async () => {
          try {
            await api.setDayOff(/** @type {string} */ (e.memberId), dayKey(day), !dayOff);
            closeOverlay();
            refresh();
          } catch (err) { toast(/** @type {Error} */ (err).message); }
        } }, dayOff ? 'Working after all' : 'Take this shift off') : '',
        kept ? h('button', { onClick: () => { closeOverlay(); kept[2](); } }, `Open ${kept[0]}`) : '',
        e.shift || dayOff ? h('button', { onClick: () => openTimeOff({ from: dayKey(day), why: holiday ? 'bank' : 'leave',
          people: holiday ? members.map((m) => m.grevId) : e.memberId ? [e.memberId] : [] }, refresh) }, 'More days or people') : '',
        e.editable ? h('button', { onClick: () => { closeOverlay(); openEditor(e); } }, '✏️ Change') : '',
        h('span', { class: 'spacer' }),
        h('button', { class: 'primary', onClick: closeOverlay }, 'Close'))));
  }

  /**
   * @param {CalEvent | null} existing
   * @param {Date} [day] - the day to start a new event on
   * @param {number} [hour] - and the hour
   */
  async function openEditor(existing, day, hour) {
    const now = new Date();
    const base = day || (view === 'agenda' || view === 'day' ? anchor : now);
    const startDefault = new Date(startOfDay(base));
    startDefault.setHours(hour !== undefined ? hour : sameDay(base, now) ? now.getHours() + 1 : 9, 0, 0, 0);

    const draft = {
      title: '',
      kind: /** @type {string | null} */ (null),
      allDay: false,
      start: startDefault,
      minutes: 60,
      days: 1,
      people: state.member ? [state.member.grevId] : /** @type {string[]} */ ([]), // nobody chosen: the whole family
      guests: /** @type {string[]} */ ([]),
      alerts: [10],
      points: 1,
      repeat: /** @type {string | null} */ (null),
      until: /** @type {string | null} */ (null),
      location: '',
      notes: '',
      colour: /** @type {string | null} */ (null),
      private: false,
      shift: false,
      routine: /** @type {'work' | 'school'} */ ('work'), // a shift is work, or an extra school day
      usual: false, // a shift at the person's normal hours for that day
      source: /** @type {string | null} */ (existing ? existing.sourceId : null), // the connected calendar it's kept in; null: this screen
    };
    /** @type {{ id: string, name: string, memberId: string | null, canEdit: boolean }[]} */
    let sources = [];
    /** @type {SavedPerson[]} */
    let saved = [];
    try { saved = await api.calendarPeople(); } catch { /* the family can still be chosen */ }
    if (!existing) {
      try { sources = (await api.calendarSources()).filter((/** @type {any} */ s) => s.canEdit); } catch { /* this screen's own calendar still works */ }
    }

    if (existing) {
      try {
        const stored = existing.sourceId ? existing : await api.calendarEvent(existing.eventId);
        // loadEvents puts marks in front of some titles, which must not be saved to the real calendar.
        draft.title = existing.sourceId ? existing.name || stored.title : stored.title;
        draft.allDay = stored.allDay;
        draft.people = stored.memberId ? [stored.memberId] : [];
        draft.repeat = stored.repeat;
        draft.private = stored.private;
        draft.shift = stored.shift;
        draft.routine = stored.shift && stored.title === 'School' ? 'school' : 'work';
        draft.location = stored.location || '';
        draft.notes = stored.notes || '';
        draft.colour = existing.sourceId ? null : stored.colour;
        if (stored.details) {
          const { kind, people, guests, alerts, until, points } = stored.details;
          Object.assign(draft, { kind, guests: guests || [], alerts: alerts || [10], until, points: points ?? 1 });
          if (people) draft.people = people.filter((/** @type {string} */ id) => members.some((m) => m.grevId === id));
        }
        if (stored.allDay) {
          draft.start = parseDay(stored.start);
          draft.days = Math.max(1, Math.round((parseDay(stored.end).getTime() - draft.start.getTime()) / 86400000));
        } else {
          draft.start = new Date(stored.start);
          draft.minutes = Math.max(0, Math.round((new Date(stored.end).getTime() - draft.start.getTime()) / 60000));
        }
      } catch (e) { toast(/** @type {Error} */ (e).message); return; }
    }

    const title = textField({ value: draft.title, placeholder: 'What is it?', maxLength: 120, onChange: (v) => { draft.title = v; } });
    const place = textField({ value: draft.location, placeholder: 'Where (optional)', maxLength: 200, onChange: (v) => { draft.location = v; paint(); } });
    const notes = textField({ value: draft.notes, placeholder: 'Notes (optional)', maxLength: 2000, multiline: true, onChange: (v) => { draft.notes = v; paint(); } });
    const form = h('div', { class: 'editor event-form' });

    /** @param {string} label @param {boolean} on @param {() => void} pick @param {string} [colour] */
    const choice = (label, on, pick, colour) => h('button', { class: on ? 'choice on' : 'choice', onClick: () => { pick(); paint(); } },
      colour ? h('span', { class: 'dot', style: { background: colour } }) : null, label);
    /** @template T @param {T[]} list @param {T} item */
    const toggled = (list, item) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);

    // Extra shifts and school days start with that person's normal hours for the day, unless different hours are chosen.
    /** @param {'work' | 'school'} routine */
    const peopleFor = (routine) => members.filter((m) => m[routine] || (state.member && m.grevId === state.member.grevId));
    const workers = peopleFor('work');
    const pupils = peopleFor('school');
    /** Whoever's chosen's normal hours on the chosen day, if they have any. */
    const normalHours = () => {
      const pattern = members.find((m) => m.grevId === draft.people[0])?.[draft.routine];
      return pattern ? hoursOn(pattern, draft.start) : null;
    };
    const useNormal = () => {
      const hours = normalHours();
      draft.usual = !!hours;
      if (hours) { draft.start = timeOn(draft.start, hours.start); draft.minutes = shiftMinutes(hours); }
    };
    /** @param {'work' | 'school'} routine @param {import('../main.js').Member} m */
    const startShift = (routine, m) => {
      Object.assign(draft, { shift: true, routine, kind: null, allDay: false, source: null, people: [m.grevId] });
      useNormal();
      if (!draft.usual) { draft.start = timeOn(draft.start, routine === 'school' ? '08:45' : '09:00'); draft.minutes = routine === 'school' ? 390 : 480; }
    };
    /** @param {'work' | 'school'} routine */
    const shiftChoice = (routine) => {
      const people = routine === 'school' ? pupils : workers;
      return !existing && people.length ? choice(routine === 'school' ? '🎒 School day' : '💼 Work', draft.shift && draft.routine === routine,
        () => startShift(routine, people.find((m) => m.grevId === draft.people[0]) || people[0])) : '';
    };

    const kindPart = () => {
      if (existing && (draft.source || draft.shift)) return '';
      const [icon, name] = draft.shift ? (draft.routine === 'school' ? ['🎒', 'School day'] : ['💼', 'Work']) : EVENT_KINDS[draft.kind || ''] || ['📅', 'Event'];
      return part('kind', icon, 'What kind', name, h('div', { class: 'choices' },
        choice('📅 Event', !draft.kind && !draft.shift, () => { draft.kind = null; draft.shift = false; }),
        shiftChoice('work'), shiftChoice('school'),
        !existing && members.some((m) => m.work || m.school) ? choice('🏖️ Time off', false, () => openTimeOff({ from: dayKey(draft.start) }, refresh)) : '',
        ...(draft.source ? [] : Object.entries(EVENT_KINDS).map(([id, [symbol, label]]) => choice(`${symbol} ${label}`, draft.kind === id && !draft.shift, () => {
          Object.assign(draft, { kind: id, shift: false });
          if (id === 'birthday' || id === 'trip') { draft.allDay = true; draft.start = startOfDay(draft.start); }
          if (id === 'birthday') draft.repeat = 'yearly';
          if (id === 'chore') { draft.until = null; }
        })))));
    };

    const dateRow = () => dateField({ title: 'Date', value: dayKey(draft.start), onChange: (v) => {
      const to = parseDay(v || dayKey(draft.start));
      draft.start = new Date(to.getFullYear(), to.getMonth(), to.getDate(), draft.start.getHours(), draft.start.getMinutes());
      if (draft.shift && draft.usual) useNormal(); // that day's normal hours (some days can differ)
      paint();
    } }).el;
    const timeRows = () => {
      const end = new Date(draft.start.getTime() + draft.minutes * 60000);
      const clock = (/** @type {Date} */ d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      return h('div', { class: 'times' },
        h('div', null, h('label', null, 'Start'), timeField({ title: 'Start', small: true, value: clock(draft.start), onChange: (v) => { draft.start = timeOn(draft.start, v || '00:00'); paint(); } })),
        h('div', null, h('label', null, 'Finish'), timeField({ title: 'Finish', small: true, value: clock(end),
          note: () => (sameDay(end, draft.start) ? '' : sameDay(end, addDays(draft.start, 1)) ? ' (next day)' : ` (${dateText(end, { day: 'numeric', month: 'short' })})`),
          onChange: (v, moved) => {
            const whole = Math.floor(draft.minutes / 1440) * 1440; // an event that goes on for days keeps them
            const until = timeOn(draft.start, v || '00:00').getTime() - draft.start.getTime();
            draft.minutes = moved !== null ? Math.max(0, draft.minutes + moved) : whole + ((until / 60000 + 1440) % 1440);
            if (draft.shift) draft.minutes = Math.min(1440, draft.minutes || 1440);
            paint();
          } })));
    };
    const actions = (/** @type {string} */ add) => h('div', { class: 'row actions' },
      h('button', { class: 'ghost', onClick: () => { paintBody(); } }, 'Cancel'),
      existing ? h('button', { class: 'danger', onClick: remove }, draft.repeat ? 'Delete all repeats' : 'Delete') : null,
      h('span', { class: 'spacer' }),
      h('button', { class: 'primary', onClick: save }, existing ? 'Save' : add));

    const part = folds(form, () => paint(), 'when');

    const when = () => {
      const end = draft.allDay ? addDays(draft.start, draft.days - 1) : new Date(draft.start.getTime() + draft.minutes * 60000);
      const date = (/** @type {Date} */ d) => dateText(d, { weekday: 'short', day: 'numeric', month: 'short' });
      const last = sameDay(end, draft.start) ? '' : date(end);
      return draft.allDay ? `${date(draft.start)}${last && ` – ${last}`}, all day`
        : `${date(draft.start)}, ${formatTime(draft.start, format)}${draft.minutes ? ` – ${last && `${last}, `}${formatTime(end, format)}` : ''}`;
    };

    // A picture for the event: kept as an emoji at the start of its title, so it shows anywhere the title does.
    const EVENT_PICTURES = ['🦷', '🩺', '💇', '🎂', '🎉', '🍽️', '🎬', '⚽', '🏊', '🎵', '🏫', '✈️', '🚗', '🛒', '🐶', '💼'];
    const picturePart = () => {
      const chosen = pictureOf(draft.title);
      /** @param {string} e */
      const pick = (e) => { draft.title = withPicture(draft.title, e); title.set(draft.title); paint(); };
      return part('picture', chosen || '🖼️', 'Picture', chosen ? 'Shown before its name' : 'None',
        emojiChoices({ value: chosen, suggested: EVENT_PICTURES, title: 'A picture for the event', onPick: pick }),
        chosen ? h('button', { class: 'ghost', onClick: () => pick('') }, '✕ No picture') : '');
    };

    const paintShift = () => {
      const people = draft.routine === 'school' ? pupils : workers;
      const who = people.find((m) => m.grevId === draft.people[0]);
      const hours = normalHours();
      const span = hours ? `${formatTime(timeOn(draft.start, hours.start), format)} – ${formatTime(timeOn(draft.start, hours.end), format)}` : '';
      part.show('', [kindPart(),
        part('people', '👥', 'Who', who ? who.name : '',
          h('div', { class: 'choices' }, ...people.map((m) => choice(m.name, draft.people[0] === m.grevId, () => startShift(draft.routine, m), m.colour)))),
        part('when', '🕒', 'When', when(), dateRow(),
          // Normal hours fill themselves in for the day; different hours are typed in.
          hours ? h('div', { class: 'choices' },
            choice(`Normal hours (${span})`, draft.usual, useNormal),
            choice('Different hours', !draft.usual, () => { draft.usual = false; })) : '',
          draft.usual ? '' : timeRows())],
      actions(draft.routine === 'school' ? 'Add school day' : 'Add shift'));
    };

    /** Tapping someone changes them instead of choosing them. */
    let changing = false;

    /** Adds or changes someone who isn't on this screen. @param {SavedPerson | null} person */
    const personSheet = (person) => {
      const next = person ? { ...person } : { name: '', group: 'family', colour: PERSON_COLOURS.find((c) => !saved.some((p) => p.colour === c)) || PERSON_COLOURS[0] };
      const layer = h('div', { class: 'assistant-layer centre' });
      const name = textField({ value: next.name, placeholder: 'Name', maxLength: 40, onChange: (v) => { next.name = v; } });
      const groups = h('div', { class: 'choices' });
      const paintGroups = () => groups.replaceChildren(...Object.entries(PEOPLE_GROUPS).map(([id, label]) =>
        h('button', { class: next.group === id ? 'choice on' : 'choice', onClick: () => { next.group = id; paintGroups(); } }, label)));
      paintGroups();
      /** @param {() => Promise<void>} change */
      const finish = async (change) => {
        try { await change(); saved = await api.calendarPeople(); layer.remove(); changing = false; paint(); } catch (e) { toast(/** @type {Error} */ (e).message); }
      };
      layer.append(h('div', { class: 'sheet person-sheet' }, h('h2', null, person ? person.name : 'Add someone'), name.el, groups,
        colourPicker(next.colour, (c) => { next.colour = c; }),
        h('div', { class: 'row' },
          person ? h('button', { class: 'danger', onClick: () => finish(async () => { await api.removePerson(person.name); }) }, 'Remove') : '',
          h('span', { class: 'spacer' }),
          h('button', { class: 'ghost', onClick: () => layer.remove() }, 'Cancel'),
          h('button', { class: 'primary', onClick: () => finish(async () => {
            const now = await api.savePerson(next, person && person.name);
            draft.guests = person ? draft.guests.map((g) => (sameName(g, person.name) ? now.name : g)) : [...draft.guests.filter((g) => !sameName(g, now.name)), now.name];
          }) }, 'Save'))));
      document.body.append(layer);
    };

    /** Everyone from outside the household, by where they're from. */
    const otherPeople = () => {
      const others = draft.guests.filter((g) => !saved.some((p) => sameName(p.name, g)));
      const going = (/** @type {string} */ name) => draft.guests.some((g) => sameName(g, name));
      return [
        ...Object.entries(PEOPLE_GROUPS).flatMap(([id, label]) => {
          const group = saved.filter((p) => p.group === id);
          return group.length ? [h('label', null, label), h('div', { class: 'choices' }, ...group.map((p) => (changing
            ? h('button', { class: 'choice', onClick: () => personSheet(p) }, h('span', { class: 'dot', style: { background: p.colour } }), `${p.name} ✏️`)
            : choice(p.name, going(p.name), () => { draft.guests = going(p.name) ? draft.guests.filter((g) => !sameName(g, p.name)) : [...draft.guests, p.name]; }, p.colour))))] : [];
        }),
        others.length ? h('div', { class: 'choices' }, ...others.map((name) => choice(`${name}  ✕`, true, () => { draft.guests = draft.guests.filter((g) => g !== name); }))) : null,
        h('div', { class: 'row' },
          h('button', { onClick: () => personSheet(null) }, '＋ Add someone'),
          saved.length ? h('button', { class: 'ghost', onClick: () => { changing = !changing; paint(); } }, changing ? 'Done changing' : '✏️ Change people') : ''),
      ];
    };

    const paint = () => {
      if (draft.shift) { paintShift(); return; }
      const chore = draft.kind === 'chore';
      const repeats = REPEATS.filter(([id]) => !id || !draft.source || !['weekdays', 'fortnightly'].includes(id));
      const days = repeatDays(draft.repeat);
      const source = sources.find((s) => s.id === draft.source);
      const family = draft.people.length ? members.filter((m) => draft.people.includes(m.grevId)).map((m) => m.name) : [chore ? 'Anyone' : 'Everyone'];
      const alert = (/** @type {number} */ m) => (m ? `${duration(m)} before` : 'When it starts');
      part.show(title.el, [
        kindPart(),
        picturePart(),
        part('when', '🕒', 'When', when(),
          h('div', { class: 'choices' },
            choice('At a time', !draft.allDay, () => { if (draft.allDay) draft.start = timeOn(draft.start, '09:00'); draft.allDay = false; }),
            choice('All day', draft.allDay, () => { draft.allDay = true; draft.start = startOfDay(draft.start); })),
          draft.allDay
            ? h('div', { class: 'times' },
              h('div', null, h('label', null, 'First day'), dateRow()),
              h('div', null, h('label', null, 'Last day'), dateField({ title: 'Last day', value: dayKey(addDays(draft.start, draft.days - 1)), onChange: (v) => {
                draft.days = Math.min(366, Math.max(1, Math.round((parseDay(v || dayKey(draft.start)).getTime() - draft.start.getTime()) / 86400000) + 1));
                paint();
              } }).el))
            : h('div', null, h('label', null, 'Date'), dateRow(), timeRows())),
        draft.source ? '' : part('people', '👥', chore ? 'Whose job' : 'People', [...family, ...(chore ? [] : draft.guests)].join(', '),
          h('div', { class: 'choices' },
            choice(chore ? 'Anyone' : 'Everyone', !draft.people.length, () => { draft.people = []; }, FAMILY_COLOUR),
            ...members.map((m) => choice(m.name, draft.people.includes(m.grevId), () => { draft.people = chore && !draft.people.includes(m.grevId) ? [m.grevId] : toggled(draft.people, m.grevId); }, m.colour))),
          ...(chore ? [] : otherPeople())),
        chore ? part('points', '⭐', 'Points', String(draft.points), numberField({ title: 'Points', value: draft.points, min: 0, max: 100, onChange: (n) => { draft.points = n || 0; paint(); } })) : '',
        existing && draft.source ? '' : part('repeat', '🔁', 'Repeat', days && !days.length ? 'Choose the days' : repeatText(draft.repeat),
          h('div', { class: 'choices' }, ...repeats.map(([id, label]) => choice(/** @type {string} */ (label), draft.repeat === id, () => { draft.repeat = id; })),
            draft.source ? null : choice('Choose days', !!days, () => { draft.repeat = `days:${draft.start.getDay()}`; })),
          days ? h('div', { class: 'choices' }, ...WEEK.map((d) => choice(shortDay(d), days.includes(d), () => { draft.repeat = `days:${toggled(days, d).join(',')}`; }))) : null,
          ...(draft.repeat && !draft.source && !chore ? [h('label', null, 'Repeats until'),
            dateField({ title: 'Repeats until', value: draft.until, optional: true, onChange: (v) => { draft.until = v; } }).el] : [])),
        draft.source || draft.allDay ? '' : part('alerts', '🔔', 'Remind us', draft.alerts.includes(-1) ? 'No' : [...draft.alerts].sort((a, b) => a - b).map(alert).join(', '),
          h('div', { class: 'choices' },
            choice('No', draft.alerts.includes(-1), () => { draft.alerts = [-1]; }),
            ...ALERTS.map((m) => choice(alert(m), draft.alerts.includes(m), () => {
              draft.alerts = toggled(draft.alerts.filter((a) => a >= 0), m);
              if (!draft.alerts.length) draft.alerts = [-1];
            })))),
        part('place', '📍', existing && draft.source ? 'Place' : 'Place and notes', [draft.location, draft.notes].filter(Boolean).join(' · '),
          place.el, existing && draft.source ? null : notes.el),
        sources.length && !draft.kind ? part('calendar', '📅', 'Calendar', source ? source.name : 'This screen', h('div', { class: 'choices' },
          choice('This screen', draft.source === null, () => { draft.source = null; }),
          ...sources.map((s) => choice(s.name, draft.source === s.id, () => { draft.source = s.id; if (draft.repeat && !['daily', 'weekly', 'monthly', 'yearly'].includes(draft.repeat)) draft.repeat = null; }, eventColour(/** @type {any} */ (s), members))))) : '',
        state.member && !draft.source ? part('private', '🔒', 'Who can see it', draft.private ? 'Only me' : 'Everyone', h('div', { class: 'choices' },
          choice('Everyone', !draft.private, () => { draft.private = false; }),
          choice('🔒 Only me', draft.private, () => { draft.private = true; }))) : '',
        draft.source ? '' : part('colour', '🎨', 'Colour', draft.colour ? h('span', { class: 'dot', style: { background: draft.colour } }) : 'Whoever it’s for',
          h('div', { class: 'choices' }, choice('Whoever it’s for', !draft.colour, () => { draft.colour = null; })),
          colourPicker(draft.colour, (c) => { draft.colour = c; paint(); })),
      ], actions('Add to calendar'));
    };

    const save = async () => {
      if (draft.shift) { draft.title = draft.routine === 'school' ? 'School' : 'Work'; draft.repeat = null; draft.private = false; }
      if (!draft.title.trim()) { toast('Give it a name.'); return; }
      const days = draft.shift ? null : repeatDays(draft.repeat);
      if (days && !days.length) { toast('Choose the days it repeats on.'); return; }
      while (days && !days.includes(draft.start.getDay())) draft.start = addDays(draft.start, 1); // the first one
      const body = draft.allDay
        ? { title: draft.title, allDay: true, start: dayKey(draft.start), end: dayKey(addDays(draft.start, draft.days)) }
        : { title: draft.title, allDay: false, start: draft.start.toISOString(), end: new Date(draft.start.getTime() + draft.minutes * 60000).toISOString() };
      const { kind, people, alerts, points } = draft;
      const full = { ...body, memberId: people.length === 1 ? people[0] : null, repeat: draft.repeat, location: draft.location || null, notes: (existing && draft.source ? null : draft.notes) || null,
        colour: draft.source ? null : draft.colour, private: draft.private && !draft.source, shift: draft.shift,
        details: draft.source || draft.shift ? null : { kind, people: people.length > 1 ? people : null, guests: kind === 'chore' ? null : draft.guests, alerts: draft.allDay ? null : alerts, until: draft.repeat ? draft.until : null, points: kind === 'chore' ? points : null } };
      try {
        if (draft.source) await (existing ? api.updateSourceEvent(draft.source, existing.eventId, full) : api.addSourceEvent(draft.source, full));
        else if (existing) await api.updateCalendarEvent(existing.eventId, full);
        else await api.addCalendarEvent(full);
        toast(existing ? 'Saved' : 'Added to the calendar');
        anchor = view === 'month' ? new Date(draft.start.getFullYear(), draft.start.getMonth(), 1) : startOfDay(draft.start);
        refresh();
      } catch (e) { toast(/** @type {Error} */ (e).message); }
    };

    const remove = async () => {
      if (!existing) return;
      const { sourceId, eventId } = existing;
      const go = async () => {
        try {
          if (sourceId) { await api.deleteSourceEvent(sourceId, eventId); toast('Deleted'); }
          else {
            await api.deleteCalendarEvent(eventId);
            toast('Deleted', { label: '↩︎ Undo', run: async () => {
              try { await api.restoreCalendarEvent(eventId); toast('Put back'); } catch (e) { toast(/** @type {Error} */ (e).message); }
              if (!body.querySelector('.editor, .found')) refresh();
            } });
          }
          refresh();
        } catch (e) { toast(/** @type {Error} */ (e).message); }
      };
      // One in another calendar is gone from there too, so it's asked about first: it can't be put back as it was.
      if (sourceId) confirmSheet('Delete this event?', `It goes from the “${existing.sourceName}” calendar too, and can’t be undone here.`, 'Delete', go);
      else await go();
    };

    paint();
    body.classList.remove('fits');
    body.replaceChildren(h('div', { class: 'card editor-card part-form' },
      h('h2', null, existing ? 'Change event' : 'New event'),
      existing && existing.sourceName ? h('p', { class: 'muted' }, `In the “${existing.sourceName}” calendar. Changes show there too.`) : null,
      existing && existing.repeat ? h('p', { class: 'muted' }, 'This event repeats. Changes apply to every time it happens.') : null,
      form));
    body.scrollTop = 0;
  }

  root.append(h('div', { class: 'screen' }, toolbar, filters, body));
  onBack(() => { const open = !!body.querySelector('.editor, .found'); if (open) refresh(); return open; });
  refresh();

  // Keep "today" right if the screen stays on the calendar overnight, and pick up calendar link updates.
  const timer = setInterval(() => { if (!moving && !body.querySelector('.editor, .found')) refresh(); }, 5 * 60 * 1000);
  const clock = setInterval(moveNow, 15 * 1000);
  return () => { letGo(); clearTimeout(holding); clearInterval(timer); clearInterval(clock); };
}

