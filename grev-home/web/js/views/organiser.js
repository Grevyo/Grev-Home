// @ts-check
// Lists (shopping, to-dos) and, on a page of its own, chores with points.
import { api } from '../api.js';
import { h, toast, openKeyboard } from '../ui.js';
import { state, go, onBack } from '../main.js';
import { qrCanvas } from '../qr.js';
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
  const chores = state.part.split(':')[0] === 'chores';

  const body = h('div', { class: 'organiser-body' });

  /** @param {string | null} id */
  const member = (id) => members.find((m) => m.grevId === id) || null;
  /** @param {string | null} id */
  const nameOf = (id) => { const m = member(id); return m ? m.name : 'Family'; };
  /** @param {unknown} e */
  const fail = (e) => toast(/** @type {Error} */ (e).message);

  const paintChores = choresPart(body, () => chores && body.isConnected);

  function paint() {
    body.replaceChildren(h('p', { class: 'muted' }, 'Loading…'));
    if (chores) paintChores(); else paintLists();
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
      h('button', { class: 'text', 'aria-label': `Change ${item.text}`, onClick: () => openKeyboard({ title: 'What should it say?', value: item.text, maxLength: 120, onDone: async (text) => {
        if (!text.trim() || text.trim() === item.text) return;
        try { await api.renameListItem(list.id, item.id, text); paintLists(); } catch (e) { fail(e); }
      } }) }, item.text, item.done && item.doneBy ? h('small', null, ` · ${nameOf(item.doneBy)}`) : null),
      h('button', { class: 'ghost small', 'aria-label': `Remove ${item.text}`, onClick: async () => {
        try {
          await api.removeListItem(list.id, item.id);
          toast(`${item.text} removed`, { label: 'Undo', run: async () => {
            try {
              const back = await api.addListItem(list.id, item.text, item.addedBy);
              if (item.done) await api.toggleListItem(list.id, back.id, item.doneBy);
            } catch (e) { fail(e); }
            if (body.isConnected) paintLists();
          } });
          paintLists();
        } catch (e) { fail(e); }
      } }, '✕'));

    const existing = new Set(open.map((/** @type {any} */ i) => i.text.toLowerCase()));
    const isShopping = list.name.toLowerCase().includes('shop');
    /** On a shopping list, commas go between several things: "milk, eggs, bread". @param {string} text */
    const add = async (text) => {
      const things = (isShopping ? text.split(',') : [text]).map((t) => t.trim()).filter(Boolean);
      try { for (const thing of things) await api.addListItem(list.id, thing, me ? me.grevId : null); } catch (e) { fail(e); }
      if (things.length) paintLists();
    };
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
          h('button', { class: 'ghost', 'aria-label': 'More for this list', onClick: () => more(list, items.length) }, '⋯'),
          h('button', { onClick: () => takeOut(list) }, '📱 On my phone'),
          h('button', { class: 'primary', onClick: () => openKeyboard({ title: isShopping ? `Add to ${list.name} (commas between several)` : `Add to ${list.name}`, maxLength: 120, onDone: add }) }, '+ Add')),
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

  /** What's done to a whole list now and then. @param {any} list @param {number} things how many are on it */
  function more(list, things) {
    const layer = h('div', { class: 'assistant-layer centre', onClick: (/** @type {Event} */ e) => { if (e.target === layer) layer.remove(); } });
    const ask = () => layer.replaceChildren(h('div', { class: 'sheet' }, h('h2', null, `Delete “${list.name}”?`),
      h('p', { class: 'muted' }, things ? `Everything on it goes too: ${things} ${things === 1 ? 'thing' : 'things'}.` : 'It’s empty.'),
      h('div', { class: 'row actions' }, h('button', { class: 'ghost', onClick: () => layer.remove() }, 'Keep it'), h('span', { class: 'spacer' }),
        h('button', { class: 'danger', onClick: async () => {
          layer.remove();
          try { await api.removeList(list.id); currentList = null; paintLists(); } catch (e) { fail(e); }
        } }, 'Delete list'))));
    layer.append(h('div', { class: 'sheet' }, h('h2', null, `${list.icon} ${list.name}`),
      list.private ? h('button', { onClick: async () => {
        layer.remove();
        try { await api.shareList(list.id); toast('Shared with the family'); paintLists(); } catch (e) { fail(e); }
      } }, '👪 Share with the family') : null,
      h('button', { class: 'danger', onClick: ask }, '🗑️ Delete list'),
      h('div', { class: 'row actions' }, h('span', { class: 'spacer' }), h('button', { class: 'ghost', onClick: () => layer.remove() }, 'Close'))));
    document.body.append(layer);
  }

  /** A code to scan, that opens the list on a phone to take to the shop. @param {any} list */
  async function takeOut(list) {
    let url;
    try { ({ url } = await api.listOnPhone(list.id)); } catch (e) { fail(e); return; }
    const layer = h('div', { class: 'assistant-layer centre', onClick: (/** @type {Event} */ e) => { if (e.target === layer) close(); } });
    const close = () => { layer.remove(); if (body.isConnected) paintLists(); };
    layer.append(h('div', { class: 'sheet' }, h('h2', null, `📱 ${list.name} on your phone`),
      ...(url ? [h('p', { class: 'muted' }, 'Scan this with your phone on the home Wi-Fi, then keep the page open. You can tick things off at the shop, and they’re ticked here when you’re back.'),
        h('div', { class: 'photo-code' }, qrCanvas(url, 300)),
        h('p', { class: 'muted small-text' }, 'It works for a day, and only opens this list.')]
        : [h('p', { class: 'muted' }, 'This screen isn’t on the home Wi-Fi, so a phone can’t reach it. Connect it in Settings → Wi-Fi.')]),
      h('div', { class: 'row actions' }, h('span', { class: 'spacer' }), h('button', { class: 'primary', onClick: close }, 'Done'))));
    document.body.append(layer);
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
    h('div', { class: 'topbar' }, h('span', { class: 'title' }, chores ? 'Chores' : 'Lists'), h('span', { class: 'spacer' }),
      ...(chores ? [h('button', { onClick: () => go('routines') }, '🌅 Routines'), h('button', { onClick: () => go('money') }, '🐷 Pocket money')] : [])),
    body));
  onBack(() => { const open = !!body.querySelector('.editor-card'); if (open) paint(); return open; });
  paint();
}
