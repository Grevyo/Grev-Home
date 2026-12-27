// @ts-check
// The family whiteboard: draw or write on it with a finger (several at once, too). It stays until it's rubbed out, and what's on it can be
// left for someone as a note. Nothing is drawn unless a finger moves, so an open whiteboard costs no more than a still page.
import { api } from '../api.js';
import { h, toast, avatar, textField, zoomOf } from '../ui.js';
import { state } from '../main.js';

/** One line: colour ('' rubs out, 'clear' wipes it all), width, and its points one after another. @typedef {{ c: string, w: number, p: number[] }} Stroke */

/** The board's own measurements, whatever size it's shown at. */
const WIDE = 1600, HIGH = 900;
const INKS = ['#1b1b1b', '#2355C4', '#D0342C', '#1F8A4C', '#E08A00', '#7A3FC0', '#E0559A', '#6B4423'];
const SIZES = [4, 9, 22];
const RUBBER = 60;

/** One line. @param {CanvasRenderingContext2D} ctx @param {Stroke} s @param {number} [from] the point to carry on from */
function line(ctx, s, from = 0) {
  if (s.c === 'clear') { ctx.clearRect(0, 0, WIDE, HIGH); return; }
  ctx.globalCompositeOperation = s.c ? 'source-over' : 'destination-out';
  ctx.strokeStyle = s.c || '#000';
  ctx.lineWidth = s.w;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  const at = Math.max(0, from) * 2;
  ctx.moveTo(s.p[at], s.p[at + 1]);
  if (s.p.length <= at + 2) ctx.lineTo(s.p[at] + 0.1, s.p[at + 1]); // a dot
  for (let i = at + 2; i < s.p.length; i += 2) ctx.lineTo(s.p[i], s.p[i + 1]);
  ctx.stroke();
}

/** Only what's after the last wipe is seen. @param {Stroke[]} strokes */
const sinceWiped = (strokes) => strokes.slice(strokes.map((s) => s.c).lastIndexOf('clear') + 1);

/** @param {HTMLCanvasElement} canvas @param {Stroke[]} strokes */
function paint(canvas, strokes) {
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(canvas.width / WIDE, 0, 0, canvas.height / HIGH, 0, 0);
  for (const s of sinceWiped(strokes)) line(ctx, s);
}

/** The board as a picture on white. @param {Stroke[]} strokes @param {number} width */
function picture(strokes, width) {
  const ink = document.createElement('canvas');
  ink.width = width;
  ink.height = Math.round(width * HIGH / WIDE);
  paint(ink, strokes);
  const whole = document.createElement('canvas');
  whole.width = ink.width;
  whole.height = ink.height;
  const ctx = /** @type {CanvasRenderingContext2D} */ (whole.getContext('2d'));
  ctx.fillStyle = '#fbfbf8';
  ctx.fillRect(0, 0, whole.width, whole.height);
  ctx.drawImage(ink, 0, 0);
  return whole;
}

/** @param {Stroke[]} strokes whether anything can be seen on it */
const blank = (strokes) => !sinceWiped(strokes).some((s) => s.c);

/** For its tile: a small picture of it, or null when there's nothing on it. @returns {Promise<string | null>} */
export async function boardPicture() {
  const { strokes } = await api.board();
  return blank(strokes) ? null : picture(strokes, 480).toDataURL('image/jpeg', 0.8);
}

/** @param {HTMLElement} root */
export function renderWhiteboard(root) {
  /** @type {Stroke[]} */
  let strokes = [];
  let colour = INKS[0];
  let size = SIZES[1];
  let rubbing = false;
  let loaded = false;
  let dirty = false;
  let saving = 0;
  const canvas = /** @type {HTMLCanvasElement} */ (h('canvas', { class: 'board-canvas' }));
  const tools = h('div', { class: 'board-tools' });
  const holder = h('div', { class: 'board-holder' }, canvas);

  const save = async () => {
    clearTimeout(saving);
    if (!dirty) return;
    dirty = false;
    // Lines from before the last wipe are only needed to undo it.
    const from = Math.max(0, strokes.length - 1500);
    try { await api.saveBoard({ strokes: strokes.slice(from) }); } catch (e) { dirty = true; toast(/** @type {Error} */ (e).message); }
  };
  const changed = () => { dirty = true; clearTimeout(saving); saving = window.setTimeout(save, 2500); paintTools(); };

  const fit = () => {
    const room = holder.getBoundingClientRect();
    if (!room.width || !room.height) return;
    const width = Math.min(room.width, room.height * WIDE / HIGH);
    canvas.style.width = `${width / zoomOf(holder)}px`;
    canvas.style.height = `${width * HIGH / WIDE / zoomOf(holder)}px`;
    const sharp = Math.round(width * Math.min(2, devicePixelRatio));
    if (canvas.width !== sharp) { canvas.width = sharp; canvas.height = Math.round(sharp * HIGH / WIDE); }
    paint(canvas, strokes);
  };
  const sized = new ResizeObserver(fit);
  sized.observe(holder);

  /** Lines being drawn, by finger. @type {Map<number, Stroke>} */
  const fingers = new Map();
  const spot = (/** @type {PointerEvent} */ e) => {
    const box = canvas.getBoundingClientRect();
    return [Math.round((e.clientX - box.left) / box.width * WIDE), Math.round((e.clientY - box.top) / box.height * HIGH)];
  };
  canvas.addEventListener('pointerdown', (e) => {
    if (!loaded) return;
    canvas.setPointerCapture(e.pointerId);
    const stroke = { c: rubbing ? '' : colour, w: rubbing ? RUBBER : size, p: spot(e) };
    fingers.set(e.pointerId, stroke);
    strokes.push(stroke);
    line(/** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d')), stroke);
  });
  canvas.addEventListener('pointermove', (e) => {
    const stroke = fingers.get(e.pointerId);
    if (!stroke) return;
    const before = stroke.p.length / 2;
    for (const at of e.getCoalescedEvents().length ? e.getCoalescedEvents() : [e]) {
      const [x, y] = spot(at);
      const n = stroke.p.length;
      if (Math.hypot(x - stroke.p[n - 2], y - stroke.p[n - 1]) >= 2) stroke.p.push(x, y);
    }
    if (stroke.p.length / 2 > before) line(/** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d')), stroke, before - 1);
  });
  for (const over of ['pointerup', 'pointercancel']) canvas.addEventListener(over, (e) => { if (fingers.delete(/** @type {PointerEvent} */ (e).pointerId)) changed(); });

  function paintTools() {
    tools.replaceChildren(h('span', { class: 'title' }, 'Whiteboard'),
      ...INKS.map((c) => h('button', { class: !rubbing && c === colour ? 'ink on' : 'ink', 'aria-label': 'Colour', style: { background: c }, onClick: () => { colour = c; rubbing = false; paintTools(); } })),
      ...SIZES.map((s, i) => h('button', { class: !rubbing && s === size ? 'choice nib on' : 'choice nib', 'aria-label': ['Thin', 'Medium', 'Thick'][i], onClick: () => { size = s; rubbing = false; paintTools(); } },
        h('i', { style: { width: `${6 + i * 8}px`, height: `${6 + i * 8}px` } }))),
      h('button', { class: rubbing ? 'choice on' : 'choice', onClick: () => { rubbing = !rubbing; paintTools(); } }, '🧽 Rubber'),
      h('span', { class: 'spacer' }),
      h('button', { disabled: !strokes.length, onClick: () => { strokes.pop(); paint(canvas, strokes); changed(); } }, '↩ Undo'),
      h('button', { disabled: blank(strokes), onClick: () => { strokes.push({ c: 'clear', w: 0, p: [] }); paint(canvas, strokes); changed(); } }, '🗑️ Clear'),
      h('button', { class: 'primary', disabled: blank(strokes), onClick: leave }, '💌 Leave it'));
  }

  /** Puts it on the message board: for everyone, or waiting for one person. */
  function leave() {
    const layer = h('div', { class: 'assistant-layer centre' });
    const members = state.status ? state.status.members : [];
    let to = '';
    let words = '';
    let pinned = true;
    const who = h('div', { class: 'choices' });
    const choose = () => who.replaceChildren(h('button', { class: to ? 'choice' : 'choice on', onClick: () => { to = ''; choose(); } }, 'Everyone'),
      ...members.map((m) => h('button', { class: to === m.grevId ? 'choice on' : 'choice', onClick: () => { to = m.grevId; choose(); } }, avatar(m), m.name)),
      to ? '' : h('button', { class: pinned ? 'choice on' : 'choice', onClick: () => { pinned = !pinned; choose(); } }, '📌 On the lock screen'));
    choose();
    const send = async () => {
      try {
        const picked = await new Promise((resolve) => picture(strokes, 1000).toBlob(resolve, 'image/png'));
        const { id } = await api.sendNoteMedia(/** @type {Blob} */ (picked));
        await api.addRecord('note', { title: words.trim() || 'A drawing', memberId: state.member ? state.member.grevId : null, pinned: !to && pinned, extra: { drawing: id, colour: '#fbfbf8', ...(to ? { to } : {}) } });
        layer.remove();
        toast(to ? `${members.find((m) => m.grevId === to)?.name} sees it when they unlock` : 'It’s on the message board');
      } catch (e) { toast(/** @type {Error} */ (e).message); }
    };
    layer.append(h('div', { class: 'sheet' }, h('h2', null, '💌 Leave it as a note'), h('label', null, 'For'), who,
      textField({ value: '', placeholder: 'Add some words (optional)', maxLength: 200, onChange: (v) => { words = v; } }).el,
      h('div', { class: 'row actions' }, h('button', { class: 'ghost', onClick: () => layer.remove() }, 'Cancel'), h('span', { class: 'spacer' }), h('button', { class: 'primary', onClick: send }, 'Leave it'))));
    document.body.append(layer);
  }

  root.append(h('div', { class: 'screen board-screen' }, tools, holder));
  paintTools();
  api.board().then((b) => { strokes = b.strokes; loaded = true; fit(); paintTools(); }, (e) => toast(e.message));
  return () => { sized.disconnect(); save(); };
}
