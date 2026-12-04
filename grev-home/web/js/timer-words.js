// @ts-check
// Understands timer requests said to the assistant: "set a timer for 10 minutes", "pasta timer 8 mins", "half an hour
// timer for the oven", "an hour and a half", "how long is left on the timer?", "cancel the timer". Timers run on the
// screen, so these are handled here rather than by the agent.

const NUMBERS = /** @type {Record<string, number>} */ ({
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, couple: 2, few: 3,
});
/** Seconds in each unit. @param {string | undefined} word */
const unit = (word) => (/^(hours?|hrs?|h)$/.test(word || '') ? 3600 : /^(minutes?|mins?|m)$/.test(word || '') ? 60 : /^(seconds?|secs?|s)$/.test(word || '') ? 1 : 0);

/** Minutes in a spoken length of time, or null if there isn't one or part of it isn't clear. @param {string} text */
export function parseDuration(text) {
  const words = text.toLowerCase().replace(/½/g, ' 1/2').replace(/¼/g, ' 1/4').replace(/¾/g, ' 3/4')
    .replace(/(?:(\d+)\s+)?(\d+)\/([1-9]\d*)/g, (_, whole, a, b) => String(Number(whole || 0) + a / b))
    .match(/\d+(?:\.\d+)?|[a-z]+/g) || [];
  let i = 0;
  const skip = (/** @type {string[]} */ ...any) => { if (any.includes(words[i])) i++; };
  /** "25", "twenty five", "a hundred and twenty", "a couple of". */
  const number = () => {
    const start = i;
    let n = 0;
    let found = false;
    if (/^\d/.test(words[i] || '')) return Number(words[i++]);
    if ((words[i] === 'a' || words[i] === 'an') && (unit(words[i + 1]) || ['hundred', 'couple', 'few'].includes(words[i + 1]))) { i++; n = 1; found = true; }
    if (words[i] in NUMBERS) { n = NUMBERS[words[i++]]; found = true; }
    if (n >= 20 && NUMBERS[words[i]] < 10) n += NUMBERS[words[i++]];
    if (words[i] === 'hundred') {
      i++;
      n = (n || 1) * 100;
      found = true;
      const before = i;
      skip('and');
      if (words[i] in NUMBERS) { n += NUMBERS[words[i++]]; if (n % 100 >= 20 && NUMBERS[words[i]] < 10) n += NUMBERS[words[i++]]; } else i = before;
    }
    if (found) { if (words[i] === 'of') i++; return n; }
    i = start;
    return null;
  };
  /** "half", "a quarter", "three quarters", with "and" before it when it follows a number. @param {boolean} and */
  const fraction = (and) => {
    const start = i;
    if (and && words[i++] !== 'and') { i = start; return 0; }
    skip('a');
    if (words[i] === 'half') { i++; return 0.5; }
    if (words[i] === 'quarter') { i++; return 0.25; }
    if ((words[i] === 'three' || words[i] === '3') && words[i + 1] === 'quarters') { i += 2; return 0.75; }
    i = start;
    return 0;
  };
  let seconds = 0;
  while (i < words.length) {
    const start = i;
    let n = fraction(false); // "half an hour", "three quarters of an hour"
    if (n) { skip('of'); skip('a', 'an'); } else {
      const whole = number();
      if (whole === null) { i = start + 1; continue; }
      n = whole + fraction(true);
    }
    const size = unit(words[i]);
    if (!size) {
      if (/^\d/.test(words[start]) && /^\d/.test(words[i] || '')) return null; // "1:30 minutes"
      i = Math.max(i, start + 1);
      continue;
    }
    i++;
    seconds += n * size;
    // "An hour and a half", but not "an hour and half an hour": that's a length of its own, read next.
    const mark = i;
    const part = fraction(true);
    const end = i;
    skip('of');
    skip('a', 'an');
    if (part && !unit(words[i])) { seconds += part * size; i = end; } else i = mark;
    // "An hour twenty", "10 minutes and 30".
    const after = i;
    skip('and');
    const more = words[i] === 'a' || words[i] === 'an' ? null : number();
    if (more !== null && size > 1 && (!words[i] || /^(timers?|please|for|to|on)$/.test(words[i]))) seconds += more * size / 60;
    else i = after;
  }
  return seconds >= 1 ? Math.round(seconds) / 60 : null;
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
 * @returns {{ action: 'start', minutes: number, label: string | null } | { action: 'cancel', name: string } | { action: 'left' } | { action: 'ask' } | null}
 */
export function parseTimerCommand(text) {
  const s = text.toLowerCase().replace(/^(hey |ok |okay )?grev[,!]?\s*/, '').replace(/[?.!]+$/, '').replace(/’/g, "'").trim();
  if (!/\btimers?\b/.test(s)) {
    // "Remind me in 10 minutes" / "wake me in 20 minutes" work as timers too.
    const remind = s.match(/^(?:remind|tell|wake|give) me in (.+?)(?:\s+(?:to|about)\s+(.+))?$/);
    const minutes = remind ? parseDuration(remind[1]) : null;
    return minutes ? { action: 'start', minutes, label: remind && remind[2] ? capital(remind[2]) : null } : null;
  }
  const cancel = s.match(/\b(?:cancel|stop|clear|delete|turn off|end)\b(.*?)\btimers?\b(?:\s+for\b(.*))?/);
  if (cancel) return { action: 'cancel', name: `${cancel[1]} ${cancel[2] || ''}`.replace(/\b(all|both|every|of|the|my|our|this|that|a|an|please|now|running|kitchen)\b/g, ' ').replace(/\s+/g, ' ').trim() };
  if (/\b(cancel|stop|clear|delete|turn off|end)\b/.test(s)) return { action: 'cancel', name: '' };
  if (/\bhow (long|much time)\b|\btime left\b|\bleft on\b/.test(s)) return { action: 'left' };
  const minutes = parseDuration(s);
  if (!minutes) return /\b(set|start)\b.*\btimer\b|^timer$/.test(s) ? { action: 'ask' } : null;
  // The label: "pasta timer", "timer for the pasta", "a timer for the oven for 20 minutes".
  let label = null;
  const before = s.match(/^(?:set|start|put on|make)?\s*(?:a|an|the|me a)?\s*(?:.*?\b(?:minutes?|mins?|hours?|seconds?|secs?)\s+)?([a-z][a-z ]*?)\s+timer\b/);
  const after = s.match(/\btimer\s+for\s+(?:the\s+|my\s+)?([a-z][a-z ]*?)(?:\s+(?:for|in)\s+.*)?$/);
  for (const m of [after, before]) {
    const words = m ? m[1].trim().replace(/^(a|an|the|my|me a|set a|start a)\s+/, '') : '';
    if (words && !/\b(hours?|minutes?|mins?|seconds?|secs?|half|quarter)\b/.test(words) && !/^(set|start|a|an|the|me)$/.test(words) && !words.split(' ').every((w) => w in NUMBERS || w === 'and') && !/\d/.test(words)) { label = capital(words); break; }
  }
  return { action: 'start', minutes, label };
}

/** Whether a timer is the one someone named: "pasta", or "10 minute". @param {string} label @param {string} name */
export function isTimer(label, name) {
  const length = parseDuration(name);
  if (length) return parseDuration(label) === length;
  const words = label.toLowerCase().split(' ');
  return name.split(' ').every((w) => words.includes(w));
}

/** @param {string} s */
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);
