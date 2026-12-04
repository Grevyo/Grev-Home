// @ts-check
// Organiser app: shared family lists, chores with points, and the week's meal plan.
import { api } from '../api.js';
import { h, toast, avatar, openKeyboard, textField, dateText } from '../ui.js';
import { state, go, onBack } from '../main.js';
import { startOfDay, addDays, startOfWeek, dayKey, sameDay, FAMILY_COLOUR } from '../cal.js';
import { openRecords } from './family.js';
import { openMade } from './made.js';
import { PERIODS, earns, leaderboard, pickUpChore, tickChore } from '../chores.js';
import { numberField } from '../pickers.js';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const TREATS = ['🍦 Ice cream', '🍬 Sweets', '🎬 Pick the film', '🎮 Extra screen time', '🌙 Stay up later', '💷 Pocket money'];
const SLOTS = [['breakfast', 'Breakfast'], ['lunch', 'Lunch'], ['dinner', 'Dinner']];
const QUICK_ITEMS = ['Milk', 'Bread', 'Eggs', 'Butter', 'Cheese', 'Fruit', 'Veg', 'Pasta', 'Rice', 'Chicken', 'Toilet roll', 'Washing-up liquid'];
const LIST_ICONS = ['📝', '🛒', '🎁', '🎉', '🧳', '🏠', '🐾', '📚'];

/** Supermarket aisles, so the shopping list reads in the order you walk round. */
const AISLES = /** @type {[string, string[]][]} */ ([
  ['🥦 Fruit & veg', ['apple', 'banana', 'orange', 'grape', 'berr', 'lemon', 'lime', 'pear', 'melon', 'fruit', 'veg', 'potato', 'onion', 'carrot', 'garlic', 'pepper', 'tomato', 'lettuce', 'salad', 'cucumber', 'broccoli', 'mushroom', 'spinach', 'courgette', 'avocado', 'herb', 'ginger', 'celery', 'leek', 'cabbage', 'sweetcorn']],
  ['🥖 Bakery', ['bread', 'roll', 'bagel', 'wrap', 'croissant', 'muffin', 'cake', 'pitta', 'naan', 'crumpet']],
  ['🥩 Meat & fish', ['chicken', 'beef', 'mince', 'pork', 'lamb', 'bacon', 'sausage', 'ham', 'turkey', 'fish', 'salmon', 'cod', 'tuna', 'prawn', 'steak', 'chorizo']],
  ['🧀 Dairy & eggs', ['milk', 'cheese', 'butter', 'yoghurt', 'yogurt', 'cream', 'egg', 'custard']],
  ['❄️ Frozen', ['frozen', 'ice cream', 'peas', 'chips', 'fish finger', 'pizza', 'ice']],
  ['🥫 Cupboard', ['pasta', 'spaghetti', 'rice', 'noodle', 'cereal', 'oat', 'beans', 'tin', 'soup', 'flour', 'sugar', 'oil', 'vinegar', 'sauce', 'stock', 'spice', 'salt', 'honey', 'jam', 'peanut', 'crisps', 'biscuit', 'chocolate', 'sweets', 'nuts', 'tea', 'coffee', 'lentil', 'chickpea', 'passata', 'puree', 'ketchup', 'mayo']],
  ['🥤 Drinks', ['juice', 'squash', 'cola', 'coke', 'lemonade', 'water', 'beer', 'wine', 'gin', 'cider']],
  ['👶 Baby', ['nappies', 'nappy', 'wipes', 'formula', 'baby']],
  ['🧻 Bathroom', ['toilet', 'loo roll', 'toothpaste', 'toothbrush', 'shampoo', 'conditioner', 'soap', 'shower gel', 'deodorant', 'razor', 'tissues', 'sanitary', 'tampon', 'cotton']],
  ['🧽 Cleaning & laundry', ['washing', 'bleach', 'dishwasher', 'bin bag', 'sponge', 'cleaner', 'spray', 'kitchen roll', 'foil', 'cling', 'detergent', 'softener', 'laundry']],
  ['💊 Medicine', ['paracetamol', 'ibuprofen', 'calpol', 'plaster', 'medicine', 'vitamin']],
  ['🐾 Pets', ['dog', 'cat ', 'cat food', 'litter', 'pet']],
]);
/** @param {string} text */
const aisleOf = (text) => { const t = ` ${text.toLowerCase()}`; return (AISLES.find(([, words]) => words.some((w) => t.includes(w))) || ['🛍️ Everything else'])[0]; };

/** @param {string} [tab] */
export function organiserScreen(tab) { go('organiser', tab || 'lists'); }

/** @param {HTMLElement} root */
export function renderOrganiser(root) {
  const status = /** @type {NonNullable<typeof state.status>} */ (state.status);
  const members = status.members;
  const me = state.member;
  /** @type {'lists' | 'chores' | 'meals'} */
  let tab = /** @type {any} */ (state.part) || 'lists';

  const tabs = h('div', { class: 'segmented' });
  const body = h('div', { class: 'organiser-body' });

  /** @param {string | null} id */
  const member = (id) => members.find((m) => m.grevId === id) || null;
  /** @param {string | null} id */
  const nameOf = (id) => { const m = member(id); return m ? m.name : 'Family'; };
  /** @param {unknown} e */
  const fail = (e) => toast(/** @type {Error} */ (e).message);

  function paint() {
    tabs.replaceChildren(...[['lists', '🛒 Lists'], ['chores', '✅ Chores'], ['meals', '🍽️ Meals']].map(([id, label]) =>
      h('button', { class: tab === id ? 'active' : '', onClick: () => { tab = /** @type {any} */ (id); state.part = id; paint(); } }, label)));
    body.replaceChildren(h('p', { class: 'muted' }, 'Loading…'));
    if (tab === 'lists') paintLists();
    else if (tab === 'chores') paintChores();
    else paintMeals();
  }

  // ---- lists ------------------------------------------------------------------------------------

  /** @type {string | null} */
  let currentList = null;

  async function paintLists() {
    let lists;
    try { lists = await api.lists(); } catch (e) { fail(e); return; }
    if (!currentList || !lists.some((/** @type {any} */ l) => l.id === currentList)) currentList = lists.length ? lists[0].id : null;
    const list = lists.find((/** @type {any} */ l) => l.id === currentList);

    const side = h('div', { class: 'list-nav' },
      ...lists.map((/** @type {any} */ l) => h('button', { class: l.id === currentList ? 'active' : '', onClick: () => { currentList = l.id; paintLists(); } },
        h('span', { class: 'list-icon' }, l.icon), h('span', { class: 'spacer-text' }, l.private ? `🔒 ${l.name}` : l.name), l.open ? h('span', { class: 'count' }, String(l.open)) : null)),
      h('button', { class: 'ghost', onClick: () => newList(false) }, '+ New list'),
      me ? h('button', { class: 'ghost', onClick: () => newList(true) }, '+ New private list') : null);

    if (!list) { body.replaceChildren(h('div', { class: 'lists' }, side, h('div', { class: 'card' }, h('p', { class: 'muted' }, 'Make a list to start.')))); return; }

    let items; let usual;
    try { [items, usual] = await Promise.all([api.listItems(list.id), api.listUsual(list.id).catch(() => [])]); } catch (e) { fail(e); return; }
    const open = items.filter((/** @type {any} */ i) => !i.done);
    const done = items.filter((/** @type {any} */ i) => i.done);

    /** @param {any} item */
    const row = (item) => h('div', { class: item.done ? 'item done' : 'item' },
      h('button', { class: 'tick', 'aria-label': item.done ? 'Untick' : 'Tick', onClick: async () => {
        try { await api.toggleListItem(list.id, item.id, me ? me.grevId : null); paintLists(); } catch (e) { fail(e); }
      } }, item.done ? '✓' : ''),
      h('span', { class: 'text' }, item.text, item.done && item.doneBy ? h('small', null, ` · ${nameOf(item.doneBy)}`) : null),
      h('button', { class: 'ghost small', 'aria-label': 'Remove', onClick: async () => {
        try { await api.removeListItem(list.id, item.id); paintLists(); } catch (e) { fail(e); }
      } }, '✕'));

    /** @param {string} text */
    const add = async (text) => {
      if (!text.trim()) return;
      try { await api.addListItem(list.id, text, me ? me.grevId : null); paintLists(); } catch (e) { fail(e); }
    };

    const existing = new Set(open.map((/** @type {any} */ i) => i.text.toLowerCase()));
    const isShopping = list.name.toLowerCase().includes('shop');
    // One-tap adds: what this family usually puts on the list, topped up with everyday basics on a shopping list
    // until there's enough history.
    /** @type {string[]} */
    const suggestions = [...usual];
    if (isShopping) for (const q of QUICK_ITEMS) if (suggestions.length < 12 && !suggestions.some((s) => s.toLowerCase() === q.toLowerCase())) suggestions.push(q);
    const offered = suggestions.filter((q) => !existing.has(q.toLowerCase()));
    const quick = offered.length
      ? h('div', { class: 'quick-add' }, usual.length ? h('span', { class: 'label' }, 'The usual') : null,
        h('div', { class: 'choices' }, ...offered.map((q) => h('button', { class: 'choice', onClick: () => add(q) }, `+ ${q}`))))
      : null;

    body.replaceChildren(h('div', { class: 'lists' }, side,
      h('div', { class: 'card list-card' },
        h('div', { class: 'row' }, h('h2', null, `${list.icon} ${list.name}`), h('span', { class: 'spacer' }),
          h('button', { class: 'primary', onClick: () => openKeyboard({ title: `Add to ${list.name}`, maxLength: 120, onDone: add }) }, '+ Add'),
          list.private ? h('button', { onClick: async () => {
            try { await api.shareList(list.id); toast('Shared with the family'); paintLists(); } catch (e) { fail(e); }
          } }, 'Share with family') : null,
          h('button', { class: 'danger', onClick: async () => {
            if (items.length && !confirmTwice(`delete-${list.id}`)) { toast('Tap Delete list again to delete it and everything on it.'); return; }
            try { await api.removeList(list.id); currentList = null; paintLists(); } catch (e) { fail(e); }
          } }, 'Delete list')),
        quick,
        open.length === 0 ? h('p', { class: 'muted' }, 'Nothing on this list.')
          : isShopping ? h('div', { class: 'aisles' }, ...[...AISLES.map(([a]) => a), '🛍️ Everything else'].map((a) => {
            const here = open.filter((/** @type {any} */ i) => aisleOf(i.text) === a);
            return here.length ? h('div', { class: 'aisle' }, h('div', { class: 'label' }, a), h('div', { class: 'items' }, ...here.map(row))) : null;
          }).filter((x) => x !== null))
            : h('div', { class: 'items' }, ...open.map(row)),
        done.length ? h('div', { class: 'row' }, h('span', { class: 'muted' }, `Ticked (${done.length})`), h('span', { class: 'spacer' }),
          isShopping ? h('button', { class: 'primary', onClick: async () => {
            try {
              const r = await api.putAway(list.id, me ? me.grevId : null);
              toast(`Put ${r.put.length} ${r.put.length === 1 ? 'thing' : 'things'} away in Home supplies`);
              paintLists();
            } catch (e) { fail(e); }
          } }, '📦 Put ticked away in Home supplies') : null,
          h('button', { onClick: async () => { try { await api.clearListDone(list.id); paintLists(); } catch (e) { fail(e); } } }, 'Clear ticked')) : null,
        done.length ? h('div', { class: 'items' }, ...done.slice(0, 30).map(row)) : null)));
  }

  /** @type {Record<string, number>} */
  const confirmations = {};
  /** A second tap within 4 seconds confirms. @param {string} key */
  function confirmTwice(key) {
    const now = Date.now();
    if (confirmations[key] && now - confirmations[key] < 4000) { delete confirmations[key]; return true; }
    confirmations[key] = now;
    return false;
  }

  /** @param {boolean} isPrivate */
  function newList(isPrivate) {
    openKeyboard({ title: isPrivate ? 'Name of your private list' : 'Name of the new list', maxLength: 40, onDone: async (name) => {
      if (!name.trim()) return;
      const icon = LIST_ICONS[Math.floor(Math.random() * LIST_ICONS.length)];
      try { const created = await api.addList(name, icon, isPrivate); currentList = created.id; paintLists(); } catch (e) { fail(e); }
    } });
  }

  // ---- chores -----------------------------------------------------------------------------------

  let choreDay = startOfDay(new Date());

  let period = 'week';

  async function paintChores() {
    const day = dayKey(choreDay);
    /** @type {import('../chores.js').Chore[]} */
    let chores;
    let treats, board;
    try { [chores, treats, board] = await Promise.all([api.chores(day), api.choreTreats(), leaderboard(period, choreDay)]); } catch (e) { fail(e); return; }
    if (tab !== 'chores') return;

    const groups = [...members.map((m) => /** @type {string | null} */ (m.grevId)), null]
      .map((id) => ({ id, list: chores.filter((c) => c.memberId === id) }))
      .filter((g) => g.list.length);
    const repaint = (/** @type {boolean} */ changed) => { if (changed) paintChores(); };

    /** @param {import('../chores.js').Chore} c */
    const choreRow = (c) => h('div', { class: 'chore-row' },
      h('button', { class: c.done ? 'chore done' : 'chore', onClick: () => tickChore(c, day).then(repaint) },
        h('span', { class: 'tick' }, c.done ? '✓' : ''),
        h('span', { class: 'text' }, c.title, h('small', null, [c.done && !c.memberId && c.doneBy ? `Done by ${nameOf(c.doneBy)}` : '',
          c.repeat === 'daily' ? 'Every day' : c.repeat === 'weekly' ? `Every ${WEEKDAYS[c.weekday || 0]}` : 'Just this once', c.rota ? '🔄 taking turns' : ''].filter(Boolean).join(' · '))),
        h('span', { class: 'points' }, earns(c))),
      !c.done && (c.picked || !c.memberId) ? h('button', { onClick: () => pickUpChore(c, day).then(repaint) }, c.picked ? 'Put back' : '🙋 I’ll do it') : '',
      h('button', { class: 'ghost', 'aria-label': `Change ${c.title}`, onClick: () => paintChoreForm(c) }, '✏️'));

    const today = startOfDay(new Date());
    const dayLabel = sameDay(choreDay, today) ? 'Today' : sameDay(choreDay, addDays(today, -1)) ? 'Yesterday' : sameDay(choreDay, addDays(today, 1)) ? 'Tomorrow'
      : dateText(choreDay, { weekday: 'long', day: 'numeric', month: 'long' });

    body.replaceChildren(h('div', { class: 'chores-layout' },
      h('div', { class: 'chores-main' },
        h('div', { class: 'stepper' },
          h('button', { onClick: () => { choreDay = addDays(choreDay, -1); paintChores(); } }, '‹'),
          h('span', null, dayLabel),
          h('button', { onClick: () => { choreDay = addDays(choreDay, 1); paintChores(); } }, '›'),
          h('span', { class: 'spacer' }),
          h('button', { class: 'primary', onClick: () => paintChoreForm(null) }, '+ Add chore')),
        groups.length ? h('div', { class: 'chore-groups' }, ...groups.map((g) => {
          const m = member(g.id);
          const left = g.list.filter((c) => !c.done).length;
          return h('div', { class: 'card chore-group', style: { borderTopColor: m ? m.colour : FAMILY_COLOUR } },
            h('div', { class: 'row' }, m ? avatar(m) : h('span', { class: 'avatar', style: { background: FAMILY_COLOUR } }, '🏠'),
              h('h2', null, m ? m.name : 'Anyone'), h('span', { class: 'spacer' }), h('span', { class: 'muted' }, left ? `${left} to do` : 'All done! 🎉')),
            ...g.list.map(choreRow));
        })) : h('div', { class: 'empty' }, h('div', { class: 'icon' }, '🧹'), h('p', null, 'No chores for this day.'))),
      h('div', { class: 'chores-main' },
        h('div', { class: 'card' }, h('h2', null, '🏆 Leaderboard'),
          h('div', { class: 'choices' }, ...PERIODS.map(([id, name]) => h('button', { class: id === period ? 'choice on' : 'choice', onClick: () => { period = id; paintChores(); } },
            sameDay(choreDay, today) || id === 'all' ? name : name.replace('Today', 'Day').replace(/This (.)/, (_, c) => c.toUpperCase())))),
          board,
          h('button', { class: 'ghost', onClick: () => openRecords('reward') }, '🏆 Spend points on rewards')),
        treats.length ? h('div', { class: 'card' }, h('h2', null, '🎁 Treats to give'), ...treats.map((/** @type {any} */ t) => h('div', { class: 'list-item' },
          h('span', { class: 'text' }, t.treat, h('small', null, `${nameOf(t.memberId)} · ${t.title}`)),
          h('button', { onClick: async () => { try { await api.giveTreat(t.choreId, t.day); paintChores(); } catch (e) { fail(e); } } }, '✓ Given')))) : '')));
  }

  /** @param {import('../chores.js').Chore | null} old the one to change */
  function paintChoreForm(old) {
    const draft = {
      title: old ? old.title : '', memberId: old && !old.picked && !old.rota ? old.memberId : null, points: old ? old.points : 1, treat: (old && old.treat) || '',
      repeat: old ? old.repeat : 'daily', weekday: old && old.weekday !== null ? old.weekday : choreDay.getDay(), rota: old && old.rota,
    };
    const title = textField({ value: draft.title, placeholder: 'Chore, e.g. Feed the cat', maxLength: 80, onChange: (v) => { draft.title = v; } });
    const treat = textField({ value: draft.treat, placeholder: 'A treat, e.g. Ice cream', maxLength: 60, onChange: (v) => { draft.treat = v; paintForm(); } });
    const points = numberField({ title: 'Points', value: draft.points, min: 0, max: 100, steps: [-5, -1, 1, 5], onChange: (n) => { draft.points = n || 0; } });
    const form = h('div', { class: 'editor' });
    /** @param {string} label @param {boolean} on @param {() => void} pick @param {string} [colour] */
    const choice = (label, on, pick, colour) => h('button', { class: on ? 'choice on' : 'choice', onClick: () => { pick(); paintForm(); } },
      colour ? h('span', { class: 'dot', style: { background: colour } }) : null, label);
    const paintForm = () => form.replaceChildren(...[
      h('label', null, 'Chore'), title.el,
      h('label', null, 'Whose job'),
      h('div', { class: 'choices' }, choice('Anyone can pick it up', draft.memberId === null && !draft.rota, () => { draft.memberId = null; draft.rota = null; }, FAMILY_COLOUR),
        ...members.map((m) => choice(m.name, !draft.rota && draft.memberId === m.grevId, () => { draft.memberId = m.grevId; draft.rota = null; }, m.colour)),
        members.length > 1 ? choice('🔄 Take turns', !!draft.rota, () => { draft.rota = draft.rota || members.filter((m) => m.role === 'child').map((m) => m.grevId); draft.memberId = null; }) : null),
      draft.rota ? h('label', null, `Who takes turns (${draft.repeat === 'weekly' ? 'a week each' : 'a day each'})`) : null,
      draft.rota ? h('div', { class: 'choices' }, ...members.map((m) => choice(m.name, (draft.rota || []).includes(m.grevId), () => {
        const rota = draft.rota || [];
        draft.rota = rota.includes(m.grevId) ? rota.filter((x) => x !== m.grevId) : [...rota, m.grevId];
      }, m.colour))) : null,
      h('label', null, 'Points'), points,
      h('label', null, 'Treat'),
      h('div', { class: 'choices' }, choice('None', !draft.treat, () => { draft.treat = ''; treat.set(''); }),
        ...TREATS.map((t) => choice(t, draft.treat === t, () => { draft.treat = t; treat.set(t); }))), treat.el,
      h('label', null, 'How often'),
      h('div', { class: 'choices' },
        choice('Every day', draft.repeat === 'daily', () => { draft.repeat = 'daily'; }),
        choice('Every week', draft.repeat === 'weekly', () => { draft.repeat = 'weekly'; }),
        choice(`Just ${dayKey(choreDay) === dayKey(new Date()) ? 'today' : choreDay.toLocaleDateString('en-GB', { weekday: 'long' })}`, draft.repeat === 'once', () => { draft.repeat = 'once'; })),
      draft.repeat === 'weekly' ? h('div', { class: 'choices' }, ...[1, 2, 3, 4, 5, 6, 0].map((d) => choice(WEEKDAYS[d].slice(0, 3), draft.weekday === d, () => { draft.weekday = d; }))) : null,
      h('div', { class: 'row actions' },
        h('button', { class: 'ghost', onClick: paintChores }, 'Cancel'),
        old ? h('button', { class: 'danger', onClick: async () => { try { await api.removeChore(old.id); toast('Chore removed. Its points stay.'); paintChores(); } catch (e) { fail(e); } } }, 'Remove') : null,
        h('span', { class: 'spacer' }),
        h('button', { class: 'primary', onClick: async () => {
          if (!draft.title.trim()) { toast('Give the chore a name.'); return; }
          if (draft.rota && draft.rota.length < 2) { toast('Choose at least two people to take turns.'); return; }
          const chore = { ...draft, day: dayKey(choreDay) };
          try {
            await (old ? api.changeChore(old.id, chore) : api.addChore(chore));
            toast(old ? 'Saved' : 'Chore added');
            paintChores();
          } catch (e) { fail(e); }
        } }, old ? 'Save' : 'Add chore'))].filter((x) => x !== null));
    paintForm();
    body.replaceChildren(h('div', { class: 'card editor-card' }, h('h2', null, old ? 'Change chore' : 'New chore'), form));
  }

  // ---- meals ------------------------------------------------------------------------------------

  let mealWeek = startOfWeek(new Date());

  /** @type {any[]} the family's recipes */
  let recipes = [];
  /** @param {string} text */
  const findRecipe = (text) => recipes.find((r) => r.title.toLowerCase() === text.trim().toLowerCase()) || null;

  async function paintMeals() {
    let meals;
    try { [meals, recipes] = await Promise.all([api.meals(dayKey(mealWeek), 7), api.records('recipe').then((r) => r.records.map((/** @type {any} */ x) => x.record || x))]); } catch (e) { fail(e); return; }
    /** @param {string} day @param {string} slot */
    const textOf = (day, slot) => (meals.find((/** @type {any} */ m) => m.day === day && m.slot === slot) || { text: '' }).text;

    const grid = h('div', { class: 'meal-grid' },
      h('div'), ...SLOTS.map(([, label]) => h('div', { class: 'meal-head' }, label)),
      ...Array.from({ length: 7 }, (_, i) => {
        const day = addDays(mealWeek, i);
        const key = dayKey(day);
        return [
          h('div', { class: sameDay(day, new Date()) ? 'meal-day today' : 'meal-day' },
            h('b', null, day.toLocaleDateString('en-GB', { weekday: 'short' })), dateText(day, { day: 'numeric', month: 'short' })),
          ...SLOTS.map(([slot]) => {
            const text = textOf(key, slot);
            const recipe = text ? findRecipe(text) : null;
            return h('button', { class: text ? 'meal' : 'meal empty-meal', onClick: () => mealSheet(day, key, slot, text) },
              recipe ? `${recipe.extra.emoji || '📖'} ${text}` : text || '+');
          }),
        ];
      }).flat());

    body.replaceChildren(
      h('div', { class: 'stepper' },
        h('button', { onClick: () => { mealWeek = addDays(mealWeek, -7); paintMeals(); } }, '‹'),
        h('span', null, `Week of ${dateText(mealWeek, { day: 'numeric', month: 'long' })}`),
        h('button', { onClick: () => { mealWeek = addDays(mealWeek, 7); paintMeals(); } }, '›'),
        h('button', { onClick: () => { mealWeek = startOfWeek(new Date()); paintMeals(); } }, 'This week'),
        h('span', { class: 'spacer' }),
        h('button', { onClick: () => openRecords('recipe') }, `📖 Recipes (${recipes.length})`)),
      h('div', { class: 'row meal-actions' },
        h('button', { onClick: ideasSheet }, '💡 What can we make?'),
        h('button', { onClick: async () => {
          if (!recipes.length) { toast('Add some recipes first.'); return; }
          try { const r = await api.fillMeals(dayKey(mealWeek), 'dinner'); toast(r.added.length ? `Planned ${r.added.length} ${r.added.length === 1 ? 'dinner' : 'dinners'}` : 'Every dinner is planned already'); paintMeals(); } catch (e) { fail(e); }
        } }, '🎲 Fill empty dinners'),
        h('span', { class: 'spacer' }),
        h('button', { class: 'primary', onClick: weekShopping }, '🛒 Add ingredients to shopping')),
      grid,
      h('p', { class: 'muted' }, 'Tap a meal to plan it, or pick one of your recipes. Meals with a recipe put their ingredients on the shopping list.'));
  }

  async function ideasSheet() {
    /** @type {{ id: string, title: string, emoji: string | null, have: number, of: number, missing: string[], usesUp: string[] }[]} */
    let ideas;
    try { ideas = await api.mealIdeas(); } catch (e) { fail(e); return; }
    const layer = h('div', { class: 'assistant-layer centre' });
    const close = () => layer.remove();
    const today = startOfDay(new Date());
    layer.append(h('div', { class: 'sheet meal-sheet' },
      h('h2', null, '💡 What can we make?'),
      h('p', { class: 'muted' }, 'Your recipes, by how much of each is already in Home supplies. Ones that use up food near its date come first.'),
      ideas.length === 0 ? h('p', null, 'Add recipes (with their ingredients) in Recipes, and Grev suggests what to make from what you have.') : '',
      ...ideas.map((i) => h('div', { class: 'idea' },
        h('div', { class: 'idea-text' },
          h('div', { class: 'medium' }, `${i.emoji || '📖'} ${i.title}`),
          h('div', { class: i.missing.length ? 'muted' : 'ok-text' }, i.missing.length ? `Have ${i.have} of ${i.of} · need ${i.missing.slice(0, 4).join(', ')}${i.missing.length > 4 ? '…' : ''}` : `You have everything (${i.of} ingredients)`),
          i.usesUp.length ? h('div', { class: 'warn-text' }, `⏳ Uses up ${i.usesUp.join(', ')}`) : ''),
        h('button', { onClick: async () => {
          close();
          try { await api.setMeal(dayKey(today), 'dinner', i.title); toast(`${i.title} for dinner tonight`); mealWeek = startOfWeek(new Date()); paintMeals(); } catch (e) { fail(e); }
        } }, 'Tonight'),
        h('button', { onClick: () => { close(); openMade(i); } }, '✅ Made it'))),
      h('div', { class: 'row actions' }, h('button', { class: 'ghost', onClick: close }, 'Close'))));
    layer.addEventListener('pointerdown', (e) => { if (e.target === layer) close(); });
    document.body.append(layer);
  }

  async function weekShopping() {
    try {
      const r = await api.mealShopping(dayKey(mealWeek), 7, me ? me.grevId : null);
      const parts = [];
      parts.push(r.added.length ? `Added ${r.added.length} to the shopping list` : 'Nothing new for the shopping list');
      if (r.have.length) parts.push(`already have ${r.have.slice(0, 3).join(', ')}${r.have.length > 3 ? '…' : ''}`);
      if (r.noRecipe.length) parts.push(`${r.noRecipe.length} ${r.noRecipe.length === 1 ? 'meal has' : 'meals have'} no recipe`);
      toast(parts.join(' · '));
    } catch (e) { fail(e); }
  }

  /** Plan a meal: type one, or pick a recipe; see the recipe of a planned one. @param {Date} day @param {string} key @param {string} slot @param {string} text */
  function mealSheet(day, key, slot, text) {
    const layer = h('div', { class: 'assistant-layer centre' });
    const close = () => layer.remove();
    const set = async (/** @type {string} */ v) => { close(); try { await api.setMeal(key, slot, v); paintMeals(); } catch (e) { fail(e); } };
    const when = `${slot[0].toUpperCase()}${slot.slice(1)} on ${day.toLocaleDateString('en-GB', { weekday: 'long' })}`;
    const recipe = text ? findRecipe(text) : null;
    layer.append(h('div', { class: 'sheet meal-sheet' },
      h('h2', null, text ? `${when}: ${text}` : when),
      recipe ? h('div', { class: 'recipe-view' },
        h('div', { class: 'muted' }, [recipe.extra.serves ? `Serves ${recipe.extra.serves}` : '', recipe.extra.time || ''].filter(Boolean).join(' · ')),
        h('div', { class: 'label' }, 'Ingredients'),
        h('ul', null, ...(recipe.body || '').split('\n').filter((/** @type {string} */ l) => l.trim()).map((/** @type {string} */ l) => h('li', null, l))),
        recipe.extra.method ? h('div', { class: 'label' }, 'Method') : '',
        recipe.extra.method ? h('p', { class: 'recipe-method' }, recipe.extra.method) : '') : '',
      recipes.length ? h('div', { class: 'label' }, 'Your recipes') : '',
      recipes.length ? h('div', { class: 'choices' }, ...recipes.map((r) => h('button', { class: r.title === text ? 'choice on' : 'choice', onClick: () => set(r.title) }, `${r.extra.emoji || '📖'} ${r.title}`))) : '',
      h('div', { class: 'row actions' },
        h('button', { class: 'primary', onClick: () => { close(); openKeyboard({ value: text, title: when, maxLength: 120, onDone: (v) => set(v) }); } }, text ? '✏️ Type something else' : '⌨️ Type a meal'),
        recipe ? h('button', { onClick: () => { close(); openMade(recipe); } }, '✅ Made it') : '',
        text ? h('button', { class: 'danger', onClick: () => set('') }, 'Clear') : '',
        h('button', { class: 'ghost', onClick: close }, 'Cancel'))));
    layer.addEventListener('pointerdown', (e) => { if (e.target === layer) close(); });
    document.body.append(layer);
  }

  root.append(h('div', { class: 'screen' },
    h('div', { class: 'topbar' }, h('span', { class: 'title' }, 'Organiser'), h('span', { class: 'spacer' }), tabs),
    body));
  onBack(() => { const open = !!body.querySelector('.editor-card'); if (open) paint(); return open; });
  paint();
}
