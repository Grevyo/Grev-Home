// @ts-check
// Pocket money: each child's spending money, weekly pocket money and the things they're saving up for.
// Grown-ups approve money in and out (it mirrors real coins); children move their own money into goals.
import { api } from '../api.js';
import { h, toast, avatar, textField } from '../ui.js';
import { state, go } from '../main.js';
import { adminApproval } from '../admin.js';
import { confirmSheet } from './files.js';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const GOAL_EMOJI = ['🎯', '🧸', '🧱', '🎮', '🚲', '⚽', '🎨', '📚', '🎧', '🛹', '🦄', '🎁'];

/** "£2.50", "50p". @param {number} pence */
export function pounds(pence) {
  const sign = pence < 0 ? '-' : '';
  const p = Math.abs(pence);
  return p < 100 && p !== 0 ? `${sign}${p}p` : `${sign}£${Math.floor(p / 100)}.${String(p % 100).padStart(2, '0')}`;
}

/**
 * A sheet for an amount of money, typed like a till (2, 5, 0 is £2.50) or picked from quick amounts.
 * @param {{ title: string, label: string, quick?: number[], max?: number, kinds?: string[], note?: boolean }} options
 * @returns {Promise<{ pence: number, kind: string | null, note: string } | null>}
 */
function amountSheet(options) {
  return new Promise((resolve) => {
    let pence = 0;
    let kind = options.kinds ? options.kinds[0] : null;
    let note = '';
    const max = options.max ?? 100000;
    const shown = h('div', { class: 'money-amount' });
    const kindRow = h('div', { class: 'chips' });
    const layer = h('div', { class: 'assistant-layer centre' });
    const finish = (/** @type {any} */ value) => { layer.remove(); resolve(value); };
    const paint = () => {
      shown.textContent = `£${Math.floor(pence / 100)}.${String(pence % 100).padStart(2, '0')}`;
      if (options.kinds) kindRow.replaceChildren(...options.kinds.map((k) => h('button', { class: k === kind ? 'chip active' : 'chip', onClick: () => { kind = k; paint(); } }, k[0].toUpperCase() + k.slice(1))));
    };
    const press = (/** @type {string} */ d) => { const next = pence * 10 + Number(d); if (next <= max) { pence = next; paint(); } };
    const pad = h('div', { class: 'money-pad' },
      ...['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => h('button', { onClick: () => press(d) }, d)),
      h('button', { class: 'ghost', onClick: () => { pence = Math.floor(pence / 10); paint(); } }, '⌫'),
      h('button', { onClick: () => press('0') }, '0'),
      h('button', { onClick: () => { press('0'); press('0'); } }, '00'));
    layer.append(h('div', { class: 'sheet money-sheet' },
      h('h2', null, options.title),
      shown,
      options.quick ? h('div', { class: 'chips' }, ...options.quick.map((q) => h('button', { class: 'chip', onClick: () => { pence = Math.min(q, max); paint(); } }, pounds(q)))) : '',
      pad,
      options.kinds ? kindRow : '',
      options.note ? textField({ placeholder: 'What for? (optional)', maxLength: 80, onChange: (v) => { note = v; } }).el : '',
      h('div', { class: 'row actions' },
        h('button', { class: 'primary', onClick: () => { if (pence > 0) finish({ pence, kind, note }); } }, options.label),
        h('button', { class: 'ghost', onClick: () => finish(null) }, 'Cancel'))));
    paint();
    document.body.append(layer);
  });
}

/** @param {HTMLElement} root */
export function renderMoney(root) {
  const status = /** @type {NonNullable<typeof state.status>} */ (state.status);
  /** @type {{ accounts: any[], goals: any[] } | null} */
  let data = null;
  /** @type {string | null} the child whose money is open */
  let open = null;
  /** @type {any[]} */
  let history = [];
  let stopped = false;
  const body = h('div', { class: 'money-body' });
  const title = h('span', { class: 'title' }, 'Pocket money');
  const back = h('button', { onClick: () => { if (open) { open = null; paint(); } else go('back'); } }, '← Back');

  const member = (/** @type {string} */ id) => status.members.find((m) => m.grevId === id) || null;
  // Children first, then grown-ups who have money here.
  const people = () => {
    if (!data) return [];
    const kids = status.members.filter((m) => m.role === 'child');
    const grownUps = status.members.filter((m) => m.role !== 'child' && data?.accounts.some((a) => a.memberId === m.grevId && (a.balance || a.weekly || a.savedInGoals)));
    return [...kids, ...grownUps];
  };

  async function load() {
    try {
      data = await api.money();
      if (open) history = await api.moneyHistory(open);
    } catch (e) { toast(/** @type {Error} */ (e).message); }
    if (!stopped) paint();
  }

  /** Runs a change, then reloads. @param {() => Promise<any>} change @param {string} [done] */
  async function run(change, done) {
    try { await change(); if (done) toast(done); } catch (e) { toast(/** @type {Error} */ (e).message); }
    await load();
  }

  /** Runs a grown-up's change with their PIN. @param {(approval: any) => Promise<any>} change @param {string} [done] */
  async function approved(change, done) {
    const approval = await adminApproval();
    if (approval) await run(() => change(approval), done);
  }

  /** @param {any} goal */
  function goalCard(goal) {
    const pct = Math.min(100, Math.round((100 * goal.saved) / goal.target));
    const ready = goal.saved >= goal.target;
    const account = data?.accounts.find((a) => a.memberId === goal.memberId);
    return h('div', { class: ready ? 'goal-card ready' : 'goal-card' },
      h('div', { class: 'row' }, h('span', { class: 'goal-emoji' }, goal.emoji), h('div', { style: { flex: '1' } },
        h('div', { class: 'medium' }, goal.title),
        h('div', { class: 'muted' }, ready ? `Saved enough! ${pounds(goal.target)}` : `${pounds(goal.saved)} of ${pounds(goal.target)} · ${pounds(goal.target - goal.saved)} to go`))),
      h('div', { class: 'goal-bar' }, h('i', { style: { width: `${pct}%` } }), h('span', null, `${pct}%`)),
      h('div', { class: 'row wrap' }, ...[
        !ready && account && account.balance > 0 ? h('button', { class: 'primary', onClick: async () => {
          const left = goal.target - goal.saved;
          const r = await amountSheet({ title: `Save for ${goal.title}`, label: 'Save it', max: account.balance, quick: [50, 100, 200, 500, Math.min(left, account.balance)].filter((q, i, all) => q <= account.balance && all.indexOf(q) === i) });
          if (r) await run(() => api.moveToGoal(goal.id, r.pence), r.pence + goal.saved >= goal.target ? `🎉 That's enough for ${goal.title}!` : `Saved ${pounds(r.pence)}`);
        } }, '🐷 Save') : null,
        ready ? h('button', { class: 'primary', onClick: () => approved((a) => api.goalReached(goal.id, a), `Enjoy your ${goal.title}! 🎉`) }, '🎉 We bought it') : null,
        goal.saved > 0 ? h('button', { onClick: async () => {
          const r = await amountSheet({ title: `Take money out of ${goal.title}`, label: 'Take it out', max: goal.saved, quick: [goal.saved] });
          if (r) await run(() => api.moveToGoal(goal.id, -r.pence));
        } }, 'Take out') : null,
        h('button', { class: 'ghost', title: 'Remove', onClick: () => confirmSheet(`Stop saving for ${goal.title}?`, goal.saved > 0 ? `The ${pounds(goal.saved)} saved goes back to spending money.` : 'The goal is removed.', 'Remove', () => run(() => api.removeGoal(goal.id))) }, '🗑️'),
      ].filter((x) => x !== null)));
  }

  function paint() {
    back.textContent = open ? '← Pocket money' : '← Back';
    if (!data) { body.replaceChildren(h('p', { class: 'muted' }, 'Loading…')); return; }
    if (open) { paintChild(open); return; }
    title.textContent = 'Pocket money';
    const list = people();
    if (!list.length) {
      body.replaceChildren(h('div', { class: 'card' }, h('h2', null, 'No children yet'),
        h('p', { class: 'muted' }, 'Add the children in Settings → Family, then set their pocket money here.'),
        h('button', { onClick: () => go('settings') }, '⚙️ Open Settings')));
      return;
    }
    body.replaceChildren(h('div', { class: 'money-grid' }, ...list.map((m) => {
      const a = data?.accounts.find((x) => x.memberId === m.grevId) || { balance: 0, weekly: 0, payDay: 6, savedInGoals: 0 };
      const goals = (data?.goals || []).filter((g) => g.memberId === m.grevId && !g.reached);
      return h('button', { class: 'money-card', style: { borderTopColor: m.colour }, onClick: async () => { open = m.grevId; history = []; paint(); await load(); } },
        h('div', { class: 'row' }, avatar(m), h('div', null, h('div', { class: 'medium' }, m.name),
          h('div', { class: 'small muted' }, a.weekly ? `${pounds(a.weekly)} every ${DAYS[a.payDay]}` : 'No weekly pocket money'))),
        h('div', { class: 'money-balance' }, pounds(a.balance)),
        h('div', { class: 'small muted' }, 'to spend'),
        ...goals.slice(0, 2).map((g) => h('div', { class: 'goal-mini' }, h('span', null, g.emoji), h('div', { class: 'goal-bar small' }, h('i', { style: { width: `${Math.min(100, Math.round((100 * g.saved) / g.target))}%` } })), h('span', { class: 'small' }, pounds(g.target)))));
    })));
  }

  /** @param {string} id */
  function paintChild(id) {
    const m = member(id);
    if (!m || !data) { open = null; paint(); return; }
    title.textContent = `${m.name}'s money`;
    const a = data.accounts.find((x) => x.memberId === id) || { balance: 0, weekly: 0, payDay: 6, savedInGoals: 0 };
    const goals = data.goals.filter((g) => g.memberId === id);
    const active = goals.filter((g) => !g.reached);
    const reached = goals.filter((g) => g.reached);
    body.replaceChildren(
      h('div', { class: 'money-hero', style: { borderColor: m.colour } },
        h('div', null, h('div', { class: 'muted' }, 'To spend'), h('div', { class: 'money-balance big' }, pounds(a.balance)),
          h('div', { class: 'muted' }, [a.savedInGoals ? `${pounds(a.savedInGoals)} saved in goals` : '', a.weekly ? `${pounds(a.weekly)} pocket money every ${DAYS[a.payDay]}` : ''].filter(Boolean).join(' · ') || 'No weekly pocket money yet')),
        h('div', { class: 'money-actions' },
          h('button', { class: 'primary', onClick: async () => {
            const r = await amountSheet({ title: `Money for ${m.name}`, label: 'Add it', quick: [50, 100, 200, 500, 1000], kinds: ['gift', 'earned', 'correction'], note: true });
            if (r) await approved((ap) => api.moneyChange(id, { amount: r.pence, kind: r.kind, note: r.note, ...ap }), `Added ${pounds(r.pence)}`);
          } }, '➕ Add money'),
          h('button', { disabled: a.balance <= 0, onClick: async () => {
            const r = await amountSheet({ title: `${m.name} spent…`, label: 'Take it off', max: a.balance, quick: [50, 100, 200, 500].filter((q) => q <= a.balance), kinds: ['spent', 'correction'], note: true });
            if (r) await approved((ap) => api.moneyChange(id, { amount: -r.pence, kind: r.kind, note: r.note, ...ap }), `Took off ${pounds(r.pence)}`);
          } }, '🛍️ Spend'),
          h('button', { onClick: () => pocketMoneySheet(id, a) }, '📅 Pocket money'))),
      h('div', { class: 'row' }, h('h2', null, 'Saving up for'), h('span', { class: 'spacer' }), h('button', { onClick: () => newGoal(id) }, '🎯 New goal')),
      active.length ? h('div', { class: 'goal-grid' }, ...active.map(goalCard))
        : h('p', { class: 'muted' }, `Nothing yet. What would ${m.name} like to save up for?`),
      reached.length ? h('div', { class: 'goal-done' }, h('h3', null, 'Bought with savings'), ...reached.slice(0, 6).map((g) => h('span', { class: 'chip' }, `${g.emoji} ${g.title} · ${pounds(g.target)}`))) : '',
      h('h2', null, 'Money in and out'),
      history.length ? h('div', { class: 'money-history' }, ...history.map((x) => h('div', { class: 'money-row' },
        h('span', { class: 'muted' }, new Date(x.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })),
        h('span', { style: { flex: '1' } }, x.kind === 'saved' ? `🐷 ${x.note}` : x.note),
        h('span', { class: x.kind === 'saved' || x.kind === 'taken from savings' ? 'money-saved' : x.amount > 0 ? 'money-in' : 'money-out' }, `${x.amount > 0 ? '+' : ''}${pounds(x.amount)}`))))
        : h('p', { class: 'muted' }, 'No money in or out yet.'));
  }

  /** @param {string} id */
  function newGoal(id) {
    let goalTitle = '';
    let emoji = GOAL_EMOJI[0];
    const layer = h('div', { class: 'assistant-layer centre' });
    const emojiRow = h('div', { class: 'chips' });
    const paintEmoji = () => emojiRow.replaceChildren(...GOAL_EMOJI.map((e) => h('button', { class: e === emoji ? 'chip active emoji' : 'chip emoji', onClick: () => { emoji = e; paintEmoji(); } }, e)));
    paintEmoji();
    layer.append(h('div', { class: 'sheet' },
      h('h2', null, '🎯 A new goal'),
      textField({ placeholder: 'What is it? e.g. Lego set', maxLength: 60, onChange: (v) => { goalTitle = v; } }).el,
      emojiRow,
      h('div', { class: 'row actions' },
        h('button', { class: 'primary', onClick: async () => {
          if (!goalTitle.trim()) { toast('Give the goal a name.'); return; }
          layer.remove();
          const r = await amountSheet({ title: `How much is ${goalTitle.trim()}?`, label: 'Start saving', quick: [500, 1000, 2000, 5000], max: 1000000 });
          if (r) await run(() => api.addGoal({ memberId: id, title: goalTitle.trim(), emoji, target: r.pence }), 'Goal made: start saving! 🐷');
        } }, 'Next: how much?'),
        h('button', { class: 'ghost', onClick: () => layer.remove() }, 'Cancel'))));
    document.body.append(layer);
  }

  /** @param {string} id @param {any} account */
  async function pocketMoneySheet(id, account) {
    const r = await amountSheet({ title: 'Weekly pocket money', label: 'Next: which day?', quick: [100, 200, 250, 500, 1000], max: 10000 });
    if (!r) return;
    const layer = h('div', { class: 'assistant-layer centre' });
    layer.append(h('div', { class: 'sheet' }, h('h2', null, `${pounds(r.pence)} every…`),
      h('div', { class: 'chips' }, ...DAYS.map((d, i) => h('button', { class: i === account.payDay ? 'chip active' : 'chip', onClick: async () => {
        layer.remove();
        await approved((ap) => api.setPocketMoney(id, { weekly: r.pence, payDay: i, ...ap }), `${pounds(r.pence)} every ${d}`);
      } }, d))),
      h('div', { class: 'row actions' },
        account.weekly ? h('button', { class: 'danger', onClick: async () => { layer.remove(); await approved((ap) => api.setPocketMoney(id, { weekly: 0, payDay: account.payDay, ...ap }), 'Weekly pocket money stopped'); } }, 'Stop pocket money') : '',
        h('button', { class: 'ghost', onClick: () => layer.remove() }, 'Cancel'))));
    document.body.append(layer);
  }

  root.append(h('div', { class: 'screen' }, h('div', { class: 'topbar' }, back, title, h('span', { class: 'spacer' })), body));
  paint();
  load();
  return () => { stopped = true; };
}
