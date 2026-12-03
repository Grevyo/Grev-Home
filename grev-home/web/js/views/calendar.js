// @ts-check
// Calendar app: agenda, week and month views, and a touch editor for events made on the screen.
// Events from connected accounts can be changed here too; ones from calendar links are read-only.
import { api } from '../api.js';
import { h, toast, textField, formatTime, closeOverlay } from '../ui.js';
import { state, go } from '../main.js';
import { timeOn, shiftMinutes } from './work.js';
import {
  startOfDay, addDays, startOfWeek, dayKey, parseDay, sameDay, eventStart, eventsOnDay,
  eventColour, eventWho, timeLabel, loadEvents, FAMILY_COLOUR,
} from '../cal.js';

/** @typedef {import('../cal.js').CalEvent} CalEvent */

const LENGTHS = [15, 30, 45, 60, 90, 120, 180, 240];
const REPEATS = [[null, 'Never'], ['daily', 'Every day'], ['weekly', 'Every week'], ['monthly', 'Every month'], ['yearly', 'Every year']];

/** @param {HTMLElement} root */
export function renderCalendar(root) {
  const status = /** @type {NonNullable<typeof state.status>} */ (state.status);
  const members = status.members;
  const format = status.timeFormat;

  /** @type {'agenda' | 'week' | 'month'} */
  let view = 'agenda';
  let anchor = startOfDay(new Date());
  /** @type {CalEvent[]} */
  let events = [];
  let loadToken = 0;

  const rangeLabel = h('span', { class: 'title' });
  const viewButtons = h('div', { class: 'segmented' });
  const body = h('div', { class: 'calendar-body' });
  const toolbar = h('div', { class: 'topbar' },
    h('button', { onClick: () => go('back') }, '← Back'),
    h('span', { class: 'title' }, 'Calendar'),
    h('span', { class: 'spacer' }),
    viewButtons,
    h('button', { onClick: () => move(-1), 'aria-label': 'Back' }, '‹'),
    h('button', { onClick: () => { anchor = startOfDay(new Date()); refresh(); } }, 'Today'),
    h('button', { onClick: () => move(1), 'aria-label': 'Forward' }, '›'),
    h('button', { class: 'primary', onClick: () => openEditor(null) }, '+ Add'));

  /** @param {number} direction */
  function move(direction) {
    if (view === 'month') anchor = new Date(anchor.getFullYear(), anchor.getMonth() + direction, 1);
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
      events = loaded;
    } catch (e) {
      if (token !== loadToken) return;
      toast(/** @type {Error} */ (e).message);
      events = [];
    }
    paintBody();
  }

  function paintChrome() {
    viewButtons.replaceChildren(...[['agenda', 'Agenda'], ['week', 'Week'], ['month', 'Month']].map(([id, label]) =>
      h('button', { class: view === id ? 'active' : '', onClick: () => { view = /** @type {any} */ (id); refresh(); } }, label)));
    const { from, to } = range();
    const last = addDays(to, -1);
    rangeLabel.textContent = view === 'month'
      ? anchor.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })
      : `${from.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} – ${last.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`;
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
    return `${name} · ${day.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}`;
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
    return h('div', { class: 'week' }, ...Array.from({ length: 7 }, (_, i) => {
      const day = addDays(from, i);
      return h('div', { class: sameDay(day, new Date()) ? 'day today' : 'day' },
        h('button', { class: 'day-head', onClick: () => openEditor(null, day) },
          h('span', null, day.toLocaleDateString('en-GB', { weekday: 'short' })), h('b', null, String(day.getDate()))),
        ...eventsOnDay(events, day).map((e) => h('button', { class: 'chip-event', style: { background: eventColour(e, members) }, onClick: () => openEvent(e) },
          e.allDay ? '' : h('small', null, formatTime(eventStart(e), format)), e.title)));
    }));
  }

  function monthView() {
    const { from } = range();
    const month = anchor.getMonth();
    const heads = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => h('div', { class: 'month-head' }, d));
    const cells = Array.from({ length: 42 }, (_, i) => {
      const day = addDays(from, i);
      const list = eventsOnDay(events, day);
      const cls = ['cell', day.getMonth() !== month ? 'other' : '', sameDay(day, new Date()) ? 'today' : ''].join(' ');
      return h('button', { class: cls, onClick: () => { anchor = day; view = 'agenda'; refresh(); } },
        h('span', { class: 'num' }, String(day.getDate())),
        ...list.slice(0, 3).map((e) => h('span', { class: 'mini', style: { background: eventColour(e, members) } }, e.title)),
        list.length > 3 ? h('span', { class: 'more' }, `+${list.length - 3} more`) : null);
    });
    return h('div', { class: 'month' }, ...heads, ...cells);
  }

  function paintBody() {
    body.replaceChildren(h('div', { class: 'range' }, rangeLabel),
      view === 'agenda' ? agendaView() : view === 'week' ? weekView() : monthView());
  }

  // ---- event details and editor -------------------------------------------------------------------

  /** @param {CalEvent} e */
  function openEvent(e) {
    if (e.editable) { openEditor(e); return; }
    const overlay = /** @type {HTMLElement} */ (document.getElementById('overlay'));
    const day = eventStart(e);
    const dayOff = e.eventId.startsWith('off:');
    overlay.replaceChildren(h('div', { class: 'sheet' },
      h('div', { class: 'swatch', style: { background: eventColour(e, members) } }),
      h('h2', null, e.title),
      h('p', null, `${day.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })} · ${timeLabel(e, format)}`),
      e.location ? h('p', { class: 'muted' }, `📍 ${e.location}`) : null,
      e.notes ? h('p', { class: 'muted notes' }, e.notes) : null,
      h('p', { class: 'muted' }, e.shift || dayOff ? `From ${eventWho(e, members)}’s work pattern, in their account settings.`
        : `From the “${e.sourceName}” calendar (${eventWho(e, members)}). Change it there; it updates here within 15 minutes.`),
      h('div', { class: 'row' },
        e.shift || dayOff ? h('button', { onClick: async () => {
          try {
            await api.setDayOff(/** @type {string} */ (e.memberId), dayKey(day), !dayOff);
            closeOverlay();
            refresh();
          } catch (err) { toast(/** @type {Error} */ (err).message); }
        } }, dayOff ? 'Working after all' : 'Take this shift off') : '',
        h('span', { class: 'spacer' }),
        h('button', { class: 'primary', onClick: closeOverlay }, 'Close'))));
  }

  /**
   * @param {CalEvent | null} existing
   * @param {Date} [day] - the day to start a new event on
   */
  async function openEditor(existing, day) {
    const now = new Date();
    const base = day || (view === 'agenda' ? anchor : now);
    const startDefault = new Date(startOfDay(base));
    startDefault.setHours(sameDay(base, now) ? now.getHours() + 1 : 9, 0, 0, 0);

    const draft = {
      title: '',
      allDay: false,
      start: startDefault,
      minutes: 60,
      days: 1,
      memberId: state.member ? state.member.grevId : /** @type {string | null} */ (null),
      repeat: /** @type {string | null} */ (null),
      location: '',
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
    const form = h('div', { class: 'editor' });

    /** @param {string} label @param {boolean} on @param {() => void} pick @param {string} [colour] */
    const choice = (label, on, pick, colour) => h('button', { class: on ? 'choice on' : 'choice', onClick: () => { pick(); paint(); } },
      colour ? h('span', { class: 'dot', style: { background: colour } }) : null, label);

    // Extra shifts start with that person's usual hours.
    const workers = members.filter((m) => m.work || (state.member && m.grevId === state.member.grevId));
    /** @param {import('../main.js').Member} m */
    const startShift = (m) => {
      draft.shift = true;
      draft.allDay = false;
      draft.source = null;
      draft.memberId = m.grevId;
      draft.start = timeOn(draft.start, m.work ? m.work.start : '09:00');
      draft.minutes = m.work ? shiftMinutes(m.work) : 480;
    };
    const paintShift = () => {
      const end = new Date(draft.start.getTime() + draft.minutes * 60000);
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
          h('span', null, draft.start.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })),
          h('button', { onClick: () => { draft.start = addDays(draft.start, 1); paint(); } }, '›'),
          h('button', { onClick: () => { draft.start = addDays(draft.start, 7); paint(); } }, '+1 week')),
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
          h('span', null, draft.start.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })),
          h('button', { onClick: () => { draft.start = addDays(draft.start, 1); paint(); } }, '›'),
          h('button', { onClick: () => { draft.start = addDays(draft.start, 7); paint(); } }, '+1 week')),
        draft.allDay
          ? h('div', { class: 'stepper' },
            h('button', { onClick: () => { draft.days = Math.max(1, draft.days - 1); paint(); } }, '−'),
            h('span', null, draft.days === 1 ? 'One day' : `${draft.days} days, until ${addDays(end, -1).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}`),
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
      const full = { ...body, memberId: draft.memberId, repeat: draft.repeat, location: draft.location || null, private: draft.private && !draft.source, shift: draft.shift };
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
  }

  root.append(h('div', { class: 'screen' }, toolbar, body));
  refresh();

  // Keep "today" right if the screen stays on the calendar overnight, and pick up calendar link updates.
  const timer = setInterval(() => { if (!body.querySelector('.editor')) refresh(); }, 5 * 60 * 1000);
  return () => clearInterval(timer);
}

