// @ts-check
// Recorded messages: say something for one person or everyone, and it waits on the lock screen until it's been played.
// The microphone is only on while it's recording.
import { api } from '../api.js';
import { h, toast, avatar, dateText, formatTime } from '../ui.js';
import { state } from '../main.js';
import { playButton, voiceOf, hush, length } from '../note-media.js';

const MOST = 120; // seconds

/** @param {HTMLElement} root */
export function renderVoice(root) {
  const members = state.status ? state.status.members : [];
  const panel = h('div', { class: 'card voice-panel' });
  const list = h('div', { class: 'record-list' });
  /** @type {MediaRecorder | null} */
  let recorder = null;
  let ticking = 0;
  let gone = false;
  const named = (/** @type {string | null} */ id) => members.find((m) => m.grevId === id);

  function ready() {
    panel.replaceChildren(h('button', { class: 'voice-record', 'aria-label': 'Record', onClick: record }, '🎙️'), h('div', null, h('h2', null, 'Leave a message'), h('p', { class: 'muted' }, 'Tap to record, up to two minutes.')));
  }

  async function record() {
    /** @type {MediaStream} */
    let sound;
    try { sound = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); } catch {
      panel.replaceChildren(h('span', { class: 'voice-record off' }, '🎙️'), h('div', null, h('h2', null, 'No microphone'), h('p', { class: 'muted' }, 'Grev Home can’t hear a microphone on this tablet. A USB one works too.'), h('button', { onClick: ready }, 'Try again')));
      return;
    }
    if (gone) { sound.getTracks().forEach((t) => t.stop()); return; }
    /** @type {Blob[]} */
    const parts = [];
    const type = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t));
    const tape = new MediaRecorder(sound, { mimeType: type, audioBitsPerSecond: 32000 });
    recorder = tape;
    const began = Date.now();
    const time = h('h2', null, '0:00');
    tape.addEventListener('dataavailable', (e) => parts.push(e.data));
    tape.addEventListener('stop', () => {
      clearInterval(ticking);
      sound.getTracks().forEach((t) => t.stop());
      recorder = null;
      const seconds = Math.round((Date.now() - began) / 1000);
      if (gone) return;
      if (seconds < 1) { toast('That was too short.'); ready(); return; }
      check(new Blob(parts, { type: tape.mimeType }), seconds);
    });
    tape.start();
    ticking = window.setInterval(() => {
      const s = (Date.now() - began) / 1000;
      time.textContent = length(s);
      if (s >= MOST) tape.stop();
    }, 500);
    panel.replaceChildren(h('button', { class: 'voice-record on', 'aria-label': 'Stop', onClick: () => tape.stop() }, '■'), h('div', null, time, h('p', { class: 'muted' }, 'Recording. Tap to stop.')));
  }

  /** @param {Blob} sound @param {number} seconds */
  function check(sound, seconds) {
    let to = '';
    const src = URL.createObjectURL(sound);
    const who = h('div', { class: 'choices' });
    const choose = () => who.replaceChildren(h('button', { class: to ? 'choice' : 'choice on', onClick: () => { to = ''; choose(); } }, 'Everyone'),
      ...members.filter((m) => !state.member || m.grevId !== state.member.grevId).map((m) => h('button', { class: to === m.grevId ? 'choice on' : 'choice', onClick: () => { to = m.grevId; choose(); } }, avatar(m), m.name)));
    choose();
    const leave = async () => {
      try {
        const { id } = await api.sendNoteMedia(sound);
        await api.addRecord('note', { title: 'A voice message', memberId: state.member ? state.member.grevId : null, pinned: !to, extra: { voice: id, seconds: String(seconds), colour: '#C9A7FF', ...(to ? { to } : {}) } });
        URL.revokeObjectURL(src);
        toast(to ? `${named(to)?.name} hears it when they unlock` : 'It’s on the lock screen until it’s played');
        hush(); ready(); load();
      } catch (e) { toast(/** @type {Error} */ (e).message); }
    };
    panel.replaceChildren(h('div', { class: 'voice-check' }, h('label', null, 'Who’s it for?'), who,
      h('div', { class: 'row' }, playButton(src, seconds), h('span', { class: 'spacer' }), h('button', { onClick: () => { hush(); ready(); } }, 'Start again'), h('button', { class: 'primary', onClick: leave }, 'Leave it'))));
  }

  async function load() {
    try {
      const all = (await api.records('note')).records.map((/** @type {any} */ x) => x.record).filter((/** @type {any} */ n) => n.extra.voice)
        .sort((/** @type {any} */ a, /** @type {any} */ b) => Number(a.done) - Number(b.done) || b.created.localeCompare(a.created));
      if (gone) return;
      list.replaceChildren(...(all.length ? all.map((/** @type {any} */ n) => {
        const [from, to] = [named(n.memberId), named(n.extra.to)];
        const at = new Date(n.created);
        // Someone else's message isn't played here: it's waiting for them.
        const theirs = !!to && !(state.member && [to.grevId, n.memberId].includes(state.member.grevId));
        const heard = async () => { if (!n.done && (!to || (state.member && state.member.grevId === to.grevId))) { await api.completeRecord(n.id).catch(() => {}); load(); } };
        return h('div', { class: n.done ? 'record-row done' : 'record-row' }, from ? avatar(from) : h('span', { class: 'icon' }, '🎙️'),
          h('div', { class: 'record-main' }, h('div', { class: 'medium' }, `${from ? from.name : 'Someone'} to ${to ? to.name : 'everyone'}`),
            h('div', { class: 'small' }, `${dateText(at, { weekday: 'short', day: 'numeric', month: 'short' })} ${formatTime(at, state.status ? state.status.timeFormat : '24h')} · ${n.done ? 'Played' : 'Not played yet'}`)),
          theirs ? h('span', { class: 'muted' }, `🔒 For ${to?.name}`) : voiceOf(n, heard),
          h('button', { onClick: async () => { try { await api.removeRecord(n.id); } catch (e) { toast(/** @type {Error} */ (e).message); } load(); } }, 'Delete'));
      }) : [h('p', { class: 'muted empty' }, 'No messages waiting.')]));
    } catch (e) { toast(/** @type {Error} */ (e).message); }
  }

  root.append(h('div', { class: 'screen' }, h('div', { class: 'topbar' }, h('span', { class: 'title' }, '🎙️ Voice messages')), h('div', { class: 'organiser-body voice-body' }, panel, list)));
  ready();
  load();
  return () => { gone = true; clearInterval(ticking); if (recorder) recorder.stop(); hush(); };
}
