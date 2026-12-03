// @ts-check
// Home supplies: what's in the fridge, freezer and cupboards, and the rest of the house (toilet roll, nappies,
// cleaning, medicine, pet food). The first screen shows each area; tap one to see and change what's in it. Low
// stock goes on the shopping list by itself, and use-by dates are watched.
import { api } from '../api.js';
import { h, toast, textField, openKeyboard, dateText } from '../ui.js';
import { state, go } from '../main.js';
import { askLabel, openAssistant } from '../assistant.js';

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
/** How much there is, from none to plenty. @type {[string, string, (i: StockItem) => boolean][]} */
const LEVELS = [
  ['out', '🚫 Run out', (i) => i.quantity <= 0],
  ['low', '🛒 Running low', (i) => i.quantity > 0 && isLow(i)],
  ['enough', '👍 Enough', (i) => !isLow(i) && !isLoads(i)],
  ['loads', '📦 Loads of', (i) => !isLow(i) && isLoads(i)],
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
  /** @type {string} 'areas' (the overview) | 'all' | 'out' | 'low' | 'loads' | 'expiring' | 'history' | an area */
  let view = 'areas';
  let search = '';
  const title = h('span', { class: 'title' }, 'Home supplies');
  const back = h('button', { onClick: () => { if (view === 'areas') go('back'); else { view = 'areas'; search = ''; paint(); } } }, '← Back');
  const tabs = h('div', { class: 'segmented stock-tabs' });
  const head = h('div', { class: 'row stock-summary' });
  const body = h('div', { class: 'organiser-body' });

  async function load() {
    try {
      const data = await api.inventory();
      rows = data.items; locations = data.locations; summary = data.summary;
    } catch (e) { toast(/** @type {Error} */ (e).message); }
    paint();
  }

  function paint() {
    const inArea = locations.includes(view);
    back.textContent = view === 'areas' ? '← Back' : '← All areas';
    title.textContent = inArea ? placeName(view) : view === 'out' ? 'Run out' : view === 'loads' ? 'Loads of' : view === 'low' ? 'Running low' : view === 'expiring' ? 'Use soon' : view === 'history' ? 'Supplies history' : view === 'all' ? 'Everything' : 'Home supplies';
    const tab = (/** @type {string} */ id, /** @type {string} */ label) => h('button', { class: view === id ? 'active' : '', onClick: () => { view = id; paint(); } }, label);
    tabs.replaceChildren(tab('areas', '🏠 Areas'), tab('all', '📋 Everything'), tab('low', `🛒 Running low${summary && summary.low ? ` (${summary.low})` : ''}`),
      tab('expiring', `⏳ Use soon${summary && summary.expiringSoon + summary.expired ? ` (${summary.expiringSoon + summary.expired})` : ''}`), tab('history', '🕘 History'),
      h('button', { class: search ? 'active' : '', onClick: () => openKeyboard({ title: 'Find something', value: search, maxLength: 40, onDone: (v) => { search = v.trim(); if (search && view === 'areas') view = 'all'; paint(); } }) }, search ? `🔍 “${search}” ✕` : '🔍 Find'));
    head.replaceChildren(...(summary && view === 'areas' ? /** @type {HTMLElement[]} */ ([
      ...LEVELS.filter(([id]) => id !== 'enough').map(([id, label, is]) => {
        const count = rows.filter((r) => is(r.item)).length;
        return count ? h('button', { class: id === 'out' ? 'chip bad' : 'chip', onClick: () => { view = id; paint(); } }, `${label}: ${count}`) : null;
      }),
      h('span', { class: 'chip' }, `${summary.items} things kept`),
      summary.expired ? h('span', { class: 'chip bad' }, `⚠️ ${summary.expired} past date`) : null,
      summary.wastedThisMonth ? h('span', { class: 'chip' }, `🗑️ ${summary.wastedThisMonth} thrown away this month`) : null,
    ].filter(Boolean)) : []));
    if (view === 'history') { showHistory(); return; }
    if (view === 'areas') { showAreas(); return; }
    const needle = search.toLowerCase();
    const shown = rows.filter(({ item }) =>
      (!needle || item.name.toLowerCase().includes(needle)) && (
        view === 'all' ? true
          : view === 'low' ? isLow(item)
            : view === 'out' ? item.quantity <= 0
            : view === 'loads' ? !isLow(item) && isLoads(item)
            : view === 'expiring' ? useSoon(item)
              : item.location === view));
    if (view === 'expiring') shown.sort((a, b) => String(a.item.expires).localeCompare(String(b.item.expires)));
    const children = [];
    if (inArea) children.push(quickAdd(view));
    children.push(shown.length === 0
      ? h('p', { class: 'muted' }, search ? `Nothing called “${search}”.` : inArea ? `Nothing in ${area(view).name.toLowerCase()} yet. Tap something above to add it.` : 'Nothing here.')
      : view === 'all' ? h('div', { class: 'agenda' }, ...LEVELS.map(([, label, is]) => {
        const here = shown.filter((r) => is(r.item));
        return here.length ? h('section', null, h('h3', null, `${label} (${here.length})`), h('div', { class: 'stock-list' }, ...here.map(({ item, runsOut }) => stockRow(item, runsOut)))) : '';
      }))
      : h('div', { class: 'stock-list' }, ...shown.map(({ item, runsOut }) => stockRow(item, runsOut))));
    body.replaceChildren(...children);
  }

  /** The overview: one card per area, with what needs doing there. */
  function showAreas() {
    const cards = locations.map((l) => {
      const here = rows.filter((r) => r.item.location === l).map((r) => r.item);
      const low = here.filter(isLow).length;
      const soon = here.filter(useSoon).length;
      const a = area(l);
      return h('button', { class: here.length ? 'area-card' : 'area-card unused', onClick: () => { view = l; paint(); } },
        h('span', { class: 'area-icon' }, a.icon),
        h('div', { class: 'area-name' }, a.name),
        h('div', { class: 'small muted' }, here.length ? `${here.length} ${here.length === 1 ? 'thing' : 'things'}` : a.hint),
        h('div', { class: 'area-badges' },
          ...[low ? h('span', { class: 'badge busy' }, `🛒 ${low} low`) : null, soon ? h('span', { class: 'badge bad' }, `⏳ ${soon} use soon`) : null].filter((x) => x !== null)));
    });
    cards.push(h('button', { class: 'area-card unused', onClick: () => openKeyboard({ title: 'New area, e.g. Garage freezer', maxLength: 30, onDone: (v) => {
      const name = v.trim().toLowerCase();
      if (!name) return;
      if (!locations.includes(name)) locations.push(name);
      view = name; paint();
    } }) }, h('span', { class: 'area-icon' }, '➕'), h('div', { class: 'area-name' }, 'New area'), h('div', { class: 'small muted' }, 'Garage, shed, utility room…')));
    body.replaceChildren(h('div', { class: 'area-grid' }, ...cards));
  }

  /** Buttons for the things people usually keep in this area: one tap adds one (or one more). @param {string} where */
  function quickAdd(where) {
    const common = area(where).common;
    return h('div', { class: 'quick-add' },
      h('div', { class: 'label' }, 'Quick add'),
      h('div', { class: 'choices' },
        ...common.map((name) => {
          const have = rows.find((r) => r.item.name.toLowerCase() === name.toLowerCase());
          return h('button', { class: have ? 'choice on' : 'choice', onClick: async () => {
            try {
              if (have) await api.adjustStock(have.item.id, 1, 'bought', me());
              else await api.addStock({ name, location: where, quantity: 1, unit: '', min: null, expires: null, expiryKind: null, frozenOn: where === 'freezer' ? today() : null, notes: null, memberId: me() });
              toast(have ? `One more ${name.toLowerCase()}` : `${name} added`);
              await load();
            } catch (e) { toast(/** @type {Error} */ (e).message); }
          } }, have ? `${name} · ${have.item.quantity}` : `+ ${name}`);
        }),
        h('button', { class: 'choice', onClick: () => editor(null) }, '+ Something else…')));
  }

  /** @param {StockItem} item @param {string | null} runsOut */
  function stockRow(item, runsOut) {
    const low = isLow(item);
    const adjust = async (/** @type {number} */ change, /** @type {string} */ reason) => {
      try {
        const r = await api.adjustStock(item.id, change, reason, me());
        if (r.addedToShopping) toast(`${item.name} is on the shopping list`);
        await load();
      } catch (e) { toast(/** @type {Error} */ (e).message); }
    };
    return h('div', { class: low ? 'stock-row low' : 'stock-row' },
      h('button', { class: 'ghost stock-name', onClick: () => editor(item) },
        h('div', { class: 'name' }, item.name),
        h('div', { class: 'small muted' }, locations.includes(view) ? '' : `${placeName(item.location)} · `,
          item.quantity <= 0 ? 'None left' : amount(item),
          item.min !== null ? ` · keep ${item.min}` : '',
          runsOut && item.quantity > 0 ? ` · runs out about ${dateText(new Date(runsOut), { day: 'numeric', month: 'short' })}` : '',
          item.frozenOn ? ` · frozen ${dateText(new Date(item.frozenOn), { day: 'numeric', month: 'short' })}` : ''),
        dateChip(item)),
      h('button', { class: 'round', onClick: () => adjust(-1, 'used'), disabled: item.quantity <= 0 }, '−'),
      h('span', { class: 'qty' }, item.quantity <= 0 ? '0' : String(Number(item.quantity.toFixed(2)))),
      h('button', { class: 'round', onClick: () => adjust(1, 'bought') }, '+'),
      h('button', { class: 'ghost', onClick: () => adjust(0, 'out') }, 'Ran out'));
  }

  async function showHistory() {
    body.replaceChildren(h('p', { class: 'muted' }, 'Loading…'));
    try {
      /** @type {{ name: string, change: number, after: number, reason: string, at: string }[]} */
      const changes = await api.stockHistory();
      const words = /** @type {Record<string, string>} */ ({ used: 'Used', added: 'Added', wasted: 'Thrown away', out: 'Ran out', counted: 'Counted', bought: 'Bought' });
      body.replaceChildren(changes.length === 0 ? h('p', { class: 'muted' }, 'No changes yet.') : h('div', { class: 'card' },
        ...changes.map((c) => h('div', { class: 'list-item' },
          h('span', { class: 'spacer-text' }, `${words[c.reason] || c.reason}: ${c.name}`),
          h('span', { class: 'muted' }, `${c.change > 0 ? '+' : ''}${Number(c.change.toFixed(2))} → ${Number(c.after.toFixed(2))}`),
          h('span', { class: 'muted small-text' }, new Date(c.at).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' }))))));
    } catch (e) { toast(/** @type {Error} */ (e).message); }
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

  /** @param {StockItem | null} item */
  function editor(item) {
    const data = {
      name: item ? item.name : '', location: item ? item.location : (locations.includes(view) ? view : 'fridge'),
      quantity: item ? item.quantity : 1, unit: item ? item.unit : '', min: item ? item.min : null,
      expires: item ? item.expires : null, expiryKind: item ? item.expiryKind : 'use-by', frozenOn: item ? item.frozenOn : null, notes: item ? item.notes : null,
    };
    const layer = h('div', { class: 'assistant-layer centre' });
    const close = () => layer.remove();
    const name = textField({ value: data.name, placeholder: 'Name, e.g. Milk', maxLength: 60, onChange: (v) => { data.name = v; } });
    const unit = textField({ value: data.unit, placeholder: 'Unit (optional), e.g. pints, g', maxLength: 15, onChange: (v) => { data.unit = v; } });
    const qty = h('span', { class: 'qty big' }, String(data.quantity));
    const min = h('span', { class: 'qty' }, data.min === null ? 'off' : String(data.min));
    const places = h('div', { class: 'choices' });
    const paintPlaces = () => places.replaceChildren(...locations.map((l) => h('button', { class: data.location === l ? 'choice on' : 'choice', onClick: () => { data.location = l; paintPlaces(); } }, placeName(l))),
      h('button', { class: 'choice', onClick: () => openKeyboard({ title: 'New place, e.g. Garage freezer', maxLength: 30, onDone: (v) => { if (v.trim()) { data.location = v.trim().toLowerCase(); if (!locations.includes(data.location)) locations.push(data.location); paintPlaces(); } } }) }, '+ New place'));
    paintPlaces();
    const dateInput = (/** @type {string | null} */ value, /** @type {(v: string | null) => void} */ set) => {
      const input = /** @type {HTMLInputElement} */ (h('input', { type: 'date', class: 'field date', value: value || '' }));
      input.addEventListener('change', () => set(input.value || null));
      return input;
    };
    const kinds = h('div', { class: 'choices' });
    const paintKinds = () => kinds.replaceChildren(...[['use-by', 'Use by'], ['best-before', 'Best before']].map(([k, label]) =>
      h('button', { class: data.expiryKind === k ? 'choice on' : 'choice', onClick: () => { data.expiryKind = k; paintKinds(); } }, label)));
    paintKinds();
    const step = (/** @type {number} */ d) => { data.quantity = Math.max(0, Math.round((data.quantity + d) * 100) / 100); qty.textContent = String(data.quantity); };
    const stepMin = (/** @type {number} */ d) => { const v = Math.max(-1, (data.min === null ? -1 : data.min) + d); data.min = v < 0 ? null : v; min.textContent = data.min === null ? 'off' : String(data.min); };
    const save = async () => {
      if (!data.name.trim()) { toast('Give it a name.'); return; }
      try {
        const body = { ...data, memberId: me() };
        if (item) await api.saveStock(item.id, body); else await api.addStock(body);
        close(); toast(`${data.name} saved`); await load();
      } catch (e) { toast(/** @type {Error} */ (e).message); }
    };
    layer.append(h('div', { class: 'sheet stock-editor' },
      h('h2', null, item ? item.name : 'Add to supplies'),
      name.el,
      h('label', null, 'Where'), places,
      h('label', null, 'How many'),
      h('div', { class: 'stepper' }, h('button', { onClick: () => step(-1) }, '−1'), h('button', { onClick: () => step(-0.5) }, '−½'), qty,
        h('button', { onClick: () => step(0.5) }, '+½'), h('button', { onClick: () => step(1) }, '+1')),
      unit.el,
      h('label', null, 'Add to the shopping list when down to'),
      h('div', { class: 'stepper' }, h('button', { onClick: () => stepMin(-1) }, '−'), min, h('button', { onClick: () => stepMin(1) }, '+')),
      h('label', null, 'Date on the pack'),
      h('div', { class: 'row' }, dateInput(data.expires, (v) => { data.expires = v; }), kinds),
      data.location === 'freezer' || (item && item.frozenOn) ? h('label', null, 'Went in the freezer on') : null,
      data.location === 'freezer' || (item && item.frozenOn) ? dateInput(data.frozenOn, (v) => { data.frozenOn = v; }) : null,
      h('div', { class: 'row actions' },
        h('button', { class: 'primary', onClick: save }, 'Save'),
        item ? h('button', { onClick: async () => { await api.adjustStock(item.id, -item.quantity, 'wasted', me()); close(); toast(`${item.name} thrown away`); load(); } }, '🗑️ Thrown away') : null,
        item ? h('button', { class: 'danger', onClick: async () => { await api.removeStock(item.id); close(); load(); } }, 'Delete') : null,
        h('button', { class: 'ghost', onClick: close }, 'Cancel'))));
    document.body.append(layer);
  }

  root.append(h('div', { class: 'screen' },
    h('div', { class: 'topbar' },
      back,
      title,
      h('span', { class: 'spacer' }),
      h('button', { onClick: openAssistant }, askLabel()),
      h('button', { onClick: addSeveral }, '+ Add several'),
      h('button', { class: 'primary', onClick: () => editor(null) }, '+ Add item')),
    tabs, head, body));
  load();
}
