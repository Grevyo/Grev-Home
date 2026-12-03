// @ts-check
// Internet radio: favourites, popular stations in your country, and search.
import { api } from '../api.js';
import { h, toast, openKeyboard } from '../ui.js';
import { go } from '../main.js';
import { play, stop, nowPlaying, isPlaying, onPlayerChange, setVolume, volume } from '../player.js';

/** @typedef {import('../player.js').Station} Station */

/** @param {HTMLElement} root */
export function renderRadio(root) {
  /** @type {Station[]} */
  let favourites = [];
  /** @type {Station[]} */
  let results = [];
  let heading = 'Popular stations';
  let busy = false;
  const body = h('div', { class: 'organiser-body radio-body' });
  const player = h('div', { class: 'radio-player card' });

  const loadFavourites = async () => { try { favourites = await api.radioFavourites(); } catch { favourites = []; } paint(); };
  /** @param {string | null} q */
  const search = async (q) => {
    busy = true; heading = q ? `Stations called "${q}"` : 'Popular stations'; paint();
    try {
      const r = await api.radioSearch(q, q ? null : 'GB');
      results = r.stations; if (r.error) toast(r.error);
    } catch (e) { toast(/** @type {Error} */ (e).message); }
    busy = false; paint();
  };

  /** @param {Station} s */
  const isFav = (s) => favourites.some((f) => f.id === s.id);
  /** @param {Station} s */
  const toggleFav = async (s) => {
    const next = isFav(s) ? favourites.filter((f) => f.id !== s.id) : [...favourites, s];
    try { favourites = await api.saveRadioFavourites(next); } catch (e) { toast(/** @type {Error} */ (e).message); }
    paint();
  };

  /** @param {Station} s */
  const card = (s) => {
    const playing = nowPlaying()?.id === s.id;
    return h('div', { class: playing ? 'station on' : 'station' },
      h('button', { class: 'station-main', onClick: () => (playing ? stop() : play(s)) },
        s.favicon ? h('img', { src: s.favicon, alt: '', class: 'station-logo', onError: (/** @type {Event} */ e) => { /** @type {HTMLImageElement} */ (e.target).replaceWith(h('span', { class: 'station-logo' }, '📻')); } }) : h('span', { class: 'station-logo' }, '📻'),
        h('div', null, h('div', { class: 'medium' }, s.name), h('div', { class: 'small' }, [s.country, s.tags].filter(Boolean).join(' · ')))),
      h('button', { class: 'ghost star', onClick: () => toggleFav(s) }, isFav(s) ? '⭐' : '☆'));
  };

  function paintPlayer() {
    const s = nowPlaying();
    player.replaceChildren(s
      ? h('div', { class: 'row' }, h('span', { class: 'np-big' }, isPlaying() ? '🔊' : '⏳'), h('div', { style: { flex: '1' } }, h('div', { class: 'medium' }, s.name), h('div', { class: 'small muted' }, isPlaying() ? 'Playing' : 'Tuning in…')),
        h('button', { onClick: () => setVolume(volume() - 0.1) }, '🔉'), h('button', { onClick: () => setVolume(volume() + 0.1) }, '🔊'), h('button', { class: 'primary', onClick: stop }, '■ Stop'))
      : h('div', { class: 'muted' }, 'Tap a station to listen. It keeps playing while you use the rest of Grev Home.'));
  }

  function paint() {
    paintPlayer();
    body.replaceChildren(...[
      favourites.length ? h('h3', { class: 'device-group' }, '⭐ Favourites') : null,
      favourites.length ? h('div', { class: 'station-grid' }, ...favourites.map(card)) : null,
      h('h3', { class: 'device-group' }, busy ? `${heading}…` : heading),
      h('div', { class: 'station-grid' }, ...results.map(card)),
      !busy && !results.length ? h('p', { class: 'muted' }, 'No stations found.') : null,
    ].filter((x) => x !== null).map((x) => /** @type {HTMLElement} */ (x)));
  }

  const off = onPlayerChange(paint);
  root.append(h('div', { class: 'screen' },
    h('div', { class: 'topbar' },
      h('button', { onClick: () => go('back') }, '← Back'),
      h('span', { class: 'title' }, '📻 Radio'),
      h('span', { class: 'spacer' }),
      h('button', { onClick: () => openKeyboard({ title: 'Station name, e.g. BBC Radio 2', maxLength: 60, onDone: (v) => { if (v.trim()) search(v.trim()); } }) }, '🔍 Search'),
      h('button', { onClick: () => search(null) }, 'Popular')),
    player, body));
  loadFavourites();
  search(null);
  return () => { off(); };
}
