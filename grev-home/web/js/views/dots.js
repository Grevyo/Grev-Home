// @ts-check
// GrevDots: the family's Echo Dots, running the GrevDots program, one per room. Add one with the code it shows,
// then choose its name and room, light ring, buttons, shortcut phrases, sound and voice. Changes reach it straight away.
import { api } from '../api.js';
import { h, toast, textField, colourPicker, folds } from '../ui.js';
import { state } from '../main.js';
import { adminApproval } from '../admin.js';
import { numberField, timeField } from '../pickers.js';
import { confirmSheet } from './files.js';

/** Things often announced, to tap instead of typing. */
const ANNOUNCEMENTS = ['Tea’s ready!', 'Time for bed', 'Shoes on, we’re leaving in 5 minutes', 'Come downstairs please', 'Screens off now', 'Someone’s at the door'];

/**
 * @typedef {{ kind: 'default' | 'listen' | 'run' | 'stop' | 'none', text?: string | null }} DotAction
 * @typedef {{ phrase: string, run: string }} DotShortcut
 * @typedef {{ name: string, room: string,
 *   ring: { colour: string, brightness: number, listening: boolean, thinking: boolean, timers: boolean, alerts: boolean, nightLight: boolean, nightColour: string },
 *   sound: { volume: number, chime: boolean, quietHours: boolean, quietFrom: string, quietTo: string, quietVolume: number, musicOn: 'dot' | 'screen' },
 *   voice: { wakeWord: string, sensitivity: number, memberId: string | null, speakAnswers: boolean, stopWord?: string },
 *   buttons: Record<string, DotAction>, shortcuts: DotShortcut[] }} DotSettings
 * @typedef {{ id: string, settings: DotSettings, revision: number, added: string, lastSeen: string | null, online: boolean,
 *   state: { volume: number | null, muted: boolean | null, version: string | null, address: string | null, model: string | null } }} GrevDot
 */

/**
 * Your voice, in Account settings: teach a Dot it (it reads a few sentences for you to repeat), so the Dots know when
 * it's you asking. Only a voiceprint is kept. @param {{ grevId: string, name: string }} me @returns {HTMLElement}
 */
export function voiceCard(me) {
  const card = h('div', { class: 'card' }, h('h2', null, '🎙️ Your voice'), h('p', { class: 'muted' }, 'Loading…'));
  /** @type {string | null} the Dot learning it now */
  let learning = null;
  let poll = 0;
  const paint = async () => {
    /** @type {GrevDot[]} */
    let dots = [];
    let count = 0;
    let heard = 0;
    try {
      const [got, voices] = await Promise.all([api.dots(), api.voices()]);
      dots = got.dots;
      count = voices.voices[me.grevId] || 0;
      heard = voices.heard[me.grevId] || 0;
    } catch (e) { card.replaceChildren(h('h2', null, '🎙️ Your voice'), h('p', { class: 'muted' }, /** @type {Error} */ (e).message)); return; }
    if (!card.isConnected && poll) { clearInterval(poll); poll = 0; return; }
    if (learning && heard >= 3) { learning = null; clearInterval(poll); poll = 0; toast('Learned: the Dots know your voice now'); }
    const dot = dots.find((d) => d.id === learning);
    card.replaceChildren(h('h2', null, '🎙️ Your voice'),
      h('p', { class: 'muted' }, count ? `A Dot has learned your voice (${count} sentences). When you ask a Dot something, it knows it’s you: your calendar, your lists.`
        : 'Teach a Dot your voice and it knows when it’s you asking, without asking who it is.'),
      learning && dot ? h('p', null, `Go to ${dot.settings.name}: it reads out a few short sentences. Say each one back to it.`) : '',
      !dots.length ? h('p', { class: 'muted small-text' }, 'Add a Dot first, in GrevDots.') : h('div', { class: 'row wrap' },
        ...dots.map((d) => h('button', { disabled: !d.online || !!learning, onClick: async () => {
          try {
            await api.learnVoice(d.id, me.grevId);
            learning = d.id;
            clearInterval(poll);
            const until = Date.now() + 5 * 60 * 1000;
            poll = window.setInterval(() => { if (Date.now() > until) { learning = null; clearInterval(poll); poll = 0; } paint(); }, 3000);
            paint();
          } catch (e) { toast(/** @type {Error} */ (e).message); }
        } }, `${count ? 'Teach it more on' : 'Teach'} ${d.settings.name}${d.online ? '' : ' (offline)'}`)),
        count ? h('button', { class: 'danger', onClick: async () => {
          try { await api.forgetVoice(me.grevId); toast('Forgotten'); paint(); } catch (e) { toast(/** @type {Error} */ (e).message); }
        } }, 'Forget my voice') : null),
      h('p', { class: 'muted small-text' }, 'Only a voiceprint is kept (numbers worked out from how you sound), never a recording.'));
  };
  paint();
  return card;
}

const ROOMS = ['Kitchen', 'Living room', 'Dining room', 'Bedroom', 'Kids’ room', 'Hall', 'Office', 'Bathroom'];
const BUTTONS = /** @type {[string, string, string][]} */ ([['action', '●', 'Action button'], ['up', '＋', 'Volume up'], ['down', '−', 'Volume down'], ['mute', '🎙️', 'Microphone off']]);
const WAKE = /** @type {Record<string, string>} */ ({ grevmind: 'GrevMind', alexa: 'Alexa', hey_jarvis: 'Hey Jarvis', hey_mycroft: 'Hey Mycroft', hey_rhasspy: 'Hey Rhasspy' });
/** Said while it's listening, these stop it: words nobody says by accident. */
const STOP = /** @type {Record<string, string>} */ ({ hey_mycroft: 'Hey Mycroft', hey_jarvis: 'Hey Jarvis' });
const KINDS = /** @type {[DotAction['kind'], string][]} */ ([['default', 'Its usual job'], ['listen', 'Listen'], ['run', 'Do something'], ['stop', 'Stop talking'], ['none', 'Nothing']]);
/** What a button does when nobody's changed it. */
const USUAL = /** @type {Record<string, string>} */ ({ action: 'listen', up: 'turn it up', down: 'turn it down', mute: 'turn the microphone off and on' });

/** @param {HTMLElement} root */
export function renderDots(root) {
  /** @type {GrevDot[]} */
  let dots = [];
  /** @type {string | null} where the Dots reach this screen */
  let address = null;
  let stopped = false;
  let editing = false;
  const body = h('div', { class: 'organiser-body' }, h('p', { class: 'muted' }, 'Loading…'));
  /** @param {unknown} e */
  const fail = (e) => toast(/** @type {Error} */ (e).message);

  async function load() {
    try {
      const got = await api.dots();
      dots = got.dots;
      address = got.address;
    } catch (e) { fail(e); }
    if (!stopped && !editing) paintList();
  }

  /** @param {GrevDot} dot */
  const seen = (dot) => {
    if (dot.online) return 'Online';
    if (!dot.lastSeen) return 'Not seen since Grev Home started';
    const minutes = Math.round((Date.now() - new Date(dot.lastSeen).getTime()) / 60000);
    return minutes < 60 ? `Offline, seen ${minutes} min ago` : 'Offline';
  };

  function paintList() {
    if (!dots.length) {
      body.replaceChildren(h('div', { class: 'card dots-empty' },
        h('div', { class: 'dots-ring big' }, h('span', null, '●')),
        h('h2', null, 'No Dots yet'),
        h('p', { class: 'muted' }, 'Put the GrevDots program on an Echo Dot and turn it on. Its light ring shows a four-digit code, and it says it out loud: tap “Add a Dot” and enter it.'),
        h('button', { class: 'primary', onClick: addDot }, '＋ Add a Dot')));
      return;
    }
    body.replaceChildren(h('div', { class: 'device-grid dots-grid' }, ...dots.map((dot) => {
      const s = dot.settings;
      return h('div', { class: dot.online ? 'device-card dot-card' : 'device-card dot-card offline' },
        h('button', { class: 'dot-top', onClick: () => edit(dot) },
          h('span', { class: 'dots-ring', style: { borderColor: s.ring.colour, boxShadow: dot.online ? `0 0 18px ${s.ring.colour}` : 'none' } }),
          h('span', { class: 'dot-name' }, h('b', null, s.name), h('span', { class: 'muted' }, s.room || 'No room'))),
        h('div', { class: 'small-text muted' }, [seen(dot), dot.state.muted ? '🎙️ Microphone off' : null, dot.state.volume != null ? `🔊 ${dot.state.volume}` : null].filter(Boolean).join(' · ')),
        h('div', { class: 'row' },
          h('button', { onClick: () => test(dot, 'flash') }, '✨ Find it'),
          h('span', { class: 'spacer' }),
          h('button', { onClick: () => edit(dot) }, '⚙️ Settings')));
    })),
    address ? h('p', { class: 'muted small-text' }, `Dots reach Grev Home at ${address}.`) : null);
  }

  /** @param {GrevDot} dot @param {'flash' | 'chime' | 'say'} kind @param {string} [text] */
  async function test(dot, kind, text) {
    try {
      await api.testDot(dot.id, kind, text);
      toast(dot.online ? { flash: `${dot.settings.name} is flashing`, chime: `${dot.settings.name} is chiming`, say: 'Sent' }[kind] : `${dot.settings.name} is offline: it'll do it when it's back`);
    } catch (e) { fail(e); }
  }

  function addDot() {
    let room = '';
    const code = textField({ placeholder: 'The code the Dot shows', maxLength: 4 });
    const name = textField({ placeholder: 'Name, e.g. Kitchen Dot', maxLength: 40 });
    const own = textField({ placeholder: 'Another room', maxLength: 40, onChange: (v) => { room = v.trim(); paintRooms(); } });
    const rooms = h('div', { class: 'choices' });
    const paintRooms = () => rooms.replaceChildren(...ROOMS.map((r) => h('button', { class: room === r ? 'choice on' : 'choice', onClick: () => { room = r; paintRooms(); } }, r)));
    paintRooms();
    const layer = h('div', { class: 'assistant-layer centre' });
    layer.append(h('div', { class: 'sheet dots-sheet' },
      h('h2', null, '＋ Add a Dot'),
      h('p', { class: 'muted' }, 'Turn on the Dot with the GrevDots program on it, on the same Wi-Fi as this screen. It shows and says a four-digit code.'),
      address ? h('p', { class: 'muted small-text' }, `If it asks where Grev Home is: ${address}`) : null,
      h('label', null, 'Code'), code.el,
      h('label', null, 'Name'), name.el,
      h('label', null, 'Room'), rooms, own.el,
      h('div', { class: 'row actions' },
        h('button', { class: 'ghost', onClick: () => layer.remove() }, 'Cancel'),
        h('span', { class: 'spacer' }),
        h('button', { class: 'primary', onClick: async () => {
          if (!/^\d{4}$/.test(code.get().trim())) { toast('Enter the four-digit code the Dot shows.'); return; }
          const approval = await adminApproval();
          if (!approval) return;
          try {
            const dot = await api.pairDot({ code: code.get().trim(), name: name.get().trim() || (room ? `${room} Dot` : 'Dot'), room, ...approval });
            layer.remove();
            toast(`Added ${dot.settings.name}`);
            await load();
          } catch (e) { fail(e); }
        } }, 'Add'))));
    document.body.append(layer);
  }

  /** @param {GrevDot} dot */
  function edit(dot) {
    editing = true;
    /** @type {DotSettings} */
    const draft = structuredClone(dot.settings);
    const members = state.status ? state.status.members : [];
    const form = h('div', { class: 'editor event-form' });
    const name = textField({ value: draft.name, placeholder: 'Name', maxLength: 40, onChange: (v) => { draft.name = v; paint(); } });
    const ownRoom = textField({ value: ROOMS.includes(draft.room) ? '' : draft.room, placeholder: 'Another room', maxLength: 40, onChange: (v) => { draft.room = v.trim(); paint(); } });
    /** @param {string} label @param {boolean} on @param {() => void} pick */
    const choice = (label, on, pick) => h('button', { class: on ? 'choice on' : 'choice', onClick: () => { pick(); paint(); } }, label);
    /** @param {string} label @param {boolean} on @param {(on: boolean) => void} set */
    const yesNo = (label, on, set) => h('div', { class: 'dots-setting' }, h('span', null, label),
      h('div', { class: 'choices' }, choice('On', on, () => set(true)), choice('Off', !on, () => set(false))));
    const part = folds(form, () => paint(), 'name');
    const done = () => { editing = false; load(); };

    /** @param {string} key */
    const actionText = (key) => {
      const a = draft.buttons[key];
      const button = key.split('.')[0];
      return a.kind === 'default' ? `Usual (${USUAL[button]})` : a.kind === 'run' ? `“${(a.text || '').split('\n')[0]}”` : /** @type {string} */ ((KINDS.find(([k]) => k === a.kind) || ['', a.kind])[1]);
    };

    /** One button, pressed or held. @param {string} key @param {string} label */
    const buttonChoice = (key, label) => {
      const a = draft.buttons[key];
      const run = textField({ value: a.text || '', placeholder: 'What to do, as you’d ask it, e.g. turn off the kitchen lights', maxLength: 300, multiline: true,
        onChange: (v) => { draft.buttons[key] = { kind: 'run', text: v }; paint(); } });
      return [h('label', null, label),
        h('div', { class: 'choices' }, ...KINDS.map(([kind, name]) => choice(name, a.kind === kind, () => { draft.buttons[key] = { kind, text: kind === 'run' ? a.text || '' : null }; }))),
        a.kind === 'run' ? run.el : null,
        a.kind === 'run' ? h('p', { class: 'muted small-text' }, 'Anything Grev Home or GM-Home-1 can do: lights, routines, music, the shopping list. A line each for more than one.') : null];
    };

    const shortcutList = () => [
      h('p', { class: 'muted small-text' }, 'Say a phrase and Grev Home does it straight away, with no AI. For example “goodnight” could turn off the downstairs lights and say tomorrow’s first event.'),
      ...draft.shortcuts.map((s, n) => h('div', { class: 'dots-shortcut' },
        h('button', { class: 'dots-shortcut-text', onClick: () => shortcut(n) }, h('b', null, `“${s.phrase}”`), h('span', { class: 'muted' }, s.run.split('\n').join(' · '))),
        h('button', { class: 'ghost', 'aria-label': 'Remove', onClick: () => { draft.shortcuts.splice(n, 1); paint(); } }, '✕'))),
      h('button', { onClick: () => shortcut(-1) }, '＋ Add a shortcut')];

    /** Adds or changes a shortcut. @param {number} n -1 for a new one */
    const shortcut = (n) => {
      const old = n >= 0 ? draft.shortcuts[n] : { phrase: '', run: '' };
      const phrase = textField({ value: old.phrase, placeholder: 'When I say…', maxLength: 60 });
      const run = textField({ value: old.run, placeholder: 'Do this (a line each), e.g. turn off the downstairs lights', maxLength: 600, multiline: true });
      const layer = h('div', { class: 'assistant-layer centre' });
      layer.append(h('div', { class: 'sheet dots-sheet' },
        h('h2', null, n >= 0 ? 'Change the shortcut' : 'New shortcut'),
        h('label', null, 'When I say'), phrase.el,
        h('label', null, 'Do this'), run.el,
        h('div', { class: 'row actions' },
          h('button', { class: 'ghost', onClick: () => layer.remove() }, 'Cancel'),
          h('span', { class: 'spacer' }),
          h('button', { class: 'primary', onClick: () => {
            const made = { phrase: phrase.get().trim(), run: run.get().trim() };
            if (!made.phrase || !made.run) { toast('Fill in both.'); return; }
            if (n >= 0) draft.shortcuts[n] = made; else draft.shortcuts.push(made);
            layer.remove();
            paint();
          } }, 'Done'))));
      document.body.append(layer);
    };

    const save = async () => {
      if (!draft.name.trim()) { toast('Give it a name.'); return; }
      if (Object.values(draft.buttons).some((a) => a.kind === 'run' && !(a.text || '').trim())) { toast('Say what “Do something” should do, or choose another.'); return; }
      try {
        await api.saveDot(dot.id, draft);
        toast(dot.online ? `Saved: ${draft.name} has it now` : `Saved: ${draft.name} gets it when it's back online`);
        done();
      } catch (e) { fail(e); }
    };

    const remove = async () => {
      const approval = await adminApproval();
      if (!approval) return;
      try {
        await api.removeDot(dot.id, approval);
        toast(`Removed ${dot.settings.name}. Restart it to add it again.`);
        done();
      } catch (e) { fail(e); }
    };

    // What it heard: loaded when the part is opened, and again with Refresh.
    const heardList = h('div', { class: 'dots-heard' });
    const loadHeard = async () => {
      heardList.replaceChildren(h('p', { class: 'muted' }, 'Loading…'));
      try {
        const items = await api.dotHeard(dot.id);
        heardList.replaceChildren(...(items.length ? items.map((x) => {
          const at = new Date(x.at);
          const when = `${at.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })} ${at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
          return h('div', { class: x.heard ? 'heard-item' : 'heard-item empty' },
            h('div', { class: 'heard-top' }, h('span', { class: 'muted small-text' }, when),
              x.wake ? h('span', { class: 'chip' }, `${WAKE[x.wake] || x.wake}${x.score != null ? ` · ${Math.round(x.score * 100)}% sure` : ''}`) : null),
            x.heard ? h('div', { class: 'heard-words' }, `“${x.heard}”`) : null,
            h('div', { class: 'heard-why' }, x.why),
            x.private ? h('div', { class: 'heard-said muted' }, '↳ 🔒 Its answer was private: only whoever asked sees it, when they’re unlocked')
              : x.said ? h('div', { class: 'heard-said' }, `↳ ${x.said}`) : null);
        }) : [h('p', { class: 'muted' }, 'Nothing yet. Each time it wakes, what it heard and why it answered shows here for a week.')]));
      } catch (e) { heardList.replaceChildren(h('p', { class: 'muted' }, /** @type {Error} */ (e).message)); }
    };
    const say = textField({ placeholder: 'Type something for it to say', maxLength: 200, onChange: (v) => { if (v.trim()) test(dot, 'say', v.trim()); } });
    const paint = () => {
      const r = draft.ring;
      const s = draft.sound;
      const v = draft.voice;
      const who = members.find((m) => m.grevId === v.memberId);
      part.show(h('div', { class: 'row' }, h('span', { class: 'dots-ring', style: { borderColor: r.colour } }), h('h2', null, draft.name || 'Dot')), [
        part('name', '🏷️', 'Name and room', [draft.name, draft.room].filter(Boolean).join(' · '),
          h('label', null, 'Name'), name.el,
          h('label', null, 'Room'),
          h('div', { class: 'choices' }, ...ROOMS.map((room) => choice(room, draft.room === room, () => { draft.room = room; ownRoom.set(''); }))), ownRoom.el),
        part('ring', '💫', 'Light ring', h('span', null, h('span', { class: 'dot', style: { background: r.colour } }), ` ${r.brightness}%`),
          h('label', null, 'Colour'), colourPicker(r.colour, (c) => { r.colour = c; paint(); }),
          h('label', null, 'Brightness'), numberField({ title: 'Brightness', value: r.brightness, steps: [-10, 10], min: 0, max: 100, unit: (n) => `${n}%`, onChange: (n) => { r.brightness = n ?? 70; paint(); } }),
          h('label', null, 'It lights up'),
          yesNo('While listening', r.listening, (on) => { r.listening = on; }),
          yesNo('While thinking', r.thinking, (on) => { r.thinking = on; }),
          yesNo('For timers', r.timers, (on) => { r.timers = on; }),
          yesNo('For alerts and reminders', r.alerts, (on) => { r.alerts = on; }),
          yesNo('As a night light', r.nightLight, (on) => { r.nightLight = on; }),
          r.nightLight ? h('div', null, h('label', null, 'Night light colour'), colourPicker(r.nightColour, (c) => { r.nightColour = c; paint(); })) : null),
        part('buttons', '🔘', 'Buttons', `● ${actionText('action.press')}`,
          h('p', { class: 'muted small-text' }, 'What each button does when it’s pressed, and when it’s held down.'),
          ...BUTTONS.flatMap(([id, icon, label]) => [h('h3', { class: 'group-head dots-button-name', 'data-fold': `Dot button ${id}`, 'data-fold-start': id === 'action' ? null : 'shut' }, `${icon}  ${label}`), ...buttonChoice(`${id}.press`, 'Press'), ...buttonChoice(`${id}.hold`, 'Hold')])),
        part('shortcuts', '💬', 'Shortcut phrases', draft.shortcuts.length ? draft.shortcuts.map((x) => x.phrase).join(', ') : 'None', ...shortcutList()),
        part('sound', '🔊', 'Sound', `Volume ${s.volume}${s.musicOn === 'screen' ? ', songs on the screen' : ''}${s.quietHours ? `, quiet ${s.quietFrom}–${s.quietTo}` : ''}`,
          h('label', null, 'Volume'), numberField({ title: 'Volume', value: s.volume, min: 0, max: 10, onChange: (n) => { s.volume = n ?? 5; paint(); } }),
          h('label', null, 'Songs it’s asked for play on'),
          h('div', { class: 'choices' }, choice('This Dot', s.musicOn !== 'screen', () => { s.musicOn = 'dot'; }),
            choice('The screen (YouTube)', s.musicOn === 'screen', () => { s.musicOn = 'screen'; })),
          yesNo('Chime when it hears its wake word', s.chime, (on) => { s.chime = on; }),
          yesNo('Quiet hours', s.quietHours, (on) => { s.quietHours = on; }),
          s.quietHours ? h('div', { class: 'times' },
            h('div', null, h('label', null, 'From'), timeField({ title: 'Quiet from', value: s.quietFrom, small: true, onChange: (t) => { if (t) s.quietFrom = t; paint(); } })),
            h('div', null, h('label', null, 'Until'), timeField({ title: 'Quiet until', value: s.quietTo, small: true, onChange: (t) => { if (t) s.quietTo = t; paint(); } }))) : null,
          s.quietHours ? h('div', null, h('label', null, 'Volume in quiet hours (the ring dims too)'),
            numberField({ title: 'Quiet volume', value: s.quietVolume, min: 0, max: 10, onChange: (n) => { s.quietVolume = n ?? 2; paint(); } })) : null),
        part('voice', '🗣️', 'Voice', `${WAKE[v.wakeWord] || v.wakeWord}${who ? `, as ${who.name}` : v.memberId === 'family' ? ', as the household' : ''}`,
          h('label', null, 'Wake word'),
          h('div', { class: 'choices' }, ...Object.entries(WAKE).map(([id, label]) => choice(label, v.wakeWord === id, () => { v.wakeWord = id; }))),
          h('label', null, 'Say this to stop it listening'),
          h('div', { class: 'choices' }, ...['hey_mycroft', 'hey_jarvis'].filter((id) => id !== v.wakeWord)
            .map((id) => choice(STOP[id], (v.stopWord ?? 'hey_mycroft') === id, () => { v.stopWord = id; })), choice('Nothing', v.stopWord === '', () => { v.stopWord = ''; })),
          h('p', { class: 'muted small-text' }, 'After a question, it stops listening and starts thinking. By itself (if it woke for no reason), it stops and says nothing.'),
          h('label', null, 'How easily it wakes'),
          numberField({ title: 'How easily it wakes', value: v.sensitivity, min: 1, max: 10, unit: (n) => (n <= 3 ? `${n}: only when it’s sure` : n >= 8 ? `${n}: very easily` : String(n)), onChange: (n) => { v.sensitivity = n ?? 5; paint(); } }),
          h('label', null, 'It answers as'),
          h('div', { class: 'choices' }, choice('Whoever’s asking', !v.memberId, () => { v.memberId = null; }),
            choice('The household', v.memberId === 'family', () => { v.memberId = 'family'; }),
            ...members.map((m) => choice(m.name, v.memberId === m.grevId, () => { v.memberId = m.grevId; }))),
          h('p', { class: 'muted small-text' }, v.memberId ? 'For “what have I got on?” and private lists. A Dot in someone’s bedroom can answer as them.'
            : 'Whoever’s unlocked on the screen, or whose voice it knows (Account settings → Your voice). Otherwise it asks who it is: say your name, “guest” or “family”.'),
          yesNo('Say answers out loud', v.speakAnswers, (on) => { v.speakAnswers = on; }),
          h('div', { class: 'dots-setting' }, h('span', null, 'How it sounds'), h('button', { onClick: speech }, '🗣️ Choose the voice'))),
        part('heard', '👂', 'What it heard', 'Each thing it heard, and why it answered',
          h('div', { class: 'row' },
            h('button', { onClick: loadHeard }, '🔄 Refresh'),
            h('span', { class: 'spacer' }),
            h('button', { class: 'ghost', onClick: () => confirmSheet('Clear what it heard?', `Everything ${draft.name || 'this Dot'} heard is forgotten.`, 'Clear', async () => {
              try { await api.clearDotHeard(dot.id); } catch (e) { toast(/** @type {Error} */ (e).message); }
              loadHeard();
            }) }, '🗑️ Clear')),
          heardList),
        part('about', 'ℹ️', 'This Dot', dot.online ? 'Online' : 'Offline',
          h('div', { class: 'small-text muted' }, [seen(dot), dot.state.model, dot.state.version && `GrevDots ${dot.state.version}`, dot.state.address].filter(Boolean).join(' · ')),
          h('div', { class: 'row' },
            h('button', { onClick: () => test(dot, 'flash') }, '✨ Flash its ring'),
            h('button', { onClick: () => test(dot, 'chime') }, '🔔 Chime')),
          say.el,
          h('button', { class: 'danger', onClick: remove }, 'Remove this Dot')),
      ], h('div', { class: 'row actions' },
        h('button', { class: 'ghost', onClick: done }, 'Cancel'),
        h('span', { class: 'spacer' }),
        h('button', { class: 'primary', onClick: save }, 'Save')));
      if (heardList.isConnected && !heardList.childElementCount) loadHeard();
    };
    body.replaceChildren(h('div', { class: 'card editor-card part-form' }, form));
    paint();
  }

  /** Something for the Dots to say: on all of them, or the ones chosen. */
  async function announce() {
    let all;
    try { all = (await api.dots()).dots; } catch (e) { toast(/** @type {Error} */ (e).message); return; }
    if (!all.length) { toast('Add a Dot first.'); return; }
    let text = '';
    /** @type {string[]} */
    let chosen = [];
    const layer = h('div', { class: 'assistant-layer centre' });
    const sheet = h('div', { class: 'sheet' });
    const words = textField({ placeholder: 'What to say, e.g. Tea’s ready!', maxLength: 200, onChange: (v) => { text = v; } });
    const paint = () => sheet.replaceChildren(h('h2', null, '📢 Announce'),
      h('div', { class: 'chips' }, ...ANNOUNCEMENTS.map((a) => h('button', { class: 'chip', onClick: () => { text = a; words.set(a); } }, a))),
      words.el,
      h('label', null, 'On'),
      h('div', { class: 'choices' },
        h('button', { class: chosen.length ? 'choice' : 'choice on', onClick: () => { chosen = []; paint(); } }, 'Every Dot'),
        ...all.map((/** @type {GrevDot} */ d) => h('button', { class: chosen.includes(d.id) ? 'choice on' : 'choice', onClick: () => {
          chosen = chosen.includes(d.id) ? chosen.filter((x) => x !== d.id) : [...chosen, d.id]; paint();
        } }, `${d.settings.name}${d.settings.room ? ` · ${d.settings.room}` : ''}`))),
      h('div', { class: 'row actions' }, h('button', { class: 'ghost', onClick: () => layer.remove() }, 'Cancel'), h('span', { class: 'spacer' }),
        h('button', { class: 'primary', onClick: async () => {
          if (!text.trim()) { toast('Type what to say.'); return; }
          try { const { to } = await api.announce(text.trim(), chosen); layer.remove(); toast(`Said on ${to.join(', ')}`); } catch (e) { toast(/** @type {Error} */ (e).message); }
        } }, 'Say it')));
    paint();
    layer.append(sheet);
    document.body.append(layer);
  }

  /** How the Dots sound: hear GrevMind's voices and choose one, for every Dot. */
  function speech() {
    /** @typedef {{ id: string, name: string, group: string, about: string, ready: boolean, getting?: string | null, size?: number }} Speaker */
    const list = h('div', { class: 'dots-voices' }, h('p', { class: 'muted' }, 'Loading…'));
    const words = textField({ value: 'Hello. You’ve got the dentist on Tuesday at half past three.', placeholder: 'What to say', maxLength: 200 });
    const sound = new Audio();
    let more = false;
    let top = ''; // the one in use when this opened: first, and it stays put while others are chosen
    let busy = '';
    let again = 0;
    const layer = h('div', { class: 'assistant-layer centre' });
    const close = () => { clearTimeout(again); sound.pause(); layer.remove(); };
    /** @param {'try' | 'use' | 'get'} what @param {Speaker} x @param {{ chosen: string, voices: Speaker[] }} got */
    const go = async (what, x, got) => {
      if (busy) return;
      busy = what + x.id;
      paint(got);
      try {
        const said = await api.dotSpeechDo(what, x.id, words.get().trim());
        if (what === 'try' && layer.isConnected) { sound.src = `data:audio/wav;base64,${said.wav}`; await sound.play(); }
        if (what === 'use') toast(`The Dots speak as ${x.name} now`);
      } catch (e) { fail(e); }
      busy = '';
      if (what === 'try') paint(got); else await show();
    };
    /** @param {{ chosen: string, voices: Speaker[] }} got */
    const paint = (got) => {
      /** @param {Speaker} x */
      const one = (x) => h('div', { class: 'dots-setting' },
        h('span', null, h('b', null, x.name), h('span', { class: 'muted small-text' }, ` ${x.getting === 'failed' ? 'Didn’t download, try again' : x.about}`)),
        h('div', { class: 'choices' }, ...(x.ready ? [
          h('button', { class: 'choice', disabled: !!busy, onClick: () => go('try', x, got) }, busy === `try${x.id}` ? 'One moment…' : '🔊 Hear it'),
          h('button', { class: x.id === got.chosen ? 'choice on' : 'choice', disabled: !!busy || x.id === got.chosen, onClick: () => go('use', x, got) }, x.id === got.chosen ? 'In use' : busy === `use${x.id}` ? 'Trying it…' : 'Use')]
          : [h('button', { class: 'choice', disabled: !!busy || x.getting === 'getting', onClick: () => go('get', x, got) }, x.getting === 'getting' ? 'Getting it…' : `Get it (${Math.round((x.size || 0) / 1e6)} MB)`)])));
      top = top || got.chosen;
      const ready = got.voices.filter((x) => x.ready || x.getting).sort((a, b) => Number(b.id === top) - Number(a.id === top));
      const rest = got.voices.filter((x) => !x.ready && !x.getting);
      list.replaceChildren(...ready.map(one), ...(rest.length ? [h('button', { class: 'ghost', onClick: () => { more = !more; paint(got); } }, more ? 'Fewer voices' : `More voices (${rest.length})`)] : []), ...(more ? rest.map(one) : []));
    };
    const show = async () => {
      try {
        const got = await api.dotSpeech();
        if (!layer.isConnected) return;
        if (!busy) paint(got);
        clearTimeout(again);
        if (got.voices.some((/** @type {Speaker} */ x) => x.getting === 'getting')) again = window.setTimeout(show, 3000);
      } catch (e) { list.replaceChildren(h('p', { class: 'muted' }, /** @type {Error} */ (e).message)); }
    };
    layer.append(h('div', { class: 'sheet dots-sheet' },
      h('h2', null, '🗣️ How the Dots sound'),
      h('p', { class: 'muted small-text' }, 'Every Dot uses the same voice. “Hear it” plays on this screen. Add your own voices in GrevMind’s Control Centre, on the Voice page.'),
      words.el, list,
      h('div', { class: 'row actions' }, h('span', { class: 'spacer' }), h('button', { class: 'primary', onClick: close }, 'Done'))));
    document.body.append(layer);
    show();
  }

  root.append(h('div', { class: 'screen' },
    h('div', { class: 'topbar' }, h('span', { class: 'title' }, 'GrevDots'), h('span', { class: 'spacer' }),
      h('button', { onClick: speech }, '🗣️ Voice'),
      h('button', { onClick: announce }, '📢 Announce'),
      h('button', { class: 'primary', onClick: addDot }, '＋ Add a Dot')),
    body));
  load();
  // Who's online changes by itself.
  const timer = setInterval(() => { if (!editing) load(); }, 15000);
  return () => { stopped = true; clearInterval(timer); };
}
