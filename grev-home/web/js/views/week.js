// @ts-check
// The week ahead: the next seven days side by side, with events, who's working or at school, dinners, bins, birthdays
// and anything else coming up. Sunday evening's look at the week, any day of the week.
import { api } from '../api.js';
import { h, toast, dateText } from '../ui.js';
import { state } from '../main.js';
import { startOfDay, addDays, dayKey, eventStart, eventEnd, eventColour, timeLabel, loadEvents } from '../cal.js';

/** @param {HTMLElement} root */
export function renderWeek(root) {
  const status = /** @type {NonNullable<typeof state.status>} */ (state.status);
  const body = h('div', { class: 'week-ahead' }, h('p', { class: 'muted' }, 'Loading…'));
  let stopped = false;

  async function load() {
    const first = startOfDay(new Date());
    const days = [...Array(7)].map((_, i) => addDays(first, i));
    try {
      const [events, plan, coming] = await Promise.all([
        loadEvents(first, addDays(first, 7)),
        api.mealPlan(dayKey(first), 7).catch(() => ({ meals: [] })),
        api.comingUp(7).catch(() => []),
      ]);
      if (stopped) return;
      const nameOf = (/** @type {string | null} */ id) => (status.members.find((m) => m.grevId === id) || { name: '' }).name;
      const away = status.holiday || null;
      body.replaceChildren(...days.map((day) => {
        const key = dayKey(day);
        const next = addDays(day, 1);
        const here = events.filter((e) => eventStart(e) < next && eventEnd(e) > day);
        const shifts = here.filter((e) => e.shift && !e.was);
        const others = here.filter((e) => !e.shift || e.was).sort((a, b) => Number(!a.allDay) - Number(!b.allDay) || eventStart(a).getTime() - eventStart(b).getTime());
        const dinner = (plan.meals || []).find((/** @type {any} */ m) => m.day === key && m.slot === 'dinner');
        const due = coming.filter((/** @type {any} */ x) => x.days === Math.round((day.getTime() - first.getTime()) / 86400000) && x.record.kind !== 'reminder');
        const isAway = away && key >= away.from && key <= away.to;
        const line = (/** @type {string} */ icon, /** @type {string} */ text, /** @type {string | null} */ colour = null) =>
          h('div', { class: 'week-line' }, colour ? h('span', { class: 'dot', style: { background: colour } }) : h('span', { class: 'week-icon' }, icon), h('span', null, text));
        const lines = [
          isAway ? line('🏖️', away.note || 'Away on holiday') : null,
          ...others.map((e) => line('', `${e.allDay ? '' : `${timeLabel(e, status.timeFormat, day)}  `}${e.title}`, eventColour(e, status.members))),
          ...shifts.map((e) => line(e.kind === 'school' || /school/i.test(e.title) ? '🎒' : '💼', `${e.title} · ${timeLabel(e, status.timeFormat, day)}`)),
          dinner ? line('🍽️', dinner.text) : null,
          ...due.map((/** @type {any} */ x) => {
            const r = x.record;
            const icon = r.kind === 'bin' ? '🗑️' : r.kind === 'plant' ? '💧' : r.kind === 'parcel' ? '📦' : r.kind === 'bill' ? '💷' : r.extra.emoji || '🎉';
            return line(icon, `${r.kind === 'plant' ? `Water the ${r.title.toLowerCase()}` : r.title}${r.memberId && r.kind === 'countdown' ? '' : r.memberId ? ` · ${nameOf(r.memberId)}` : ''}`);
          }),
        ].filter(Boolean);
        const today = key === dayKey(first);
        return h('div', { class: today ? 'week-day today' : 'week-day' },
          h('div', { class: 'week-head' }, h('b', null, today ? 'Today' : dateText(day, { weekday: 'long' })), h('span', { class: 'muted' }, dateText(day, { day: 'numeric', month: 'short' }))),
          ...(lines.length ? lines : [h('div', { class: 'muted small-text' }, 'Nothing planned')]));
      }));
    } catch (e) { toast(/** @type {Error} */ (e).message); }
  }

  root.append(h('div', { class: 'screen' },
    h('div', { class: 'topbar' }, h('span', { class: 'title' }, 'Week ahead'), h('span', { class: 'spacer' }),
      h('button', { onClick: load }, '🔄 Refresh')),
    body));
  load();
  return () => { stopped = true; };
}
