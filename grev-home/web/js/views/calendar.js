// @ts-check
// Calendar app: day, week, month, year and list views, search, and a touch editor for events made on the screen.
// Events from connected accounts can be changed here too; ones from calendar links are read-only.
import { api } from '../api.js';
import { h, toast, textField, formatTime, closeOverlay, dateText, openKeyboard, colours } from '../ui.js';
import { qrCanvas } from '../qr.js';
import { state, go } from '../main.js';
import { timeOn, shiftMinutes, hoursOn, allHours } from './work.js';
import {
  startOfDay, addDays, startOfWeek, dayKey, parseDay, sameDay, eventStart, eventsOnDay,
  eventColour, personColour, eventWho, eventEnd, timeLabel, loadEvents, duration, FAMILY_COLOUR,
} from '../cal.js';

/** @typedef {import('../cal.js').CalEvent} CalEvent */

const LENGTHS = [15, 30, 45, 60, 90, 120, 180, 240];
const REPEATS = [[null, 'Never'], ['daily', 'Every day'], ['weekly', 'Every week'], ['monthly', 'Every month'], ['yearly', 'Every year']];

const VIEWS = [['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['year', 'Year'], ['agenda', 'List']];
const HOUR = 64; // how tall an hour is in the day and week views

/** @type {'agenda' | 'day' | 'week' | 'month' | 'year'} the view last used */
let view = 'month';

/** Calendars left out of this screen: a source's id, "screen" (events made here) or "shifts". @returns {Set<string>} */
function hiddenCalendars() {
  try { return new Set(JSON.parse(localStorage.getItem('calendar-hidden') || '[]')); } catch { return new Set(); }
}
const calendarOf = (/** @type {CalEvent} */ e) => e.sourceId || (e.shift || e.eventId.startsWith('off:') ? 'shifts' : 'screen');

/** @param {HTMLElement} root */
export function renderCalendar(root) {
  const status = /** @type {NonNullable<typeof state.status>} */ (state.status);
  const members = status.members;
  const format = status.timeFormat;

  let anchor = startOfDay(new Date());
  /** @type {CalEvent[]} */
  let events = [];
  let loadToken = 0;
  const hidden = hiddenCalendars();
  /** The day or week last scrolled to, so it only jumps when that changes. */
  let scrolledTo = '';

  const rangeLabel = h('span', { class: 'title' });
  const viewButtons = h('div', { class: 'segmented' });
  const body = h('div', { class: 'calendar-body' });
  const toolbar = h('div', { class: 'topbar calendar-bar' },
    h('button', { onClick: () => go('back') }, '← Back'),
    viewButtons,
    h('span', { class: 'spacer' }),
    h('button', { onClick: () => move(-1), 'aria-label': 'Back' }, '‹'),
    h('button', { onClick: () => { anchor = startOfDay(new Date()); refresh(); } }, 'Today'),
    h('button', { onClick: () => move(1), 'aria-label': 'Forward' }, '›'),
    h('button', { onClick: find, 'aria-label': 'Find an event' }, '🔍'),
    h('button', { onClick: openCalendars, 'aria-label': 'Calendars and colours' }, '🎨'),
    h('button', { class: 'primary', onClick: () => openEditor(null) }, '+ Add'));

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
      const loaded = await loadEvents(from, to);
      if (token !== loadToken) return;
      events = loaded.filter((e) => !hidden.has(calendarOf(e)));
    } catch (e) {
      if (token !== loadToken) return;
      toast(/** @type {Error} */ (e).message);
      events = [];
    }
    paintBody();
  }

  function paintChrome() {
    viewButtons.replaceChildren(...VIEWS.map(([id, label]) =>
      h('button', { class: view === id ? 'active' : '', onClick: () => {
        // From this month or year, a closer look starts at today rather than the first.
        const now = startOfDay(new Date());
        if (anchor.getFullYear() === now.getFullYear() && (view === 'year' || (view === 'month' && anchor.getMonth() === now.getMonth()))) anchor = now;
        view = /** @type {any} */ (id);
        refresh();
      } }, label)));
    const { from, to } = range();
    const last = addDays(to, -1);
    rangeLabel.textContent = view === 'year' ? String(anchor.getFullYear())
      : view === 'day' ? dayTitle(anchor)
      : view === 'month'
      ? anchor.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })
      : `${dateText(from, { day: 'numeric', month: 'short' })} – ${dateText(last, { day: 'numeric', month: 'short', year: 'numeric' })}`;
  }

  // ---- views ------------------------------------------------------------------------------------

  /** @param {CalEvent} e @param {Date} day */
  function eventRow(e, day) {
    return h('button', { class: 'event', style: { borderLeftColor: eventColour(e, members) }, onClick: () => openEvent(e) },
      h('span', { class: 'when' }, timeLabel(e, format, day)),
      h('span', { class: 'what' }, e.title,
        h('span', { class: 'meta' }, [eventWho(e, members), e.sourceName, e.location, e.repeat ? '↻' : null].filter(Boolean).join(' · '))));
  }

  /** @param {Date} day */
  function dayTitle(day) {
    const today = startOfDay(new Date());
    const name = sameDay(day, today) ? 'Today' : sameDay(day, addDays(today, 1)) ? 'Tomorrow' : day.toLocaleDateString('en-GB', { weekday: 'long' });
    return `${name} · ${dateText(day, { day: 'numeric', month: 'long' })}`;
  }

  /** The colour of the event, with a stripe for whose it is when that's different. @param {CalEvent} e */
  function painted(e) {
    const colour = eventColour(e, members);
    const person = personColour(e, members);
    return person === colour ? { background: colour } : { background: colour, borderLeft: `6px solid ${person}` };
  }

  /** @param {CalEvent} e @param {Date} day @param {object} [place] */
  function chip(e, day, place) {
    return h('button', { class: e.tentative ? 'chip-event maybe' : 'chip-event', style: { ...painted(e), ...place }, onClick: () => openEvent(e) },
      h('span', { class: 'about' }, e.allDay ? '' : h('small', null, place ? timeLabel(e, format, day) : formatTime(eventStart(e), format)), e.title,
        place && e.location ? h('small', null, e.location) : ''));
  }

  /** One day's events: the ones that last all day, and the rest placed by time. @param {Date} day */
  function planDay(day) {
    const list = eventsOnDay(events, day);
    const [from, to] = [day.getTime(), addDays(day, 1).getTime()];
    const whole = list.filter((e) => e.allDay || (eventStart(e).getTime() <= from && eventEnd(e).getTime() >= to));
    const minutes = (/** @type {Date} */ t) => (t.getTime() <= from ? 0 : t.getTime() >= to ? 1440 : t.getHours() * 60 + t.getMinutes());
    const timed = list.filter((e) => !whole.includes(e)).map((e) => {
      const start = Math.min(1400, minutes(eventStart(e)));
      return { e, start, end: Math.max(start + 40, minutes(eventEnd(e))), column: 0, group: { columns: 1 } };
    }).sort((a, b) => a.start - b.start || b.end - a.end);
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
      week || plans[0].whole.length ? h('div', { class: 'timeline-head', style: grid }, ...plans.map(({ day, whole }, i) => h('div', null,
        week ? h('button', { class: i === today ? 'day-head today' : 'day-head', onClick: () => { anchor = day; view = 'day'; refresh(); } },
          h('span', null, day.toLocaleDateString('en-GB', { weekday: 'short' })), h('b', null, String(day.getDate()))) : '',
        h('div', { class: 'all-day' }, ...whole.map((e) => chip(e, day)))))) : '',
      h('div', { class: 'timeline-body', style: { height: `${24 * HOUR}px` } },
        ...Array.from({ length: 24 }, (_, hour) => h('div', { class: 'slot', style: { top: `${hour * HOUR}px` } }, hour ? formatTime(new Date(2000, 0, 1, hour), format) : '')),
        h('div', { class: 'day-events', style: grid }, ...plans.map(({ day, timed }, i) => h('div', {
          class: i === today && week ? 'day-column today' : 'day-column',
          onClick: (/** @type {MouseEvent} */ e) => { // an empty hour
            const column = /** @type {HTMLElement} */ (e.currentTarget);
            const box = column.getBoundingClientRect();
            if (e.target === column) openEditor(null, day, Math.min(23, Math.floor((e.clientY - box.top) / box.height * 24)));
          },
        }, ...timed.map(({ e, start, end, column, group: g }) => chip(e, day, {
          top: `${start * HOUR / 60}px`, height: `${(end - start) * HOUR / 60 - 3}px`, left: `${column * 100 / g.columns}%`, width: `calc(${100 / g.columns}% - 4px)`,
        }))))),
        today < 0 ? '' : h('div', { class: 'now' }, h('b'))));
  }

  /** Moves the line to the time now. */
  function moveNow() {
    const line = /** @type {HTMLElement | null} */ (body.querySelector('.now'));
    if (!line) return;
    const now = new Date();
    line.style.top = `${(now.getHours() * 60 + now.getMinutes()) * HOUR / 60}px`;
    /** @type {HTMLElement} */ (line.firstChild).textContent = formatTime(now, format);
  }

  function yearView() {
    // Shifts are on most days, so they would hide everything else.
    /** @type {Map<string, string>} day → the colour of its first event */
    const days = new Map();
    const { from, to } = range();
    for (const e of events) {
      if (calendarOf(e) === 'shifts') continue;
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
      h('section', null, h('h3', { class: sameDay(day, new Date()) ? 'today' : '' }, dayTitle(day)), ...list.map((e) => eventRow(e, day)))));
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
      const list = eventsOnDay(events, day);
      const cls = ['cell', day.getMonth() !== month ? 'other' : '', sameDay(day, new Date()) ? 'today' : ''].join(' ');
      return h('button', { class: cls, onClick: () => { anchor = day; view = 'day'; refresh(); } },
        h('span', { class: 'num' }, String(day.getDate())),
        ...list.slice(0, list.length > 3 ? 2 : 3).map((e) => h('span', { class: 'mini', style: painted(e) }, e.title)),
        list.length > 3 ? h('span', { class: 'more' }, `+${list.length - 2} more`) : null);
    });
    return h('div', { class: 'month' }, ...heads, ...cells);
  }

  function paintBody() {
    body.replaceChildren(h('div', { class: 'range' }, rangeLabel),
      view === 'agenda' ? agendaView() : view === 'day' ? timeline([anchor]) : view === 'week' ? weekView() : view === 'year' ? yearView() : monthView());
    moveNow();
    const head = /** @type {HTMLElement | null} */ (body.querySelector('.timeline-head'));
    body.style.setProperty('--head', `${head ? head.offsetHeight : 0}px`); // long events keep their names in sight below it
    const { from, to } = range();
    const key = view === 'day' || view === 'week' ? `${view} ${dayKey(from)}` : '';
    if (key && key !== scrolledTo) {
      const now = new Date();
      const starts = events.filter((e) => !e.allDay && eventStart(e) >= from && eventStart(e) < to).map((e) => eventStart(e).getHours());
      body.scrollTop = Math.max(0, (now >= from && now < to ? now.getHours() : Math.min(8, ...starts)) - 1) * HOUR;
    }
    scrolledTo = key;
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
        return calendarOf(e) !== 'shifts' && words.every((w) => about.includes(w));
      });
      const soonest = [...found.filter((e) => eventEnd(e) >= today), ...found.filter((e) => eventEnd(e) < today).reverse()].slice(0, 100);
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
        if (hidden.has(id)) hidden.delete(id); else hidden.add(id);
        localStorage.setItem('calendar-hidden', JSON.stringify([...hidden]));
        paint();
        refresh();
      } }, hidden.has(id) ? 'Hidden' : '✓ Shown')), more);
    const paint = () => list.replaceChildren(
      row('screen', 'Added on this screen', '', ''),
      row('shifts', 'Work shifts', '', ''),
      ...sources.map((s) => {
        /** @param {string | null} colour */
        const pick = async (colour) => {
          try { await api.setCalendarColour(s.id, colour); s.colour = colour; choosing = ''; paint(); refresh(); } catch (e) { toast(/** @type {Error} */ (e).message); }
        };
        return row(s.id, s.name,
          h('button', { class: 'round', 'aria-label': `Colour of ${s.name}`, style: { background: eventColour(s, members) }, onClick: () => { choosing = choosing === s.id ? '' : s.id; paint(); } }),
          choosing === s.id ? h('div', { class: 'choices swatches' },
            ...colours.map((c) => h('button', { class: s.colour === c.toLowerCase() || s.colour === c ? 'choice on' : 'choice', 'aria-label': c, style: { background: c }, onClick: () => pick(c) })),
            h('button', { class: s.colour ? 'choice wide' : 'choice wide on', onClick: () => pick(null) }, `${eventWho(s, members)}’s colour`)) : '');
      }));
    paint();
    overlay.replaceChildren(h('div', { class: 'sheet' }, h('h2', null, 'Calendars'),
      h('p', { class: 'muted' }, sources.length ? 'Tap a colour to change it. Hidden calendars are only left out of this page.' : 'Connect iCloud, Google or Outlook, or import a calendar file, in Settings → Calendars.'),
      list, h('div', { class: 'row' }, h('span', { class: 'spacer' }), h('button', { class: 'primary', onClick: closeOverlay }, 'Done'))));
  }

  // ---- event details and editor -------------------------------------------------------------------

  /** @param {CalEvent} e */
  function openEvent(e) {
    const overlay = /** @type {HTMLElement} */ (document.getElementById('overlay'));
    const day = eventStart(e);
    const dayOff = e.eventId.startsWith('off:');
    const pattern = dayOff || e.eventId.startsWith('work:');
    const last = e.allDay ? addDays(eventEnd(e), -1) : eventEnd(e);
    const link = e.url ? qrCanvas(e.url, 180) : null;
    const answers = /** @type {Record<string, string>} */ ({ yes: '✓', no: '✗', maybe: '?' });
    overlay.replaceChildren(h('div', { class: 'sheet' },
      h('div', { class: 'swatch', style: { background: eventColour(e, members) } }),
      h('h2', null, e.title),
      h('p', null, `${dateText(day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}${last > day && !sameDay(day, last) ? ` – ${dateText(last, { weekday: 'long', day: 'numeric', month: 'long' })}` : ''} · ${timeLabel(e, format)}${e.tentative ? ' · Not certain yet' : ''}`),
      e.location ? h('p', { class: 'muted' }, `📍 ${e.location}`) : null,
      e.notes ? h('p', { class: 'muted notes' }, e.notes) : null,
      e.organiser ? h('p', { class: 'muted' }, `Organised by ${e.organiser}`) : null,
      e.guests && e.guests.length ? h('p', { class: 'muted' }, `👥 ${e.guests.map((g) => (g.answer ? `${g.name} ${answers[g.answer]}` : g.name)).join(', ')}`) : null,
      e.categories && e.categories.length ? h('p', { class: 'muted' }, `🏷️ ${e.categories.join(', ')}`) : null,
      e.alerts && e.alerts.length ? h('p', { class: 'muted' }, `🔔 ${e.alerts.map((m) => (m ? `${duration(m)} before` : 'When it starts')).join(', ')}`) : null,
      link ? h('div', { class: 'row' }, h('div', { class: 'guest-qr' }, link), h('span', { class: 'muted' }, 'Scan to open its link on a phone.')) : null,
      h('p', { class: 'muted' }, pattern ? `From ${eventWho(e, members)}’s work pattern, in their account settings.`
        : !e.sourceId ? `${eventWho(e, members)}${e.repeat ? ` · Repeats ${e.repeat}` : ''}`
          : `From the “${e.sourceName}” calendar (${eventWho(e, members)}).${e.editable ? '' : ' It can’t be changed here.'}`),
      h('div', { class: 'row' },
        pattern ? h('button', { onClick: async () => {
          try {
            await api.setDayOff(/** @type {string} */ (e.memberId), dayKey(day), !dayOff);
            closeOverlay();
            refresh();
          } catch (err) { toast(/** @type {Error} */ (err).message); }
        } }, dayOff ? 'Working after all' : 'Take this shift off') : '',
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
      allDay: false,
      start: startDefault,
      minutes: 60,
      days: 1,
      memberId: state.member ? state.member.grevId : /** @type {string | null} */ (null),
      repeat: /** @type {string | null} */ (null),
      location: '',
      notes: '',
      colour: /** @type {string | null} */ (null),
      private: false,
      shift: false,
      source: /** @type {string | null} */ (existing ? existing.sourceId : null), // the connected calendar it's kept in; null: this screen
    };
    /** @type {{ id: string, name: string, memberId: string | null, canEdit: boolean }[]} */
    let sources = [];
    if (!existing) {
      try { sources = (await api.calendarSources()).filter((/** @type {any} */ s) => s.canEdit); } catch { /* this screen's own calendar still works */ }
    }

    if (existing) {
      try {
        const stored = existing.sourceId ? existing : await api.calendarEvent(existing.eventId);
        // loadEvents puts a lock in front of a private event's title, which must not be saved to the real calendar.
        draft.title = existing.sourceId && existing.private ? stored.title.replace('🔒 ', '') : stored.title;
        draft.allDay = stored.allDay;
        draft.memberId = stored.memberId;
        draft.repeat = stored.repeat;
        draft.private = stored.private;
        draft.shift = stored.shift;
        draft.location = stored.location || '';
        draft.notes = stored.notes || '';
        draft.colour = existing.sourceId ? null : stored.colour;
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
    const place = textField({ value: draft.location, placeholder: 'Where (optional)', maxLength: 200, onChange: (v) => { draft.location = v; } });
    const notes = textField({ value: draft.notes, placeholder: 'Notes (optional)', maxLength: 2000, multiline: true, onChange: (v) => { draft.notes = v; } });
    const form = h('div', { class: 'editor' });

    /** @param {string} label @param {boolean} on @param {() => void} pick @param {string} [colour] */
    const choice = (label, on, pick, colour) => h('button', { class: on ? 'choice on' : 'choice', onClick: () => { pick(); paint(); } },
      colour ? h('span', { class: 'dot', style: { background: colour } }) : null, label);

    // Extra shifts start with that person's usual hours.
    const workers = members.filter((m) => m.work || (state.member && m.grevId === state.member.grevId));
    /** @param {import('../main.js').Member} m @param {import('./work.js').Hours | null} [hours] */
    const startShift = (m, hours = m.work ? hoursOn(m.work, draft.start) : null) => {
      draft.shift = true;
      draft.allDay = false;
      draft.source = null;
      draft.memberId = m.grevId;
      draft.start = timeOn(draft.start, hours ? hours.start : '09:00');
      draft.minutes = hours ? shiftMinutes(hours) : 480;
    };
    const paintShift = () => {
      const end = new Date(draft.start.getTime() + draft.minutes * 60000);
      const worker = workers.find((m) => m.grevId === draft.memberId);
      const usual = worker && worker.work ? allHours(worker.work) : [];
      /** @param {string} text @param {(minutes: number) => void} change */
      const time = (text, change) => h('div', { class: 'stepper' },
        ...[[-60, '−1 h'], [-15, '−15']].map(([m, label]) => h('button', { onClick: () => { change(Number(m)); paint(); } }, label)),
        h('span', { class: 'time' }, text),
        ...[[15, '+15'], [60, '+1 h']].map(([m, label]) => h('button', { onClick: () => { change(Number(m)); paint(); } }, label)));
      form.replaceChildren(
        existing ? '' : h('div', { class: 'choices' }, choice('Event', false, () => { draft.shift = false; draft.minutes = 60; }), choice('💼 Work shift', true, () => {})),
        h('label', null, 'Who'),
        h('div', { class: 'choices' }, ...workers.map((m) => choice(m.name, draft.memberId === m.grevId, () => startShift(m), m.colour))),
        h('label', null, 'Date'),
        h('div', { class: 'stepper' },
          h('button', { onClick: () => { draft.start = addDays(draft.start, -1); paint(); } }, '‹'),
          h('span', null, dateText(draft.start, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })),
          h('button', { onClick: () => { draft.start = addDays(draft.start, 1); paint(); } }, '›'),
          h('button', { onClick: () => { draft.start = addDays(draft.start, 7); paint(); } }, '+1 week')),
        ...(worker && usual.length > 1 ? [h('label', null, 'Usual hours'), h('div', { class: 'choices' }, ...usual.map((w) =>
          choice(`${formatTime(timeOn(draft.start, w.start), format)} – ${formatTime(timeOn(draft.start, w.end), format)}`,
            draft.start.getTime() === timeOn(draft.start, w.start).getTime() && draft.minutes === shiftMinutes(w), () => startShift(worker, w))))] : []),
        h('label', null, 'Start'), time(formatTime(draft.start, format), (m) => { draft.start = new Date(draft.start.getTime() + m * 60000); draft.minutes = Math.min(1440, Math.max(15, draft.minutes - m)); }),
        h('label', null, 'Finish'), time(`${formatTime(end, format)}${sameDay(end, draft.start) ? '' : ' (next day)'}`, (m) => { draft.minutes = Math.min(1440, Math.max(15, draft.minutes + m)); }),
        h('div', { class: 'row actions' },
          h('button', { class: 'ghost', onClick: () => { paintBody(); } }, 'Cancel'),
          existing ? h('button', { class: 'danger', onClick: remove }, 'Delete') : null,
          h('span', { class: 'spacer' }),
          h('button', { class: 'primary', onClick: save }, existing ? 'Save' : 'Add shift')));
    };

    const paint = () => {
      if (draft.shift) { paintShift(); return; }
      const end = draft.allDay ? addDays(draft.start, draft.days) : new Date(draft.start.getTime() + draft.minutes * 60000);
      form.replaceChildren(
        !existing && workers.length ? h('div', { class: 'choices' }, choice('Event', true, () => {}),
          choice('💼 Work shift', false, () => startShift(workers.find((m) => m.grevId === draft.memberId) || workers[0]))) : '',
        h('label', null, 'Event'), title.el,
        ...(sources.length ? [h('label', null, 'Calendar'), h('div', { class: 'choices' },
          choice('This screen', draft.source === null, () => { draft.source = null; }),
          ...sources.map((s) => choice(s.name, draft.source === s.id, () => { draft.source = s.id; }, eventColour(/** @type {any} */ (s), members))))] : []),
        ...(draft.source ? [] : [h('label', null, 'Who'),
          h('div', { class: 'choices' },
            choice('Family', draft.memberId === null, () => { draft.memberId = null; }, FAMILY_COLOUR),
            ...members.map((m) => choice(m.name, draft.memberId === m.grevId, () => { draft.memberId = m.grevId; }, m.colour)))]),
        ...(state.member && !draft.source ? [h('label', null, 'Who can see it'), h('div', { class: 'choices' },
          choice('Everyone', !draft.private, () => { draft.private = false; }),
          choice('🔒 Only me', draft.private, () => { draft.private = true; }))] : []),
        h('label', null, 'When'),
        h('div', { class: 'choices' },
          choice('At a time', !draft.allDay, () => { draft.allDay = false; }),
          choice('All day', draft.allDay, () => { draft.allDay = true; draft.start = startOfDay(draft.start); })),
        h('div', { class: 'stepper' },
          h('button', { onClick: () => { draft.start = addDays(draft.start, -1); paint(); } }, '‹'),
          h('span', null, dateText(draft.start, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })),
          h('button', { onClick: () => { draft.start = addDays(draft.start, 1); paint(); } }, '›'),
          h('button', { onClick: () => { draft.start = addDays(draft.start, 7); paint(); } }, '+1 week')),
        draft.allDay
          ? h('div', { class: 'stepper' },
            h('button', { onClick: () => { draft.days = Math.max(1, draft.days - 1); paint(); } }, '−'),
            h('span', null, draft.days === 1 ? 'One day' : `${draft.days} days, until ${dateText(addDays(end, -1), { weekday: 'short', day: 'numeric', month: 'short' })}`),
            h('button', { onClick: () => { draft.days = Math.min(366, draft.days + 1); paint(); } }, '+'))
          : h('div', null,
            h('div', { class: 'stepper' },
              h('button', { onClick: () => { draft.start = new Date(draft.start.getTime() - 60 * 60000); paint(); } }, '−1 h'),
              h('button', { onClick: () => { draft.start = new Date(draft.start.getTime() - 15 * 60000); paint(); } }, '−15'),
              h('span', { class: 'time' }, `${formatTime(draft.start, format)} – ${formatTime(end, format)}${sameDay(end, draft.start) || end.getTime() === addDays(startOfDay(draft.start), 1).getTime() ? '' : ' (next day)'}`),
              h('button', { onClick: () => { draft.start = new Date(draft.start.getTime() + 15 * 60000); paint(); } }, '+15'),
              h('button', { onClick: () => { draft.start = new Date(draft.start.getTime() + 60 * 60000); paint(); } }, '+1 h')),
            h('div', { class: 'choices' }, ...LENGTHS.map((m) =>
              choice(m < 60 ? `${m} min` : `${m / 60} h`.replace('1.5 h', '1½ h'), draft.minutes === m, () => { draft.minutes = m; })))),
        ...(existing && draft.source ? [] : [h('label', null, 'Repeat'),
          h('div', { class: 'choices' }, ...REPEATS.map(([id, label]) => choice(/** @type {string} */ (label), draft.repeat === id, () => { draft.repeat = id; })))]),
        h('label', null, 'Place'), place.el,
        ...(existing && draft.source ? [] : [h('label', null, 'Notes'), notes.el]),
        ...(draft.source ? [] : [h('label', null, 'Colour'), h('div', { class: 'choices swatches' },
          h('button', { class: draft.colour ? 'choice wide' : 'choice wide on', onClick: () => { draft.colour = null; paint(); } }, 'Whoever it’s for'),
          ...colours.map((c) => h('button', { class: draft.colour === c ? 'choice on' : 'choice', 'aria-label': c, style: { background: c }, onClick: () => { draft.colour = c; paint(); } })))]),
        h('div', { class: 'row actions' },
          h('button', { class: 'ghost', onClick: () => { paintBody(); } }, 'Cancel'),
          existing ? h('button', { class: 'danger', onClick: remove }, draft.repeat ? 'Delete all repeats' : 'Delete') : null,
          h('span', { class: 'spacer' }),
          h('button', { class: 'primary', onClick: save }, existing ? 'Save' : 'Add to calendar')));
    };

    const save = async () => {
      if (draft.shift) { draft.title = 'Work'; draft.repeat = null; draft.private = false; }
      if (!draft.title.trim()) { toast('Give the event a name.'); return; }
      const body = draft.allDay
        ? { title: draft.title, allDay: true, start: dayKey(draft.start), end: dayKey(addDays(draft.start, draft.days)) }
        : { title: draft.title, allDay: false, start: draft.start.toISOString(), end: new Date(draft.start.getTime() + draft.minutes * 60000).toISOString() };
      const full = { ...body, memberId: draft.memberId, repeat: draft.repeat, location: draft.location || null, notes: (existing && draft.source ? null : draft.notes) || null, colour: draft.source ? null : draft.colour, private: draft.private && !draft.source, shift: draft.shift };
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
      try {
        await (existing.sourceId ? api.deleteSourceEvent(existing.sourceId, existing.eventId) : api.deleteCalendarEvent(existing.eventId));
        toast('Deleted');
        refresh();
      }
      catch (e) { toast(/** @type {Error} */ (e).message); }
    };

    paint();
    body.replaceChildren(h('div', { class: 'card editor-card' },
      h('h2', null, existing ? 'Change event' : 'New event'),
      existing && existing.sourceName ? h('p', { class: 'muted' }, `In the “${existing.sourceName}” calendar. Changes show there too.`) : null,
      existing && existing.repeat ? h('p', { class: 'muted' }, 'This event repeats. Changes apply to every time it happens.') : null,
      form));
    body.scrollTop = 0;
    scrolledTo = '';
  }

  root.append(h('div', { class: 'screen' }, toolbar, body));
  refresh();

  // Keep "today" right if the screen stays on the calendar overnight, and pick up calendar link updates.
  const timer = setInterval(() => { if (!body.querySelector('.editor, .found')) refresh(); }, 5 * 60 * 1000);
  const clock = setInterval(moveNow, 15 * 1000);
  return () => { clearInterval(timer); clearInterval(clock); };
}

