// @ts-check
// Organiser app: shared family lists, and chores with points.
import { api } from '../api.js';
import { h, toast, openKeyboard } from '../ui.js';
import { state, go, onBack } from '../main.js';
import { choresPart } from './chores.js';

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
  /** @type {'lists' | 'chores'} */
  let tab = /** @type {any} */ (state.part.split(':')[0]) || 'lists';

  const tabs = h('div', { class: 'segmented' });
  const body = h('div', { class: 'organiser-body' });

  /** @param {string | null} id */
  const member = (id) => members.find((m) => m.grevId === id) || null;
  /** @param {string | null} id */
  const nameOf = (id) => { const m = member(id); return m ? m.name : 'Family'; };
  /** @param {unknown} e */
  const fail = (e) => toast(/** @type {Error} */ (e).message);

  const paintChores = choresPart(body, () => tab === 'chores' && body.isConnected);

  function paint() {
    tabs.replaceChildren(...[['lists', '🛒 Lists'], ['chores', '✅ Chores']].map(([id, label]) =>
      h('button', { class: tab === id ? 'active' : '', onClick: () => { tab = /** @type {any} */ (id); state.part = id; paint(); } }, label)));
    body.replaceChildren(h('p', { class: 'muted' }, 'Loading…'));
    if (tab === 'lists') paintLists();
    else paintChores();
  }

  // ---- lists ------------------------------------------------------------------------------------

  /** @type {string | null} */
  let currentList = state.part.split(':')[1] || null;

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

  root.append(h('div', { class: 'screen' },
    h('div', { class: 'topbar' }, h('span', { class: 'title' }, 'Organiser'), h('span', { class: 'spacer' }), tabs),
    body));
  onBack(() => { const open = !!body.querySelector('.editor-card'); if (open) paint(); return open; });
  paint();
}
