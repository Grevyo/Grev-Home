// @ts-check
// Family votes: ask a question ("What's for tea?"), everyone taps their answer, and the winner gets a cheer.
// Whoever is unlocked votes as themselves; on the lock-free family screen, tap who's voting first.
import { api } from '../api.js';
import { h, toast, avatar, textField } from '../ui.js';
import { state } from '../main.js';
import { emojiChoices } from '../emoji.js';
import { confirmSheet } from './files.js';
import { celebrate } from './routines.js';

/** Ready-made votes: a question, a picture and answers to start from. */
const STARTERS = /** @type {[string, string, string[]][]} */ ([
  ["What's for tea?", '🍽️', ['Pizza', 'Tacos', 'Pasta', 'Fish and chips']],
  ['Film night: what shall we watch?', '🍿', []],
  ['Where shall we go at the weekend?', '🚗', ['The park', 'The beach', 'Swimming', 'Soft play']],
  ['Which game shall we play?', '🎲', []],
  ['Takeaway night', '🥡', ['Chinese', 'Indian', 'Pizza', 'Burgers']],
]);

/** @param {HTMLElement} root */
export function renderVotes(root) {
  const status = /** @type {NonNullable<typeof state.status>} */ (state.status);
  /** @type {any[]} */
  let polls = [];
  /** @type {string | null} who is voting, when nobody is unlocked */
  let voter = state.member ? state.member.grevId : null;
  let stopped = false;
  const body = h('div', { class: 'votes-body' });

  async function load() {
    try { polls = await api.polls(); } catch (e) { toast(/** @type {Error} */ (e).message); }
    if (!stopped) paint();
  }

  /** @param {any} poll @param {number} option */
  async function vote(poll, option) {
    if (!voter) { toast('First tap who is voting.'); return; }
    try { await api.vote(poll.id, voter, option); } catch (e) { toast(/** @type {Error} */ (e).message); }
    await load();
  }

  const member = (/** @type {string} */ id) => status.members.find((m) => m.grevId === id) || null;

  /** @param {any} poll */
  function pollCard(poll) {
    const closed = !!poll.closed;
    const total = poll.votes.length;
    const waiting = status.members.filter((m) => !poll.votes.some((/** @type {any} */ v) => v.memberId === m.grevId));
    return h('div', { class: closed ? 'poll-card closed' : 'poll-card' },
      h('div', { class: 'row' }, h('span', { class: 'poll-emoji' }, poll.emoji), h('h2', { style: { flex: '1' } }, poll.question),
        closed ? h('span', { class: 'chip' }, 'Finished') : null),
      h('div', { class: 'poll-options' }, ...poll.options.map((/** @type {string} */ text, /** @type {number} */ i) => {
        const voters = poll.votes.filter((/** @type {any} */ v) => v.option === i).map((/** @type {any} */ v) => member(v.memberId)).filter(Boolean);
        const mine = poll.votes.some((/** @type {any} */ v) => v.option === i && v.memberId === voter);
        const winning = poll.leading.includes(i);
        return h('button', {
          class: `poll-option${mine ? ' mine' : ''}${winning && (closed || total > 0) ? ' winning' : ''}`,
          disabled: closed,
          onClick: () => vote(poll, i),
        },
        h('i', { class: 'poll-fill', style: { width: `${total ? (100 * voters.length) / total : 0}%` } }),
        h('span', { class: 'poll-text' }, `${closed && winning ? '🏆 ' : ''}${text}`),
        h('span', { class: 'poll-voters' }, ...voters.map((m) => avatar(/** @type {any} */ (m)))),
        h('span', { class: 'poll-count' }, String(voters.length)));
      })),
      h('div', { class: 'row' },
        h('span', { class: 'muted', style: { flex: '1' } }, closed
          ? `${total} ${total === 1 ? 'vote' : 'votes'}`
          : waiting.length ? `Still to vote: ${waiting.map((m) => m.name).join(', ')}` : 'Everyone has voted!'),
        !closed ? h('button', { class: 'primary', disabled: total === 0, onClick: async () => {
          try {
            const done = await api.closePoll(poll.id);
            const winners = done.leading.map((/** @type {number} */ i) => done.options[i]);
            toast(winners.length === 1 ? `${winners[0]} wins! 🎉` : `It's a tie: ${winners.join(' and ')}`);
            celebrate();
            if (winners.length === 1 && poll.emoji === '🍽️') offerDinner(winners[0]);
            if (winners.length === 1 && poll.emoji === '🥡') offerDinner(`${winners[0]} takeaway`);
          } catch (e) { toast(/** @type {Error} */ (e).message); }
          await load();
        } }, 'Finish the vote') : null,
        h('button', { class: 'ghost', title: 'Remove', onClick: () => confirmSheet('Remove this vote?', poll.question, 'Remove', async () => { try { await api.removePoll(poll.id); } catch (e) { toast(/** @type {Error} */ (e).message); } await load(); }) }, '🗑️')));
  }

  function paint() {
    const open = polls.filter((p) => !p.closed);
    const finished = polls.filter((p) => p.closed);
    body.replaceChildren(...[
      !state.member && open.length ? h('div', { class: 'voter-row' }, h('span', { class: 'medium' }, 'Who is voting?'),
        ...status.members.map((m) => h('button', { class: voter === m.grevId ? 'choice on' : 'choice', onClick: () => { voter = m.grevId; paint(); } }, avatar(m), m.name))) : null,
      ...open.map(pollCard),
      !open.length ? h('div', { class: 'card' }, h('h2', null, 'No votes going on'), h('p', { class: 'muted' }, 'Ask the family a question: what\'s for tea, which film tonight, where to go at the weekend.'),
        h('button', { class: 'primary', onClick: newPoll }, '🗳️ Start a vote')) : null,
      finished.length ? h('h2', { class: 'muted' }, 'Finished') : null,
      ...finished.slice(0, 5).map(pollCard),
    ].filter((x) => x !== null));
  }

  /** A tea or takeaway vote's winner can go straight onto tonight's dinner in the meal plan. @param {string} meal */
  function offerDinner(meal) {
    const layer = h('div', { class: 'assistant-layer centre' });
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    layer.append(h('div', { class: 'sheet' }, h('h2', null, `🍽️ ${meal} for tea?`), h('p', { class: 'muted' }, 'Put it on tonight\'s dinner in the meal plan.'),
      h('div', { class: 'row actions' },
        h('button', { class: 'primary', onClick: async () => { layer.remove(); try { await api.setMeal(today, 'dinner', meal); toast(`${meal} is tonight's dinner`); } catch (e) { toast(/** @type {Error} */ (e).message); } } }, 'Yes, plan it'),
        h('button', { class: 'ghost', onClick: () => layer.remove() }, 'No thanks'))));
    document.body.append(layer);
  }

  async function newPoll() {
    // For tea, the family's own meals: what's in the house for them first.
    const ours = (await api.mealIdeas().catch(() => [])).slice(0, 4).map((/** @type {any} */ m) => m.title.slice(0, 60));
    let question = '';
    let emoji = '🗳️';
    /** @type {string[]} */
    let options = ['', ''];
    const layer = h('div', { class: 'assistant-layer centre' });
    const sheet = h('div', { class: 'sheet poll-sheet' });
    const close = () => layer.remove();
    const paintSheet = () => {
      sheet.replaceChildren(
        h('h2', null, '🗳️ Start a vote'),
        h('div', { class: 'chips' }, ...STARTERS.map(([q, e, opts]) => h('button', { class: question === q ? 'chip active' : 'chip', onClick: () => {
          question = q; emoji = e; options = e === '🍽️' && ours.length > 1 ? [...ours] : opts.length ? [...opts] : ['', ''];
          paintSheet();
        } }, `${e} ${q}`))),
        textField({ value: question, placeholder: 'The question, e.g. What\'s for tea?', maxLength: 100, onChange: (v) => { question = v; } }).el,
        h('label', null, 'Picture'),
        emojiChoices({ value: emoji, suggested: ['🗳️', '🍽️', '🥡', '🎬', '🎮', '🏖️', '🎉', '🛒', '🎁', '🚗'], title: 'A picture for the vote', onPick: (e) => { emoji = e; } }),
        h('label', null, 'Answers'),
        ...options.map((o, i) => h('div', { class: 'row poll-answer' },
          textField({ value: o, placeholder: `Answer ${i + 1}`, maxLength: 60, onChange: (v) => { options[i] = v; } }).el,
          options.length > 2 ? h('button', { class: 'ghost', onClick: () => { options.splice(i, 1); paintSheet(); } }, '✕') : null)),
        options.length < 8 ? h('button', { onClick: () => { options.push(''); paintSheet(); } }, '+ Another answer') : '',
        h('div', { class: 'row actions' },
          h('button', { class: 'primary', onClick: async () => {
            const answers = options.map((o) => o.trim()).filter(Boolean);
            if (!question.trim()) { toast('Ask a question.'); return; }
            if (answers.length < 2) { toast('Give at least two answers.'); return; }
            try { await api.addPoll({ question: question.trim(), emoji, options: answers, memberId: state.member ? state.member.grevId : null }); close(); } catch (e) { toast(/** @type {Error} */ (e).message); return; }
            await load();
          } }, 'Start the vote'),
          h('button', { class: 'ghost', onClick: close }, 'Cancel')));
    };
    paintSheet();
    layer.append(sheet);
    document.body.append(layer);
  }

  root.append(h('div', { class: 'screen' },
    h('div', { class: 'topbar' }, h('span', { class: 'title' }, 'Family votes'), h('span', { class: 'spacer' }),
      h('button', { class: 'primary', onClick: newPoll }, '🗳️ New vote')),
    body));
  load();
  return () => { stopped = true; };
}
