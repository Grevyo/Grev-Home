// @ts-check
// One short animation at a time for a whole page. Don't animate a live value
// (a timer, balance, count, etc.) as if something had changed.
// Each tile has a few ways to move and a few drawings to go with them, and takes them in turn.
// A tile filled by a moving picture (tile-scenes.js) has that instead.
// Only transform and opacity change, so the tablet's graphics chip does the work and the page isn't laid out again.

import { sceneOn } from './tile-scenes.js';

/** How a tile's own picture moves. @type {Record<string, string[]>} */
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
  jelly: ['scale(1.12,.86)', 'scale(.9,1.1)', 'scale(1.06,.95)', 'scale(.98,1.02)'],
  swing: ['rotate(14deg)', 'rotate(-11deg)', 'rotate(7deg)', 'rotate(-3deg)'],
  nod: ['translateY(3px) rotate(5deg)', 'translateY(-3px) rotate(-3deg)', 'translateY(2px) rotate(3deg)'],
  slide: ['translateX(-7px) scale(1.04,.97)', 'translateX(8px) scale(1.04,.97)', 'translateX(-2px)'],
};

/** The little drawings, 40 by 40. @type {Record<string, string>} */
const art = {
  list: '<path stroke="#8fdcff" stroke-width="4" d="M4 10h30M4 20h22M4 30h14"/><circle fill="#ffba66" cx="33" cy="29" r="5"/>',
  tick: '<path stroke="#6fe0be" stroke-width="4" d="M5 21l10 10L35 9"/>',
  sun: '<circle cx="20" cy="20" r="8" fill="#ffd35e"/><path stroke="#fff3a4" stroke-width="3" d="M20 3v4M20 33v4M3 20h4M33 20h4M8 8l3 3M29 29l3 3M32 8l-3 3M8 32l3-3"/>',
  crescent: '<path fill="#ffe89c" d="M18 3A17 17 0 1 0 36 25A16 16 0 0 1 18 3"/>',
  pencil: '<path fill="#ffbf50" d="M4 36l3-11L28 4l8 8-21 21Z"/><path stroke="#fe8493" stroke-width="6" d="M28 5l7 7"/>',
  bag: '<path fill="#82dadd" d="M6 6h27v28H6Z"/><path stroke="#e8ffff" stroke-width="3" d="M13 7v26M18 14h10M18 20h7"/>',
  card: '<rect x="2" y="7" width="36" height="26" rx="5" fill="#91cfff"/><circle cx="12" cy="16" r="4" fill="#273f76"/><path stroke="#273f76" stroke-width="3" d="M7 26q5-8 10 0M22 16h10M22 23h7"/>',
  cross: '<path fill="#85dbe5" d="M15 4h10v11h11v10H25v11H15V25H4V15h11Z"/>',
  recycle: '<path stroke="#8ada8c" stroke-width="3.5" d="M12 16l8-13 7 12h-7M28 20l8 13H21l4-6M16 33H4l6-11 3 6"/>',
  shield: '<path fill="#83ddce" d="M20 2L35 8V19Q34 31 20 38Q6 31 5 19V8Z"/><path stroke="#223c5c" stroke-width="4" d="M20 11v16M12 19h16"/>',
  van: '<path fill="#ffbc82" d="M2 10h22v19H2ZM24 16h8l6 7v6H24Z"/><path stroke="#9daefd" stroke-width="8" d="M10 30h1M30 30h1"/>',
  about: '<circle cx="20" cy="20" r="16" stroke="#86e3f9" stroke-width="3"/><path stroke="#86e3f9" stroke-width="4" d="M20 12v.5M20 19v10"/>',
  bill: '<path fill="#b2e5bb" d="M7 3h26v34l-7-4-6 4-6-4-7 4Z"/><path stroke="#308271" stroke-width="3" d="M13 12h14M13 19h10M13 26h7"/>',
  house: '<path stroke="#90ddeb" stroke-width="3" d="M4 19L20 5l16 14M9 16v18h22V16M17 34V23h6v11"/>',
  key: '<circle cx="26" cy="12" r="8" stroke="#ffcd67" stroke-width="5"/><path stroke="#ffcd67" stroke-width="5" d="M21 18L5 34M9 30l4 4M14 25l3 3"/>',
  globe: '<path stroke="#75d7fd" stroke-width="2.5" d="M3 20h34M20 4C6 10 6 30 20 36C34 30 34 10 20 4Z"/><circle cx="20" cy="20" r="16" stroke="#75d7fd" stroke-width="2.5"/>',
  apple: '<path fill="#fb887a" d="M20 12C-5 1 5 42 20 34C35 42 45 1 20 12"/><path fill="#9ae696" d="M20 10Q21 0 33 3Q30 12 20 10"/>',
  jar: '<rect x="9" y="9" width="22" height="27" rx="5" fill="#f89767"/><path stroke="#ffdb97" stroke-width="5" d="M10 7h20M11 22h18"/>',
  hat: '<path fill="#fff0c7" d="M13 21C-6 20 3 3 12 9C16-1 26 1 29 9C40 4 43 22 28 21V34H13Z"/><path stroke="#e5a57a" stroke-width="3" d="M14 28h13"/>',
  stopwatch: '<circle cx="20" cy="22" r="14" stroke="#7cdaeb" stroke-width="3"/><path stroke="#ffa85b" stroke-width="3" d="M16 3h8M20 11v11l8 3"/>',
  ballot: '<path stroke="#85ccc9" stroke-width="3" d="M4 25h32v10H4z"/><path fill="#f9d986" d="M10 4h20v18H10Z"/>',
  focus: '<path fill="#ffd580" d="M11 12h18v18H11Z"/><path stroke="#ace6ff" stroke-width="3" d="M3 12V4h9M28 4h9v8M3 28v8h9M28 36h9v-8"/>',
  squiggle: '<path stroke="#fb9ecb" stroke-width="4" d="M4 21Q19 1 14 20T26 21T36 23"/>',
  drops: '<path fill="#62d6ff" d="M11 3Q-5 25 11 25T11 3M27 14Q14 34 27 34T27 14"/>',
  notes: '<path fill="#89e8ef" d="M11 27V7L34 2V26a7 5 0 1 1-4-5V10L15 14V32a7 5 0 1 1-4-5"/>',
  coin: '<circle cx="20" cy="20" r="15" fill="#ffd977" stroke="#f19a32" stroke-width="3"/><path stroke="#b36c23" stroke-width="3" d="M25 14Q17 8 17 16V24L14 27H26M14 20H22"/>',
  star: '<path fill="#ffda77" d="M19 1L23 14L37 18L23 22L19 36L15 22L2 18L15 14Z"/>',
  heart: '<path fill="#ff819f" d="M20 35C-17 12 9-4 20 10C31-4 57 12 20 35"/>',
  sound: '<path stroke="#84e7dd" stroke-width="4" d="M4 17v6M12 11v18M20 4v32M28 10v20M36 16v8"/>',
  cloud: '<path fill="#d9ecff" d="M9 31a7 7 0 0 1 0-14 11 11 0 0 1 21-2 8 8 0 1 1 1 16Z"/>',
  plane: '<path fill="#e8f3ff" d="M2 20L38 4 27 36 18 25Z"/><path fill="#9dc2ea" d="M38 4L18 25V36L23 30Z"/>',
  speech: '<path fill="#8fd8ff" d="M5 5h30v22H19l-9 9v-9H5Z"/><path stroke="#28507a" stroke-width="3" d="M12 13h16M12 19h10"/>',
  phone: '<path fill="#7fe0b0" d="M9 3l7 3 1 9-4 3q3 7 9 9l4-4 9 2 2 7q-3 6-9 5Q4 30 3 11 4 5 9 3Z"/>',
  pill: '<g transform="rotate(-40 20 20)"><path fill="#ff8c93" d="M20 11H10a9 9 0 0 0 0 18h10Z"/><path fill="#fff3ee" d="M20 11h10a9 9 0 0 1 0 18H20Z"/></g>',
  leaf: '<path fill="#86d98a" d="M5 35Q2 6 36 4 38 36 9 32Z"/><path stroke="#2f7d4b" stroke-width="2.5" d="M5 36Q15 20 28 12"/>',
  pulse: '<path stroke="#ff8a8a" stroke-width="3.5" stroke-linejoin="round" d="M2 21h9l5-13 8 26 5-13h9"/>',
  box: '<path fill="#e9b27c" d="M4 13L20 6 36 13V31L20 37 4 31Z"/><path fill="#c98b55" d="M20 20L36 13V31L20 37Z"/><path stroke="#fff0d8" stroke-width="2.5" d="M12 10L28 17V23"/>',
  bulb: '<path fill="#ffe27a" d="M20 3a12 12 0 0 1 7 22v5H13v-5A12 12 0 0 1 20 3Z"/><path stroke="#a9b8cc" stroke-width="3" d="M14 34h12M17 38h6"/>',
  padlock: '<path stroke="#dbe7f5" stroke-width="4" d="M12 18v-6a8 8 0 0 1 16 0v6"/><rect x="7" y="17" width="26" height="19" rx="5" fill="#ffcf6b"/><path stroke="#7a5418" stroke-width="3.5" d="M20 24v5"/>',
  pointer: '<path fill="#fff" stroke="#35507c" stroke-width="2" stroke-linejoin="round" d="M9 4L33 21 22 23 28 34 22 37 16 26 9 33Z"/>',
  carrot: '<path fill="#ff9d4d" d="M29 14Q24 32 5 36 9 17 24 10Z"/><path stroke="#7ddc7f" stroke-width="4" d="M27 12L35 4M26 11V3M28 13h9"/>',
  whisk: '<path stroke="#dfeaf6" stroke-width="2.5" d="M23 17Q3 20 6 34 20 37 23 17M23 17Q12 27 6 34"/><path stroke="#e39a6a" stroke-width="5" d="M24 16L35 5"/>',
  arcs: '<path stroke="#ffd36e" stroke-width="3.5" d="M12 12a11 11 0 0 1 0 16M20 6a20 20 0 0 1 0 28"/><circle cx="6" cy="20" r="4" fill="#ff9c5c"/>',
  ticked: '<rect x="4" y="4" width="32" height="32" rx="8" fill="#7ee0b5"/><path stroke="#17604a" stroke-width="4.5" d="M11 21l6 7 12-15"/>',
  flash: '<path fill="#fff6c9" d="M20 1l4 13 13-4-9 10 9 10-13-4-4 13-4-13-13 4 9-10-9-10 13 4Z"/>',
  paint: '<circle cx="12" cy="13" r="8" fill="#ff8aa8"/><circle cx="28" cy="12" r="6" fill="#ffd65c"/><circle cx="22" cy="28" r="9" fill="#6fd3ff"/>',
  flower: '<g fill="#ff9fc6"><circle cx="20" cy="9" r="7"/><circle cx="31" cy="17" r="7"/><circle cx="27" cy="30" r="7"/><circle cx="13" cy="30" r="7"/><circle cx="9" cy="17" r="7"/></g><circle cx="20" cy="20" r="6" fill="#ffe27a"/>',
  waves: '<path stroke="#89e8ef" stroke-width="3.5" d="M3 14q8-9 17 0t17 0M3 27q8-9 17 0t17 0"/>',
  banknote: '<rect x="2" y="9" width="36" height="22" rx="4" fill="#9fe0ae"/><circle cx="20" cy="20" r="6" fill="#3f9168"/><path stroke="#3f9168" stroke-width="3" d="M8 20h.1M32 20h.1"/>',
  confetti: '<path stroke="#ff7f9c" stroke-width="4" d="M6 9l5 5"/><path stroke="#ffd65c" stroke-width="4" d="M27 5l-2 7"/><path stroke="#6fd3ff" stroke-width="4" d="M32 23l-6-1"/><path stroke="#8be28e" stroke-width="4" d="M10 28l4-5M24 35l-2-6"/>',
  present: '<rect x="5" y="15" width="30" height="21" rx="3" fill="#ff8a9c"/><path stroke="#fff0c2" stroke-width="4" d="M20 15v21M5 21h30"/><path stroke="#ffd65c" stroke-width="3.5" d="M20 14Q8 13 10 6 17 3 20 14 23 3 30 6 32 13 20 14"/>',
  snooze: '<path stroke="#bcd3ff" stroke-width="3.5" stroke-linejoin="round" d="M4 20h12L4 35h12M23 5h11L23 18h11"/>',
  ping: '<path fill="#ffb35c" d="M16 4h8l-2 20h-4Z"/><circle cx="20" cy="32" r="4" fill="#ffb35c"/>',
  rings: '<circle cx="20" cy="20" r="5" fill="#6fd3ff"/><circle cx="20" cy="20" r="11" stroke="#6fd3ff" stroke-width="3"/><circle cx="20" cy="20" r="17" stroke="#6fd3ff" stroke-width="2" opacity=".6"/>',
  shopping: '<path fill="#ff9d7a" d="M6 13h28l-3 23H9Z"/><path stroke="#ffe3cf" stroke-width="3" d="M13 17v-6a7 7 0 0 1 14 0v6"/>',
  bolt: '<path fill="#ffdc5e" d="M23 2L7 23h11l-3 15 18-23H21Z"/>',
  smile: '<circle cx="20" cy="20" r="17" fill="#ffd95e"/><path stroke="#6b4a12" stroke-width="3.5" d="M14 15v2M26 15v2M11 24q9 9 18 0"/>',
  wifi: '<path stroke="#7fe0d0" stroke-width="4" d="M4 16q16-14 32 0M10 23q10-9 20 0"/><circle cx="20" cy="31" r="4" fill="#7fe0d0"/>',
  folder: '<path fill="#ffcf6b" d="M3 9h13l4 5h17v20H3Z"/><path fill="#ffe2a0" d="M3 18h34v16H3Z"/>',
  lens: '<circle cx="17" cy="17" r="12" fill="#cfeaff" fill-opacity=".35" stroke="#8fd8ff" stroke-width="4"/><path stroke="#e39a6a" stroke-width="6" d="M27 27l8 8"/>',
  play: '<rect x="3" y="7" width="34" height="26" rx="8" fill="#ff6f6f"/><path fill="#fff" d="M16 13l12 7-12 7Z"/>',
  popcorn: '<g fill="#fff4cc"><circle cx="12" cy="12" r="6"/><circle cx="21" cy="8" r="7"/><circle cx="29" cy="13" r="6"/></g><path fill="#ff7f7f" d="M7 16h26l-4 21H11Z"/><path stroke="#fff" stroke-width="3" d="M15 18l1 17M25 18l-1 17"/>',
  moon: '<path fill="#cfd9ff" d="M24 3A17 17 0 1 0 37 27 15 15 0 0 1 24 3"/><circle cx="31" cy="9" r="2" fill="#fff4c4"/>',
  cutlery: '<path stroke="#e3edf8" stroke-width="3" d="M8 4v9q0 5 5 5t5-5V4M13 4v32"/><path fill="#e3edf8" d="M27 4q8 2 7 18h-5v14h-3Z"/>',
  bubble: '<circle cx="15" cy="24" r="11" fill="#c9f4ff" fill-opacity=".35" stroke="#bdf0ff" stroke-width="2"/><circle cx="30" cy="11" r="6" fill="#c9f4ff" fill-opacity=".35" stroke="#bdf0ff" stroke-width="2"/><path stroke="#fff" stroke-width="2" d="M9 22q1-5 5-6"/>',
  balloon: '<path fill="#ff8aa8" d="M20 2a12 13 0 0 1 3 26h-6A12 13 0 0 1 20 2Z"/><path stroke="#ffd9e3" stroke-width="2" d="M20 29q-5 4 0 9M14 9q-2 3-1 6"/>',
  cake: '<path fill="#ffd9e3" d="M5 21h30v15H5Z"/><path fill="#ff8aa8" d="M5 18h30v6q-4 4-7 0-4 4-8 0-4 4-8 0-4 4-7 0Z"/><path stroke="#8fd8ff" stroke-width="3" d="M20 18v-7"/><path fill="#ffd65c" d="M20 2q5 5 0 8-5-3 0-8"/>',
  camera: '<path fill="#dbe7f5" d="M3 12h8l3-5h12l3 5h8v22H3Z"/><circle cx="20" cy="22" r="8" fill="#3b5480"/><circle cx="20" cy="22" r="4" fill="#8fd8ff"/>',
  vane: '<path stroke="#dbe7f5" stroke-width="3" d="M20 14v23M12 37h16M4 14h28"/><path fill="#ff9d7a" d="M30 7l8 7-8 7Z"/><path fill="#ffcf6b" d="M2 8h7v12H2Z"/>',
  clockface: '<circle cx="20" cy="20" r="16" fill="#e8f5ff" stroke="#5aa9db" stroke-width="3"/><path stroke="#32527b" stroke-width="3" d="M20 8V20L29 25"/><circle cx="20" cy="20" r="2.5" fill="#ff8364"/>',
  wind: '<path stroke="#caecff" stroke-width="3" d="M4 13h15a5 5 0 1 0-5-5M8 20h24a4 4 0 1 0-4-4M5 27h18a4 4 0 1 1-4 4"/>',
  diary: '<rect x="6" y="6" width="28" height="29" rx="5" fill="#fff2db"/><path d="M6 15V9Q6 5 11 5H29Q34 5 34 9V15" fill="#f57978"/><path d="M13 3v6M27 3v6" stroke="#9ccffa" stroke-width="4"/><path d="M14 24l4 4 9-9" stroke="#257a78" stroke-width="3.5"/>',
  broom: '<path d="M19 23L32 4" stroke="#dc9368" stroke-width="4"/><path d="M5 29q9-1 11-12l9 6q-3 11-10 13z" fill="#ffce66"/><path d="M16 18l10 6" stroke="#ef717a" stroke-width="4"/><path d="M7 6v8M3 10h8M32 29v6M29 32h6" stroke="#ffed93" stroke-width="2"/>',
  pot: '<path d="M4 20h32q-1 14-16 14T4 20" fill="#fa896c"/><path d="M12 16c-6-5 4-8 0-11m8 11c-5-6 5-8 0-13m8 13c-5-6 5-8 0-11" stroke="#90dbff" stroke-width="2.6"/><path d="M4 20h32M14 34h12" stroke="#ffde99" stroke-width="3"/>',
  writing: '<rect x="4" y="7" width="26" height="29" rx="3" fill="#ffe48a"/><path d="M9 16h10M9 22h6M9 28h12" stroke="#b16c4c" stroke-width="2"/><path d="M17 26l2-7L33 4l5 5-15 15z" fill="#48accc"/><path d="M32 5l5 5" stroke="#ff878c" stroke-width="4"/>',
  hourglass: '<path d="M10 5Q10 16 20 20Q30 16 30 5M10 35Q10 24 20 20Q30 24 30 35" fill="#c0efff"/><path d="M13 12h14l-7 8zM12 34l8-8 8 8z" fill="#f5af46"/><path d="M8 5h24M8 35h24" stroke="#e89767" stroke-width="4"/>',
};

/** How a tile's picture can move, and what goes past beside it and how. @type {Record<string, { moves: string[], bits: [string, string][] }>} */
const TILES = {
  'week-ahead': { moves: ['turn', 'nod', 'slide'], bits: [['across', 'list'], ['pop', 'sun'], ['hop', 'tick']] },
  'weather-page': { moves: ['float', 'swing', 'jelly'], bits: [['shower', 'drops'], ['across', 'cloud'], ['pop', 'sun']] },
  calendar: { moves: ['turn', 'bounce', 'tilt'], bits: [['pop', 'tick'], ['across', 'list'], ['burst', 'star']] },
  news: { moves: ['turn', 'float', 'nod'], bits: [['across', 'plane'], ['pop', 'sun'], ['burst', 'star']] },
  today: { moves: ['rise', 'spin', 'beat'], bits: [['pop', 'sun'], ['across', 'cloud'], ['burst', 'flash']] },
  tomorrow: { moves: ['rise', 'swing', 'float'], bits: [['pop', 'crescent'], ['parade', 'star'], ['rise', 'moon']] },
  school: { moves: ['turn', 'nod', 'bounce'], bits: [['swing', 'pencil'], ['across', 'plane'], ['burst', 'star']] },
  bags: { moves: ['bounce', 'jelly', 'swing'], bits: [['hop', 'bag'], ['shower', 'apple'], ['pop', 'tick']] },
  contacts: { moves: ['open', 'nod', 'wave'], bits: [['across', 'card'], ['swing', 'phone'], ['pop', 'speech']] },
  medicines: { moves: ['tilt', 'jelly', 'bounce'], bits: [['pop', 'cross'], ['hop', 'pill'], ['beat', 'heart']] },
  bins: { moves: ['roll', 'tilt', 'jelly'], bits: [['orbit', 'recycle'], ['shower', 'leaf'], ['pop', 'tick']] },
  emergency: { moves: ['tilt', 'beat', 'nod'], bits: [['pop', 'shield'], ['across', 'pulse'], ['swing', 'phone']] },
  parcels: { moves: ['bounce', 'slide', 'jelly'], bits: [['across', 'van'], ['hop', 'box'], ['pop', 'tick']] },
  info: { moves: ['turn', 'nod', 'tilt'], bits: [['pop', 'about'], ['rise', 'bulb'], ['swing', 'key']] },
  bills: { moves: ['float', 'turn', 'slide'], bits: [['fall', 'bill'], ['shower', 'coin'], ['pop', 'tick']] },
  hub: { moves: ['open', 'jelly', 'bounce'], bits: [['pop', 'house'], ['burst', 'heart'], ['parade', 'star']] },
  'lock-screen': { moves: ['tilt', 'nod', 'beat'], bits: [['swing', 'key'], ['pop', 'padlock'], ['rise', 'moon']] },
  browser: { moves: ['launch', 'spin', 'slide'], bits: [['orbit', 'globe'], ['hop', 'pointer'], ['pop', 'wifi']] },
  lists: { moves: ['roll', 'slide', 'tilt'], bits: [['shower', 'apple'], ['hop', 'carrot'], ['pop', 'tick']] },
  stock: { moves: ['roll', 'jelly', 'bounce'], bits: [['hop', 'jar'], ['shower', 'carrot'], ['pop', 'apple']] },
  recipes: { moves: ['turn', 'nod', 'pan'], bits: [['pop', 'hat'], ['swing', 'whisk'], ['hop', 'carrot']] },
  timers: { moves: ['ring', 'jelly', 'spin'], bits: [['pop', 'stopwatch'], ['across', 'arcs'], ['swing', 'hourglass']] },
  votes: { moves: ['turn', 'bounce', 'nod'], bits: [['fall', 'ballot'], ['pop', 'ticked'], ['burst', 'star']] },
  photos: { moves: ['shutter', 'jelly', 'tilt'], bits: [['pop', 'focus'], ['burst', 'flash'], ['hop', 'camera']] },
  whiteboard: { moves: ['write', 'wave', 'slide'], bits: [['across', 'squiggle'], ['burst', 'paint'], ['swing', 'pencil']] },
  plants: { moves: ['grow', 'swing', 'jelly'], bits: [['shower', 'drops'], ['pop', 'flower'], ['rise', 'leaf']] },
  radio: { moves: ['beat', 'jelly', 'swing'], bits: [['parade', 'notes'], ['across', 'waves'], ['rise', 'notes']] },
  money: { moves: ['bounce', 'jelly', 'tilt'], bits: [['shower', 'coin'], ['across', 'banknote'], ['hop', 'coin']] },
  rewards: { moves: ['bounce', 'swing', 'beat'], bits: [['burst', 'star'], ['shower', 'confetti'], ['pop', 'present']] },
  wishes: { moves: ['beat', 'float', 'bounce'], bits: [['burst', 'heart'], ['pop', 'present'], ['rise', 'balloon']] },
  voice: { moves: ['beat', 'nod', 'wave'], bits: [['pop', 'sound'], ['across', 'speech'], ['parade', 'waves']] },
  alarms: { moves: ['ring', 'jelly', 'bounce'], bits: [['across', 'arcs'], ['rise', 'snooze'], ['pop', 'clockface']] },
  reminders: { moves: ['ring', 'swing', 'nod'], bits: [['pop', 'ping'], ['hop', 'tick'], ['across', 'speech']] },
  dots: { moves: ['beat', 'jelly', 'spin'], bits: [['pop', 'rings'], ['across', 'sound'], ['parade', 'notes']] },
  store: { moves: ['roll', 'bounce', 'jelly'], bits: [['hop', 'shopping'], ['burst', 'star'], ['shower', 'confetti']] },
  smarthome: { moves: ['beat', 'jelly', 'nod'], bits: [['pop', 'bolt'], ['burst', 'flash'], ['rise', 'bulb']] },
  feelings: { moves: ['beat', 'jelly', 'swing'], bits: [['pop', 'smile'], ['burst', 'heart'], ['parade', 'heart']] },
  guests: { moves: ['wave', 'nod', 'bounce'], bits: [['swing', 'key'], ['pop', 'wifi'], ['hop', 'smile']] },
  routines: { moves: ['rise', 'nod', 'spin'], bits: [['pop', 'sun'], ['hop', 'tick'], ['rise', 'moon']] },
  files: { moves: ['turn', 'slide', 'nod'], bits: [['hop', 'folder'], ['across', 'card'], ['fall', 'bill']] },
  search: { moves: ['search', 'spin', 'jelly'], bits: [['orbit', 'lens'], ['burst', 'flash'], ['pop', 'about']] },
  videos: { moves: ['pan', 'jelly', 'swing'], bits: [['pop', 'play'], ['swing', 'whisk'], ['hop', 'popcorn']] },
  tv: { moves: ['pan', 'jelly', 'nod'], bits: [['shower', 'popcorn'], ['pop', 'play'], ['across', 'waves']] },
  notes: { moves: ['write', 'nod', 'slide'], bits: [['pop', 'writing'], ['across', 'plane'], ['hop', 'speech']] },
  chores: { moves: ['sweep', 'tilt', 'jelly'], bits: [['swing', 'broom'], ['rise', 'bubble'], ['pop', 'tick']] },
  dinner: { moves: ['pan', 'jelly', 'nod'], bits: [['pop', 'pot'], ['swing', 'cutlery'], ['hop', 'carrot']] },
  week: { moves: ['flip', 'nod', 'bounce'], bits: [['pop', 'hourglass'], ['rise', 'balloon'], ['hop', 'cake']] },
  agenda: { moves: ['turn', 'nod', 'tilt'], bits: [['pop', 'diary'], ['across', 'list'], ['hop', 'tick']] },
  frame: { moves: ['shutter', 'tilt', 'nod'], bits: [['pop', 'camera'], ['burst', 'flash'], ['hop', 'focus']] },
};
/** GrevStore apps, which bring their own icons. */
const APP = { moves: ['launch', 'jelly', 'bounce', 'nod'], bits: /** @type {[string, string][]} */ ([['burst', 'star'], ['pop', 'flash'], ['parade', 'star']]) };

/** Tiles with a heading instead of an icon draw something beside it. @type {Record<string, [string, string][]>} */
const DRAWN = {
  clock: [['tilt', 'clockface'], ['swing', 'clockface'], ['flip', 'hourglass']],
  weather: [['float', 'wind'], ['swing', 'vane'], ['float', 'cloud']],
  agenda: [['turn', 'diary'], ['slide', 'list'], ['jelly', 'tick']],
  chores: [['sweep', 'broom'], ['float', 'bubble'], ['jelly', 'ticked']],
  dinner: [['pan', 'pot'], ['swing', 'cutlery'], ['bounce', 'hat']],
  notes: [['write', 'writing'], ['launch', 'plane'], ['jelly', 'speech']],
  week: [['flip', 'hourglass'], ['float', 'balloon'], ['bounce', 'cake']],
};

/** Ways for a drawing to come and go, and how many of it there are. Each step is opacity, then transform.
 * @type {Record<string, { many?: number, steps: (i: number) => [number, string][] }>} */
const PATHS = {
  pop: { steps: () => [[0, 'scale(.2)'], [1, 'scale(1.15)'], [1, 'scale(.96)'], [1, 'none'], [0, 'scale(.8)']] },
  rise: { steps: () => [[0, 'translateY(14px) scale(.5)'], [1, 'none'], [0, 'translateY(-14px) scale(.7)']] },
  fall: { steps: () => [[0, 'translateY(-14px) scale(.6)'], [1, 'none'], [0, 'translateY(14px) rotate(12deg) scale(.7)']] },
  across: { steps: () => [[0, 'translateX(-10px)'], [1, 'none'], [0, 'translateX(16px)']] },
  swing: { steps: () => [[0, 'rotate(-28deg) scale(.7)'], [1, 'rotate(20deg)'], [1, 'rotate(-14deg)'], [1, 'rotate(8deg)'], [0, 'rotate(0deg) scale(.8)']] },
  hop: { steps: () => [[0, 'translate(-10px, 4px) scale(.8)'], [1, 'translate(-2px, -9px)'], [1, 'translate(5px, 4px) scale(1.06, .92)'], [1, 'translate(12px, -6px)'], [0, 'translate(18px, 4px) scale(.8)']] },
  orbit: { steps: () => [[0, 'translate(-9px, 0)'], [1, 'translate(0, -8px) rotate(30deg)'], [1, 'translate(9px, 0) rotate(60deg)'], [1, 'translate(0, 8px) rotate(90deg)'], [0, 'translate(-9px, 0) rotate(120deg)']] },
  beat: { steps: () => [[0, 'scale(.5)'], [1, 'scale(1.12)'], [1, 'scale(.92)'], [1, 'scale(1.1)'], [0, 'scale(.7)']] },
  shower: { many: 3, steps: (i) => [[0, 'translateY(-16px) scale(.5)'], [1, `translateY(-2px) rotate(${i * 9 - 9}deg) scale(.68)`], [0, `translateY(16px) rotate(${i * 18 - 18}deg) scale(.55)`]] },
  parade: { many: 3, steps: (i) => [[0, 'translate(-12px, 3px) scale(.5)'], [1, `translate(0, ${i % 2 ? 5 : -5}px) scale(.72)`], [0, 'translate(14px, -3px) scale(.55)']] },
  burst: { many: 3, steps: (i) => [[0, `translate(${-34 * i - 14}px, 0) scale(.2)`], [1, `translate(-4px, ${[-9, 8, -4][i]}px) rotate(${i * 25 - 25}deg) scale(.8)`], [0, `translate(6px, ${[-15, 15, -9][i]}px) scale(.35)`]] },
};

/** @param {string} name */
function picture(name) {
  const pic = document.createElement('span');
  pic.className = 'tile-moment';
  pic.setAttribute('aria-hidden', 'true');
  pic.innerHTML = `<svg viewBox="0 0 40 40" fill="none" stroke-linecap="round">${art[name]}</svg>`;
  return pic;
}

/** Put a little picture only in unused space beside a heading. Measure both
 * in screen pixels so this works at every tablet zoom and text size.
 * @param {HTMLElement} tile @param {string} name */
function illustration(tile, name) {
  const heading = tile.querySelector(':scope > .label, :scope > b');
  if (!heading || !heading.clientHeight) return;
  const text = document.createRange();
  text.selectNodeContents(heading);
  const box = tile.getBoundingClientRect();
  const zoom = box.width / tile.offsetWidth;
  const line = heading.getBoundingClientRect();
  if (box.right - text.getBoundingClientRect().right < 76 * zoom || line.height > 34 * zoom) return;
  const pic = picture(name);
  pic.style.top = `${Math.max(1, (line.top - box.top + line.height / 2) / zoom - 17)}px`;
  tile.append(pic);
  return pic;
}

/** On roomy tiles something goes past beside the icon. It stays in the same
 * row, away from the tile's name, and leaves side-by-side layouts alone.
 * @param {HTMLElement} tile @param {Element} icon @param {[string, string]} bit @returns {{ pics: HTMLElement[], runs: Animation[] }} */
function beside(tile, icon, [path, name]) {
  const none = { pics: [], runs: [] };
  if (tile.matches('.short, .tiny, [data-beside="side"]')) return none;
  const box = tile.getBoundingClientRect();
  const zoom = box.width / tile.offsetWidth;
  const text = document.createRange();
  text.selectNodeContents(icon);
  const edge = text.getBoundingClientRect();
  const room = (box.right - edge.right) / zoom;
  if (room < 74 || edge.height < 32 * zoom) return none;
  const { many = 1, steps } = PATHS[path];
  const pics = Array.from({ length: Math.min(many, Math.floor((room - 40) / 34)) }, (_, i) => {
    const pic = picture(name);
    pic.style.left = `${(edge.right - box.left) / zoom + 12 + i * 34}px`;
    pic.style.top = `${(edge.top - box.top + edge.height / 2) / zoom - 17}px`;
    return pic;
  });
  tile.append(...pics);
  return { pics, runs: pics.map((pic, i) => pic.animate(steps(i).map(([opacity, transform]) => ({ opacity, transform, easing: 'ease-in-out' })),
    { duration: 1700, delay: i * 150, fill: 'both' })) };
}

const reduced = matchMedia('(prefers-reduced-motion: reduce)');
export const motionAllowed = () => !reduced.matches && !document.documentElement.matches('.reduce-motion, .still');

const GLINTS = [
  [['translateX(-100%)', 0], ['translateX(50%)', .9], ['translateX(200%)', 0]],
  [['translateX(200%)', 0], ['translateX(50%)', .9], ['translateX(-100%)', 0]],
  [['translateX(50%) scaleX(.1)', 0], ['translateX(50%) scaleX(1)', .9], ['translateX(50%) scaleX(2)', 0]],
];
// If the picture has been replaced by a countdown, a photo, or a compact
// layout with no spare space, follow the edge without moving the text.
/** @param {HTMLElement} tile @param {number} turn */
function border(tile, turn) {
  const edge = document.createElement('span');
  edge.className = 'tile-moment tile-glint';
  edge.setAttribute('aria-hidden', 'true');
  tile.append(edge);
  const animation = edge.animate(GLINTS[turn % GLINTS.length].map(([transform, opacity]) => ({ transform, opacity })), { duration: 1900, easing: 'ease-in-out' });
  animation.onfinish = animation.oncancel = () => edge.remove();
  return () => { animation.cancel(); edge.remove(); };
}

/** Where each tile has got to, so it does something else next time. @type {Map<string, number>} */
const turns = new Map();

/** Play a tile's next animation, in a preview or on a page. @param {HTMLElement} el @returns {(() => void) | undefined} stops it */
export function playTile(el) {
  if (!motionAllowed() || el.closest('[data-animation="off"], .night')) return;
  const scene = sceneOn(el);
  if (scene) {
    for (const animation of scene.getAnimations({ subtree: true })) animation.currentTime = 0;
    return () => {};
  }
  const id = el.dataset.tile || (el.matches('.lock-day') ? 'agenda' : el.dataset.motion || '');
  const icon = el.matches('.weather-symbol') ? el :
    el.querySelector(':scope > .icon:not(.replaced), :scope > .app-icon:not(.replaced), .no-photos > .icon, :scope > span:first-child:not(.replaced, .tile-moment)');
  const drawn = Object.hasOwn(DRAWN, id) && !el.matches('.launch') ? DRAWN[id] : null;
  const ways = id.startsWith('app:') ? APP : Object.hasOwn(TILES, id) ? TILES[id] : null;
  if (!drawn && !ways && !Object.hasOwn(moves, id)) return;
  const turn = turns.get(id) ?? Math.floor(Math.random() * 12);
  turns.set(id, turn + 1);
  if (el.matches('.pictured, .photo-tile.showing')) return border(el, turn);

  const [move, name] = drawn ? drawn[turn % drawn.length] : [ways ? ways.moves[turn % ways.moves.length] : id, ''];
  const target = drawn ? illustration(el, name) : icon;
  if (!(target instanceof HTMLElement) || !target.clientWidth || target.querySelector('.live-time, .live-bars')) {
    if (drawn) target?.remove();
    return border(el, turn);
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
  // Every so often a tile's movements and drawings pair up differently.
  const extra = ways && !drawn ? beside(el, target, ways.bits[(turn + Math.floor(turn / ways.moves.length)) % ways.bits.length]) : { pics: [], runs: [] };
  const transforms = ['none', ...moves[move], 'none'];
  const motion = target.animate(transforms.map((transform, index) => ({
    transform, transformOrigin, opacity: drawn && (index === 0 || index === transforms.length - 1) ? 0 : 1, easing: 'ease-in-out',
  })), { duration: drawn ? 2400 : 1600 });
  const runs = [motion, ...extra.runs];
  const clean = () => {
    extra.pics.forEach((pic) => pic.remove());
    if (drawn) target.remove();
  };
  Promise.allSettled(runs.map((run) => run.finished)).then(clean);
  return () => { runs.forEach((run) => run.cancel()); clean(); };
}

/** When the screen was last touched. Anything moving warms the tablet, so there's less of it once nobody's there. */
let touched = Date.now();
addEventListener('pointerdown', () => { touched = Date.now(); }, { capture: true, passive: true });
const ALONE = 2 * 60 * 1000;

/** Take turns through the visible tiles. "Often" tiles get turns of their own in between, without hurrying the others.
 * Use one timer for the page, even when there are dozens of installed apps.
 * @param {HTMLElement} page */
export function tileMoments(page) {
  const played = new WeakMap();
  let timer = 0;
  let turnAt = 0; // when the tiles that aren't on "Often" are next due
  let stopMove = () => {};
  function play() {
    const keen = page.dataset.animation === 'often';
    const alone = Date.now() - touched > ALONE;
    const wait = (alone ? 25000 : 6500) + Math.random() * (alone ? 15000 : 3200);
    timer = window.setTimeout(play, keen || page.querySelector('[data-animation="often"]') ? (alone ? 12000 : 3400) : wait);
    if (!page.isConnected || document.hidden || !motionAllowed() || page.matches('.editing, .night, [data-animation="off"]') ||
        document.querySelector('#welcome, .look-layer, #sleep.on, #overlay:not(:empty)')) return;

    const bounds = page.getBoundingClientRect();
    const now = performance.now();
    const due = now >= turnAt;
    const candidates = [];
    for (const el of page.querySelectorAll('.tile[data-tile], .lock-day, .lock-device.on[data-motion], .weather-symbol')) {
      if (!(el instanceof HTMLElement) || el.matches('[data-animation="off"], :active')) continue;
      const often = keen || el.dataset.animation === 'often';
      if (!often && !due) continue;
      if (el.matches('.with-sky') || sceneOn(el)) continue;
      const box = el.getBoundingClientRect();
      if (!box.width || box.top < Math.max(bounds.top, 0) - 1 || box.top >= Math.min(innerHeight, bounds.bottom) - 30) continue;
      const age = now - (played.get(el) ?? -1e6 * Math.random() - 1e6);
      if (age < (often ? 3200 : 11000)) continue;
      candidates.push({ el, often, age });
    }
    // A tile that's due goes before one on "Often", which has the turns in between.
    for (const { el, often } of candidates.sort((a, b) => Number(a.often) - Number(b.often) || b.age - a.age)) {
      const cancel = playTile(el);
      if (cancel) {
        stopMove = cancel;
        played.set(el, now);
        if (!often) turnAt = now + wait - 200;
        break;
      }
    }
  }
  timer = window.setTimeout(play, 2200);
  return () => { clearTimeout(timer); stopMove(); };
}
