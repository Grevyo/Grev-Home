// @ts-check
// One short animation at a time for a whole page. Don't animate a live value
// (a timer, balance, count, etc.) as if something had changed.

/** @type {Record<string, string[]>} */
const moves = {
  launch: ['translateY(2px) scale(.95)', 'translateY(-5px) scale(1.05)', 'translateY(1px)'],
  open: ['perspective(160px) rotateY(-25deg)', 'perspective(160px) rotateY(15deg)'],
  float: ['translateY(-4px)', 'translate(3px,-6px)', 'translate(5px,-2px)'],
  tilt: ['rotate(-6deg)', 'rotate(6deg)'],
  shutter: ['scale(.97)', 'scale(1.04)', 'scale(.97)'],
  sweep: ['translateX(-9px) rotate(-18deg)', 'translateX(8px) rotate(14deg)', 'translateX(-6px) rotate(-12deg)'],
  pan: ['translateY(2px) rotate(-6deg)', 'translateY(-6px) rotate(9deg)', 'translateY(1px) rotate(-4deg)'],
  turn: ['perspective(200px) rotateX(-34deg)', 'perspective(200px) rotateX(14deg)'],
  flip: ['rotate(10deg)', 'rotate(170deg)', 'rotate(190deg)', 'rotate(360deg)'],
  ring: ['rotate(13deg)', 'rotate(-12deg)', 'rotate(10deg)', 'rotate(-8deg)', 'rotate(5deg)', 'rotate(-3deg)'],
  search: ['translate(-5px, -5px)', 'translate(6px, -4px)', 'translate(5px, 3px)', 'translate(-4px, 3px)'],
  roll: ['translateX(-4px) rotate(-4deg)', 'translateX(9px)', 'translateX(8px) rotate(4deg)'],
  grow: ['scale(.95)', 'scale(1.08) rotate(-6deg)', 'scale(1.04) rotate(5deg)'],
  bounce: ['scale(1.04,.93)', 'translateY(-7px)', 'scale(1.04,.96)', 'translateY(-3px)'],
  wave: ['rotate(-12deg)', 'rotate(15deg)', 'rotate(-10deg)', 'rotate(12deg)'],
  rise: ['translateY(-5px) rotate(12deg)', 'translateY(-6px) rotate(-4deg)'],
  spin: ['rotate(180deg)', 'rotate(360deg)'],
  beat: ['scale(1.08)', 'scale(.98)', 'scale(1.06)', 'scale(.98)'],
  write: ['translate(-6px, -3px)', 'translate(-2px, 2px)', 'translate(3px, -4px)', 'translate(7px, 1px)'],
};

/** @type {Record<string, string>} */
const icons = {
  'week-ahead': 'turn', 'weather-page': 'float', 'lock-screen': 'tilt',
  contacts: 'open', medicines: 'tilt', bins: 'roll', emergency: 'tilt',
  info: 'turn', bills: 'float', hub: 'open', frame: 'shutter',
  lists: 'roll', store: 'roll', parcels: 'bounce', search: 'search', whiteboard: 'write',
  school: 'turn', recipes: 'turn', calendar: 'turn', files: 'turn', bags: 'bounce',
  rewards: 'bounce', wishes: 'beat', feelings: 'beat', guests: 'wave', plants: 'grow',
  today: 'rise', tomorrow: 'rise', routines: 'rise', reminders: 'ring', alarms: 'ring',
  radio: 'beat', voice: 'beat', dots: 'beat', money: 'bounce', votes: 'turn', photos: 'shutter',
  videos: 'pan', tv: 'pan', timers: 'ring', stock: 'roll', browser: 'launch', smarthome: 'beat',
};

/** @type {Record<string, [string, string]>} */
const drawings = {
  clock: ['tilt', `<circle cx="20" cy="20" r="16" fill="#e8f5ff" stroke="#5aa9db" stroke-width="3"/>
    <path stroke="#32527b" stroke-width="3" d="M20 8V20L29 25"/><circle cx="20" cy="20" r="2.5" fill="#ff8364"/>`],
  weather: ['float', `<path stroke="#caecff" stroke-width="3" d="M4 13h15a5 5 0 1 0-5-5M8 20h24a4 4 0 1 0-4-4M5 27h18a4 4 0 1 1-4 4"/>`],
  agenda: ['turn', `<rect x="6" y="6" width="28" height="29" rx="5" fill="#fff2db"/>
    <path d="M6 15V9Q6 5 11 5H29Q34 5 34 9V15" fill="#f57978"/>
    <path d="M13 3v6M27 3v6" stroke="#9ccffa" stroke-width="4"/>
    <path d="M14 24l4 4 9-9" stroke="#257a78" stroke-width="3.5"/>`],
  chores: ['sweep', `<path d="M19 23L32 4" stroke="#dc9368" stroke-width="4"/>
    <path d="M5 29q9-1 11-12l9 6q-3 11-10 13z" fill="#ffce66"/>
    <path d="M16 18l10 6" stroke="#ef717a" stroke-width="4"/>
    <path d="M7 6v8M3 10h8M32 29v6M29 32h6" stroke="#ffed93" stroke-width="2"/>`],
  dinner: ['pan', `<path d="M4 20h32q-1 14-16 14T4 20" fill="#fa896c"/>
    <path d="M12 16c-6-5 4-8 0-11m8 11c-5-6 5-8 0-13m8 13c-5-6 5-8 0-11" stroke="#90dbff" stroke-width="2.6"/>
    <path d="M4 20h32M14 34h12" stroke="#ffde99" stroke-width="3"/>`],
  notes: ['write', `<rect x="4" y="7" width="26" height="29" rx="3" fill="#ffe48a"/>
    <path d="M9 16h10M9 22h6M9 28h12" stroke="#b16c4c" stroke-width="2"/>
    <path d="M17 26l2-7L33 4l5 5-15 15z" fill="#48accc"/><path d="M32 5l5 5" stroke="#ff878c" stroke-width="4"/>`],
  week: ['flip', `<path d="M10 5Q10 16 20 20Q30 16 30 5M10 35Q10 24 20 20Q30 24 30 35" fill="#c0efff"/>
    <path d="M13 12h14l-7 8zM12 34l8-8 8 8z" fill="#f5af46"/>
    <path d="M8 5h24M8 35h24" stroke="#e89767" stroke-width="4"/>`],
};

/** @param {string} art */
function picture(art) {
  const pic = document.createElement('span');
  pic.className = 'tile-moment';
  pic.setAttribute('aria-hidden', 'true');
  pic.innerHTML = `<svg viewBox="0 0 40 40" fill="none" stroke-linecap="round">${art}</svg>`;
  return pic;
}

/** Put a little picture only in unused space beside a heading. Measure both
 * in screen pixels so this works at every tablet zoom and text size.
 * @param {HTMLElement} tile @param {string} id */
function illustration(tile, id) {
  const heading = tile.querySelector(':scope > .label, :scope > b');
  if (!heading || !heading.clientHeight) return;
  const text = document.createRange();
  text.selectNodeContents(heading);
  const box = tile.getBoundingClientRect();
  const zoom = box.width / tile.offsetWidth;
  const line = heading.getBoundingClientRect();
  if (box.right - text.getBoundingClientRect().right < 76 * zoom || line.height > 34 * zoom) return;
  const pic = picture(drawings[id][1]);
  pic.style.top = `${Math.max(1, (line.top - box.top + line.height / 2) / zoom - 17)}px`;
  tile.append(pic);
  return pic;
}

// On roomy tiles a second drawing accompanies the icon. Stay in the same
// row, away from the tile name, and leave custom side-by-side layouts alone.
/** @type {Record<string, string>} */
const accents = {
  // One small detail beside the main symbol, with a different trajectory for
  // things that fall, float, pass by or draw themselves in.
  'week-ahead': '<path stroke="#8fdcff" stroke-width="4" d="M4 10h30M4 20h22M4 30h14"/><circle fill="#ffba66" cx="33" cy="29" r="5"/>',
  'weather-page': '<path fill="#bae5ff" d="M7 25a6 6 0 0 1 2-12 10 10 0 0 1 20 0 6 6 0 1 1 2 12Z"/><path stroke="#5fc9ff" stroke-width="3" d="M13 29l-3 6M25 29l-3 6"/>',
  calendar: '<path stroke="#6fe0be" stroke-width="4" d="M5 21l10 10L35 9"/>',
  today: '<circle cx="20" cy="20" r="8" fill="#ffd35e"/><path stroke="#fff3a4" stroke-width="3" d="M20 3v4M20 33v4M3 20h4M33 20h4M8 8l3 3M29 29l3 3M32 8l-3 3M8 32l3-3"/>',
  tomorrow: '<path fill="#ffe89c" d="M18 3A17 17 0 1 0 36 25A16 16 0 0 1 18 3"/>',
  school: '<path fill="#ffbf50" d="M4 36l3-11L28 4l8 8-21 21Z"/><path stroke="#fe8493" stroke-width="6" d="M28 5l7 7"/>',
  bags: '<path fill="#82dadd" d="M6 6h27v28H6Z"/><path stroke="#e8ffff" stroke-width="3" d="M13 7v26M18 14h10M18 20h7"/>',
  contacts: '<rect x="2" y="7" width="36" height="26" rx="5" fill="#91cfff"/><circle cx="12" cy="16" r="4" fill="#273f76"/><path stroke="#273f76" stroke-width="3" d="M7 26q5-8 10 0M22 16h10M22 23h7"/>',
  medicines: '<path fill="#85dbe5" d="M15 4h10v11h11v10H25v11H15V25H4V15h11Z"/>',
  bins: '<path stroke="#8ada8c" stroke-width="3.5" d="M12 16l8-13 7 12h-7M28 20l8 13H21l4-6M16 33H4l6-11 3 6"/>',
  emergency: '<path fill="#83ddce" d="M20 2L35 8V19Q34 31 20 38Q6 31 5 19V8Z"/><path stroke="#223c5c" stroke-width="4" d="M20 11v16M12 19h16"/>',
  parcels: '<path fill="#ffbc82" d="M2 10h22v19H2ZM24 16h8l6 7v6H24Z"/><path stroke="#9daefd" stroke-width="8" d="M10 30h1M30 30h1"/>',
  info: '<circle cx="20" cy="20" r="16" stroke="#86e3f9" stroke-width="3"/><path stroke="#86e3f9" stroke-width="4" d="M20 12v.5M20 19v10"/>',
  bills: '<path fill="#b2e5bb" d="M7 3h26v34l-7-4-6 4-6-4-7 4Z"/><path stroke="#308271" stroke-width="3" d="M13 12h14M13 19h10M13 26h7"/>',
  hub: '<path stroke="#90ddeb" stroke-width="3" d="M4 19L20 5l16 14M9 16v18h22V16M17 34V23h6v11"/>',
  'lock-screen': '<circle cx="26" cy="12" r="8" stroke="#ffcd67" stroke-width="5"/><path stroke="#ffcd67" stroke-width="5" d="M21 18L5 34M9 30l4 4M14 25l3 3"/>',
  browser: '<path stroke="#75d7fd" stroke-width="2.5" d="M3 20h34M20 4C6 10 6 30 20 36C34 30 34 10 20 4Z"/><circle cx="20" cy="20" r="16" stroke="#75d7fd" stroke-width="2.5"/>',
  lists: '<path fill="#fb887a" d="M20 12C-5 1 5 42 20 34C35 42 45 1 20 12"/><path fill="#9ae696" d="M20 10Q21 0 33 3Q30 12 20 10"/>',
  stock: '<rect x="9" y="9" width="22" height="27" rx="5" fill="#f89767"/><path stroke="#ffdb97" stroke-width="5" d="M10 7h20M11 22h18"/>',
  recipes: '<path fill="#fff0c7" d="M13 21C-6 20 3 3 12 9C16-1 26 1 29 9C40 4 43 22 28 21V34H13Z"/><path stroke="#e5a57a" stroke-width="3" d="M14 28h13"/>',
  timers: '<circle cx="20" cy="22" r="14" stroke="#7cdaeb" stroke-width="3"/><path stroke="#ffa85b" stroke-width="3" d="M16 3h8M20 11v11l8 3"/>',
  votes: '<path stroke="#85ccc9" stroke-width="3" d="M4 25h32v10H4z"/><path fill="#f9d986" d="M10 4h20v18H10Z"/>',
  photos: '<path fill="#ffd580" d="M11 12h18v18H11Z"/><path stroke="#ace6ff" stroke-width="3" d="M3 12V4h9M28 4h9v8M3 28v8h9M28 36h9v-8"/>',
  whiteboard: '<path stroke="#fb9ecb" stroke-width="4" d="M4 21Q19 1 14 20T26 21T36 23"/>',

  plants: '<path fill="#62d6ff" d="M11 3Q-5 25 11 25T11 3M27 14Q14 34 27 34T27 14"/>',
  radio: '<path fill="#89e8ef" d="M11 27V7L34 2V26a7 5 0 1 1-4-5V10L15 14V32a7 5 0 1 1-4-5"/>',
  money: '<circle cx="20" cy="20" r="15" fill="#ffd977" stroke="#f19a32" stroke-width="3"/><path stroke="#b36c23" stroke-width="3" d="M25 14Q17 8 17 16V24L14 27H26M14 20H22"/>',
  rewards: '<path fill="#ffda77" d="M19 1L23 14L37 18L23 22L19 36L15 22L2 18L15 14Z"/>',
  wishes: '<path fill="#ff819f" d="M20 35C-17 12 9-4 20 10C31-4 57 12 20 35"/>',
  voice: '<path stroke="#84e7dd" stroke-width="4" d="M4 17v6M12 11v18M20 4v32M28 10v20M36 16v8"/>',
};

/** @param {HTMLElement} tile @param {Element} icon @param {string} id */
function accent(tile, icon, id) {
  const art = accents[id] || ({
    alarms: accents.voice, reminders: accents.voice, dots: accents.voice, store: accents.rewards,
    smarthome: accents.today, feelings: accents.wishes, guests: accents.wishes,
    routines: accents.today, files: accents.bills, search: accents.info,
    videos: accents.photos, tv: accents.photos,
  })[id];
  if (!art || tile.matches('.short, .tiny, [data-beside="side"]')) return;
  const box = tile.getBoundingClientRect();
  const zoom = box.width / tile.offsetWidth;
  const text = document.createRange();
  text.selectNodeContents(icon);
  const edge = text.getBoundingClientRect();
  if (box.right - edge.right < 74 * zoom || edge.height < 32 * zoom) return;
  const pic = picture(art);
  pic.style.left = `${(edge.right - box.left) / zoom + 12}px`;
  pic.style.top = `${(edge.top - box.top + edge.height / 2) / zoom - 17}px`;
  tile.append(pic);
  const down = ['money', 'plants', 'votes', 'lists', 'bills', 'weather-page'].includes(id);
  const across = ['parcels', 'contacts', 'files', 'week-ahead', 'whiteboard'].includes(id);
  pic.animate([
    { opacity: 0, transform: across ? 'translateX(-10px)' : `translateY(${down ? -14 : 14}px) scale(.5)` },
    { opacity: 1, transform: 'scale(1)' },
    { opacity: 0, transform: across ? 'translateX(14px)' : `translateY(${down ? 14 : -14}px) scale(.7)` },
  ], { duration: 1600, fill: 'forwards' });
  return pic;
}

const reduced = matchMedia('(prefers-reduced-motion: reduce)');
export const motionAllowed = () => !reduced.matches && !document.documentElement.matches('.reduce-motion, .still');

// If the picture has been replaced by a countdown, a photo, or a compact
// layout with no spare space, follow the edge without moving the text.
/** @param {HTMLElement} tile */
function border(tile) {
  const edge = document.createElement('span');
  edge.className = 'tile-moment tile-glint';
  edge.setAttribute('aria-hidden', 'true');
  tile.append(edge);
  const animation = edge.animate([
    { transform: 'translateX(-100%)', opacity: 0 },
    { transform: 'translateX(100%)', opacity: .9 },
    { transform: 'translateX(300%)', opacity: 0 },
  ], { duration: 1900, easing: 'ease-in-out' });
  animation.onfinish = animation.oncancel = () => edge.remove();
  return () => { animation.cancel(); edge.remove(); };
}

/** Play the same animation in a preview or on a page. @param {HTMLElement} el */
export function playTile(el) {
  if (!motionAllowed() || el.closest('[data-animation="off"], .night')) return;
  const id = el.dataset.tile || (el.matches('.lock-day') ? 'agenda' : el.dataset.motion || '');
  const drawn = Object.hasOwn(drawings, id);
  const move = drawn ? drawings[id][0] : id.startsWith('app:') ? 'launch' : icons[id] || el.dataset.motion;
  if (!move || !Object.hasOwn(moves, move)) return;
  if (el.matches('.pictured, .photo-tile.showing')) return border(el);
  const target = drawn ? illustration(el, id) : el.matches('.weather-symbol') ? el :
    el.querySelector(':scope > .icon:not(.replaced), :scope > .app-icon:not(.replaced), .no-photos > .icon, :scope > span:first-child:not(.replaced)');
  if (!target || !target.clientWidth || target.querySelector('.live-time, .live-bars')) {
    if (drawn) target?.remove();
    return border(el);
  }
  // Flex layouts can stretch an icon across the entire row. Pivot at its glyph.
  let transformOrigin = 'center';
  if (target.matches('.icon')) {
    const rect = target.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(target);
    const glyph = range.getBoundingClientRect();
    transformOrigin = `${100 * (glyph.left + glyph.width / 2 - rect.left) / rect.width}% 50%`;
  }
  const extra = drawn ? null : accent(el, target, id);
  const transforms = ['none', ...moves[move], 'none'];
  const motion = target.animate(transforms.map((transform, index) => ({
    transform, transformOrigin, opacity: drawn && (index === 0 || index === transforms.length - 1) ? 0 : 1, easing: 'ease-in-out',
  })), { duration: drawn ? 2400 : 1600 });
  const clean = () => {
    extra?.remove();
    if (drawn) target.remove();
  };
  motion.onfinish = motion.oncancel = clean;
  return () => { motion.cancel(); clean(); };
}

/** Rotate fairly through visible tiles, giving "Often" tiles extra turns.
 * Use one timer for the page, even when there are dozens of installed apps.
 * @param {HTMLElement} page */
export function tileMoments(page) {
  const played = new WeakMap();
  let timer = 0;
  let stopMove = () => {};
  function play() {
    const frequent = page.dataset.animation === 'often' || !!page.querySelector('[data-animation="often"]');
    timer = window.setTimeout(play, frequent ? 3400 : 6500 + Math.random() * 3200);
    if (!page.isConnected || document.hidden || !motionAllowed() || page.matches('.editing, .night, [data-animation="off"]') ||
        document.querySelector('#welcome, .look-layer, #sleep.on, #overlay:not(:empty)')) return;

    const bounds = page.getBoundingClientRect();
    const now = performance.now();
    const candidates = [];
    for (const el of page.querySelectorAll('.tile[data-tile], .lock-day, .lock-device.on[data-motion], .weather-symbol')) {
      if (!(el instanceof HTMLElement) || el.matches('[data-animation="off"], :active')) continue;
      const box = el.getBoundingClientRect();
      if (!box.width || box.top < Math.max(bounds.top, 0) - 1 || box.top >= Math.min(innerHeight, bounds.bottom) - 30) continue;
      const often = el.dataset.animation === 'often' || page.dataset.animation === 'often';
      const previous = played.get(el);
      const age = previous === undefined ? now + Math.random() * 1000 : now - previous;
      if (previous !== undefined && age < (often ? 3200 : 11000)) continue;
      candidates.push({ el, priority: age * (often ? 2 : 1) });
    }
    for (const { el } of candidates.sort((a, b) => b.priority - a.priority)) {
      const cancel = playTile(el);
      if (cancel) {
        stopMove = cancel;
        played.set(el, now);
        break;
      }
    }
  }
  timer = window.setTimeout(play, 2200);
  return () => { clearTimeout(timer); stopMove(); };
}
