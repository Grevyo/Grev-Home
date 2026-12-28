// @ts-check
// The assistant, opened by the "Ask Local AI" button (renamed in Settings → Local AI). Household commands ("we've run out of milk") are done on the device; anything
// else goes to the family's own AI agent, connected in Settings → Local AI (Ollama, LM Studio, a ZimaOS app, Home
// Assistant, or any agent with a web address).
import { api } from './api.js';
import { h, openKeyboard, toast } from './ui.js';
import { state, go } from './main.js';
import { foundVideo } from './views/videos.js';
import { startTimer, startTimerFor, stopTimer, timerSummaries } from './views/kitchen.js';
import { parseTimerCommand, durationWords, isTimer } from './timer-words.js';

/** @type {{ role: 'user' | 'assistant', content: string, source?: string, changes?: string[] }[]} */
let history = [];
let lastUsed = 0;

const SUGGESTIONS = ['Set a pasta timer for 10 minutes', "What's the shopping list?", 'What are we low on?', 'What have we got on this week?', 'What could I make tonight?', 'Play Mr Brightside on YouTube', "We've run out of milk"];

/** What the button says. */
export const askLabel = () => `✨ ${state.status ? state.status.aiButton : ''}`;

/** @param {string} [asked] something to ask straight away */
export function openAssistant(asked) {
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
        h('p', null, 'Ask anything, or say what happened in the kitchen.'),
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
    const timer = timerReply(text);
    if (timer) {
      history.push({ role: 'assistant', content: timer, source: 'grevos' });
      busy = false;
      paint();
      return;
    }
    status.textContent = 'Thinking…';
    try {
      const reply = await api.askAi(text, previous, state.member ? state.member.grevId : null);
      history.push({ role: 'assistant', content: reply.reply, source: reply.source, changes: reply.changes });
      if (reply.show && reply.show.screen === 'timer') startTimerFor(reply.show.part, reply.show.title);
      // It opened something (a video, recipes): show it, with the answer over it.
      else if (reply.show) {
        busy = false;
        status.textContent = '';
        foundVideo(reply.show.part, reply.show.title);
        go(reply.show.screen, reply.show.part);
        if (reply.show.screen !== 'news') toast(reply.reply); // the page reads that out itself
        return;
      }
    } catch (e) {
      history.push({ role: 'assistant', content: /** @type {Error} */ (e).message, source: 'error' });
    }
    status.textContent = '';
    busy = false;
    lastUsed = Date.now();
    paint();
  };

  const type = () => openKeyboard({ title: askLabel(), maxLength: 500, onDone: (v) => send(v) });

  layer.append(h('div', { class: 'assistant-panel' },
    h('div', { class: 'row' },
      h('span', { class: 'assistant-title' }, askLabel()),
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
  if (asked) send(asked);
}

/** Timers run on this screen, so the assistant sets, checks and cancels them here. @param {string} text */
function timerReply(text) {
  const asked = parseTimerCommand(text);
  if (!asked) return null;
  const running = timerSummaries();
  switch (asked.action) {
    case 'ask': return 'How long for? Say, for example, "timer for 10 minutes" or "pasta timer for 8 minutes".';
    case 'start': {
      if (asked.minutes > 24 * 60) return 'Timers can be up to 24 hours.';
      const words = durationWords(asked.minutes);
      startTimer(asked.minutes, asked.label ? `${asked.label} timer` : words);
      return `⏲️ ${asked.label ? `${asked.label} timer` : 'Timer'} set for ${words}.`;
    }
    case 'left':
      if (!running.length) return 'There are no timers running.';
      return running.map((t) => (t.done ? `${t.label} is done!` : `${t.label}: ${t.text} left`)).join('. ') + '.';
    case 'cancel': {
      if (!running.length) return 'There are no timers running.';
      const named = running.filter((t) => isTimer(t.label, asked.name));
      const stop = asked.name ? named : running;
      if (!stop.length) return `There's no ${asked.name} timer. Running now: ${running.map((t) => t.label).join(', ')}.`;
      stop.forEach((t) => stopTimer(t.id));
      return stop.length === 1 ? `Stopped the ${stop[0].label}.` : `Stopped ${stop.length === running.length ? 'all ' : ''}${stop.length} timers.`;
    }
  }
  return null;
}
