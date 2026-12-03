// @ts-check
// Kitchen stock: what's in the fridge, freezer, cupboards and the rest of the house. Low stock goes on the shopping
// list by itself, and use-by dates are watched.
import { api } from '../api.js';
import { h, toast, textField, openKeyboard } from '../ui.js';
import { state, go } from '../main.js';
import { openAssistant } from '../assistant.js';

/**
 * @typedef {{ id: string, name: string, location: string, quantity: number, unit: string, min: number | null,
 *   expires: string | null, expiryKind: string | null, frozenOn: string | null, barcode: string | null, notes: string | null }} StockItem
 * @typedef {{ items: number, low: number, expiringSoon: number, expired: number, wastedThisMonth: number, frequentlyUsed: string[] }} StockSummary
 */

const PLACES = /** @type {Record<string, string>} */ ({
  fridge: '🧊 Fridge', freezer: '❄️ Freezer', cupboard: '🥫 Cupboard', drinks: '🥤 Drinks', cleaning: '🧽 Cleaning', toiletries: '🧴 Toiletries',
});
const placeName = (/** @type {string} */ p) => PLACES[p] || `📦 ${p.charAt(0).toUpperCase()}${p.slice(1)}`;
const today = () => new Date().toISOString().slice(0, 10);
const daysUntil = (/** @type {string} */ day) => Math.round((Date.parse(day) - Date.parse(today())) / 86400000);
const amount = (/** @type {StockItem} */ i) => `${Number(i.quantity.toFixed(2))}${i.unit ? ` ${i.unit}` : ''}`;
const me = () => (state.member ? state.member.grevId : null);

/** @param {StockItem} item */
function dateChip(item) {
  if (!item.expires || item.quantity <= 0) return null;
  const d = daysUntil(item.expires);
  const kind = item.expiryKind === 'best-before' ? 'Best before' : 'Use by';
  const text = d < 0 ? `${kind} passed` : d === 0 ? `${kind} today` : d === 1 ? `${kind} tomorrow` : `${kind} ${new Date(item.expires).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;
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
  /** @type {string} 'all' | 'low' | 'expiring' | 'history' | a location */
  let view = 'all';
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
    const tab = (/** @type {string} */ id, /** @type {string} */ label) => h('button', { class: view === id ? 'active' : '', onClick: () => { view = id; paint(); } }, label);
    tabs.replaceChildren(tab('all', 'Everything'), ...locations.map((l) => tab(l, placeName(l))), tab('low', 'Running low'), tab('expiring', 'Use soon'), tab('history', 'History'));
    head.replaceChildren(...(summary ? /** @type {HTMLElement[]} */ ([
      h('span', { class: 'chip' }, `📦 ${summary.items} items`),
      summary.low ? h('span', { class: 'chip' }, `🛒 ${summary.low} running low`) : null,
      summary.expiringSoon ? h('span', { class: 'chip warn' }, `⏳ ${summary.expiringSoon} to use soon`) : null,
      summary.expired ? h('span', { class: 'chip bad' }, `⚠️ ${summary.expired} past date`) : null,
      summary.wastedThisMonth ? h('span', { class: 'chip' }, `🗑️ ${summary.wastedThisMonth} thrown away this month`) : null,
    ].filter(Boolean)) : []));
    if (view === 'history') { showHistory(); return; }
    const shown = rows.filter(({ item }) =>
      view === 'all' ? true
        : view === 'low' ? item.quantity <= 0 || (item.min !== null && item.quantity <= item.min)
          : view === 'expiring' ? !!item.expires && item.quantity > 0 && daysUntil(item.expires) <= 3
            : item.location === view);
    if (view === 'expiring') shown.sort((a, b) => String(a.item.expires).localeCompare(String(b.item.expires)));
    body.replaceChildren(shown.length === 0
      ? h('p', { class: 'muted' }, view === 'all' ? 'Nothing here yet. Tap "Add item", or tell Grev what you bought.' : 'Nothing here.')
      : h('div', { class: 'stock-list' }, ...shown.map(({ item, runsOut }) => stockRow(item, runsOut))));
  }

  /** @param {StockItem} item @param {string | null} runsOut */
  function stockRow(item, runsOut) {
    const low = item.quantity <= 0 || (item.min !== null && item.quantity <= item.min);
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
        h('div', { class: 'small muted' }, view === 'all' || view === 'low' || view === 'expiring' ? `${placeName(item.location)} · ` : '',
          item.quantity <= 0 ? 'None left' : amount(item),
          item.min !== null ? ` · keep ${item.min}` : '',
          runsOut && item.quantity > 0 ? ` · runs out about ${new Date(runsOut).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : '',
          item.frozenOn ? ` · frozen ${new Date(item.frozenOn).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : ''),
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
      h('h2', null, item ? item.name : 'Add to stock'),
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
      h('button', { onClick: () => go('home') }, '← Home'),
      h('span', { class: 'title' }, 'Kitchen stock'),
      h('span', { class: 'spacer' }),
      h('button', { onClick: openAssistant }, '✨ Tell Grev'),
      h('button', { class: 'primary', onClick: () => editor(null) }, '+ Add item')),
    tabs, head, body));
  load();
}
