// @ts-check
// Calendar → Work View: only who's working (and at school, if that's on), a week or a month at a time. A shift is one bar, so a night runs over from the
// day it starts into the morning it finishes, with the start at one end and the finish at the other.
import { h, avatar, formatTime, dateText } from '../ui.js';
import { startOfDay, addDays, dayKey, sameDay, eventStart, eventEnd, eventPeople, atSchool, FAMILY_COLOUR } from '../cal.js';

/** @typedef {import('../cal.js').CalEvent} CalEvent @typedef {import('../cal.js').CalMember} CalMember */
/** @typedef {{ e: CalEvent, who: CalMember, from: number, to: number, off: boolean, night: boolean }} Bar from and to: days from the first one shown, with how far across that day */

/** Where a night starts across its first day, and where it ends across the next: not to scale, so there's room for the times. */
const NIGHT_FROM = 0.47;
const NIGHT_TO = 0.41;

const HOUSE = { grevId: 'family', name: 'Family', colour: FAMILY_COLOUR };
/** @param {CalEvent} e @param {CalMember[]} members */
const workers = (e, members) => { const people = eventPeople(e, members); return people.length ? people : [HOUSE]; };
const daysBetween = (/** @type {Date} */ a, /** @type {Date} */ b) => Math.round((startOfDay(b).getTime() - startOfDay(a).getTime()) / 86400000);

/** Where each shift goes. @param {CalEvent[]} events only work and school @param {CalMember[]} members @param {Date} first the first day shown @returns {Bar[]} */
export function workBars(events, members, first) {
  /** @type {Bar[]} */
  const bars = events.flatMap((e) => workers(e, members).map((who) => {
    // One they're off from goes where it would have been.
    const [start, end] = e.was ? [new Date(e.was.start), new Date(e.was.end)] : [eventStart(e), eventEnd(e)];
    const day = daysBetween(first, start);
    const night = (!e.allDay || !!e.was) && end > addDays(startOfDay(start), 1);
    return { e, who, off: e.allDay, night, from: night ? day + NIGHT_FROM : day, to: night ? daysBetween(first, end) + NIGHT_TO : day + 1 };
  }));
  // The others that day share what a night leaves free, in the order they start.
  /** @type {Map<string, Bar[]>} */
  const days = new Map();
  for (const b of bars) if (!b.night) { const key = `${b.who.grevId} ${b.from}`; days.set(key, [...(days.get(key) || []), b]); }
  for (const list of days.values()) {
    const { who, from: day } = list[0];
    const nights = bars.filter((b) => b.night && b.who.grevId === who.grevId);
    const from = nights.some((b) => Math.floor(b.to) === day) ? day + NIGHT_TO : day;
    const to = nights.some((b) => Math.floor(b.from) === day) ? day + NIGHT_FROM : day + 1;
    list.sort((a, b) => eventStart(a.e).getTime() - eventStart(b.e).getTime());
    const wide = Math.max(0.1, to - from) / list.length;
    list.forEach((b, i) => { b.from = from + i * wide; b.to = from + (i + 1) * wide; });
  }
  return bars;
}

/** Sizes and colours the styles use. @param {HTMLElement} el @param {Record<string, string>} values */
function sized(el, values) { for (const [name, value] of Object.entries(values)) el.style.setProperty(name, value); return el; }

/** "8 hours" as "8 h", "7½ h". @param {number} minutes */
const hoursText = (minutes) => `${Number((minutes / 60).toFixed(1))} h`;
const minutesOf = (/** @type {CalEvent} */ e) => Math.round((eventEnd(e).getTime() - eventStart(e).getTime()) / 60000);

/**
 * @param {{ events: CalEvent[], members: CalMember[], first: Date, weeks: number, month: number | null, title: HTMLElement, format: string,
 *   school: boolean, open: (e: CalEvent) => void, openDay: (day: Date) => void }} o events: only work, and school if it's on; month: the one shown, when it's a month
 */
export function workView({ events, members, first, weeks, month, title, format, school, open, openDay }) {
  const bars = workBars(events, members, first);
  const people = [...members, HOUSE].filter((m) => bars.some((b) => b.who.grevId === m.grevId));
  const shown = (/** @type {Date} */ day) => month === null || day.getMonth() === month;
  const today = new Date();

  /** One week's part of a shift. A night on the last day carries on in the next row. @param {Bar} b @param {number} start the week's first day */
  const bar = (b, start) => {
    const [from, to] = [Math.max(b.from, start), Math.min(b.to, start + 7)];
    const [before, after] = [b.from < start, b.to > start + 7];
    const place = { left: `calc(${((from - start) * 100) / 7}% + 2px)`, width: `calc(${((to - from) * 100) / 7}% - 4px)` };
    const e = b.e;
    const [starts, ends] = [formatTime(eventStart(e), format), formatTime(eventEnd(e), format)];
    const icon = `${b.night ? '🌙 ' : ''}${atSchool(e) ? '🎒 ' : ''}`;
    const label = b.off ? e.title : `${b.who.name}${atSchool(e) ? ' at school' : ''}, ${dateText(eventStart(e), { weekday: 'long', day: 'numeric', month: 'long' })}, ${starts} to ${ends}${b.night ? ' the next day' : ''}`;
    return sized(h('button', { class: `work-bar${b.off ? ' off' : ''}${b.night ? ' night' : ''}${before ? ' before' : ''}${after ? ' after' : ''}`,
      style: place, 'aria-label': label, onClick: () => open(e) },
    h('div', { class: 'work-in' }, ...(b.off ? [h('span', null, e.title)] : [
      before ? '' : h('b', null, starts),
      before || after ? '' : h('span', null, month === null ? `${icon}${b.who.name} · ${hoursText(minutesOf(e))}` : icon, month === null ? '' : h('i', { class: b.night ? 'if-tall' : '' }, b.who.name)),
      h('b', null, after ? '→' : ends),
    ]))), { '--who': b.who.colour, '--row': String(people.findIndex((p) => p.grevId === b.who.grevId)) });
  };

  /** Shifts that start in this week or month, and how long they are. @param {CalMember} who */
  const total = (who) => {
    const mine = bars.filter((b) => b.who.grevId === who.grevId && !b.off && b.from >= 0 && b.from < weeks * 7 && shown(addDays(first, Math.floor(b.from))));
    const shifts = mine.filter((b) => !atSchool(b.e));
    const nights = shifts.filter((b) => b.night).length;
    const days = mine.length - shifts.length;
    return h('span', { class: 'work-total' }, avatar(who), h('b', null, who.name), [
      shifts.length || !days ? `${shifts.length} ${shifts.length === 1 ? 'shift' : 'shifts'} · ${hoursText(shifts.reduce((sum, b) => sum + minutesOf(b.e), 0))}` : '',
      nights ? (nights === shifts.length ? 'all nights' : `${nights} ${nights === 1 ? 'night' : 'nights'}`) : '',
      days ? `🎒 ${days} school ${days === 1 ? 'day' : 'days'}` : '',
    ].filter(Boolean).join(' · '));
  };

  return sized(h('div', { class: month === null ? 'work-view week' : 'work-view' },
    h('div', { class: 'work-totals' }, h('span', { class: 'range' }, title), ...(people.length ? people.map(total) : [h('span', { class: 'muted' }, `Nobody’s working${school ? ' or at school' : ''} this ${month === null ? 'week' : 'month'}. ${school ? 'These' : 'Work'} times are in someone’s account settings → Work and school.`)])),
    h('div', { class: 'work-heads' }, ...['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => h('div', { class: 'month-head' }, d))),
    ...Array.from({ length: weeks }, (_, w) => h('div', { class: 'work-week' },
      ...Array.from({ length: 7 }, (_x, i) => {
        const day = addDays(first, w * 7 + i);
        const works = bars.some((b) => !b.off && Math.floor(b.from) === w * 7 + i);
        return h('button', { class: `cell${shown(day) ? '' : ' other'}${sameDay(day, today) ? ' today' : ''}${works ? '' : ' free'}`, 'data-day': dayKey(day), onClick: () => openDay(day) },
          h('span', { class: 'num' }, String(day.getDate())));
      }),
      h('div', { class: 'work-bars' }, ...bars.filter((b) => b.to > w * 7 && b.from < w * 7 + 7).map((b) => bar(b, w * 7)))))), { '--rows': String(Math.max(1, people.length)) });
}
