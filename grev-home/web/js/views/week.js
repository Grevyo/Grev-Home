// @ts-check
// The week ahead: a few lines that sum it up, then each day side by side, with events, who's working or at school, dinners, bins, birthdays
// and anything else coming up. Sunday evening's look at the week, any day of the week.
import { birthdaysAhead } from './family.js';
import { api } from '../api.js';
import { h, toast, dateText, formatTime, closeOverlay } from '../ui.js';
import { state, go, refreshStatus } from '../main.js';
import { timeField } from '../pickers.js';
import { readAloud } from './today.js';
import { startOfDay, addDays, dayKey, eventStart, eventEnd, eventColour, timeLabel, loadEvents } from '../cal.js';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** @param {HTMLElement} root */
export function renderWeek(root) {
  const status = /** @type {NonNullable<typeof state.status>} */ (state.status);
  const body = h('div', { class: 'week-ahead' }, h('p', { class: 'muted' }, 'Loading…'));
  let stopped = false;
  let spoken = '';
  const summary = h('div', { class: 'week-summary' });
  const canSpeak = 'speechSynthesis' in window;
  const when = h('button', { onClick: chooseWhen });
  const paintWhen = () => {
    const at = state.status && state.status.weekSummary;
    when.textContent = at && at.on ? `⏰ ${DAYS[at.day]} ${formatTime(new Date(`2000-01-01T${at.time}`), status.timeFormat)}` : '⏰ No reminder';
  };

  /** When the screen offers the week ahead, and whether the Dots read it out. */
  function chooseWhen() {
    const draft = { ...(state.status && state.status.weekSummary) || { on: true, day: 0, time: '18:00', announce: false } };
    const overlay = /** @type {HTMLElement} */ (document.getElementById('overlay'));
    const form = h('div', { class: 'editor' });
    const choice = (/** @type {string} */ label, /** @type {boolean} */ on, /** @type {() => void} */ pick) => h('button', { class: on ? 'choice on' : 'choice', onClick: () => { pick(); paint(); } }, label);
    const save = async (/** @type {boolean} */ on) => {
      try { await api.setWeekSummary({ ...draft, on }); await refreshStatus(); closeOverlay(); paintWhen(); toast(on ? 'Saved' : 'It won’t pop up any more'); }
      catch (e) { toast(/** @type {Error} */ (e).message); }
    };
    const paint = () => form.replaceChildren(
      h('label', null, 'Day'), h('div', { class: 'choices' }, ...[5, 6, 0, 1].map((d) => choice(DAYS[d], draft.day === d, () => { draft.day = d; }))),
      h('label', null, 'Time'), timeField({ title: 'Time', value: draft.time, onChange: (v) => { if (v) draft.time = v; } }),
      h('div', { class: 'choices' }, choice('📢 The Dots read it out', draft.announce, () => { draft.announce = !draft.announce; })),
      h('div', { class: 'row actions' }, draft.on ? h('button', { onClick: () => save(false) }, 'Turn off') : h('button', { class: 'ghost', onClick: closeOverlay }, 'Cancel'), h('span', { class: 'spacer' }),
        h('button', { class: 'primary', onClick: () => save(true) }, draft.on ? 'Save' : 'Turn on')));
    paint();
    overlay.replaceChildren(h('div', { class: 'sheet' }, h('h2', null, 'Week ahead reminder'),
      h('p', { class: 'muted' }, 'A message on the screen opens this page. You can also ask a Dot “What does our week look like?” any time.'), form));
  }

  async function loadSummary() {
    try {
      const week = await api.weekSummary();
      if (stopped) return;
      spoken = week.spoken;
      summary.replaceChildren(...week.items.map((i) => {
        const m = i.memberId ? status.members.find((x) => x.grevId === i.memberId) : null;
        return h('button', { class: 'today-item', style: m ? { borderLeftColor: m.colour } : {}, onClick: () => { const [screen, part] = (i.go || 'calendar').split('/'); go(/** @type {any} */ (screen), part); } },
          h('span', { class: 'today-icon' }, i.icon), h('span', { class: 'today-text' }, i.text));
      }));
    } catch { /* the days below still show */ }
  }

  async function load() {
    const first = startOfDay(new Date());
    const count = new Date().getHours() < 12 ? 7 : 8; // after midday the summary is from tomorrow
    const days = [...Array(count)].map((_, i) => addDays(first, i));
    try {
      const [events, plan, coming] = await Promise.all([
        loadEvents(first, addDays(first, count)),
        api.mealPlan(dayKey(first), count).catch(() => ({ meals: [] })),
        api.comingUp(count).catch(() => []),
      ]);
      if (stopped) return;
      coming.push(...birthdaysAhead(count, coming.map((/** @type {any} */ x) => x.record)));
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
      when, canSpeak ? h('button', { onClick: () => readAloud(spoken) }, '🔊 Read it out') : ''),
    summary, body));
  paintWhen();
  load();
  loadSummary();
  const again = setInterval(() => { load(); loadSummary(); }, 2 * 60000);
  return () => { stopped = true; clearInterval(again); if (canSpeak) speechSynthesis.cancel(); };
}
