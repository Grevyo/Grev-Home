// @ts-check
// One short animation at a time for a whole page. Don't animate a live value
// (a timer, balance, count, etc.) as if something had changed.

/** @type {Record<string, string[]>} */
const moves = {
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
  lists: 'roll', store: 'roll', parcels: 'bounce', search: 'search', whiteboard: 'write',
  school: 'turn', recipes: 'turn', calendar: 'turn', files: 'turn', bags: 'bounce',
  rewards: 'bounce', wishes: 'beat', feelings: 'beat', guests: 'wave', plants: 'grow',
  today: 'rise', tomorrow: 'rise', routines: 'rise', reminders: 'ring', alarms: 'ring',
  radio: 'beat', voice: 'beat', dots: 'beat', money: 'bounce', votes: 'turn', photos: 'pan',
  videos: 'pan', tv: 'pan', timers: 'ring', stock: 'roll', browser: 'spin', smarthome: 'beat',
};

/** @type {Record<string, [string, string]>} */
const drawings = {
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
  plants: '<path fill="#62d6ff" d="M11 3Q-5 25 11 25T11 3M27 14Q14 34 27 34T27 14"/>',
  radio: '<path fill="#89e8ef" d="M11 27V7L34 2V26a7 5 0 1 1-4-5V10L15 14V32a7 5 0 1 1-4-5"/>',
  money: '<circle cx="20" cy="20" r="15" fill="#ffd977" stroke="#f19a32" stroke-width="3"/><path stroke="#b36c23" stroke-width="3" d="M25 14Q17 8 17 16V24L14 27H26M14 20H22"/>',
  rewards: '<path fill="#ffda77" d="M19 1L23 14L37 18L23 22L19 36L15 22L2 18L15 14Z"/>',
  wishes: '<path fill="#ff819f" d="M20 35C-17 12 9-4 20 10C31-4 57 12 20 35"/>',
  voice: '<path stroke="#84e7dd" stroke-width="4" d="M4 17v6M12 11v18M20 4v32M28 10v20M36 16v8"/>',
};

/** @param {HTMLElement} tile @param {Element} icon @param {string} id */
function accent(tile, icon, id) {
  if (!Object.hasOwn(accents, id) || tile.matches('.short, .tiny, [data-beside="side"]')) return;
  const box = tile.getBoundingClientRect();
  const zoom = box.width / tile.offsetWidth;
  const text = document.createRange();
  text.selectNodeContents(icon);
  const edge = text.getBoundingClientRect();
  if (box.right - edge.right < 74 * zoom || edge.height < 32 * zoom) return;
  const pic = picture(accents[id]);
  pic.style.left = `${(edge.right - box.left) / zoom + 12}px`;
  pic.style.top = `${(edge.top - box.top + edge.height / 2) / zoom - 17}px`;
  tile.append(pic);
  const down = id === 'money' || id === 'plants';
  pic.animate([
    { opacity: 0, transform: `translateY(${down ? -14 : 14}px) scale(.5)` },
    { opacity: 1, transform: 'scale(1)' },
    { opacity: 0, transform: `translateY(${down ? 14 : -14}px) scale(.7)` },
  ], { duration: 1400, fill: 'forwards' });
  return pic;
}

/** @param {HTMLElement} page */
export function tileMoments(page) {
  let last = '';
  let timer = 0;
  let stopMove = () => {};
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  function play() {
    timer = window.setTimeout(play, 11000 + Math.random() * 8000);
    if (!page.isConnected || document.hidden || reduced.matches || page.closest('.editing, .night, html.still, .reduce-motion') ||
        document.querySelector('#welcome, .look-layer, #sleep.on, #overlay:not(:empty)')) return;

    const bounds = page.getBoundingClientRect();
    const items = Array.from(page.querySelectorAll('.tile[data-tile], .lock-day, .lock-device.on, .weather-symbol'));
    const start = Math.floor(Math.random() * items.length);
    for (let i = 0; i < items.length; i++) {
      const el = /** @type {HTMLElement} */ (items[(start + i) % items.length]);
      const id = el.dataset.tile || (el.matches('.lock-day') ? 'agenda' : el.dataset.motion || '');
      if (!id || (last === id && i < items.length - 1) || el.matches('.pictured, :active')) continue;
      const box = el.getBoundingClientRect();
      if (!box.width || box.top < Math.max(bounds.top, 0) - 1 || box.top >= Math.min(innerHeight, bounds.bottom) - 30) continue;
      const drawn = Object.hasOwn(drawings, id);
      const move = drawn ? drawings[id][0] : icons[id] || el.dataset.motion;
      if (!move || !Object.hasOwn(moves, move)) continue;
      const target = drawn ? illustration(el, id) : el.matches('.weather-symbol') ? el : el.querySelector(':scope > .icon, :scope > span:first-child');
      if (!target) continue;
      if (!target.clientWidth || target.querySelector('.live-time, .live-bars, img')) {
        if (drawn) target.remove();
        continue;
      }
      // Flex layouts can stretch an icon across the entire row. Rotate
      // around the symbol itself so it stays clear of adjacent text.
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
      })), { duration: drawn ? 2600 : 1400 });
      stopMove = () => motion.cancel();
      motion.onfinish = motion.oncancel = () => {
        extra?.remove();
        if (drawn) target.remove();
        stopMove = () => {};
      };
      last = id;
      return;
    }
    last = '';
  }
  timer = window.setTimeout(play, 3500);
  return () => { clearTimeout(timer); stopMove(); };
}
