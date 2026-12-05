// @ts-check
// Internet radio: favourites, and every station in the world by name, country, kind and language.
import { api } from '../api.js';
import { h, toast, openKeyboard } from '../ui.js';
import { play, stop, nowPlaying, isPlaying, onPlayerChange, setVolume, volume } from '../player.js';
import { filterButton, countryName, capital } from '../filters.js';

/** @typedef {import('../player.js').Station} Station */

const GENRES = ['Pop', 'Rock', 'Dance', 'Hits', '60s', '70s', '80s', '90s', '00s', 'Oldies', 'Hip hop', 'R&B', 'Drum and bass', 'House', 'Electronic', 'Indie', 'Metal', 'Punk', 'Country', 'Folk', 'Soul', 'Reggae', 'Jazz', 'Blues',
  'Classical', 'Soundtrack', 'Chillout', 'Lounge', 'News', 'Talk', 'Sport', 'Comedy', 'Kids', 'Gospel', 'Christian', 'Bollywood', 'Latin', 'Irish', 'Christmas'];
/** @type {[string, string][]} */
const SORTS = [['trending', 'Trending now'], ['quality', 'Best sound'], ['name', 'A to Z']];
const PAGE = 60; // RadioService.cs

/** What's being looked for, kept for next time. */
const wanted = { q: '', country: 'GB', genre: '', language: '', sort: '' };

/** @param {HTMLElement} root */
export function renderRadio(root) {
  /** @type {Station[]} */
  let favourites = [];
  /** @type {Station[]} */
  let results = [];
  /** @type {{ countries: string[], languages: string[] }} */
  let places = { countries: ['GB'], languages: ['english'] };
  let busy = false, more = false, from = 0, asked = 0;
  const filters = h('div', { class: 'choices filters' });
  const body = h('div', { class: 'organiser-body radio-body' });
  const player = h('div', { class: 'radio-player card' });

  const loadFavourites = async () => { try { favourites = await api.radioFavourites(); } catch { favourites = []; } paint(); };
  /** @param {boolean} [next] the next page of the same stations */
  const search = async (next) => {
    const ask = ++asked;
    if (!next) { results = []; from = 0; }
    busy = true;
    paint();
    try {
      const r = await api.radioSearch({ ...wanted, from });
      if (ask !== asked) return;
      results = [...results, ...r.stations.filter((/** @type {Station} */ s) => !results.some((x) => x.id === s.id))];
      from += PAGE;
      more = r.stations.length > PAGE / 3; // some are left out of each page
      if (r.error) toast(r.error);
    } catch (e) {
      if (ask !== asked) return;
      toast(/** @type {Error} */ (e).message);
    }
    busy = false;
    paint();
  };
  /** @param {Partial<typeof wanted>} change */
  const look = (change) => { Object.assign(wanted, change); search(); };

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
        s.favicon ? h('img', { src: s.favicon, alt: '', loading: 'lazy', class: 'station-logo', onError: (/** @type {Event} */ e) => { /** @type {HTMLImageElement} */ (e.target).replaceWith(h('span', { class: 'station-logo' }, '📻')); } }) : h('span', { class: 'station-logo' }, '📻'),
        h('div', null, h('div', { class: 'medium' }, s.name), h('div', { class: 'small' }, [s.country && s.country !== wanted.country ? countryName(s.country) : '', s.tags].filter(Boolean).join(' · ')))),
      h('button', { class: 'ghost star', 'aria-label': isFav(s) ? `${s.name} is a favourite` : `Make ${s.name} a favourite`, onClick: () => toggleFav(s) }, isFav(s) ? '⭐' : '☆'));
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
    const any = Object.values(wanted).some(Boolean);
    filters.replaceChildren(
      h('button', { class: wanted.q ? 'choice on' : 'choice', onClick: () => openKeyboard({ title: 'Any station in the world, e.g. BBC Radio 2', value: wanted.q, maxLength: 60, onDone: (v) => look({ q: v.trim(), ...(v.trim() ? { country: '', genre: '', language: '' } : {}) }) }) }, '🔍 ', wanted.q || 'Search'),
      filterButton('🌍', 'Any country', wanted.country, places.countries.map((c) => [c, countryName(c)]), (country) => look({ country })),
      filterButton('🎵', 'Any kind', wanted.genre, GENRES.map((g) => [g, g]), (genre) => look({ genre })),
      filterButton('💬', 'Any language', wanted.language, places.languages.map((l) => [l, capital(l)]), (language) => look({ language })),
      filterButton('↕️', 'Most popular', wanted.sort, SORTS, (sort) => look({ sort })),
      any ? h('button', { class: 'ghost', onClick: () => look({ q: '', country: '', genre: '', language: '', sort: '' }) }, '✕ Clear') : '');
    body.replaceChildren(...[
      favourites.length ? h('h3', { class: 'device-group' }, '⭐ Favourites') : '',
      favourites.length ? h('div', { class: 'station-grid' }, ...favourites.map(card)) : '',
      favourites.length ? h('h3', { class: 'device-group' }, 'Stations') : '',
      h('div', { class: 'station-grid' }, ...results.map(card)),
      busy ? h('p', { class: 'muted' }, 'Looking for stations…') : !results.length ? h('p', { class: 'muted' }, 'No stations found. Try fewer filters.') : '',
      !busy && more ? h('button', { class: 'more', onClick: () => search(true) }, 'More stations') : '',
    ].filter(Boolean));
  }

  const off = onPlayerChange(paint);
  root.append(h('div', { class: 'screen' }, h('div', { class: 'topbar' }, h('span', { class: 'title' }, '📻 Radio')), filters, player, body));
  loadFavourites();
  api.radioPlaces().then((p) => { if (p.countries.length) { places = p; paint(); } }).catch(() => {});
  search();
  return () => { off(); };
}
