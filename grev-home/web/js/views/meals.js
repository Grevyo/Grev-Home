// @ts-check
// Meals: the next week's plan and what needs doing for it, the family's own meals, recipes from other websites, and cooking.
import { api } from '../api.js';
import { h, toast, openKeyboard, textField, dateText, folds, formatTime, closeOverlay } from '../ui.js';
import { state, go, onBack, refreshStatus } from '../main.js';
import { startOfDay, addDays, dayKey } from '../cal.js';
import { numberField, timeField } from '../pickers.js';
import { emojiChoices } from '../emoji.js';
import { dishIcon } from '../tiles.js';
import { openMade } from './made.js';
import { startTimer } from './kitchen.js';

/** @typedef {{ line: string, name: string, state: 'have' | 'low' | 'short' | 'out' | 'unknown', left: number | null, unit: string, listed: boolean }} Need */
/** @typedef {{ day: string, slot: string, text: string, made: boolean, recipeId: string | null, emoji: string | null, photo: string | null, needs: Need[], defrost: string[] }} Meal */
/** @typedef {{ id?: string, title: string, emoji?: string, photo?: string | null, serves?: string | null, time?: string | null, link?: string, site?: string, ingredients: string[], steps: string[] }} Recipe without an id until it's saved */
/** @typedef {{ day: string, slot: string }} Place */

const SLOTS = [['breakfast', 'Breakfast'], ['lunch', 'Lunch'], ['dinner', 'Dinner']];
const PICTURES = ['🍝', '🍛', '🥘', '🍲', '🍕', '🌮', '🍜', '🥗', '🍔', '🌭', '🍗', '🥩', '🐟', '🍳', '🥧', '🥪', '🥞', '🥣', '🍰', '🍽️'];
const SEARCHES = ['Chicken', 'Mince', 'Pasta', 'Curry', 'Fish', 'Sausages', 'Slow cooker', 'Vegetarian', 'Soup', 'Pie', 'Pancakes', 'Cake'];
const FANCIES = ['Something quick', 'Slow cooker', 'Vegetarian', 'Comfort food', 'Healthy', 'Kids’ favourite'];
const NOT_FOOD = ['toiletries', 'baby', 'cleaning', 'laundry', 'medicine', 'pets'];

/** @param {Need} n whether there isn't enough of it */
const short = (n) => n.state === 'out' || n.state === 'short' || n.state === 'low';
/** @param {Need} n */
const stateOf = (n) => (n.state === 'have' ? '' : n.state === 'unknown' ? 'Not in Home supplies' : n.state === 'out' ? 'None left'
  : n.state === 'short' ? `Only ${n.left}${n.unit ? ` ${n.unit}` : ''} left for this` : 'Running low');
const today = () => dayKey(new Date());
const tomorrow = () => dayKey(addDays(startOfDay(new Date()), 1));
/** "today", "tomorrow" or "on Tuesday". @param {string} day */
const onDay = (day) => (day === today() ? 'today' : day === tomorrow() ? 'tomorrow' : `on ${new Date(`${day}T12:00`).toLocaleDateString('en-GB', { weekday: 'long' })}`);
/** "dinner tonight", "lunch on Tuesday". @param {Place} p */
const placeName = ({ day, slot }) => (slot === 'dinner' && day === today() ? 'dinner tonight' : `${slot} ${onDay(day)}`);
/** @param {string[]} names */
const several = (names) => {
  const each = [...new Set(names)];
  return each.length > 4 ? `${each.slice(0, 3).join(', ')} and ${each.length - 3} more` : each.join(', ');
};
const me = () => (state.member ? state.member.grevId : null);

/** @param {any} r @returns {Recipe} */
const fromRecord = (r) => ({ id: r.id, title: r.title, emoji: r.extra.emoji, photo: r.extra.photo, serves: r.extra.serves, time: r.extra.time, link: r.extra.link,
  ingredients: (r.body || '').split('\n').filter((/** @type {string} */ l) => l.trim()), steps: (r.extra.method || '').split('\n').filter((/** @type {string} */ l) => l.trim()) });

/** Its photo, or a picture of something like it. @param {{ title: string, emoji?: string | null, photo?: string | null }} dish */
const picture = ({ title, emoji, photo }) => h('span', { class: 'dish' }, emoji || dishIcon(title),
  photo ? h('img', { src: photo, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onError: (/** @type {Event} */ e) => /** @type {Element} */ (e.target).remove() }) : '');

/** The times in a step, for its timers: "simmer for 20-25 minutes" is 25. @param {string} step @returns {number[]} minutes */
function timesIn(step) {
  const found = [...step.matchAll(/(\d+(?:\.\d+)?)\s*(½)?(?:\s*(?:-|–|to)\s*(\d+))?[\s-]*(hours?|hrs?|minutes?|mins?)\b(?:\s*(?:and\s*)?(\d+)\s*(?:minutes?|mins?)\b)?/gi)]
    .map((m) => Math.round((Number(m[3] || m[1]) + (m[2] ? 0.5 : 0)) * (/^h/i.test(m[4]) ? 60 : 1) + Number(m[5] || 0)));
  return [...new Set(found)].filter((n) => n > 0 && n <= 24 * 60).slice(0, 4);
}

/** @param {HTMLElement} root */
export function renderMeals(root) {
  let tab = state.part || 'plan';
  let start = startOfDay(new Date());
  /** Where the next meal chosen goes. @type {Place | null} */
  let place = null;
  /** The meal that's waiting to be put on a day. @type {Recipe | null} */
  let holding = null;
  /** What's open instead of the tabs closes with this. @type {(() => void) | null} */
  let leave = null;
  /** @type {Recipe[]} */
  let ours = [];
  const search = { words: '', reached: true, busy: false, /** @type {{ title: string, link: string, site: string, photo: string | null }[] | null} */ found: null };
  let drawing = 0;

  const tabs = h('div', { class: 'segmented' });
  const body = h('div', { class: 'organiser-body' });
  /** @param {unknown} e */
  const fail = (e) => toast(/** @type {Error} */ (e).message);
  /** For a button: says what went wrong. @param {() => Promise<unknown>} run */
  const act = (run) => async () => { try { await run(); } catch (e) { fail(e); } };
  /** @param {string} name @param {...(Node | string)} content */
  const page = (name, ...content) => { body.replaceChildren(h('div', { class: `meals ${name}` }, ...content)); body.scrollTop = 0; };
  /** Gets what a page needs, unless another has been opened since. @param {() => Promise<any>} get @returns {Promise<any>} */
  const load = async (get) => {
    const mine = ++drawing;
    try { const got = await get(); return mine === drawing && body.isConnected ? got : null; } catch (e) {
      if (mine === drawing) { fail(e); if (leave) leave(); }
      return null;
    }
  };
  const loadOurs = async () => { ours = (await api.records('recipe')).records.map((/** @type {any} */ x) => fromRecord(x.record)); };
  /** @param {string} title */
  const named = (title) => ours.find((r) => r.title.toLowerCase() === title.trim().toLowerCase());

  function paint() {
    leave = null;
    state.part = tab;
    tabs.replaceChildren(...[['plan', '📅 Plan'], ['tomorrow', '🌙 Tomorrow'], ['ours', '📖 Our meals'], ['find', '🔎 Find recipes']].map(([id, label]) =>
      h('button', { class: tab === id ? 'active' : '', onClick: () => show(id) }, label)));
    if (tab === 'plan') paintPlan(); else if (tab === 'tomorrow') { place = null; paintTomorrow(); } else if (tab === 'ours') paintOurs(); else paintFind();
  }
  /** @param {string} to */
  function show(to) { tab = to; paint(); }
  /** A page in place of the tabs, until what's on it is here. @param {string} words @param {() => void} close */
  const opening = (words, close) => { leave = close; page('', h('p', { class: 'muted' }, words)); };

  /** What's being chosen, at the top of the page. @returns {HTMLElement | ''} */
  const banner = () => {
    const cancel = h('button', { class: 'ghost', onClick: () => { place = null; holding = null; show('plan'); } }, 'Cancel');
    if (holding) return h('div', { class: 'meal-banner' }, h('b', null, `Tap where ${holding.title} goes`), h('span', { class: 'spacer' }), cancel);
    if (!place) return '';
    const at = place;
    return h('div', { class: 'meal-banner' }, h('b', null, `What’s for ${placeName(at)}?`), h('span', { class: 'spacer' }),
      h('button', { onClick: () => openKeyboard({ title: 'What is it? e.g. Takeaway', maxLength: 80, onDone: (v) => { if (v.trim()) put(v.trim(), at); } }) }, '⌨️ Just type it'), cancel);
  };

  /** Plans a meal, and says straight away if something for it is missing. @param {string} title @param {Place} at */
  async function put(title, at) {
    try {
      await api.setMeal(at.day, at.slot, title);
      place = null;
      holding = null;
      tab = 'plan';
      const [{ meals }] = await Promise.all([api.mealPlan(at.day, 1), loadOurs()]);
      const meal = /** @type {Meal[]} */ (meals).find((m) => m.slot === at.slot);
      paint();
      if (meal && meal.needs.some((n) => n.state !== 'have')) openMeal(meal); else toast(`${title} is for ${placeName(at)}`);
    } catch (e) { fail(e); }
  }

  /** @param {string[]} lines */
  const buy = async (lines) => {
    const { added } = await api.needMeal(lines, me());
    toast(added.length ? `On the shopping list: ${several(added)}` : 'It’s on the shopping list already');
  };

  // ---- the plan ---------------------------------------------------------------------------------

  async function paintPlan() {
    const got = await load(() => Promise.all([api.mealPlan(dayKey(start), 7), loadOurs()]));
    if (!got) return;
    /** @type {{ meals: Meal[], useUp: { name: string, expires: string, recipe: string | null }[], packed: { day: string, who: string[] }[] }} */
    const { meals, useUp, packed } = got[0];
    const days = Array.from({ length: 7 }, (_, i) => dayKey(addDays(start, i)));
    /** Who takes a packed lunch. @param {string} day */
    const boxes = (day) => {
      const who = packed.find((p) => p.day === day)?.who || [];
      return who.length ? h('span', { class: 'meal-note muted' }, `🥪 ${who.map((id) => state.status?.members.find((m) => m.grevId === id)?.name).filter(Boolean).join(', ')}`) : '';
    };
    /** @param {Meal} m */
    const note = (m) => {
      if (m.made) return h('span', { class: 'meal-note ok-text' }, '✅ Made');
      const wanted = m.needs.filter((n) => n.state !== 'have' && !n.listed);
      const bad = wanted.filter(short).length;
      if (bad) return h('span', { class: 'meal-note warn-text' }, `⚠️ ${bad} needed`);
      if (wanted.length) return h('span', { class: 'meal-note muted' }, `❔ ${wanted.length} to check`);
      if (m.needs.some((n) => n.state !== 'have')) return h('span', { class: 'meal-note muted' }, '🛒 On the list');
      return m.needs.length ? h('span', { class: 'meal-note ok-text' }, '✓ Got it all') : '';
    };
    const grid = h('div', { class: 'meal-week' }, ...days.map((day) => {
      const date = new Date(`${day}T12:00`);
      return h('div', { class: day === today() ? 'meal-col today' : 'meal-col' },
        h('div', { class: 'meal-date' }, h('b', null, day === today() ? 'Today' : date.toLocaleDateString('en-GB', { weekday: 'short' })), dateText(date, { day: 'numeric', month: 'short' })),
        ...SLOTS.map(([slot, label]) => {
          const meal = meals.find((m) => m.day === day && m.slot === slot);
          const tap = () => {
            if (holding) put(holding.title, { day, slot });
            else if (meal) openMeal(meal);
            else { place = { day, slot }; show('ours'); }
          };
          return h('button', { class: meal ? 'meal-card' : 'meal-card free', onClick: tap }, h('small', null, label),
            ...(meal ? [slot === 'dinner' ? picture({ ...meal, title: meal.text }) : '', h('span', { class: 'meal-name' }, meal.text), note(meal)] : [h('span', { class: 'plus' }, '+')]), slot === 'lunch' ? boxes(day) : '');
        }));
    }));

    /** @param {string} icon @param {string} what @param {string} why @param {string} [label] @param {() => void} [tap] */
    const job = (icon, what, why, label, tap) => h('div', { class: 'meal-job' }, h('span', { class: 'job-icon' }, icon), h('div', null, h('b', null, what), h('span', { class: 'muted' }, why)),
      tap ? h('button', { onClick: tap }, label) : '');
    const again = (/** @type {() => Promise<unknown>} */ change) => act(async () => { await change(); if (tab === 'plan' && !leave) paintPlan(); });
    const ahead = meals.filter((m) => m.day >= today() && !m.made);
    const soon = days.filter((d) => d === today() || d === tomorrow());
    const jobs = [];
    const tonight = ahead.find((m) => m.day === today() && m.slot === 'dinner');
    const recipe = tonight && ours.find((r) => r.id === tonight.recipeId);
    if (recipe) jobs.push(job('👩‍🍳', `Cook ${recipe.title}`, 'For dinner tonight', 'Start', () => cook(recipe, tonight)));
    for (const day of soon) {
      if (!meals.some((m) => m.day === day && m.slot === 'dinner')) jobs.push(job('🍽️', `Choose ${placeName({ day, slot: 'dinner' })}`, 'Nothing’s planned', 'Choose', () => { place = { day, slot: 'dinner' }; show('ours'); }));
    }
    for (const m of ahead) if (m.defrost.length && soon.includes(m.day)) jobs.push(job('🧊', `Take ${several(m.defrost)} out of the freezer ${m.day === today() ? 'now' : 'tonight'}`, `${m.text}, ${placeName(m)}`));
    for (const m of ahead) {
      const wanted = m.needs.filter((n) => n.state !== 'have' && !n.listed);
      const [bad, check] = [wanted.filter(short), wanted.filter((n) => !short(n))];
      if (bad.length) jobs.push(job('⚠️', `Buy ${several(bad.map((n) => n.name))}`, `${m.text}, ${placeName(m)}`, '🛒 Add to shopping', again(() => buy(bad.map((n) => n.line)))));
      if (check.length) jobs.push(job('❔', `Check you have ${several(check.map((n) => n.name))}`, `${m.text}, ${placeName(m)}`, 'Check', () => openMeal(m)));
    }
    for (const u of useUp) {
      const own = u.recipe && named(u.recipe);
      jobs.push(job('⏳', `Use up ${u.name}`, u.expires < today() ? 'Past its date' : `Its date is ${onDay(u.expires).replace('on ', '')}`, own ? own.title : '🔎 Find a recipe',
        () => { if (own) openRecipe(own); else { search.words = u.name; show('find'); find(); } }));
    }
    const missing = ahead.flatMap((m) => m.needs).filter((n) => n.state !== 'have' && !n.listed);

    page('plan-page', banner(),
      h('div', { class: 'row' },
        h('button', { class: 'round', 'aria-label': 'The week before', onClick: () => { start = addDays(start, -7); paintPlan(); } }, '‹'),
        h('b', null, `${dateText(start, { day: 'numeric', month: 'short' })} to ${dateText(addDays(start, 6), { day: 'numeric', month: 'short' })}`),
        h('button', { class: 'round', 'aria-label': 'The week after', onClick: () => { start = addDays(start, 7); paintPlan(); } }, '›'),
        dayKey(start) === today() ? '' : h('button', { onClick: () => { start = startOfDay(new Date()); paintPlan(); } }, 'Today'),
        h('span', { class: 'spacer' }),
        ours.length ? h('button', { onClick: again(async () => {
          const { added } = await api.fillMeals(dayKey(start), 'dinner');
          toast(added.length ? `Planned ${added.length} ${added.length === 1 ? 'dinner' : 'dinners'}` : 'Every dinner is planned already');
        }) }, '🎲 Fill empty dinners') : ''),
      h('div', { class: 'plan-body' }, grid,
        h('div', { class: 'card meal-jobs' }, h('h2', null, 'What needs doing'),
          h('div', { class: 'job-list' }, ...(jobs.length ? jobs : [h('p', { class: 'muted' }, 'Nothing for now.')])),
          missing.length ? h('button', { class: 'primary', onClick: again(() => buy(missing.map((n) => n.line))) }, '🛒 Add everything missing') : '')));
  }

  // ---- tomorrow, from what's in the house ----------------------------------------------------------

  let fancy = '';
  /** @param {string} [like] */
  async function look(like) {
    try { await api.findTomorrowMeals(like || undefined); } catch (e) { fail(e); }
    if (tab === 'tomorrow' && !leave && body.isConnected) paintTomorrow();
  }

  async function paintTomorrow() {
    /** @typedef {{ title: string, recipeId: string | null, link: string | null, site: string | null, photo: string | null, emoji: string | null, time: string | null, have: number, of: number, missing: string[], uses: string[], defrost: string[], why: string | null, prep: string | null }} Idea */
    /** @type {{ state: string, day: string, step: string | null, like: string | null, planned: Meal | null, ideas: Idea[] | null, note: string | null, byAi: boolean } | null} */
    const now = await load(async () => { const [got] = await Promise.all([api.tomorrowMeals(), loadOurs()]); return got; });
    if (!now) return;
    const working = now.state === 'working';
    const at = { day: now.day, slot: 'dinner' };
    /** @param {Idea} i */
    const open = async (i) => {
      place = at;
      const own = ours.find((r) => r.id === i.recipeId);
      if (own) openRecipe(own); else if (i.link) read(i.link);
    };
    /** @param {Idea} i */
    const card = (i) => h('div', { class: 'card idea' },
      h('button', { class: 'idea-open', onClick: () => open(i) }, picture(i), h('b', { class: 'meal-name' }, i.title)),
      h('span', { class: 'meal-note muted' }, [i.site || 'One of ours', i.time].filter(Boolean).join(' · ')),
      i.why ? h('p', null, i.why) : '',
      h('div', { class: 'idea-facts' },
        h('span', { class: i.missing.length ? '' : 'ok-text' }, i.missing.length ? `🥕 Have ${i.have} of ${i.of}. Not in: ${several(i.missing)}` : '✓ You have it all'),
        i.uses.length ? h('span', { class: 'warn-text' }, `⏳ Uses up ${several(i.uses)}`) : '',
        i.defrost.length ? h('span', null, `🧊 Take out of the freezer tonight: ${several(i.defrost)}`) : '',
        i.prep ? h('span', null, `🌙 Tonight: ${i.prep}`) : ''),
      h('button', { class: 'primary', onClick: () => open(i) }, 'See the recipe'));
    const time = state.status && state.status.mealIdeas;
    const p = now.planned;
    const todo = p ? [p.defrost.length ? `🧊 Take ${several(p.defrost)} out of the freezer tonight` : '', p.needs.some((n) => short(n) && !n.listed) ? `⚠️ Buy ${several(p.needs.filter((n) => short(n) && !n.listed).map((n) => n.name))}` : ''].filter(Boolean) : [];
    page('tomorrow-page',
      h('div', { class: 'row' }, h('span', { class: 'muted' }, 'Dinner ideas from what’s in Home supplies, with anything near its date first.'), h('span', { class: 'spacer' }),
        h('button', { onClick: chooseTime }, time && time.on ? `⏰ Every evening at ${formatTime(new Date(`2000-01-01T${time.time}`), state.status ? state.status.timeFormat : '24h')}` : '⏰ Not automatic')),
      p ? h('div', { class: todo.length ? 'meal-banner' : 'meal-banner good' }, h('div', null, h('b', null, `${p.made ? '✅' : '🍽️'} Dinner tomorrow: ${p.text}`), ...todo.map((t) => h('div', { class: 'meal-note' }, t))), h('span', { class: 'spacer' }), h('button', { onClick: () => openMeal(p) }, 'Open')) : '',
      working ? h('div', { class: 'card idea-working' }, h('b', null, now.step || 'Looking…'), h('p', { class: 'muted' }, 'This can take a minute or two. You can leave this page and come back.'))
        : h('div', { class: 'row idea-ask' },
          textField({ value: fancy, placeholder: 'What do you fancy? (or leave it empty)', maxLength: 80, onChange: (v) => { fancy = v.trim(); } }).el,
          h('button', { class: 'primary', onClick: () => look(fancy) }, now.ideas && now.ideas.length ? '🔄 Find others' : '✨ Find ideas')),
      working ? '' : h('div', { class: 'choices' }, ...FANCIES.map((f) => h('button', { class: f === now.like ? 'choice on' : 'choice', onClick: () => { fancy = f; look(f); } }, f))),
      working || !now.note ? '' : h('p', null, now.note),
      working ? '' : h('div', { class: 'ideas' }, ...(now.ideas || []).map(card)));
    if (working) { const mine = drawing; setTimeout(() => { if (mine === drawing && tab === 'tomorrow' && !leave && body.isConnected) paintTomorrow(); }, 2000); }
  }

  /** When it looks by itself, and whether the Dots say it. */
  function chooseTime() {
    const draft = { ...(state.status && state.status.mealIdeas) || { on: true, time: '19:00', announce: false } };
    const overlay = /** @type {HTMLElement} */ (document.getElementById('overlay'));
    const box = h('div', { class: 'editor' });
    const save = async (/** @type {boolean} */ on) => {
      try { await api.setMealIdeasTime({ ...draft, on }); await refreshStatus(); closeOverlay(); toast(on ? 'Saved' : 'It won’t look by itself any more'); if (tab === 'tomorrow' && !leave) paintTomorrow(); } catch (e) { fail(e); }
    };
    const draw = () => box.replaceChildren(
      h('label', null, 'Time'), timeField({ title: 'Time', value: draft.time, onChange: (v) => { if (v) draft.time = v; } }),
      h('div', { class: 'choices' }, h('button', { class: draft.announce ? 'choice on' : 'choice', onClick: () => { draft.announce = !draft.announce; draw(); } }, '📢 The Dots say it too')),
      h('div', { class: 'row actions' }, draft.on ? h('button', { onClick: () => save(false) }, 'Turn off') : h('button', { class: 'ghost', onClick: closeOverlay }, 'Cancel'), h('span', { class: 'spacer' }),
        h('button', { class: 'primary', onClick: () => save(true) }, draft.on ? 'Save' : 'Turn on')));
    draw();
    overlay.replaceChildren(h('div', { class: 'sheet' }, h('h2', null, 'Tomorrow’s dinner, every evening'),
      h('p', { class: 'muted' }, 'If nothing’s planned, it looks at what’s in and suggests three dinners. If something is, it says what to take out of the freezer or buy.'), box));
  }

  // ---- our meals --------------------------------------------------------------------------------

  /** @param {{ title: string, emoji?: string, photo?: string | null }} dish @param {HTMLElement} note @param {() => void} open */
  const dishCard = (dish, note, open) => h('button', { class: 'dish-card', onClick: open }, picture(dish), h('span', { class: 'meal-name' }, dish.title), note);

  async function paintOurs() {
    const got = await load(() => Promise.all([api.mealIdeas(), loadOurs()]));
    if (!got) return;
    /** @type {{ id: string, have: number, of: number, missing: string[], usesUp: string[] }[]} */
    const ideas = got[0];
    const order = (/** @type {Recipe} */ r) => { const i = ideas.findIndex((x) => x.id === r.id); return i < 0 ? ideas.length : i; };
    page('', banner(),
      h('div', { class: 'row' }, h('span', { class: 'muted' }, ours.length ? 'What you can make with what’s in the house comes first.' : 'Build the meals your family likes, or find some on other websites.'), h('span', { class: 'spacer' }),
        h('button', { class: 'primary', onClick: () => form(null) }, '+ Build a meal')),
      h('div', { class: 'dishes' }, ...[...ours].sort((a, b) => order(a) - order(b)).map((r) => {
        const idea = ideas.find((i) => i.id === r.id);
        const note = !idea ? h('span', { class: 'meal-note muted' }, 'No ingredients yet')
          : idea.usesUp.length ? h('span', { class: 'meal-note warn-text' }, `⏳ Uses up ${several(idea.usesUp)}`)
            : idea.missing.length ? h('span', { class: 'meal-note muted' }, `Have ${idea.have} of ${idea.of}`) : h('span', { class: 'meal-note ok-text' }, '✓ You have it all');
        return dishCard(r, note, () => { if (place) put(r.title, place); else openRecipe(r); });
      })));
  }

  // ---- recipes from other websites --------------------------------------------------------------

  async function find() {
    const words = search.words.trim();
    if (!words) return;
    // The address of a recipe, rather than what to look for.
    if (/^(https?:\/\/)?[\w-]+(\.[\w-]+)+\/\S+$/i.test(words)) { search.words = ''; read(words); return; }
    Object.assign(search, { busy: true, found: null });
    paintFind();
    const got = await api.findRecipes(words).catch((e) => { fail(e); return null; });
    if (search.words.trim() !== words) return;
    Object.assign(search, { busy: false, found: got ? got.recipes : null, reached: !got || got.reached });
    if (tab === 'find' && !leave && body.isConnected) paintFind();
  }

  /** @param {string} link */
  async function read(link) {
    opening('Getting the recipe…', () => paint());
    const r = await load(() => api.readRecipe(link));
    if (r) openRecipe(r);
  }

  function paintFind() {
    drawing++;
    page('', banner(),
      textField({ value: search.words, placeholder: '🔎 What would you like to make? Or type a recipe’s web address', maxLength: 600, onChange: (v) => { search.words = v; find(); } }).el,
      h('div', { class: 'choices' }, ...SEARCHES.map((s) => h('button', { class: s === search.words ? 'choice on' : 'choice', onClick: () => { search.words = s; find(); } }, s))),
      search.busy ? h('p', { class: 'muted' }, 'Looking…')
        : !search.reached ? h('p', null, 'The recipe websites didn’t answer. Check the internet and try again.') : search.found && !search.found.length ? h('p', null, 'Nothing found. Try fewer words.') : '',
      h('div', { class: 'dishes' }, ...(search.found || []).map((r) => dishCard({ title: r.title, photo: r.photo }, h('span', { class: 'meal-note muted' }, r.site), () => read(r.link)))));
  }

  // ---- one meal ---------------------------------------------------------------------------------

  /** Saves a recipe, unless there's one with its name. @param {Recipe} r @returns {Promise<Recipe>} */
  async function keep(r) {
    const same = !r.id && named(r.title);
    if (same) return same;
    const extra = { emoji: r.emoji, serves: r.serves, time: r.time, method: r.steps.join('\n'), link: r.link, photo: r.photo };
    const sent = { title: r.title, body: r.ingredients.join('\n'), extra: Object.fromEntries(Object.entries(extra).filter(([, v]) => v)) };
    const saved = fromRecord(r.id ? await api.saveRecord(r.id, sent) : await api.addRecord('recipe', sent));
    await loadOurs();
    return saved;
  }

  /** @param {Place} at */
  const clear = (at) => act(async () => { await api.setMeal(at.day, at.slot, ''); show('plan'); });

  /** @param {Meal} meal */
  function openMeal(meal) {
    const recipe = ours.find((r) => r.id === meal.recipeId);
    if (recipe) { openRecipe(recipe, meal); return; }
    drawing++;
    leave = () => show('plan');
    const at = { day: meal.day, slot: meal.slot };
    page('', h('div', { class: 'card typed-meal' }, picture({ title: meal.text }), h('h2', null, meal.text), h('p', { class: 'muted' }, `For ${placeName(at)}. With a recipe, Grev Home can check you have everything for it.`),
      h('div', { class: 'choices' },
        h('button', { class: 'primary', onClick: () => { place = at; search.words = meal.text; show('find'); find(); } }, '🔎 Find a recipe'),
        h('button', { onClick: () => form(null, at, meal.text) }, '🍳 Build it'),
        h('button', { onClick: () => { place = at; show('ours'); } }, '🔄 Have something else'),
        h('button', { class: 'danger', onClick: clear(at) }, 'Take it off'),
        h('button', { class: 'ghost', onClick: () => show('plan') }, 'Close'))));
  }

  /** @param {Recipe} recipe @param {Meal} [meal] when it's one that's planned */
  async function openRecipe(recipe, meal) {
    const at = meal && { day: meal.day, slot: meal.slot };
    const planned = place;
    const words = recipe.title.toLowerCase().split(/\W+/).filter(Boolean);
    /** One saved in YouTube Kitchen. @type {{ id: string } | undefined} */
    let video;
    opening('Checking what you have…', () => paint());
    /** @type {Need[] | null} */
    const needs = await load(async () => {
      video = (await api.videos().catch(() => [])).find((/** @type {any} */ v) => words.length && words.every((w) => v.title.toLowerCase().split(/\W+/).includes(w)));
      // What's planned before it uses some too.
      const now = at && !meal.made && at.day >= today() && /** @type {Meal[]} */ ((await api.mealPlan(at.day, 1)).meals).find((m) => m.slot === at.slot);
      return now ? now.needs : api.checkMeal(recipe.ingredients);
    });
    if (!needs) return;
    const missing = needs.filter((n) => n.state !== 'have');
    const bad = missing.filter(short);
    const change = (/** @type {() => Promise<unknown>} */ run) => act(async () => { await run(); openRecipe(recipe, meal); });
    /** @param {Need} n */
    const row = (n) => h('div', { class: `need ${n.state}` }, h('span', { class: 'need-icon' }, n.state === 'have' ? '✓' : short(n) ? '⚠️' : '❔'),
      h('div', null, n.line, stateOf(n) ? h('small', { class: short(n) ? 'warn-text' : 'muted' }, stateOf(n)) : ''),
      ...(n.state === 'have' ? [] : [
        n.state === 'low' ? '' : h('button', { onClick: change(() => api.gotMeal([n.line], me())) }, '✓ Got it'),
        n.listed ? h('span', { class: 'muted' }, '🛒 On the list') : h('button', { onClick: change(() => buy([n.line])) }, '🛒 Buy')]));
    const summary = !needs.length || (meal && meal.made) ? '' : !missing.length ? h('div', { class: 'meal-banner good' }, h('b', null, '✓ You have everything for this'))
      : h('div', { class: bad.length ? 'meal-banner bad' : 'meal-banner' },
        h('b', null, bad.length ? `⚠️ You need ${several(bad.map((n) => n.name))}` : `❔ Check you have ${several(missing.map((n) => n.name))}`), h('span', { class: 'spacer' }),
        missing.some((n) => !n.listed) ? h('button', { class: 'primary', onClick: change(() => buy(missing.filter((n) => !n.listed).map((n) => n.line))) }, '🛒 Add all to shopping') : h('span', null, '🛒 All on the list'));
    page('recipe-page', summary, h('div', { class: 'recipe-body' },
      h('div', { class: 'recipe-side' }, picture(recipe), h('h2', null, recipe.title),
        h('p', { class: 'muted' }, [at ? `For ${placeName(at)}` : '', recipe.serves ? `Serves ${recipe.serves}` : '', recipe.time, recipe.site ? `From ${recipe.site}` : ''].filter(Boolean).join(' · ')),
        planned ? h('button', { class: 'primary', onClick: act(async () => put((await keep(recipe)).title, planned)) }, `Have it for ${placeName(planned)}`) : '',
        h('button', { class: planned ? '' : 'primary', onClick: () => cook(recipe, meal) }, '👩‍🍳 Start cooking'),
        video ? h('button', { onClick: () => { state.part = recipe.id ? ['recipe', recipe.id, ...(at ? [at.day, at.slot] : [])].join(':') : tab; go('videos', video?.id); } }, '▶️ Watch the video') : '',
        planned || at ? '' : h('button', { onClick: act(async () => { holding = await keep(recipe); show('plan'); }) }, '📅 Put it in the plan'),
        recipe.id ? h('button', { onClick: () => form(recipe, null, '', meal) }, '✏️ Edit') : h('button', { onClick: act(async () => { const saved = await keep(recipe); toast('Saved to Our meals'); openRecipe(saved); }) }, '💾 Save to Our meals'),
        recipe.id && !(meal && meal.made) ? h('button', { onClick: () => openMade(/** @type {any} */ (recipe), at, () => paint()) }, '✅ Made it') : '',
        ...(at ? [h('button', { onClick: () => { place = at; show('ours'); } }, '🔄 Have something else'), h('button', { class: 'danger', onClick: clear(at) }, 'Take it off')] : []),
        h('button', { class: 'ghost', onClick: () => paint() }, 'Close')),
      h('div', { class: 'card' }, h('h2', null, 'Ingredients'), h('div', null, ...needs.map(row), needs.length ? '' : h('p', { class: 'muted' }, 'None yet. Tap Edit to add them.'))),
      h('div', { class: 'card' }, h('h2', null, 'Steps'), recipe.steps.length ? h('ol', { class: 'recipe-steps' }, ...recipe.steps.map((s) => h('li', null, s))) : h('p', { class: 'muted' }, 'None yet.'))));
  }

  // ---- cooking ----------------------------------------------------------------------------------

  /** One step at a time, big enough to read from the hob. @param {Recipe} recipe @param {Meal} [meal] */
  function cook(recipe, meal) {
    drawing++;
    leave = () => openRecipe(recipe, meal);
    let at = 0;
    /** @type {Set<number>} */
    const out = new Set();
    const draw = () => {
      const step = recipe.steps[at] || 'There are no steps for this one.';
      const scrolled = body.querySelector('.cook-list')?.scrollTop || 0;
      const list = h('div', { class: 'cook-list' }, ...recipe.ingredients.map((line, i) =>
        h('button', { class: out.has(i) ? 'got' : '', onClick: () => { if (!out.delete(i)) out.add(i); draw(); } }, `${out.has(i) ? '✅' : '⬜'} ${line}`)));
      page('cook',
        h('div', { class: 'card' }, h('h2', null, 'Get out'), list),
        h('div', { class: 'card cook-step' },
          h('div', { class: 'row' }, h('b', null, recipe.title), h('span', { class: 'spacer' }), h('span', { class: 'muted' }, recipe.steps.length ? `Step ${at + 1} of ${recipe.steps.length}` : '')),
          h('p', { class: step.length > 320 ? 'cook-text long' : 'cook-text' }, step),
          h('div', { class: 'choices' }, ...timesIn(step).map((n) => h('button', { class: 'choice', onClick: () => { startTimer(n, recipe.title); toast(`Timer set for ${n} ${n === 1 ? 'minute' : 'minutes'}`); } },
            `⏲️ Start ${[n >= 60 ? `${Math.floor(n / 60)} hr` : '', n % 60 ? `${n % 60} min` : ''].filter(Boolean).join(' ')}`))),
          h('div', { class: 'cook-nav' },
            h('button', { disabled: at === 0, onClick: () => { at--; draw(); } }, '‹ Back'),
            at < recipe.steps.length - 1 ? h('button', { class: 'primary', onClick: () => { at++; draw(); } }, 'Next ›')
              : h('button', { class: 'primary', onClick: () => { if (recipe.id) openMade(/** @type {any} */ (recipe), meal, () => show('plan')); else openRecipe(recipe, meal); } }, '✅ Done'))));
      list.scrollTop = scrolled;
    };
    draw();
  }

  // ---- building a meal --------------------------------------------------------------------------

  /** @param {Recipe | null} recipe the one to change @param {Place | null} [at] where a new one goes @param {string} [title] @param {Meal} [meal] the planned one it's for */
  async function form(recipe, at = place, title = '', meal) {
    const cancel = () => { if (recipe) openRecipe(recipe, meal); else paint(); };
    opening('Opening…', cancel);
    const stock = await load(() => api.inventory());
    if (!stock) return;
    /** @type {{ name: string, location: string, quantity: number }[]} */
    const food = stock.items.map((/** @type {any} */ i) => i.item).filter((/** @type {any} */ i) => i.quantity > 0 && !NOT_FOOD.includes(i.location));
    /** @type {Recipe} */
    const data = recipe ? { ...recipe, ingredients: [...recipe.ingredients], steps: [...recipe.steps] } : { title, ingredients: [], steps: [] };
    const box = h('div', { class: 'editor event-form' });
    const part = folds(box, () => draw(), 'food');
    /** Lines that can be changed, moved up or taken out. @param {string[]} lines @param {string} ask */
    const rows = (lines, ask) => lines.map((line, i) => h('div', { class: 'form-line' },
      h('button', { class: 'field', onClick: () => openKeyboard({ title: ask, value: line, maxLength: 900, onDone: (v) => { lines.splice(i, 1, ...(v.trim() ? [v.trim()] : [])); draw(); } }) }, line),
      i ? h('button', { class: 'round', 'aria-label': 'Move up', onClick: () => { lines.splice(i - 1, 0, ...lines.splice(i, 1)); draw(); } }, '↑') : '',
      h('button', { class: 'round', 'aria-label': 'Take out', onClick: () => { lines.splice(i, 1); draw(); } }, '✕')));
    /** @param {string[]} lines @param {string} ask @param {string} label */
    const add = (lines, ask, label) => h('button', { onClick: () => openKeyboard({ title: ask, maxLength: 3000, multiline: true, onDone: (v) => { lines.push(...v.split('\n').map((l) => l.trim()).filter(Boolean)); draw(); } }) }, label);
    const draw = () => {
      const inIt = data.ingredients.join('\n').toLowerCase();
      part.show(textField({ value: data.title, placeholder: 'What’s it called? e.g. Chicken curry', maxLength: 80, onChange: (v) => { data.title = v.trim(); draw(); } }).el, [
        part('food', '🥕', 'Ingredients', data.ingredients.length ? String(data.ingredients.length) : 'None yet',
          ...rows(data.ingredients, 'Ingredient, e.g. 500g chicken'), add(data.ingredients, 'Ingredient, e.g. 500g chicken', '+ Type an ingredient'),
          ...[...new Set(['fridge', 'freezer', 'cupboard', ...food.map((f) => f.location)])].flatMap((p) => {
            const here = food.filter((f) => f.location === p && !inIt.includes(f.name.toLowerCase()));
            return here.length ? [h('label', null, `In the house: ${p}`), h('div', { class: 'choices' }, ...here.map((f) => h('button', { class: 'choice', onClick: () => { data.ingredients.push(f.name); draw(); } }, `+ ${f.name}`)))] : [];
          })),
        part('steps', '👩‍🍳', 'Steps', data.steps.length ? String(data.steps.length) : 'None yet', ...rows(data.steps, 'Step'), add(data.steps, 'Step, e.g. Fry the onions for 5 minutes', '+ Add a step')),
        part('picture', '🖼️', 'Picture', data.photo ? 'Photo' : data.emoji || dishIcon(data.title),
          data.photo ? h('button', { onClick: () => { data.photo = null; draw(); } }, 'Remove the photo') : '',
          emojiChoices({ value: data.emoji, suggested: PICTURES, title: 'A picture for it', onPick: (e) => { data.emoji = e; draw(); } })),
        part('size', '👪', 'Serves and time', [data.serves ? `Serves ${data.serves}` : '', data.time].filter(Boolean).join(' · ') || 'Not set',
          h('label', null, 'How many it serves'),
          numberField({ title: 'Serves', value: data.serves ? Number(data.serves) : null, none: 'Not set', min: 1, steps: [-1, 1], onChange: (n) => { data.serves = n ? String(n) : null; draw(); } }),
          h('label', null, 'How long it takes'),
          h('div', { class: 'choices' }, ...['15 min', '30 min', '45 min', '1 hr', '1 hr 30 min', '2 hr', '4 hr'].map((t) => h('button', { class: data.time === t ? 'choice on' : 'choice', onClick: () => { data.time = data.time === t ? null : t; draw(); } }, t)))),
      ], h('div', { class: 'row actions' },
        h('button', { class: 'ghost', onClick: cancel }, 'Cancel'),
        recipe ? h('button', { class: 'danger', onClick: act(async () => { await api.removeRecord(/** @type {string} */ (recipe.id)); toast(`${recipe.title} deleted`); show('ours'); }) }, 'Delete') : '',
        h('span', { class: 'spacer' }),
        h('button', { class: 'primary', onClick: act(async () => {
          if (!data.title) { toast('Type what it’s called.'); return; }
          const same = named(data.title);
          if (same && same.id !== data.id) { toast('You have a meal called that already.'); return; }
          const saved = await keep(data);
          toast('Saved');
          if (at && !recipe) put(saved.title, at); else openRecipe(saved, meal);
        }) }, 'Save')));
    };
    draw();
    body.replaceChildren(h('div', { class: 'card editor-card part-form' }, h('h2', null, recipe ? recipe.title : 'Build a meal'), box));
  }

  root.append(h('div', { class: 'screen' }, h('div', { class: 'topbar' }, h('span', { class: 'title' }, 'Meals'), h('span', { class: 'spacer' }), tabs), body));
  onBack(() => {
    if (leave) { leave(); return true; }
    if (!place && !holding) return false;
    place = null;
    holding = null;
    show('plan');
    return true;
  });
  // Back from a recipe's video.
  const [opened, id, day, slot] = tab.split(':');
  // "find:chicken curry": recipes the assistant looked for.
  if (opened === 'find') { search.words = tab.slice(5); tab = 'find'; paint(); find(); return; }
  if (opened !== 'recipe') { paint(); return; }
  tab = day ? 'plan' : 'ours';
  load(async () => {
    await loadOurs();
    const meal = day && (await api.mealPlan(day, 1)).meals.find((/** @type {Meal} */ m) => m.slot === slot);
    const r = ours.find((x) => x.id === id);
    if (r) openRecipe(r, meal || undefined); else paint();
    return true;
  });
}

/** True while something's being cooked, so the screen doesn't lock in the middle of it. */
export const cooking = () => !!document.querySelector('.meals.cook');
