// @ts-check
// Calendar helpers shared by the Calendar app and the front page tile.
import { api } from './api.js';
import { formatTime } from './ui.js';

/**
 * @typedef {{ id: string, eventId: string, title: string, start: string, end: string, allDay: boolean,
 *   memberId: string | null, location: string | null, notes: string | null, repeat: string | null,
 *   sourceId: string | null, sourceName: string | null, editable: boolean, private: boolean, shift: boolean,
 *   colour: string | null, url: string | null, organiser: string | null, guests: { name: string, answer: string | null, colour: string | null }[] | null,
 *   categories: string[] | null, alerts: number[] | null, tentative: boolean, kind: string | null, people: string[] | null,
 *   absences: { memberId: string, why: string }[] | null, missed: boolean, taking: string | null, was?: { start: string, end: string }, name?: string }} CalEvent was: the hours of a shift or school day someone isn't at; name: its title without marks
 * @typedef {{ grevId: string, name: string, colour: string }} CalMember
 */

export const FAMILY_COLOUR = '#7b8bc4';
/** A school day: from someone's school times, or an extra one added on the calendar. @param {CalEvent} e */
export const atSchool = (e) => e.eventId.startsWith('school:') || (e.shift && e.kind === 'school-day');
/** Kinds of event, besides an ordinary one. @type {Record<string, [string, string]>} */
export const EVENT_KINDS = {
  appointment: ['🩺', 'Appointment'], birthday: ['🎂', 'Birthday'], party: ['🎉', 'Party'], visitors: ['👋', 'Visitors'], out: ['🎬', 'Going out'],
  school: ['🏫', 'School event'], sport: ['⚽', 'Sport or club'], trip: ['✈️', 'Trip'], chore: ['🧹', 'Chore'],
};

/** Where people who aren't on this screen are from. @type {Record<string, string>} */
export const PEOPLE_GROUPS = { family: 'Family', friends: 'Friends', work: 'Work', school: 'School', other: 'Other people' };

/** Why someone isn't at an event. @type {Record<string, [string, string]>} */
export const ABSENCES = { sick: ['🤒', 'Sick'], missed: ['❌', 'Didn’t attend'], cant: ['🚫', 'Can’t attend'], leave: ['🏖️', 'Annual leave'], bank: ['🏦', 'Bank holiday'] };
/** The ones only for work and school days. */
export const DAY_OFF_REASONS = ['leave', 'bank'];
/** The same, in words for that event: leave from school is a booked holiday. @param {string} why @param {CalEvent} e @returns {[string, string]} */
export const absence = (why, e) => (why === 'leave' && atSchool(e) ? ['🏖️', 'Booked holiday'] : ABSENCES[why]);

/** @param {Date} d */
export function startOfDay(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }

/** @param {Date} d @param {number} n */
export function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }

/** Monday of the week containing d. @param {Date} d */
export function startOfWeek(d) { const x = startOfDay(d); return addDays(x, -((x.getDay() + 6) % 7)); }

/** @param {Date} d */
export function dayKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** @param {string} s yyyy-mm-dd */
export function parseDay(s) { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); }

/** @param {Date} a @param {Date} b */
export function sameDay(a, b) { return dayKey(a) === dayKey(b); }

/** @param {CalEvent} e */
export function eventStart(e) { return e.allDay ? parseDay(e.start) : new Date(e.start); }

/** @param {CalEvent} e */
export function eventEnd(e) { return e.allDay ? parseDay(e.end) : new Date(e.end); }

/** Events overlapping the given day. @param {CalEvent[]} events @param {Date} day */
export function eventsOnDay(events, day) {
  const from = startOfDay(day).getTime();
  const to = addDays(startOfDay(day), 1).getTime();
  return events.filter((e) => {
    const s = eventStart(e).getTime();
    const end = eventEnd(e).getTime();
    return s < to && (end > from || (end === s && s >= from));
  });
}

/** Its own or its calendar's colour, or else the colour of whoever it's for.
 * @param {{ colour: string | null, memberId: string | null, guests?: CalEvent['guests'] }} e @param {CalMember[]} members */
export function eventColour(e, members) {
  return e.colour || personColour(e, members);
}

/** Who it's for; nobody means the whole family. @param {{ memberId: string | null, people?: string[] | null }} e @param {CalMember[]} members */
export function eventPeople(e, members) {
  const ids = e.people && e.people.length ? e.people : [e.memberId];
  return members.filter((m) => ids.includes(m.grevId));
}

/** The colour of the first person from outside the household. @param {{ guests?: CalEvent['guests'] }} e */
export function guestColour(e) {
  return (e.guests || []).map((g) => g.colour).find(Boolean) || null;
}

/** @param {{ memberId: string | null, people?: string[] | null, guests?: CalEvent['guests'] }} e @param {CalMember[]} members */
export function personColour(e, members) {
  const [first] = eventPeople(e, members);
  return first ? first.colour : guestColour(e) || FAMILY_COLOUR;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** Monday first, as days of the week are chosen. */
export const WEEK = [1, 2, 3, 4, 5, 6, 0];
export const shortDay = (/** @type {number} */ d) => WEEKDAYS[d].slice(0, 3);

/** "Every Monday, Saturday". @param {number[]} days 0 Sunday to 6 Saturday */
export function daysText(days) {
  const key = [...days].sort().join('');
  return key.length === 7 ? 'Every day' : key === '12345' ? 'Monday to Friday' : key === '06' ? 'Weekends'
    : `Every ${WEEK.filter((d) => days.includes(d)).map((d) => (days.length > 2 ? shortDay(d) : WEEKDAYS[d])).join(', ')}`;
}

/** How an event repeats on days of the week, or null. @param {string | null} repeat @returns {number[] | null} */
export const repeatDays = (repeat) => (repeat && repeat.startsWith('days:') ? repeat.slice(5).split(',').filter(Boolean).map(Number) : null);

/** "10 minutes", "2 hours" or "1 day". @param {number} minutes */
export function duration(minutes) {
  const [n, unit] = minutes >= 1440 && minutes % 1440 === 0 ? [minutes / 1440, 'day'] : minutes >= 60 && minutes % 60 === 0 ? [minutes / 60, 'hour'] : [minutes, 'minute'];
  return `${n} ${unit}${n === 1 ? '' : 's'}`;
}

/** @param {{ memberId: string | null, people?: string[] | null }} e @param {CalMember[]} members */
export function eventWho(e, members) {
  return eventPeople(e, members).map((m) => m.name).join(', ') || 'Family';
}

/**
 * "All day", "14:00 – 15:00", or "from 14:00" / "until 15:00" on the days a long event continues.
 * @param {CalEvent} e @param {string} format @param {Date} [day]
 */
export function timeLabel(e, format, day) {
  if (e.allDay) {
    const days = Math.round((eventEnd(e).getTime() - eventStart(e).getTime()) / 86400000);
    return days > 1 && day ? `All day (${Math.round((startOfDay(day).getTime() - eventStart(e).getTime()) / 86400000) + 1} of ${days})` : 'All day';
  }
  const s = eventStart(e);
  const end = eventEnd(e);
  const startsToday = !day || sameDay(s, day);
  const endsToday = !day || sameDay(end, day) || end.getTime() === addDays(startOfDay(day), 1).getTime();
  if (startsToday && endsToday) return end.getTime() === s.getTime() ? formatTime(s, format) : `${formatTime(s, format)} – ${formatTime(end, format)}`;
  if (startsToday) return `from ${formatTime(s, format)}`;
  if (endsToday) return `until ${formatTime(end, format)}`;
  return 'All day';
}

/** @param {Date} from @param {Date} to @returns {Promise<CalEvent[]>} */
export async function loadEvents(from, to) {
  /** @type {CalEvent[]} */
  const events = await api.calendarEvents(from.toISOString(), to.toISOString());
  return events.map((e) => {
    // A shift or school day someone isn't at goes to the top of the day, saying why.
    if (e.shift && e.missed && e.absences) {
      const [icon, label] = absence(e.absences[0].why, e);
      const day = startOfDay(new Date(e.start));
      return { ...e, title: `${icon} ${e.title.replace(/ (working|at school)$/, '')}: ${label}`, allDay: true, start: dayKey(day), end: dayKey(addDays(day, 1)), missed: false, was: { start: e.start, end: e.end } };
    }
    const marks = [...new Set((e.absences || []).map((a) => ABSENCES[a.why][0])), e.private ? '🔒' : '', e.kind && EVENT_KINDS[e.kind] ? EVENT_KINDS[e.kind][0] : ''].filter(Boolean);
    return marks.length ? { ...e, name: e.title, title: `${marks.join(' ')} ${e.title}` } : e;
  }).sort((a, b) => eventStart(a).getTime() - eventStart(b).getTime() || Number(b.allDay) - Number(a.allDay));
}
