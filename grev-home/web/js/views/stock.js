// @ts-check
// Home supplies: what's in the fridge, freezer and cupboards, and the rest of the house (toilet roll, nappies,
// cleaning, medicine, pet food). The areas are down the left, with what's in the open one beside them. Low
// stock goes on the shopping list by itself, and use-by dates are watched.
import { api } from '../api.js';
import { h, toast, textField, openKeyboard, dateText, folds } from '../ui.js';
import { dateField, numberField } from '../pickers.js';
import { state, onBack } from '../main.js';

/**
 * @typedef {{ id: string, name: string, location: string, quantity: number, unit: string, min: number | null,
 *   expires: string | null, expiryKind: string | null, frozenOn: string | null, barcode: string | null, notes: string | null }} StockItem
 * @typedef {{ items: number, low: number, expiringSoon: number, expired: number, wastedThisMonth: number, frequentlyUsed: string[] }} StockSummary
 */

/** The usual areas of the house, with things people often keep there (tap one to add it). */
const AREAS = /** @type {Record<string, { icon: string, name: string, hint: string, common: string[] }>} */ ({
  fridge: { icon: '🧊', name: 'Fridge', hint: 'Milk, cheese, leftovers', common: ['Milk', 'Butter', 'Cheese', 'Eggs', 'Yoghurt', 'Ham', 'Orange juice', 'Salad'] },
  freezer: { icon: '❄️', name: 'Freezer', hint: 'Frozen food and batch cooking', common: ['Peas', 'Chips', 'Fish fingers', 'Ice cream', 'Chicken breasts', 'Mince', 'Pizza', 'Bread'] },
  cupboard: { icon: '🥫', name: 'Food cupboards', hint: 'Tins, pasta, cereal, snacks', common: ['Pasta', 'Rice', 'Cereal', 'Baked beans', 'Chopped tomatoes', 'Bread', 'Tea bags', 'Coffee', 'Sugar', 'Flour', 'Crisps'] },
  drinks: { icon: '🥤', name: 'Drinks', hint: 'Squash, fizzy drinks, water', common: ['Squash', 'Lemonade', 'Cola', 'Bottled water', 'Beer', 'Wine'] },
  toiletries: { icon: '🧻', name: 'Bathroom', hint: 'Toilet roll, toothpaste, soap', common: ['Toilet roll', 'Toothpaste', 'Shampoo', 'Conditioner', 'Shower gel', 'Hand soap', 'Deodorant', 'Tissues'] },
  baby: { icon: '👶', name: 'Baby', hint: 'Nappies, wipes, formula', common: ['Nappies', 'Wet wipes', 'Formula', 'Nappy cream', 'Baby food pouches', 'Nappy bags'] },
  cleaning: { icon: '🧽', name: 'Cleaning', hint: 'Sprays, bin bags, dishwasher', common: ['Washing-up liquid', 'Dishwasher tablets', 'Bin bags', 'Bleach', 'Kitchen roll', 'Antibacterial spray', 'Sponges'] },
  laundry: { icon: '🧺', name: 'Laundry', hint: 'Washing powder, softener', common: ['Washing powder', 'Laundry pods', 'Fabric softener', 'Stain remover'] },
  medicine: { icon: '💊', name: 'Medicine', hint: 'First aid and medicines', common: ['Paracetamol', 'Ibuprofen', 'Calpol', 'Plasters', 'Antihistamines', 'Cough mixture'] },
  pets: { icon: '🐾', name: 'Pets', hint: 'Pet food, litter, treats', common: ['Dog food', 'Cat food', 'Cat litter', 'Dog treats', 'Poo bags'] },
});
/** @param {string} p */
const area = (p) => AREAS[p] || { icon: '📦', name: `${p.charAt(0).toUpperCase()}${p.slice(1)}`, hint: 'A place you made', common: [] };
/** Different kinds of the things above. @type {Record<string, string[]>} */
const KINDS = {
  Milk: ['Blue milk', 'Green milk', 'Red milk', 'Soya milk', 'Oat milk', 'Almond milk'], Bread: ['White bread', 'Brown bread', 'Seeded bread', 'Rolls', 'Wraps'],
  Cheese: ['Cheddar', 'Mozzarella', 'Cheese slices', 'Cream cheese'], Pasta: ['Spaghetti', 'Penne', 'Fusilli', 'Lasagne sheets'], Squash: ['Orange squash', 'Blackcurrant squash', 'Summer fruits squash'],
};
const UNITS = ['packs', 'bottles', 'tins', 'bags', 'pints', 'litres', 'kg', 'g'];
/** How much there is. @type {[string, string, string, (i: StockItem) => boolean][]} */
const LEVELS = [
  ['out', '🚫', 'Run out', (i) => i.quantity <= 0],
  ['low', '🛒', 'Running low', (i) => i.quantity > 0 && isLow(i)],
  ['loads', '📦', 'Loads of', (i) => !isLow(i) && isLoads(i)],
];
const placeName = (/** @type {string} */ p) => `${area(p).icon} ${area(p).name}`;
const today = () => new Date().toISOString().slice(0, 10);
const daysUntil = (/** @type {string} */ day) => Math.round((Date.parse(day) - Date.parse(today())) / 86400000);
const amount = (/** @type {StockItem} */ i) => `${Number(i.quantity.toFixed(2))}${i.unit ? ` ${i.unit}` : ''}`;
const isLow = (/** @type {StockItem} */ i) => i.quantity <= 0 || (i.min !== null && i.quantity <= i.min);
/** Enough to last: four or more (1 kg or litre of things kept by weight), and well above when to buy more. */
const isLoads = (/** @type {StockItem} */ i) => i.quantity >= (['g', 'ml'].includes(i.unit) ? 1000 : 4) && i.quantity >= 3 * (i.min || 0);
const useSoon = (/** @type {StockItem} */ i) => !!i.expires && i.quantity > 0 && daysUntil(i.expires) <= 3;
const me = () => (state.member ? state.member.grevId : null);

/** @param {StockItem} item */
function dateChip(item) {
  if (!item.expires || item.quantity <= 0) return null;
  const d = daysUntil(item.expires);
  const kind = item.expiryKind === 'best-before' ? 'Best before' : 'Use by';
  const text = d < 0 ? `${kind} passed` : d === 0 ? `${kind} today` : d === 1 ? `${kind} tomorrow` : `${kind} ${dateText(new Date(item.expires), { day: 'numeric', month: 'short' })}`;
  return h('span', { class: d < 0 ? 'badge bad' : d <= 2 ? 'badge busy' : 'badge' }, text);
}

/** @param {HTMLElement} root */
export function renderStock(root) {
  /** @type {{ item: StockItem, runsOut: string | null }[]} */
  let rows = [];
  /** @type {string[]} */
  let locations = [];
  /** @type {StockSummary | null} */
  let summary = null;
  /** @type {string} 'all' | 'out' | 'low' | 'expiring' | 'loads' | 'history' | an area */
  let view = 'all';
  let search = '';
  const body = h('div', { class: 'organiser-body' });
  const found = h('button', { onClick: () => openKeyboard({ title: 'Find something', value: search, maxLength: 40, onDone: (v) => {
    search = v.trim();
    if (search) view = 'all';
    paint();
  } }) });
  onBack(() => { const open = !!body.querySelector('.part-form'); if (open) paint(); return open; });

  async function load() {
    try {
      const data = await api.inventory();
      rows = data.items; locations = data.locations; summary = data.summary;
    } catch (e) { toast(/** @type {Error} */ (e).message); }
    if (body.isConnected) paint();
  }

  /** The parts of the house down the left, and what's in the open one beside them. */
  function paint() {
    found.textContent = search ? `🔍 “${search}” ✕` : '🔍 Find';
    const scrolled = [...body.querySelectorAll('.supplies > *')].map((x) => x.scrollTop);
    const items = rows.map((r) => r.item);
    /** @param {string} id @param {string} icon @param {string} name @param {string} about @param {boolean} [bad] */
    const tab = (id, icon, name, about, bad) => h('button', { class: id === view ? 'fold on' : 'fold', onClick: () => { view = id; search = ''; paint(); } },
      h('span', { class: 'area-icon' }, icon), h('span', { class: 'fold-name' }, h('b', null, name), h('span', { class: bad ? 'chosen bad' : 'chosen' }, about)));
    const things = (/** @type {number} */ n) => `${n} ${n === 1 ? 'thing' : 'things'}`;
    const past = summary ? summary.expired : 0;
    const soon = items.filter(useSoon).length;
    body.replaceChildren(h('div', { class: 'supplies' },
      h('div', { class: 'fold-list' },
        tab('all', '📋', 'Everything', things(items.length)),
        ...LEVELS.map(([id, icon, name, is]) => ({ id, icon, name, n: items.filter(is).length })).filter((l) => l.n || l.id === view).map((l) => tab(l.id, l.icon, l.name, things(l.n), l.id === 'out')),
        soon || view === 'expiring' ? tab('expiring', '⏳', 'Use soon', past ? `${past} past the date` : things(soon), !!past) : '',
        h('hr'),
        ...locations.map((l) => {
          const here = items.filter((i) => i.location === l);
          const low = here.filter(isLow).length;
          return tab(l, area(l).icon, area(l).name, here.length ? `${things(here.length)}${low ? ` · ${low} to buy` : ''}` : area(l).hint);
        }),
        h('button', { class: 'fold', onClick: () => newPlace((l) => { view = l; paint(); }) }, h('span', { class: 'area-icon' }, '➕'), h('span', { class: 'fold-name' }, h('b', null, 'New place'))),
        tab('history', '🕘', 'History', summary && summary.wastedThisMonth ? `${summary.wastedThisMonth} thrown away this month` : 'What was used and bought')),
      view === 'history' ? history() : list()));
    [...body.querySelectorAll('.supplies > *')].forEach((x, n) => { x.scrollTop = scrolled[n] || 0; });
  }

  /** @param {(place: string) => void} made */
  const newPlace = (made) => openKeyboard({ title: 'New place, e.g. Garage freezer', maxLength: 30, onDone: (v) => {
    const name = v.trim().toLowerCase();
    if (!name) return;
    if (!locations.includes(name)) locations.push(name);
    made(name);
  } });

  /** What's in the open part, with what has run out or is low first. */
  function list() {
    const needle = search.toLowerCase();
    const level = LEVELS.find(([id]) => id === view);
    const inArea = locations.includes(view);
    const shown = rows.filter(({ item }) => (!needle || item.name.toLowerCase().includes(needle))
      && (view === 'all' || (level ? level[3](item) : view === 'expiring' ? useSoon(item) : item.location === view)));
    shown.sort((a, b) => (view === 'expiring' ? String(a.item.expires).localeCompare(String(b.item.expires))
      : Number(isLow(b.item)) - Number(isLow(a.item)) || a.item.name.localeCompare(b.item.name)));
    const grid = (/** @type {typeof rows} */ some) => h('div', { class: 'supply-grid' }, ...some.map(card));
    return h('div', { class: 'supply-list' },
      ...(inArea ? [h('div', { class: 'choices' }, ...area(view).common.map((name) => h('button', { class: 'choice', onClick: () => paintForm(null, name) }, `+ ${name}`)),
        h('button', { class: 'choice', onClick: () => paintForm(null) }, '+ Something else'))] : []),
      ...(!shown.length ? [h('p', { class: 'muted' }, search ? `Nothing called “${search}”.` : inArea ? 'Nothing here yet. Tap something above to add it.' : rows.length ? 'Nothing here.' : 'Nothing yet. Tap + Add to start.')]
        : inArea || view === 'expiring' ? [grid(shown)]
          : locations.map((l) => ({ l, here: shown.filter((r) => r.item.location === l) })).filter((x) => x.here.length).flatMap(({ l, here }) => [h('h3', null, placeName(l)), grid(here)])));
  }

  /** @param {{ item: StockItem, runsOut: string | null }} row */
  function card({ item, runsOut }) {
    const adjust = async (/** @type {number} */ change, /** @type {string} */ reason) => {
      try {
        const r = await api.adjustStock(item.id, change, reason, me());
        if (r.addedToShopping) toast(`${item.name} is on the shopping list`);
        await load();
      } catch (e) { toast(/** @type {Error} */ (e).message); }
    };
    const short = { day: /** @type {const} */ ('numeric'), month: /** @type {const} */ ('short') };
    const about = [item.min !== null ? `Buy more at ${item.min}` : '', runsOut && item.quantity > 0 ? `Lasts until about ${dateText(new Date(runsOut), short)}` : '',
      item.frozenOn ? `Frozen ${dateText(new Date(item.frozenOn), short)}` : ''].filter(Boolean);
    return h('div', { class: item.quantity <= 0 ? 'supply out' : isLow(item) ? 'supply low' : 'supply' },
      h('button', { class: 'supply-name', onClick: () => paintForm(item) }, h('b', null, item.name), about.length ? h('small', null, about.join(' · ')) : '', dateChip(item)),
      h('div', { class: 'supply-count' },
        h('button', { class: 'round', 'aria-label': `One less ${item.name}`, onClick: () => adjust(-1, 'used'), disabled: item.quantity <= 0 }, '−'),
        h('span', null, item.quantity <= 0 ? 'None' : amount(item)),
        h('button', { class: 'round', 'aria-label': `One more ${item.name}`, onClick: () => adjust(1, 'bought') }, '+')));
  }

  function history() {
    const el = h('div', { class: 'supply-list' }, h('p', { class: 'muted' }, 'Loading…'));
    const words = /** @type {Record<string, string>} */ ({ used: 'Used', added: 'Added', wasted: 'Thrown away', out: 'Ran out', counted: 'Counted', bought: 'Bought' });
    api.stockHistory().then((/** @type {{ name: string, change: number, after: number, reason: string, at: string }[]} */ changes) => el.replaceChildren(
      !changes.length ? h('p', { class: 'muted' }, 'No changes yet.') : h('div', { class: 'card' }, ...changes.map((c) => h('div', { class: 'list-item' },
        h('span', { class: 'spacer-text' }, `${words[c.reason] || c.reason}: ${c.name}`),
        h('span', { class: 'muted' }, `${c.change > 0 ? '+' : ''}${Number(c.change.toFixed(2))} → ${Number(c.after.toFixed(2))}`),
        h('span', { class: 'muted small-text' }, new Date(c.at).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' })))))),
    (/** @type {Error} */ e) => toast(e.message));
    return el;
  }

  /** Types several things at once, which go where things like them are kept (or in the area that's open). */
  function addSeveral() {
    openKeyboard({ title: 'What have you got? e.g. Milk, 6 eggs, bread', maxLength: 1000, multiline: true, onDone: async (text) => {
      if (!text.trim()) return;
      try {
        const { added } = await api.addSeveralStock(text, locations.includes(view) ? view : null, me());
        toast(`Added ${added.join(', ')}`);
        await load();
      } catch (e) { toast(/** @type {Error} */ (e).message); }
    } });
  }

  /** @param {StockItem | null} item the one to change @param {string} [start] what to add, which can be made into the one you have */
  function paintForm(item, start = '') {
    const fresh = () => ({
      name: item ? item.name : start, location: item ? item.location : locations.includes(view) ? view : 'fridge',
      quantity: item ? item.quantity : 1, unit: item ? item.unit : '', min: item ? item.min : null,
      expires: item ? item.expires : null, expiryKind: item ? item.expiryKind : 'use-by', frozenOn: item ? item.frozenOn : null, notes: item ? item.notes : null,
    });
    let data = fresh();
    const form = h('div', { class: 'editor event-form' });
    const part = folds(form, () => draw(), item ? 'many' : 'what');
    /** @param {string} label @param {boolean} on @param {() => void} pick */
    const choice = (label, on, pick) => h('button', { class: on ? 'choice on' : 'choice', onClick: () => { pick(); draw(); } }, label);
    const choices = (/** @type {(Node | string)[]} */ ...list) => h('div', { class: 'choices' }, ...list);
    const own = () => openKeyboard({ title: 'What is it? e.g. Green milk', value: data.name, maxLength: 60, onDone: (v) => { data.name = v.trim() || data.name; draw(); } });
    const places = () => choices(...locations.map((l) => choice(placeName(l), data.location === l, () => { data.location = l; })),
      h('button', { class: 'choice', onClick: () => newPlace((l) => { data.location = l; draw(); }) }, '+ New place'));
    const draw = () => {
      // Different ones of the same thing: the usual ones, and any there have been here.
      const kinds = start ? [...new Set([start, ...(KINDS[start] || []), ...rows.map((r) => r.item.name).filter((n) => n.toLowerCase().includes(start.toLowerCase()))])] : [];
      const frozen = data.location === 'freezer' || data.frozenOn;
      part.show(textField({ value: data.name, placeholder: 'What is it? e.g. Green milk', maxLength: 60, onChange: (v) => { data.name = v.trim(); draw(); } }).el, [
        item ? '' : part('what', '🛒', 'What', data.name || 'Choose or type it',
          h('label', null, 'Where it’s kept'), places(),
          ...(area(data.location).common.length ? [h('label', null, 'Usual things there'), choices(...area(data.location).common.map((name) => choice(name, start === name, () => { start = name; data.name = name; })))] : []),
          ...(start ? [h('label', null, `Which ${start.toLowerCase()}?`), choices(...kinds.map((name) => choice(name, data.name === name, () => { data.name = name; })),
            h('button', { class: 'choice', onClick: own }, '✏️ Another kind'))] : [])),
        part('many', '🔢', 'How many', `${data.quantity}${data.unit ? ` ${data.unit}` : ''}`,
          numberField({ title: 'How many', value: data.quantity, steps: [-1, -0.5, 0.5, 1], decimals: true, onChange: (n) => { data.quantity = n || 0; draw(); } }),
          choices(...[...new Set(['', ...UNITS, data.unit])].map((u) => choice(u || 'Just a number', data.unit === u, () => { data.unit = u; })),
            h('button', { class: 'choice', onClick: () => openKeyboard({ title: 'Measured in', value: data.unit, maxLength: 15, onDone: (v) => { data.unit = v.trim(); draw(); } }) }, '✏️ Other'))),
        item ? part('where', '📍', 'Where', area(data.location).name, places()) : '',
        part('buy', '🛍️', 'Buy more', data.min === null ? 'When it runs out' : `When down to ${data.min}`,
          h('p', { class: 'muted' }, 'It goes on the shopping list when it runs out. It can go on sooner:'),
          numberField({ title: 'Down to', value: data.min, none: 'Off', decimals: true, onChange: (n) => { data.min = n; draw(); } })),
        part('date', '📅', 'Date on the pack', data.expires ? `${data.expiryKind === 'best-before' ? 'Best before' : 'Use by'} ${dateText(new Date(data.expires), { day: 'numeric', month: 'short' })}` : 'None',
          choices(choice('Use by', data.expiryKind !== 'best-before', () => { data.expiryKind = 'use-by'; }), choice('Best before', data.expiryKind === 'best-before', () => { data.expiryKind = 'best-before'; })),
          dateField({ title: 'Date', value: data.expires, optional: true, onChange: (v) => { data.expires = v; draw(); } }).el,
          ...(frozen ? [h('label', null, 'Went in the freezer on'), dateField({ title: 'Date', value: data.frozenOn, optional: true, onChange: (v) => { data.frozenOn = v; draw(); } }).el] : [])),
      ], h('div', { class: 'row actions' },
        h('button', { class: 'ghost', onClick: paint }, 'Cancel'),
        ...(item ? [
          h('button', { class: 'danger', onClick: () => finish(() => api.removeStock(item.id), `${item.name} deleted`) }, 'Delete'),
          h('button', { onClick: () => finish(() => api.adjustStock(item.id, -item.quantity, 'wasted', me()), `${item.name} thrown away`) }, '🗑️ Thrown away'),
          h('button', { onClick: () => finish(() => api.adjustStock(item.id, 0, 'out', me()), `${item.name} is on the shopping list`) }, '🚫 Ran out'),
        ] : []),
        h('span', { class: 'spacer' }),
        item ? '' : h('button', { onClick: () => save(true) }, 'Add, then another'),
        h('button', { class: 'primary', onClick: () => save(false) }, item ? 'Save' : 'Add')));
    };
    /** @param {() => Promise<unknown>} change @param {string} done */
    async function finish(change, done) {
      try { await change(); toast(done); await load(); } catch (e) { toast(/** @type {Error} */ (e).message); }
    }
    /** @param {boolean} another whether to stay here for the next one */
    async function save(another) {
      if (!data.name) { toast('Choose or type what it is.'); return; }
      const have = item ? null : rows.map((r) => r.item).find((i) => i.location === data.location && i.name.toLowerCase() === data.name.toLowerCase() && (!data.unit || i.unit === data.unit));
      const sent = { ...data, frozenOn: data.frozenOn || (!item && data.location === 'freezer' ? today() : null), memberId: me() };
      try {
        if (item) await api.saveStock(item.id, sent);
        else if (have) {
          await api.adjustStock(have.id, data.quantity, 'bought', me());
          if (data.expires) await api.saveStock(have.id, { ...have, quantity: have.quantity + data.quantity, expires: data.expires, expiryKind: data.expiryKind, memberId: me() });
        } else await api.addStock(sent);
        toast(item ? 'Saved' : `${data.name} added`);
        if (!another) { await load(); return; }
        const fetched = await api.inventory();
        rows = fetched.items; locations = [...new Set([...fetched.locations, data.location])]; summary = fetched.summary;
        data = { ...fresh(), location: data.location };
        part.open('what');
        draw();
      } catch (e) { toast(/** @type {Error} */ (e).message); }
    }
    draw();
    body.replaceChildren(h('div', { class: 'card editor-card part-form' }, h('h2', null, item ? item.name : 'Add to supplies'), form));
  }

  root.append(h('div', { class: 'screen' },
    h('div', { class: 'topbar supplies-bar' },
      h('span', { class: 'title' }, 'Home supplies'),
      h('span', { class: 'spacer' }),
      found,
      h('button', { onClick: addSeveral }, '+ Add several'),
      h('button', { class: 'primary', onClick: () => paintForm(null) }, '+ Add')),
    body));
  load();
}
