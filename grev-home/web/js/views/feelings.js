// @ts-check
// How is everyone? Each child (and anyone else who likes) taps a face once a day. Signed in, they see their own days;
// grown-ups see the children's too. With nobody signed in it only shows who has said, never what.
import { api } from '../api.js';
import { h, toast, avatar, openKeyboard, dateText } from '../ui.js';
import { state } from '../main.js';
import { addDays, dayKey, startOfDay } from '../cal.js';

/** @type {[string, string, string][]} */
export const MOODS = [['great', '😄', 'Great'], ['good', '🙂', 'Good'], ['ok', '😐', 'OK'], ['tired', '😴', 'Tired'], ['worried', '😟', 'Worried'], ['sad', '😢', 'Sad'], ['cross', '😠', 'Cross'], ['poorly', '🤒', 'Poorly']];
/** @param {string} id */
export const faceOf = (id) => (MOODS.find(([m]) => m === id) || ['', '🙂', ''])[1];

/** The faces to choose from. @param {{ grevId: string, name: string }} member @param {() => void} done */
function faces(member, done) {
  return h('div', { class: 'faces' }, ...MOODS.map(([id, face, name]) => h('button', { onClick: async () => {
    try { await api.sayFeeling(member.grevId, id); done(); } catch (e) { toast(/** @type {Error} */ (e).message); return; }
    // Only asked if they want to: a tap on the message, not another question.
    toast(`Thanks, ${member.name}`, { label: 'Say why', run: () => openKeyboard({ title: 'Why’s that? (only you and the grown-ups see it)', maxLength: 200, onDone: async (v) => {
      if (!v.trim()) return;
      try { await api.sayFeeling(member.grevId, id, v.trim()); done(); } catch (e) { toast(/** @type {Error} */ (e).message); }
    } }) });
  } }, h('span', null, face), name)));
}

/** Asks a child who's just signed in, once a day after school, unless it's turned off. @param {{ grevId: string, name: string, role: string }} member */
export async function askFeeling(member) {
  if (member.role !== 'child' || new Date().getHours() < 15) return;
  const key = `feeling-asked:${member.grevId}`;
  if (localStorage.getItem(key) === dayKey(new Date())) return;
  const data = await api.feelings(1).catch(() => null);
  if (!data || !data.ask || data.said.includes(member.grevId) || !state.member || state.member.grevId !== member.grevId) return;
  localStorage.setItem(key, dayKey(new Date()));
  const layer = h('div', { class: 'assistant-layer centre' });
  const close = () => layer.remove();
  layer.append(h('div', { class: 'sheet feeling-sheet' }, h('h2', null, `How are you today, ${member.name}?`), faces(member, close), h('div', { class: 'row actions' }, h('button', { class: 'ghost', onClick: close }, 'Not now'))));
  document.body.append(layer);
}

/** @param {HTMLElement} root */
export function renderFeelings(root) {
  const status = /** @type {NonNullable<typeof state.status>} */ (state.status);
  const body = h('div', { class: 'organiser-body' });
  const asking = h('button');
  /** Whose faces are open to choose from. */
  let open = '';
  let first = true;
  const grownUp = !!state.member && state.member.role !== 'child';

  async function load() {
    try {
      const data = await api.feelings(14);
      if (first && state.member && !data.said.includes(state.member.grevId)) open = state.member.grevId;
      first = false;
      const today = startOfDay(new Date());
      const days = [...Array(14)].map((_, i) => addDays(today, i - 13));
      asking.hidden = !grownUp;
      asking.textContent = data.ask ? '🔔 Asks children after 3pm' : '🔕 Doesn’t ask';
      asking.onclick = async () => { try { await api.askFeelings(!data.ask); } catch (e) { toast(/** @type {Error} */ (e).message); } load(); };
      const people = [...status.members].sort((a, b) => Number(b.role === 'child') - Number(a.role === 'child'));
      body.replaceChildren(h('div', { class: 'feelings' }, ...people.map((m) => {
        const theirs = data.seen.filter((/** @type {any} */ f) => f.memberId === m.grevId);
        const said = data.said.includes(m.grevId);
        // Their days, for them and (a child's) for the grown-ups.
        const mine = !!state.member && (state.member.grevId === m.grevId || (grownUp && m.role === 'child'));
        const why = theirs.filter((/** @type {any} */ f) => f.note).slice(-3).reverse();
        return h('div', { class: 'card feeling', style: { borderTopColor: m.colour } },
          h('div', { class: 'row' }, avatar(m), h('h2', null, m.name), h('span', { class: 'spacer' }),
            open === m.grevId ? '' : h('button', { class: said ? '' : 'primary', onClick: () => { open = m.grevId; load(); } }, said ? '✓ Said today' : 'How are you?')),
          open === m.grevId ? faces(m, () => { open = ''; load(); }) : '',
          mine ? h('div', { class: 'feeling-days' }, ...days.map((d) => {
            const f = theirs.find((/** @type {any} */ x) => x.day === dayKey(d));
            return h('span', { class: f ? '' : 'none' }, h('b', null, f ? faceOf(f.mood) : '·'), h('small', null, dateText(d, { weekday: 'narrow' })));
          })) : '',
          ...why.map((/** @type {any} */ f) => h('p', { class: 'muted' }, `${faceOf(f.mood)} ${dateText(new Date(`${f.day}T12:00`), { weekday: 'long' })}: ${f.note}`)));
      })));
    } catch (e) { toast(/** @type {Error} */ (e).message); }
  }

  root.append(h('div', { class: 'screen' }, h('div', { class: 'topbar' }, h('span', { class: 'title' }, '😊 How is everyone?'), h('span', { class: 'spacer' }), asking), body));
  load();
}
