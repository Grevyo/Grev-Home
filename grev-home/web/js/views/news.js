// @ts-check
// Your daily news: what GrevMind found about the words you follow, summed up. A front page, then a page or more for each
// of them, and each story in full when it's opened. Turned with a swipe, the arrows or your voice, and read out in the voice the Dots use. Only ever your own.
import { api } from '../api.js';
import { h, toast, textField, openKeyboard, formatTime, dateText, closeOverlay } from '../ui.js';
import { state, go, resetIdle, onBack } from '../main.js';
import { timeField } from '../pickers.js';
import { qrCanvas } from '../qr.js';
import { openArticle, playOnYouTube, searchYouTube } from '../apps.js';
import { stopMedia } from '../media-controls.js';

/** @typedef {{ title: string, url: string, from: string, at: string | null, link: string | null }} Source */
/** @typedef {{ title: string, summary: string, sources: Source[], full: string | null, facts: { label: string, text: string }[] | null, brief: boolean, picture: string | null, pictureFrom: string | null }} Story */
/** @typedef {{ number: number, title: string, topic: string | null, headline: string, stories: Story[], first: number }} Page */
/** @typedef {{ topic: string, headline: string, stories: Story[], trouble: boolean }} Topic */
/** @typedef {{ name: string, topics: string[] }} Group */
/** @typedef {{ on: boolean, time: string, topics: string[] | null, groups: Group[] | null, daily: boolean, weekly: boolean, weekDay: number, monthly: boolean }} Settings */
/** @typedef {'day' | 'week' | 'month'} Kind */
/** @typedef {{ id: string, at: string, kind: Kind, about: string | null, headline: string | null }} Listed */
/** @typedef {{ settings: Settings, connected: boolean, trouble: string | null, working: { done: number, of: number, kind: Kind } | null, editions: Listed[], canLookBack: { week: boolean, month: boolean },
 *   edition: { id: string, at: string, kind: Kind, about: string | null, topics: Topic[] } | null, pages: Page[] | null }} News */

/** Stories on a page, as the agent makes them. */
const PER_PAGE = 2;
/** The colours a topic's page can have. */
const COLOURS = [['#1d4ed8', '#38bdf8'], ['#9d174d', '#f472b6'], ['#0f766e', '#34d399'], ['#b45309', '#fbbf24'], ['#5b21b6', '#a78bfa'], ['#b91c1c', '#fb923c'], ['#155e75', '#67e8f9'], ['#3f6212', '#a3e635']];
/** A picture for a topic, by what's in its name. @type {[RegExp, string][]} */
const PICTURES = [
  [/\b(arsenal|chelsea|liverpool|everton|spurs|tottenham|football|fc|united|city fc|premier league|world cup)\b/, '⚽'], [/\b(formula|f1|motogp|nascar|racing)\b/, '🏎️'], [/\b(cricket|ashes)\b/, '🏏'], [/\brugby\b/, '🏉'],
  [/\b(tennis|wimbledon)\b/, '🎾'], [/\b(boxing|ufc|wrestling|wwe)\b/, '🥊'], [/\bgolf\b/, '⛳'], [/\b(weather|rain|snow|storms?)\b/, '🌦️'], [/\b(pokemon|games?|gaming|xbox|playstation|nintendo|steam|minecraft|fortnite|roblox)\b/, '🎮'],
  [/\b(nhs|health|medicine|hospitals?)\b/, '🩺'], [/\b(cars?|ev|evs|tesla|bmw|ford)\b/, '🚗'], [/\b(space|nasa|spacex|astronomy|moon|mars)\b/, '🚀'], [/\b(ai|robots?|openai|claude|chatgpt)\b/, '🤖'],
  [/\b(nvidia|amd|intel|computers?|tech|technology|linux|windows|apple|iphone|android|home assistant)\b/, '💻'], [/\b(films?|movies?|cinema|marvel|star wars|disney)\b/, '🎬'], [/\b(tv|television|doctor who|eastenders|netflix)\b/, '📺'],
  [/\b(music|bands?|concerts?|glastonbury)\b/, '🎵'], [/\b(food|recipes?|cooking|restaurants?)\b/, '🍽️'], [/\b(gardens?|gardening|plants?)\b/, '🌱'], [/\b(books?|authors?)\b/, '📚'], [/\b(money|economy|shares|stocks|bitcoin|crypto|mortgages?|interest rates?|inflation)\b/, '💷'],
  [/\b(politics|election|parliament|government)\b/, '🏛️'], [/\b(travel|holidays?|flights?|airports?)\b/, '✈️'], [/\b(trains?|railways?|trams?)\b/, '🚆'], [/\b(dogs?|cats?|animals?|wildlife|bees|birds?)\b/, '🐾'], [/\b(local|village|town|norfolk|uk|britain)\b/, '🏘️'], [/\b(schools?|education)\b/, '🎒'], [/\b(climate|environment|energy|solar)\b/, '🌍'], [/\bscience\b/, '🔬'],
];
/** @param {string} s */
const plain = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
/** @param {string} topic */
const pictureOf = (topic) => (PICTURES.find(([words]) => words.test(plain(topic))) || [null, '📰'])[1];
/** Each topic's colour: the same one every day, unless one before it has that already. @param {string[]} topics @returns {Map<string, string>} */
function coloursFor(topics) {
  /** @type {Set<number>} */
  const used = new Set();
  return new Map(topics.map((topic) => {
    let n = Math.abs([...plain(topic)].reduce((sum, c) => (Math.imul(sum, 31) + (c.codePointAt(0) || 0)) | 0, 7)) % COLOURS.length;
    if (used.size === COLOURS.length) used.clear();
    while (used.has(n)) n = (n + 1) % COLOURS.length;
    used.add(n);
    const [from, to] = COLOURS[n];
    return [topic, `linear-gradient(135deg, ${from}, color-mix(in srgb, ${to} 62%, ${from}))`];
  }));
}
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** What each kind is called. @type {[Kind, string][]} */
const KINDS = [['day', 'Today'], ['week', 'Week'], ['month', 'Month']];
/** What an edition is about, by its day or what it covers. @param {{ at: string, kind: Kind, about: string | null }} e */
const nameOf = (e) => (e.kind === 'day' ? `${dateText(new Date(e.at), { weekday: 'long', day: 'numeric', month: 'long' })}, ${timeOf(e.at)}` : e.about || '');
/** @param {number} n @param {string} one @param {string} [many] */
const some = (n, one, many) => `${n} ${n === 1 ? one : many || `${one}s`}`;
/** @param {string} at */
const timeOf = (at) => formatTime(new Date(at), state.status?.timeFormat || '24h');

/** When something came out: "Today, 08:15", "Yesterday" or "Sunday 27 December". Only the day, when that's all that's known. @param {string | null} at */
function cameOut(at) {
  if (!at) return '';
  const whole = at.length > 10;
  const date = new Date(whole ? at : `${at}T12:00`);
  if (Number.isNaN(date.getTime())) return '';
  const days = Math.round((new Date().setHours(12, 0, 0, 0) - new Date(date).setHours(12, 0, 0, 0)) / 86400000);
  const day = days === 0 ? 'Today' : days === 1 ? 'Yesterday' : dateText(date, days < 300 ? { weekday: 'long', day: 'numeric', month: 'long' } : { day: 'numeric', month: 'long', year: 'numeric' });
  return whole ? `${day}, ${formatTime(date, state.status.timeFormat)}` : day;
}
/** The newest of a story's articles that says when it came out. @param {Story} s */
const newest = (s) => s.sources.filter((x) => x.at).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0] || null;
/** When and where a story came out. @param {Story} s */
const dated = (s) => { const from = newest(s); return from ? `${cameOut(from.at)} · ${from.from}` : ''; };
/** A story's picture, which goes if it can't be shown. @param {Story} s @param {string} kind */
const pictured = (s, kind) => (s.picture ? h('img', { class: kind, src: api.newsPictureSrc(s.picture), alt: '', loading: 'lazy', decoding: 'async', onError: (/** @type {Event} */ e) => /** @type {HTMLElement} */ (e.target).remove() }) : null);

/** Shows as many whole lines of a tile's story as fit, whatever size it is. */
const room = new ResizeObserver((all) => all.forEach(({ target, contentRect }) => {
  if (!target.isConnected) { room.unobserve(target); return; }
  const words = /** @type {HTMLElement} */ (target.firstElementChild);
  const line = parseFloat(getComputedStyle(words).lineHeight);
  if (line) words.style.webkitLineClamp = String(Math.max(1, Math.floor((contentRect.height + 2) / line)));
}));
/** As much of a story as there's room for. @param {Story} s */
function told(s) {
  const box = h('div', { class: 'news-told' }, h('p', null, (s.full || s.summary).replace(/\n/g, ' ')));
  room.observe(box);
  return box;
}

/** Where a source really is. @param {Source} s */
const placeOf = (s) => s.link || s.url;
/** The video this is on YouTube, if it is one. @param {string} url */
function youTubeId(url) {
  return /^https?:\/\/(?:(?:www\.|m\.)?youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/)|youtu\.be\/)([\w-]{11})(?![\w-])/.exec(url)?.[1] || null;
}
/** Whether what's behind a story is a video, by where it's from or its address. @param {Source} s */
const isVideo = (s) => s.from === 'YouTube' || !!youTubeId(placeOf(s)) || /\/videos?\/|\/vi-[a-z0-9]+/i.test(s.url);

/** An article or video, to open here or on a phone. @param {Source} source @param {() => void} open */
function lookFurther(source, open) {
  const code = qrCanvas(placeOf(source), 260);
  const video = isVideo(source);
  const overlay = /** @type {HTMLElement} */ (document.getElementById('overlay'));
  overlay.replaceChildren(h('div', { class: 'sheet' }, h('h2', null, source.title || source.from),
    h('p', { class: 'muted' }, `${[source.from, cameOut(source.at)].filter(Boolean).join(' · ')}. ${code ? `Open it here, or scan this to ${video ? 'watch' : 'read'} it on a phone.` : 'Its address is too long to scan.'}`),
    code ? h('div', { class: 'row news-code' }, h('div', { class: 'guest-qr' }, code)) : null,
    h('div', { class: 'row actions' },
      video && !youTubeId(placeOf(source)) ? h('button', { onClick: () => { closeOverlay(); searchYouTube(source.title); } }, '🔎 Find on YouTube') : null,
      h('span', { class: 'spacer' }), h('button', { onClick: closeOverlay }, 'Close'),
      h('button', { class: 'primary', onClick: () => { closeOverlay(); open(); } }, video ? '▶ Watch it here' : '📄 Read it here'))));
}

/** @param {HTMLElement} root */
export function renderNews(root) {
  const me = state.member;
  const body = h('div', { class: 'news-body' }, h('p', { class: 'muted' }, 'Loading…'));
  const bar = h('div', { class: 'topbar' });
  root.append(h('div', { class: 'screen' }, bar, body));
  bar.append(h('span', { class: 'title' }, 'Your news'));
  if (!me) {
    body.replaceChildren(empty('🔒', 'Everyone’s news is their own', 'Lock the screen and tap your picture to see yours.'));
    return undefined;
  }

  const [asked, reading, which] = state.part.split(':');
  /** @type {Kind} */
  let kind = asked === 'week' || asked === 'month' ? asked : 'day';
  let at = Math.max(0, (Number(asked) || 1) - 1); // NaN for week or month: the front page
  /** The story that's open: which of its page's it is. @type {number | null} */
  let open = null;
  /** Opened straight from the front page, so that's where ← goes. */
  let fromFront = false;
  let stopped = false;
  /** @type {News | null} */
  let news = null;
  let again = 0;
  /** @type {Map<string, string>} */
  let colours = new Map();

  /** @param {string} icon @param {string} title @param {string} detail @param {(Node | null)[]} [buttons] */
  function empty(icon, title, detail, buttons = []) {
    return h('div', { class: 'news-empty' }, h('div', { class: 'news-empty-icon' }, icon), h('h2', null, title), h('p', { class: 'muted' }, detail), h('div', { class: 'row' }, ...buttons));
  }

  // ---- reading aloud ----
  const sound = new Audio();
  /** What's being read: a new one stops the last. */
  let turn = 0;
  /** @type {{ page: number, story: number | null, full?: boolean } | null} */
  let playing = null;
  /** Whether the first words are still being made. */
  let waiting = false;
  /** How loud the tablet is, while something's read. @type {{ volume: number, muted: boolean } | null} */
  let level = null;
  const quiet = () => { turn++; sound.pause(); playing = null; waiting = false; };
  /** @param {number} by */
  const setLevel = (by) => {
    if (!level) return;
    level = { volume: Math.min(100, Math.max(0, level.volume + by)), muted: false };
    api.setSound(level.volume, false).catch((e) => toast(e.message));
    paint();
  };
  /** How loud it is, to turn up or down while it's read. */
  const loudness = () => (playing && level ? h('div', { class: 'news-loudness' }, h('button', { 'aria-label': 'Quieter', onClick: () => setLevel(-10) }, '🔉'),
    h('span', { class: level.muted || level.volume < 40 ? 'low' : '' }, level.muted ? 'Muted' : `${level.volume}%`), h('button', { 'aria-label': 'Louder', onClick: () => setLevel(10) }, '🔊')) : null);
  /** @param {string} wav @param {number} mine */
  const play = (wav, mine) => new Promise((done, fail) => {
    const ends = () => { sound.onended = sound.onpause = sound.onerror = null; };
    sound.onended = () => { ends(); done(null); };
    sound.onpause = () => { if (!sound.ended) { ends(); done(null); } };
    sound.onerror = () => { ends(); fail(new Error('That couldn’t be played.')); };
    if (mine !== turn) { ends(); done(null); return; }
    sound.src = `data:audio/wav;base64,${wav}`;
    sound.play().catch((e) => { ends(); if (mine === turn) fail(e); else done(null); });
  });

  /** Reads these one after another, turning to each page. @param {{ page: number, story: number | null, full?: boolean }[]} what */
  async function read(what) {
    quiet();
    const edition = news?.edition;
    if (!edition) return;
    const mine = turn;
    waiting = true;
    api.sound().then((s) => {
      if (mine !== turn) return;
      if (!s.available) toast('No speaker was found on this screen.');
      level = s;
      paint();
    }).catch(() => {});
    try {
      for (const one of what) {
        playing = one;
        if (one.page !== at) { at = one.page; open = null; }
        paint();
        const ask = (/** @type {number} */ part) => api.speakNews({ edition: edition.id, page: one.page + 1, story: one.story, part, full: !!one.full });
        // Once more if one piece fails, so a hiccup doesn't cut the reading short.
        const get = (/** @type {number} */ part) => ask(part).catch(() => (mine === turn ? ask(part) : { wav: '', parts: 1 }));
        let next = get(0);
        for (let part = 0, parts = 1; part < parts; part++) {
          const said = await next;
          if (mine !== turn) return;
          parts = said.parts;
          // The next piece is made while this one's playing, so there's no gap.
          if (part + 1 < parts) { next = get(part + 1); next.catch(() => {}); }
          resetIdle();
          if (waiting) { waiting = false; paint(); }
          await play(said.wav, mine);
          if (mine !== turn) return;
        }
      }
    } catch (e) { if (mine === turn) toast(/** @type {Error} */ (e).message); }
    if (mine === turn) { playing = null; waiting = false; paint(); }
  }
  /** A button that reads something out, or stops it. @param {string} label @param {boolean} on @param {() => { page: number, story: number | null, full?: boolean }[]} what @param {string} [kind] */
  const reader = (label, on, what, kind = 'news-read') => h('button', { class: on ? `${kind} on` : kind, onClick: () => { if (on) { quiet(); paint(); } else read(what()); } }, on ? (waiting ? '⏳ Getting ready… (stop)' : '⏹ Stop') : `🔊 ${label}`);

  // ---- the pages ----
  /** @param {number} to */
  function turnTo(to) {
    const pages = news?.pages || [];
    if (to < 0 || to >= pages.length || (to === at && open === null)) return;
    quiet();
    const forward = to > at;
    at = to;
    open = null;
    fromFront = false;
    paint(forward ? 'next' : 'back');
  }

  /** Opens a story in full. @param {number} page @param {number} story */
  function openStory(page, story) {
    quiet();
    fromFront = at === 0;
    at = page;
    open = story;
    paint('next');
  }
  /** ← goes from a story to where it was opened, from a topic to the front page, and only then to the screen before. */
  function backOne() {
    if (stopped || (open === null && at === 0)) return false;
    quiet();
    if (open === null || fromFront) at = 0;
    open = null;
    fromFront = false;
    paint('back');
    return true;
  }
  onBack(backOne);

  /** @param {number} page @param {number} story @param {Source} s @param {number} i */
  const further = (page, story, s, i) => lookFurther(s, () => {
    quiet();
    const edition = news?.edition;
    const id = youTubeId(placeOf(s));
    if (id) playOnYouTube('youtube', `yt:${id}`);
    else if (edition) { stopMedia(); openArticle({ edition: edition.id, page: page + 1, story, source: i }); }
    paint();
  });
  /** A story's source. @param {number} page @param {number} story */
  const source = (page, story) => (/** @type {Source} */ s, /** @type {number} */ i) => h('button', { class: 'news-source', onClick: () => further(page, story, s, i) }, h('span', null, `${isVideo(s) ? '▶' : '📄'} ${s.from || 'Source'}`), s.at ? h('small', null, cameOut(s.at)) : null);

  /** One topic on the front page: its main story, and the others' titles, each to open. @param {Topic} t @param {Page[]} pages @param {number} many @param {boolean} big it has the page's full height */
  function card(t, pages, many, big) {
    const first = pages.findIndex((p) => p.topic === t.topic);
    /** @param {number} n */
    const show = (n) => openStory(first + Math.floor(n / PER_PAGE), n % PER_PAGE);
    const [main, ...rest] = t.stories;
    // A big one has room for the start of the whole story, and for more of the others.
    const others = rest.slice(0, big ? 5 : 2);
    return h('div', { class: 'news-cell' }, h('section', { class: `news-card${big ? ' big' : ''}${main.picture ? ' pictured' : ''}`, style: { background: colours.get(t.topic) || '' } },
      h('span', { class: 'news-picture', 'aria-hidden': 'true' }, pictureOf(t.topic)),
      h('button', { class: 'news-card-top', onClick: () => turnTo(first) }, h('span', { class: 'news-topic' }, t.topic), h('small', null, `${some(t.stories.length, 'story', 'stories')} ›`)),
      h('button', { class: 'news-main', onClick: () => show(0) }, h('div', { class: 'news-top' }, h('div', null, h('b', null, main.title), dated(main) ? h('small', { class: 'news-date' }, dated(main)) : null), pictured(main, 'news-photo')),
        told(main)),
      others.length ? h('div', { class: 'news-others' }, ...others.map((s, i) => h('button', { onClick: () => show(i + 1) }, h('span', null, s.title), newest(s) ? h('small', null, cameOut(newest(s)?.at || null).split(',')[0]) : null))) : null));
  }

  /** A whole story, with who, where, when and why beside it. @param {Page} page @param {Story} s @param {number} i */
  function whole(page, s, i) {
    const on = !!playing && playing.story === i;
    const said = s.full ? s.full.split('\n') : [s.summary];
    return h('div', { class: 'news-whole' },
      h('div', { class: s.picture ? 'news-hero pictured' : 'news-hero', style: { background: colours.get(page.title) || '' } },
        h('span', { class: 'news-picture', 'aria-hidden': 'true' }, pictureOf(page.title)), pictured(s, 'news-photo'), h('span', { class: 'news-topic' }, page.title), h('b', null, s.title),
        dated(s) ? h('small', { class: 'news-date' }, dated(s)) : null, s.picture && s.pictureFrom ? h('small', { class: 'news-credit' }, `Picture: ${s.pictureFrom}`) : null),
      h('div', { class: 'news-columns' },
        h('article', { class: on ? 'news-story on' : 'news-story' }, ...said.map((p) => h('p', null, p)),
          s.brief ? h('p', { class: 'muted small-text' }, 'Only a line or two about this could be found, often because it’s a video. Open the source to see it for yourself.') : null),
        h('aside', { class: 'news-side' },
          s.facts?.length ? h('div', { class: 'news-facts' }, ...s.facts.map((f) => h('div', null, h('small', null, f.label), h('span', null, f.text)))) : null,
          h('div', { class: 'news-facts' }, h('div', null, h('small', null, s.sources.some(isVideo) ? 'Read or watch more' : 'Read more'), h('div', { class: 'news-sources' }, ...s.sources.slice(0, 6).map(source(at, i))))))));
  }

  /** @param {News} now @param {Page[]} pages */
  function front(now, pages) {
    const topics = now.edition?.topics || [];
    const found = topics.filter((t) => t.stories.length);
    const nothing = topics.filter((t) => !t.stories.length && !t.trouble).map((t) => t.topic);
    const missed = topics.filter((t) => t.trouble).map((t) => t.topic);
    return h('div', { class: 'news-front' },
      h('div', { class: `news-cards n${Math.min(found.length, 7)}` }, ...found.map((t, i) => card(t, pages, found.length, found.length < 3 || (found.length === 3 && i === 0)))),
      found.length ? null : empty('☕', now.edition?.kind === 'day' ? 'Nothing new today' : 'Nothing much happened', now.edition?.kind === 'day' ? 'There was nothing new about the things you follow.' : 'There was nothing to look back on.'),
      nothing.length && found.length ? h('p', { class: 'muted' }, `Nothing new: ${nothing.join(', ')}`) : null,
      missed.length ? h('p', { class: 'muted' }, `Couldn’t be checked: ${missed.join(', ')}`) : null);
  }

  /** @param {Page} page */
  function section(page) {
    return h('div', { class: 'news-section' },
      h('div', { class: 'news-hero', style: { background: colours.get(page.title) || '' } },
        h('span', { class: 'news-picture', 'aria-hidden': 'true' }, pictureOf(page.title)),
        h('span', { class: 'news-topic' }, page.first > 1 ? `${page.title}, continued` : page.title), h('b', null, page.headline)),
      h('div', { class: page.stories.length > 1 ? 'news-stories two' : 'news-stories' }, ...page.stories.map((s, i) => {
        const on = !!playing && playing.page === at && playing.story === i;
        return h('article', { class: on ? 'news-story on' : 'news-story' },
          h('button', { class: 'news-open', onClick: () => openStory(at, i) }, pictured(s, 'news-photo'), h('h2', null, s.title), dated(s) ? h('small', { class: 'news-date muted' }, dated(s)) : null, told(s), h('span', { class: 'news-more' }, s.full ? 'Read the whole story ›' : 'More about this ›')),
          h('div', { class: 'news-foot' }, h('div', { class: 'news-sources' }, ...s.sources.slice(0, 4).map(source(at, i))), reader('Read this', on, () => [{ page: at, story: i }])));
      })));
  }

  /** @param {'next' | 'back' | ''} [way] */
  function paint(way = '') {
    if (stopped || !news) return;
    const now = news;
    const pages = now.pages || [];
    at = Math.min(at, Math.max(0, pages.length - 1));
    const working = now.working;
    const setUp = h('button', { 'aria-label': 'What you follow', onClick: () => go('account', 'news') }, '⚙️');
    bar.replaceChildren(...[
      h('span', { class: 'title' }, 'Your news'),
      h('div', { class: 'choices news-kinds' }, ...KINDS.map(([id, label]) => h('button', { class: id === kind ? 'choice on' : 'choice', onClick: () => { if (id === kind && !which) return; quiet(); kind = id; at = 0; open = null; news = null; load(); } }, label))),
      now.edition ? h('span', { class: 'muted news-day' }, nameOf(now.edition)) : null,
      h('span', { class: 'spacer' }),
      working ? h('span', { class: 'muted' }, `Looking… ${working.done} of ${working.of}`) : null,
      now.edition && kind !== 'day' && now.canLookBack[kind] && !working ? h('button', { onClick: start }, '↻ Update') : null,
      now.editions.filter((e) => e.kind === kind).length > 1 ? h('button', { onClick: earlier }, '🗂️ Earlier') : null,
      setUp].filter((x) => x !== null));
    if (!now.edition && kind !== 'day' && !working && !now.trouble) {
      const ready = now.canLookBack[kind];
      body.replaceChildren(empty('🗓️', ready ? `Your ${kind} so far` : `Your ${kind} isn’t ready yet`,
        ready ? 'GrevMind can sum it up now from the news you’ve had each day.' : 'It’s made from each day’s news, so it needs two days or more.', [ready ? h('button', { class: 'primary', onClick: start }, 'Sum it up now') : null]));
      return;
    }
    if (!now.edition) {
      body.replaceChildren(working ? empty('🔎', working.kind === 'day' ? 'Putting your news together' : `Summing up your ${working.kind}`, `${working.done} of ${working.of} done. This can take a few minutes.`)
        : now.trouble ? empty('😕', 'Your news isn’t ready', now.trouble, [follows(now.settings) ? h('button', { class: 'primary', onClick: start }, 'Try again') : null])
          : follows(now.settings) ? empty('📰', now.settings.on ? `Your first news is due at ${timeText(now.settings.time)}` : 'Daily news is off', now.settings.on ? 'Or get it now: it takes a few minutes.' : 'Turn it on in your account settings, or get it just this once.', [h('button', { class: 'primary', onClick: start }, 'Get it now')])
            : empty('📰', 'Your own news, every day', 'Say what you want to follow, like a team, a hobby or a place. GrevMind looks it up and sums it up for you.', [h('button', { class: 'primary', onClick: () => go('account', 'news') }, 'Choose what to follow')]));
      return;
    }
    const page = pages[at];
    const story = open !== null && at > 0 ? page?.stories[open] : undefined;
    if (!story) open = null;
    const shown = open;
    const all = !!playing && playing.story === null && playing.page === at;
    const sheet = h('div', { class: `news-page ${way}` }, at === 0 ? front(now, pages) : story && shown !== null ? whole(page, story, shown) : section(page));
    if (story && shown !== null) {
      body.replaceChildren(sheet, h('div', { class: 'news-turn' }, h('button', { onClick: backOne }, fromFront ? '← Your news' : `← ${page.title}`), h('span', { class: 'spacer' }), loudness(),
        story.sources.length ? h('button', { onClick: () => further(at, shown, story.sources[0], 0) }, isVideo(story.sources[0]) ? '▶ Watch the video' : '📄 See the article') : null,
        reader('Read this story', !!playing && playing.story === shown, () => [{ page: at, story: shown, full: true }], 'news-read big')));
      return;
    }
    body.replaceChildren(sheet, h('div', { class: 'news-turn' },
      h('button', { 'aria-label': 'Page before', disabled: at === 0, onClick: () => turnTo(at - 1) }, '◀'),
      h('div', { class: 'news-dots' }, ...(pages.length > 12 ? [h('span', { class: 'muted' }, `Page ${at + 1} of ${pages.length}`)]
        : pages.map((p, i) => h('button', { class: i === at ? 'on' : '', 'aria-label': `Page ${i + 1}: ${p.title}`, onClick: () => turnTo(i) }, h('i'))))),
      loudness(),
      reader(at === 0 ? 'Read the headlines' : 'Read this page', all, () => [{ page: at, story: null }], 'news-read big'),
      playing ? null : h('button', { onClick: () => read(pages.map((_, i) => ({ page: i, story: null })).slice(at)) }, at === 0 ? 'Read it all' : 'Read from here'),
      h('button', { 'aria-label': 'Next page', disabled: at >= pages.length - 1, onClick: () => turnTo(at + 1) }, '▶')));
  }

  // A swipe turns the page.
  /** @type {[number, number] | null} */
  let from = null;
  body.addEventListener('touchstart', (e) => { from = e.touches.length === 1 ? [e.touches[0].clientX, e.touches[0].clientY] : null; }, { passive: true });
  body.addEventListener('touchend', (e) => {
    if (!from) return;
    const [x, y] = [e.changedTouches[0].clientX - from[0], e.changedTouches[0].clientY - from[1]];
    from = null;
    if (Math.abs(x) <= 90 || Math.abs(x) <= Math.abs(y) * 2) return;
    if (open !== null) { if (x > 0) backOne(); } else turnTo(at + (x < 0 ? 1 : -1));
  }, { passive: true });

  /** The others of this kind that are kept. */
  function earlier() {
    const overlay = /** @type {HTMLElement} */ (document.getElementById('overlay'));
    overlay.replaceChildren(h('div', { class: 'sheet' }, h('h2', null, 'Earlier news'), h('div', { class: 'news-earlier' }, ...(news?.editions || []).filter((e) => e.kind === kind).map((e) =>
      h('button', { class: e.id === news?.edition?.id ? 'choice on' : 'choice', onClick: () => { closeOverlay(); quiet(); at = 0; open = null; load(e.id); } }, nameOf(e)))),
      h('div', { class: 'row actions' }, h('span', { class: 'spacer' }), h('button', { onClick: closeOverlay }, 'Close'))));
  }

  async function start() {
    try { await api.runNews(kind); } catch (e) { toast(/** @type {Error} */ (e).message); }
    load();
  }

  /** @param {string} [id] */
  async function load(id) {
    clearTimeout(again);
    try {
      const was = news;
      const wanted = kind;
      const now = /** @type {News} */ (await api.news(id, kind));
      if (stopped || wanted !== kind) return;
      if (id && now.edition) kind = now.edition.kind;
      // A new one came while an older one was being looked at: it waits under Earlier.
      const same = !!was && was.edition?.id === now.edition?.id;
      news = now;
      colours = coloursFor((now.edition?.topics || []).filter((t) => t.stories.length).map((t) => t.topic));
      if (was && !same && !id) { quiet(); at = 0; open = null; }
      if (!same || !playing) paint();
    } catch (e) { if (!news) body.replaceChildren(empty('😕', 'Your news couldn’t be opened', /** @type {Error} */ (e).message)); }
    if (!stopped && news?.working) again = window.setTimeout(() => load(id), 4000);
  }

  load(which).then(() => {
    if (stopped || reading !== 'read' || !news?.pages) return;
    state.part = asked; // coming back to it later doesn't read it out again
    read([{ page: at, story: null }]);
  });
  return () => { stopped = true; clearTimeout(again); quiet(); };
}

/** @param {string} time HH:mm */
const timeText = (time) => formatTime(new Date(`2000-01-01T${time}`), state.status?.timeFormat || '24h');

/** Whether they follow anything. @param {Settings} s */
const follows = (s) => !!(s.topics?.length || s.groups?.length);

/**
 * What was typed, one or a whole list: commas, new lines or full stops between, and "Gaming: CS2, Palworld" for a group.
 * @param {string} text @returns {{ words: string[], groups: Group[] }}
 */
export function readList(text) {
  // A full stop ends one, but not in "St. Ives" or "J. Cole".
  /** @param {string} s */
  const split = (s) => s.split(/[,;]|(?<!(?:^|[\s.])(?:\p{L}|St|Dr|Mr|Mrs|Ms|vs))\.(?=\s|$)/u).map((x) => x.trim()).filter(Boolean);
  /** @type {{ words: string[], groups: Group[] }} */
  const found = { words: [], groups: [] };
  for (const line of text.split('\n')) {
    const named = line.match(/^\s*([^:,;]{2,40}):\s*(.*)$/);
    if (named) found.groups.push({ name: named[1].trim(), topics: split(named[2]) }); else found.words.push(...split(line));
  }
  return found;
}

/** Account settings: whether you want it, when, and what about. Saved as it's changed. */
export function newsCard() {
  const card = h('div', { class: 'card' }, h('h2', null, 'Your news'), h('p', { class: 'muted' }, 'Loading…'));
  /** @type {News} */
  let news;
  /** @param {Partial<Settings>} change */
  const save = async (change) => {
    try { news.settings = await api.saveNews({ ...news.settings, ...change }); } catch (e) { toast(/** @type {Error} */ (e).message); }
    paint();
  };
  const run = async () => {
    try { await api.runNews(); go('news'); } catch (e) { toast(/** @type {Error} */ (e).message); }
  };
  const paint = () => {
    const { on, time, topics, daily, weekly, weekDay, monthly } = news.settings;
    const mine = topics || [];
    const groups = news.settings.groups || [];
    /** Puts more in: into a group, or by themselves, and any groups named in the list. @param {string} text @param {Group} [into] */
    const add = (text, into) => {
      const more = readList(text);
      const next = groups.map((g) => ({ ...g, topics: [...g.topics, ...(g === into ? more.words : [])] }));
      for (const g of more.groups) {
        const same = next.find((n) => plain(n.name) === plain(g.name));
        if (same) same.topics.push(...g.topics); else next.push(g);
      }
      if (more.words.length || more.groups.length) save({ topics: into ? mine : [...mine, ...more.words], groups: next });
    };
    const word = textField({ value: '', placeholder: 'Add one, or a whole list with commas', multiline: true, maxLength: 4000, onChange: (v) => add(v) });
    /** @param {string} t @param {() => void} remove */
    const chip = (t, remove) => h('button', { class: 'choice', 'aria-label': `Stop following ${t}`, onClick: remove }, `${pictureOf(t)} ${t}  ✕`);
    /** @param {Group} g */
    const groupBox = (g) => h('div', { class: 'news-group' },
      h('div', { class: 'row' }, h('b', null, `${pictureOf(g.name)} ${g.name}`), h('span', { class: 'spacer' }),
        h('button', { 'aria-label': `Rename ${g.name}`, onClick: () => openKeyboard({ value: g.name, title: 'What should it be called?', maxLength: 40, onDone: (v) => { if (v.trim()) save({ groups: groups.map((x) => (x === g ? { ...g, name: v.trim() } : x)) }); } }) }, '✏️'),
        // Nothing is lost: they go back to being followed by themselves.
        h('button', { 'aria-label': `Ungroup ${g.name}`, onClick: () => save({ groups: groups.filter((x) => x !== g), topics: [...mine, ...g.topics] }) }, 'Ungroup')),
      h('div', { class: 'news-words' }, ...g.topics.map((t) => chip(t, () => save({ groups: groups.map((x) => (x === g ? { ...g, topics: g.topics.filter((y) => y !== t) } : x)) }))),
        h('button', { class: 'choice', onClick: () => openKeyboard({ title: `Add to ${g.name}, with commas between`, multiline: true, maxLength: 4000, onDone: (v) => add(v, g) }) }, '＋ Add')));
    /** A new group, from the ones followed already, typed ones, or both. */
    const newGroup = () => {
      const overlay = /** @type {HTMLElement} */ (document.getElementById('overlay'));
      /** @type {Set<string>} */
      const chosen = new Set();
      let name = '';
      let typed = '';
      const show = () => overlay.replaceChildren(h('div', { class: 'sheet' }, h('h2', null, 'New group'),
        h('p', { class: 'muted' }, 'A group is one section of your news, with only the best stories about anything in it.'),
        field(name, 'Its name, like Gaming', 40, (v) => { name = v.trim(); }),
        mine.length ? h('div', { class: 'news-words news-pick' }, ...mine.map((t) => h('button', { class: chosen.has(t) ? 'choice on' : 'choice', onClick: (/** @type {Event} */ e) => { if (!chosen.delete(t)) chosen.add(t); /** @type {HTMLElement} */ (e.currentTarget).classList.toggle('on', chosen.has(t)); } }, t))) : null,
        field(typed, mine.length ? 'Add more, with commas between' : 'What’s in it, with commas between', 4000, (v) => { typed = v; }),
        h('div', { class: 'row actions' }, h('span', { class: 'spacer' }), h('button', { onClick: closeOverlay }, 'Cancel'), h('button', { class: 'primary', onClick: () => {
          const topics = [...chosen, ...readList(typed).words];
          if (!name || !topics.length) { toast(name ? 'Put something in it first.' : 'Give it a name first.'); return; }
          if (groups.some((g) => plain(g.name) === plain(name))) { toast(`There’s already a group called ${name}.`); return; }
          closeOverlay();
          save({ groups: [...groups, { name, topics }], topics: mine.filter((t) => !chosen.has(t)) });
        } }, 'Make it'))));
      // The keyboard takes the sheet's place, so the sheet comes back when it's done.
      /** @param {string} value @param {string} title @param {number} maxLength @param {(v: string) => void} done */
      const field = (value, title, maxLength, done) => h('button', { class: value ? 'field' : 'field placeholder', onClick: () => openKeyboard({ value, title, maxLength, multiline: maxLength > 100, onDone: (v) => { done(v); show(); }, onCancel: show }) }, value || title);
      show();
    };
    card.replaceChildren(...[
      h('h2', null, 'Your news'),
      h('p', { class: 'muted' }, 'GrevMind looks up the things you follow each day and sums up what’s new. Only you see it, once you’ve unlocked.'),
      news.connected ? null : h('p', { class: 'muted' }, '⚠️ GrevMind isn’t connected, so it can’t be put together yet. An admin can connect it in Settings.'),
      h('div', { class: 'choices' }, ...[true, false].map((is) => h('button', { class: is === on ? 'choice on' : 'choice', onClick: () => save({ on: is }) }, is ? 'On' : 'Off'))),
      h('h3', null, 'What you follow'),
      ...groups.map(groupBox),
      mine.length && groups.length ? h('p', { class: 'muted' }, 'By themselves, each with its own section') : null,
      mine.length ? h('div', { class: 'news-words' }, ...mine.map((t) => chip(t, () => save({ topics: mine.filter((x) => x !== t) })))) : null,
      word.el,
      h('div', { class: 'row' }, h('button', { onClick: newGroup }, '🗂️ New group'), mine.length > 8 ? h('span', { class: 'muted small-text' }, 'With this many, groups are quicker and repeat less.') : null),
      h('p', { class: 'muted small-text' }, 'A name or a few words works best. For a group, start a line with its name, like “Gaming: CS2, Palworld”. What you type here is searched for on the web, so leave out anything private.'),
      on ? h('h3', null, 'What you’d like') : null,
      on ? h('div', { class: 'choices' }, ...(/** @type {[string, boolean, Partial<Settings>][]} */ ([['Every day', daily, { daily: !daily }], ['Every week', weekly, { weekly: !weekly }], ['Every month', monthly, { monthly: !monthly }]]))
        .map(([label, is, change]) => h('button', { class: is ? 'choice on' : 'choice', onClick: () => save(change) }, `${is ? '✓ ' : ''}${label}`))) : null,
      on && (weekly || monthly) ? h('p', { class: 'muted small-text' }, `The week’s and month’s are made from each day’s news${daily ? '' : ', so it’s still looked up daily, without telling you'}.${monthly ? ' The month’s is ready on the 1st.' : ''}`) : null,
      on && weekly ? h('h3', null, 'The week’s is ready on') : null,
      on && weekly ? h('div', { class: 'choices' }, ...[1, 2, 3, 4, 5, 6, 0].map((d) => h('button', { class: d === weekDay ? 'choice on' : 'choice', onClick: () => save({ weekDay: d }) }, DAYS[d]))) : null,
      on ? h('h3', null, 'Ready at about') : null,
      on ? timeField({ title: 'Ready at about', value: time, onChange: (v) => { if (v) { clearTimeout(waiting); news.settings.time = v; waiting = window.setTimeout(() => save({ time: v }), 600); } } }) : null,
      on ? h('p', { class: 'muted small-text' }, `It starts then, and takes about five minutes for each group, and three or four for each thing by itself.${follows(news.settings) ? '' : ' Add something first.'}`) : null,
      h('div', { class: 'row' }, h('button', { class: 'primary', disabled: !follows(news.settings) || !news.connected, onClick: run }, '🔎 Get it now'), h('button', { onClick: () => go('news') }, '📰 Open my news'))].filter((x) => x !== null));
  };
  let waiting = 0;
  api.news().then((/** @type {News} */ now) => { news = now; paint(); }).catch((e) => { card.replaceChildren(h('h2', null, 'Your news'), h('p', { class: 'muted' }, e.message)); });
  return card;
}
