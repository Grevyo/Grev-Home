// @ts-check
// "Ask Grev": the assistant button. Household commands ("we've run out of milk") are done on the device; anything
// else goes to the family's own AI agent, connected in Settings → AI agent (Ollama, LM Studio, a ZimaOS app, Home
// Assistant, or any agent with a web address).
import { api } from './api.js';
import { h, openKeyboard } from './ui.js';
import { state } from './main.js';

/** @type {{ role: 'user' | 'assistant', content: string, source?: string, changes?: string[] }[]} */
let history = [];
let lastUsed = 0;

const SUGGESTIONS = ["We've run out of milk", 'We need bread and eggs', 'What have we got on today?', 'What can I cook with what we have?', 'Add football at 5pm on Saturday to the calendar'];

export function openAssistant() {
  // A new conversation after ten quiet minutes.
  if (Date.now() - lastUsed > 10 * 60 * 1000) history = [];
  const layer = h('div', { class: 'assistant-layer' });
  const log = h('div', { class: 'assistant-log' });
  const status = h('div', { class: 'muted small-text' });
  let busy = false;

  const close = () => layer.remove();

  const paint = () => {
    log.replaceChildren(...(history.length === 0
      ? [h('div', { class: 'assistant-empty' },
        h('div', { class: 'assistant-orb' }, '✨'),
        h('p', null, 'Ask Grev anything, or tell it what happened in the kitchen.'),
        h('div', { class: 'choices' }, ...SUGGESTIONS.map((s) => h('button', { onClick: () => send(s) }, s))))]
      : history.map((m) => h('div', { class: `bubble ${m.role}${m.source === 'error' ? ' error' : ''}` },
        h('div', null, m.content),
        m.changes && m.changes.length ? h('ul', { class: 'changes' }, ...m.changes.map((c) => h('li', null, '✓ ', c))) : null,
        m.role === 'assistant' && m.source ? h('div', { class: 'source' }, m.source === 'grevos' ? 'Grev Home' : m.source === 'error' ? 'Not answered' : 'AI agent') : null))));
    log.scrollTop = log.scrollHeight;
  };

  /** @param {string} text */
  const send = async (text) => {
    text = text.trim();
    if (!text || busy) return;
    busy = true;
    lastUsed = Date.now();
    const previous = history.filter((m) => m.source !== 'error').map((m) => ({ role: m.role, content: m.content }));
    history.push({ role: 'user', content: text });
    paint();
    status.textContent = 'Thinking…';
    try {
      const reply = await api.askAi(text, previous, state.member ? state.member.grevId : null);
      history.push({ role: 'assistant', content: reply.reply, source: reply.source, changes: reply.changes });
    } catch (e) {
      history.push({ role: 'assistant', content: /** @type {Error} */ (e).message, source: 'error' });
    }
    status.textContent = '';
    busy = false;
    lastUsed = Date.now();
    paint();
  };

  const type = () => openKeyboard({ title: 'Ask Grev…', maxLength: 500, onDone: (v) => send(v) });

  layer.append(h('div', { class: 'assistant-panel' },
    h('div', { class: 'row' },
      h('span', { class: 'assistant-title' }, '✨ Ask Grev'),
      h('span', { class: 'spacer' }),
      history.length ? h('button', { class: 'ghost', onClick: () => { history = []; paint(); } }, 'New chat') : null,
      h('button', { onClick: close }, '✕ Close')),
    log,
    status,
    h('div', { class: 'row' },
      h('button', { class: 'primary assistant-type', onClick: type }, '⌨️  Type a message'))));
  layer.addEventListener('pointerdown', (e) => { if (e.target === layer) close(); });
  document.body.append(layer);
  paint();
}
