// @ts-check
// YouTube Kitchen: the family's saved cooking videos, played in YouTube's official embed, with the kitchen
// timers alongside so they can be set and watched without leaving the video.
import { api } from '../api.js';
import { h, toast, openKeyboard, zoomOf } from '../ui.js';
import { state, go, onBack } from '../main.js';
import { startMedia, stopMedia, paintMedia } from '../media-controls.js';
import { startTimer, stopTimer, timerSummaries } from './kitchen.js';

/** @typedef {{ id: string, kind: 'video' | 'playlist', youtubeId: string, title: string, channel: string | null, thumbnail: string, others?: string[] }} Video */

let playing = false;
let paused = false;
/** True while a video is open, so the screen doesn't lock in the middle of a recipe. */
export function videoPlaying() { return playing && !paused; }

/** Titles of videos the assistant found on YouTube, by id. @type {Map<string, string>} */
const foundTitles = new Map();
/** The assistant found a video to play: its title, for the player. @param {string} part @param {string} title */
export function foundVideo(part, title) { const id = /^ytm?:([\w-]{11})/.exec(part); if (id) foundTitles.set(id[1], title); }

/** @param {Video} v */
function embedUrl(v) {
  const params = new URLSearchParams({ enablejsapi: '1', autoplay: '1', rel: '0', modestbranding: '1', playsinline: '1', iv_load_policy: '3', origin: location.origin });
  if (v.kind === 'playlist') {
    params.set('list', v.youtubeId);
    return `https://www.youtube-nocookie.com/embed/videoseries?${params}`;
  }
  return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(v.youtubeId)}?${params}`;
}

/** @param {HTMLElement} root */
export function renderVideos(root) {
  const body = h('div', { class: 'videos-body' });
  const title = h('span', { class: 'title' }, 'YouTube Kitchen');
  onBack(() => { const was = playing && !state.part; if (was) stopMedia(); return was; });
  let panelTimer = 0;
  let revision = 0;

  const addVideo = () => openKeyboard({
    title: 'Paste or type the YouTube link',
    maxLength: 300,
    onDone: async (link) => {
      if (!link.trim()) return;
      try { const v = await api.addVideo(link); toast(`Saved: ${v.title}`); showList(); }
      catch (e) { toast(/** @type {Error} */ (e).message); }
    },
  });

  /** @param {string} [open] the one to play straight away */
  async function showList(open) {
    const turn = ++revision;
    clearInterval(panelTimer);
    title.textContent = 'YouTube Kitchen';
    body.replaceChildren(h('p', { class: 'muted' }, 'Loading…'));
    /** @type {Video[]} */
    let videos;
    try { videos = await api.videos(); } catch (e) { body.replaceChildren(h('p', { class: 'muted' }, /** @type {Error} */ (e).message)); return; }
    if (!body.isConnected || turn !== revision) return; // another page was opened meanwhile
    // "yt:VIDEOID,VIDEOID…": what the assistant found on YouTube, not saved here, best first.
    const ids = open && /^yt:[A-Za-z0-9_-]{11}(,[A-Za-z0-9_-]{11})*$/.test(open) ? open.slice(3).split(',') : [];
    const found = ids.length ? /** @type {Video} */ ({ id: open, kind: 'video', youtubeId: ids[0], title: foundTitles.get(ids[0]) || 'YouTube', channel: null, thumbnail: '', others: ids.slice(1) }) : null;
    const asked = found || (open && videos.find((v) => v.id === open));
    if (asked) { play(asked); return; }
    const grid = h('div', { class: 'video-grid' },
      h('button', { class: 'video-card add', onClick: addVideo }, h('div', { class: 'video-thumb' }, '＋'), h('div', { class: 'video-title' }, 'Add a video')),
      ...videos.map((v) => {
        let held = false;
        let holdTimer = 0;
        const card = h('button', { class: 'video-card',
          onClick: () => { if (!held) play(v); },
          onPointerdown: () => { held = false; holdTimer = setTimeout(async () => {
            held = true;
            try { await api.removeVideo(v.id); toast(`Removed ${v.title}`); showList(); } catch (e) { toast(/** @type {Error} */ (e).message); }
          }, 900); },
          onPointerup: () => clearTimeout(holdTimer),
          onPointerleave: () => clearTimeout(holdTimer) },
          h('div', { class: 'video-thumb' }, v.thumbnail ? h('img', { src: v.thumbnail, alt: '', loading: 'lazy' }) : '▶', v.kind === 'playlist' ? h('span', { class: 'video-badge' }, 'Playlist') : null),
          h('div', { class: 'video-title' }, v.title),
          v.channel ? h('div', { class: 'video-channel muted' }, v.channel) : null);
        return card;
      }));
    body.replaceChildren(grid,
      h('p', { class: 'muted small-text' }, videos.length
        ? 'Tap a video to play it. Press and hold to remove it.'
        : 'Save your family’s favourite cooking videos here: tap “Add a video” and enter its YouTube link, or link this screen to grev.dad (Settings → grev.dad) and send videos from your phone.'));
  }

  /** @param {Video} v */
  function play(v) {
    stopMedia();
    revision++;
    title.textContent = v.title;
    const frame = h('iframe', {
      id: 'kitchen-player', class: 'video-frame', src: embedUrl(v), title: v.title, allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen',
      allowfullscreen: true, referrerpolicy: 'strict-origin-when-cross-origin',
    });
    const timerList = h('div', { class: 'video-timers' });
    const paintTimers = () => {
      const running = timerSummaries();
      timerList.replaceChildren(...(running.length ? running.map((t) => h('div', { class: t.done ? 'video-timer ringing' : 'video-timer' },
        h('span', { class: 'video-timer-label' }, t.label), h('b', null, t.text),
        h('button', { class: t.done ? 'primary' : '', onClick: () => { stopTimer(t.id); paintTimers(); } }, t.done ? 'Stop' : '✕')))
        : [h('p', { class: 'muted small-text' }, 'No timers running.')]));
    };
    paintTimers();
    clearInterval(panelTimer);
    panelTimer = setInterval(paintTimers, 1000);
    // A song or video the assistant (or a Dot) found just plays; a saved cooking video has the kitchen timers beside it.
    const song = v.id.startsWith('yt:');
    const player = h('div', { class: song ? 'video-player floating-video song' : 'video-player floating-video' });
    const nowTitle = h('span', { class: 'video-now' }, v.title);
    const main = h('div', { class: 'video-main' }, frame,
      song ? null : h('aside', { class: 'card video-side' }, h('h2', null, '⏲️ Timers'), timerList,
        h('div', { class: 'choices presets' }, ...[1, 3, 5, 10, 15, 20].map((m) =>
          h('button', { class: 'choice', onClick: () => { startTimer(m); paintTimers(); } }, `${m} min`))),
        h('button', { onClick: () => go('kitchen') }, 'More timers…')));
    // It keeps playing on other pages (small, in the corner), so it isn't inside the page: it sits exactly over it.
    const place = () => {
      const page = document.querySelector('#app .videos-body');
      if (!page) player.classList.add('mini');
      if (player.classList.contains('mini') || !page) { player.style.cssText = ''; return; }
      const [r, by] = [page.getBoundingClientRect(), zoomOf(document.body)];
      Object.assign(player.style, { inset: 'auto', top: `${r.top / by}px`, left: `${r.left / by}px`, width: `${r.width / by}px`, height: `${r.height / by}px` });
    };
    const shrink = (/** @type {boolean} */ small) => {
      // Made big from another page: back to the video page, where it sits.
      if (!small && !document.querySelector('#app .videos-body')) go('videos');
      player.classList.toggle('mini', small);
      place();
    };
    window.addEventListener('resize', place);
    const iframe = /** @type {HTMLIFrameElement} */ (frame);
    const origin = 'https://www.youtube-nocookie.com';
    paused = false;
    const send = (/** @type {object} */ msg) => iframe.contentWindow?.postMessage(JSON.stringify(msg), origin);
    const listen = () => send({ event: 'listening', id: 'kitchen-player' });
    const message = (/** @type {MessageEvent} */ e) => {
      if (e.origin !== origin || e.source !== iframe.contentWindow || typeof e.data !== 'string') return;
      let data;
      try { data = JSON.parse(e.data); } catch { return; }
      // Some videos won't play outside YouTube (often official music videos): the next one found is tried.
      if (data?.event === 'onError') {
        const next = v.others?.shift();
        if (next) { v.youtubeId = next; iframe.src = embedUrl(v); }
        else toast('YouTube won’t let that one play here. Try asking for a lyric video or another version.');
        return;
      }
      // Its real title, which a video found by the assistant may not have yet.
      const named = data?.info?.videoData?.title;
      if (typeof named === 'string' && named && named !== v.title && v.id.startsWith('yt:')) { v.title = named; title.textContent = named; nowTitle.textContent = named; iframe.title = named; paintMedia(); }
      const value = data?.info?.playerState;
      if ((value === 1 || value === 2 || value === 0) && paused !== (value !== 1)) { paused = value !== 1; paintMedia(); }
    };
    frame.addEventListener('load', listen);
    window.addEventListener('message', message);
    startMedia({
      title: () => v.title, paused: () => paused,
      toggle: () => { send({ event: 'command', func: paused ? 'playVideo' : 'pauseVideo', args: [] }); },
      open: () => shrink(!player.classList.contains('mini')),
      close: () => { player.remove(); window.removeEventListener('message', message); window.removeEventListener('resize', place); clearInterval(panelTimer); playing = false; if (body.isConnected) showList(); },
    });
    playing = true;
    player.append(h('div', { class: 'video-top' }, nowTitle,
      h('button', { 'aria-label': 'Make it small', onClick: () => shrink(!player.classList.contains('mini')) }, '⤡'),
      h('button', { 'aria-label': 'Close', onClick: () => stopMedia() }, '✕')), main);
    document.body.append(player);
    body.replaceChildren();
    place();
  }

  root.append(h('div', { class: 'screen' }, h('div', { class: 'topbar' }, title), body));
  showList(state.part);
  return () => {
    const player = /** @type {HTMLElement | null} */ (document.querySelector('.floating-video'));
    if (player) { player.classList.add('mini'); player.style.cssText = ''; }
  };
}
