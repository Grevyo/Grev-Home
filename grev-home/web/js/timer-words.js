// @ts-check
// Understands timer requests said to the assistant: "set a timer for 10 minutes", "pasta timer 8 mins", "half an hour
// timer for the oven", "an hour and a half", "how long is left on the timer?", "cancel the timer". Timers run on the
// screen, so these are handled here rather than by the agent.

const NUMBERS = /** @type {Record<string, number>} */ ({
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, 'forty-five': 45, fifty: 50, sixty: 60, ninety: 90, couple: 2, few: 3,
});

/** "25", "twenty five", "twenty-five", "2.5", "a". @param {string} words */
function number(words) {
  const w = words.trim().replace(/^a\s+(couple|few)(\s+of)?$/, '$1');
  if (/^\d+(\.\d+)?$/.test(w)) return Number(w);
  const parts = w.split(/[\s-]+/).filter((p) => p && p !== 'and' && p !== 'of');
  if (!parts.length || parts.some((p) => !(p in NUMBERS))) return null;
  return parts.reduce((sum, p) => sum + NUMBERS[p], 0);
}

const UNIT = String.raw`(hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)`;
const NUM = String.raw`(\d+(?:\.\d+)?|(?:a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|ninety|couple|few)(?:[\s-]+(?:one|two|three|four|five|six|seven|eight|nine|of))*)`;

/** Minutes in a spoken length of time, or null. @param {string} text */
export function parseDuration(text) {
  let s = ` ${text.toLowerCase()} `;
  let minutes = 0;
  let found = false;
  if (/\bhalf an hour\b/.test(s)) { minutes += 30; found = true; s = s.replace(/\bhalf an hour\b/, ' '); }
  if (/\bquarter of an hour\b/.test(s)) { minutes += 15; found = true; s = s.replace(/\bquarter of an hour\b/, ' '); }
  const re = new RegExp(String.raw`\b${NUM}\s*${UNIT}\b(\s+and\s+a\s+half)?`, 'g');
  for (const m of s.matchAll(re)) {
    const n = number(m[1]);
    if (n === null) continue;
    const unit = m[2][0];
    const value = n + (m[3] ? 0.5 : 0);
    minutes += unit === 'h' ? value * 60 : unit === 's' ? value / 60 : value;
    found = true;
  }
  return found && minutes > 0 ? Math.round(minutes * 60) / 60 : null;
}

/** "10 minutes", "1 hour 30 minutes", "45 seconds". @param {number} minutes */
export function durationWords(minutes) {
  const total = Math.round(minutes * 60);
  const h = Math.floor(total / 3600); const m = Math.floor((total % 3600) / 60); const s = total % 60;
  const part = (/** @type {number} */ n, /** @type {string} */ word) => (n ? `${n} ${word}${n === 1 ? '' : 's'}` : '');
  return [part(h, 'hour'), part(m, 'minute'), part(s, 'second')].filter(Boolean).join(' ');
}

/**
 * What a timer request asks for, or null if it isn't one.
 * @param {string} text
 * @returns {{ action: 'start', minutes: number, label: string | null } | { action: 'cancel' } | { action: 'left' } | { action: 'ask' } | null}
 */
export function parseTimerCommand(text) {
  const s = text.toLowerCase().replace(/^(hey |ok |okay )?grev[,!]?\s*/, '').replace(/[?.!]+$/, '').replace(/’/g, "'").trim();
  if (!/\btimers?\b/.test(s)) {
    // "Remind me in 10 minutes" / "wake me in 20 minutes" work as timers too.
    const remind = s.match(/^(?:remind|tell|wake|give) me in (.+?)(?:\s+(?:to|about)\s+(.+))?$/);
    const minutes = remind ? parseDuration(remind[1]) : null;
    return minutes ? { action: 'start', minutes, label: remind && remind[2] ? capital(remind[2]) : null } : null;
  }
  if (/\b(cancel|stop|clear|delete|turn off|end)\b/.test(s)) return { action: 'cancel' };
  if (/\bhow (long|much time)\b|\btime left\b|\bleft on\b/.test(s)) return { action: 'left' };
  const minutes = parseDuration(s);
  if (!minutes) return /\b(set|start)\b.*\btimer\b|^timer$/.test(s) ? { action: 'ask' } : null;
  // The label: "pasta timer", "timer for the pasta", "a timer for the oven for 20 minutes".
  let label = null;
  const before = s.match(/^(?:set|start|put on|make)?\s*(?:a|an|the|me a)?\s*(?:.*?\b(?:minutes?|mins?|hours?|seconds?|secs?)\s+)?([a-z][a-z ]*?)\s+timer\b/);
  const after = s.match(/\btimer\s+for\s+(?:the\s+|my\s+)?([a-z][a-z ]*?)(?:\s+(?:for|in)\s+.*)?$/);
  for (const m of [after, before]) {
    const words = m ? m[1].trim().replace(/^(a|an|the|my|me a|set a|start a)\s+/, '') : '';
    if (words && !/\b(hours?|minutes?|mins?|seconds?|secs?|half|quarter)\b/.test(words) && !/^(set|start|a|an|the|me)$/.test(words) && !/\d/.test(words)) { label = capital(words); break; }
  }
  return { action: 'start', minutes, label };
}

/** @param {string} s */
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);
