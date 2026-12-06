// @ts-check
// Touch sounds: a very soft tick when something is tapped, and a little up or down note for opening and minimising,
// unlocking and a wrong PIN. They're made here (no sound files) and follow the screen's own volume.

const KEY = 'touch-sounds';
/** @typedef {'off' | 'soft' | 'normal'} TouchSounds */
const LOUDNESS = { off: 0, soft: 0.05, normal: 0.12 };

/** @returns {TouchSounds} */
export function touchSounds() {
  const v = localStorage.getItem(KEY);
  return v === 'off' || v === 'normal' ? v : 'soft';
}
/** @param {TouchSounds} v */
export function setTouchSounds(v) { localStorage.setItem(KEY, v); }

/** @type {AudioContext | null} */
let audio = null;
let rest = 0;

/** @param {[number, number][]} notes frequency and start (seconds) of each @param {number} length seconds each @param {OscillatorType} [wave] */
function play(notes, length, wave = 'sine') {
  const loud = LOUDNESS[touchSounds()];
  if (!loud) return;
  try {
    audio = audio || new AudioContext();
    if (audio.state === 'suspended') audio.resume().catch(() => {});
    const now = audio.currentTime + 0.005;
    for (const [frequency, at] of notes) {
      const tone = audio.createOscillator();
      const gain = audio.createGain();
      tone.type = wave;
      tone.frequency.value = frequency;
      gain.gain.setValueAtTime(0, now + at);
      gain.gain.linearRampToValueAtTime(loud, now + at + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + at + length);
      tone.connect(gain).connect(audio.destination);
      tone.start(now + at);
      tone.stop(now + at + length + 0.02);
    }
    // Rests between taps, so the tablet's sound isn't kept open (a Dot playing it can tell when nothing's playing).
    clearTimeout(rest);
    const ctx = audio;
    rest = setTimeout(() => { ctx.suspend().catch(() => {}); }, 3000);
  } catch { /* no sound on this screen */ }
}

export const feel = {
  /** Something was tapped. */
  tap: () => play([[1800, 0]], 0.03),
  /** A section opened. */
  open: () => play([[660, 0], [990, 0.05]], 0.08),
  /** A section was minimised. */
  close: () => play([[990, 0], [660, 0.05]], 0.08),
  /** Unlocked, or a PIN was right. */
  yes: () => play([[784, 0], [1047, 0.07], [1319, 0.14]], 0.16),
  /** A PIN was wrong. */
  no: () => play([[220, 0], [196, 0.09]], 0.14, 'triangle'),
};

