// @ts-check
// Home supplies: what's in the fridge, freezer and cupboards, and the rest of the house (toilet roll, nappies,
// cleaning, medicine, pet food). The areas are down the left, with what's in the open one beside them. Low
// stock goes on the shopping list by itself, and use-by dates are watched.
import { api } from '../api.js';
import { h, avatar, toast, textField, openKeyboard, dateText, folds } from '../ui.js';
import { dateField, numberField, openKeypad } from '../pickers.js';
import { state, onBack } from '../main.js';
import { addDays, dayKey } from '../cal.js';
import { emojiChoices } from '../emoji.js';
import { photoImport, tickList } from '../photo-import.js';

/**
 * @typedef {{ id: string, name: string, location: string, quantity: number, unit: string, min: number | null,
 *   expires: string | null, expiryKind: string | null, frozenOn: string | null, barcode: string | null, notes: string | null,
 *   packSize: number | null, pack: string | null, people: string[] | null, emoji?: string | null }} StockItem quantity and min count what's in the packs, when they have a size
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
const UNITS = ['packs', 'boxes', 'bottles', 'tins', 'bags', 'pints', 'litres', 'kg', 'g'];
/** What's in a pack. */
const INSIDE = ['tablets', 'rolls', 'ml', 'g'];
const measured = (/** @type {string} */ unit) => unit === 'ml' || unit === 'g';
/** How much there is. @type {[string, string, string, (i: StockItem) => boolean][]} */
const LEVELS = [
  ['out', '🚫', 'Run out', (i) => i.quantity <= 0],
  ['low', '🛒', 'Running low', (i) => i.quantity > 0 && isLow(i)],
  ['loads', '📦', 'Loads of', (i) => !isLow(i) && isLoads(i)],
];
/** A picture for a thing from its name, or its place's. @type {[RegExp, string][]} */
const ITEM_ICONS = [
  [/milk/, '🥛'], [/egg/, '🥚'], [/cheese|cheddar|mozzarella/, '🧀'], [/butter|marg/, '🧈'], [/yog/, '🥣'], [/bacon/, '🥓'], [/ham|salami|turkey slices/, '🍖'],
  [/chicken|nugget/, '🍗'], [/mince|beef|steak|burger/, '🥩'], [/sausage|hot dog/, '🌭'], [/fish|salmon|tuna|cod/, '🐟'], [/prawn|shrimp/, '🍤'], [/pizza/, '🍕'],
  [/chips|fries/, '🍟'], [/peas|beans|sweetcorn|corn/, '🫛'], [/ice cream|ice lolly|lolly/, '🍨'], [/bread|roll|loaf|bagel|crumpet|wrap|toast/, '🍞'],
  [/pasta|spaghetti|penne|fusilli|lasagne|noodle/, '🍝'], [/rice/, '🍚'], [/cereal|porridge|oats|granola/, '🥣'], [/tomato/, '🍅'], [/potato/, '🥔'],
  [/carrot/, '🥕'], [/onion/, '🧅'], [/garlic/, '🧄'], [/salad|lettuce|spinach|cabbage|kale/, '🥬'], [/cucumber/, '🥒'], [/pepper/, '🫑'], [/mushroom/, '🍄'],
  [/broccoli/, '🥦'], [/avocado/, '🥑'], [/apple/, '🍎'], [/banana/, '🍌'], [/orange|satsuma|clementine/, '🍊'], [/lemon|lime/, '🍋'], [/grape/, '🍇'],
  [/strawberr|berr/, '🍓'], [/pear/, '🍐'], [/melon/, '🍈'], [/pineapple/, '🍍'], [/flour|sugar|salt/, '🧂'], [/tea/, '🍵'], [/coffee/, '☕'],
  [/crisp/, '🥔'], [/biscuit|cookie/, '🍪'], [/chocolate|choc/, '🍫'], [/sweet|candy/, '🍬'], [/cake/, '🍰'], [/honey|jam|spread|nutella/, '🍯'],
  [/juice|squash/, '🧃'], [/water/, '💧'], [/cola|coke|pepsi|lemonade|fanta|sprite|fizzy|can of/, '🥤'], [/beer|lager|cider/, '🍺'], [/wine|prosecco/, '🍷'],
  [/toilet roll|loo roll|toilet paper/, '🧻'], [/kitchen roll|tissue/, '🧻'], [/toothpaste|toothbrush/, '🪥'], [/shampoo|conditioner|shower gel|body wash|lotion|cream/, '🧴'],
  [/soap/, '🧼'], [/deodorant/, '🧴'], [/razor/, '🪒'], [/nappy|nappies|diaper/, '👶'], [/wipe/, '🧻'], [/formula|baby food|pouch/, '🍼'],
  [/washing-up|washing up|dishwasher/, '🍽️'], [/bin bag|rubbish/, '🗑️'], [/bleach|spray|cleaner|polish|disinfect/, '🧴'], [/sponge|cloth/, '🧽'],
  [/washing powder|pods|softener|detergent|stain/, '🧺'], [/paracetamol|ibuprofen|calpol|tablet|medicine|antihistamine|cough/, '💊'], [/plaster/, '🩹'],
  [/dog/, '🐕'], [/cat litter|litter/, '🐈'], [/cat/, '🐈'], [/poo bag/, '🐾'], [/batter/, '🔋'], [/bulb/, '💡'],
];
/** The picture that goes with a name, or the place's. @param {{ name: string, location: string }} i */
const guessIcon = (i) => (ITEM_ICONS.find(([words]) => words.test(i.name.toLowerCase())) || [null, area(i.location).icon])[1];
/** Its own picture, if one was chosen. @param {{ name: string, location: string, emoji?: string | null }} i */
const itemIcon = (i) => i.emoji || guessIcon(i);
/** Pictures to pick from for supplies. */
const SUPPLY_PICTURES = ['🥛', '🧀', '🥚', '🍞', '🧈', '🥩', '🍗', '🐟', '🥦', '🍎', '🍌', '🥫', '🍝', '🍚', '🥣', '☕', '🍵', '🧃', '🍺', '🍷', '🧻', '🪥', '🧴', '🧼', '🧽', '🧺', '💊', '🩹', '🍼', '🐶', '🐱', '🔋', '💡', '🗑️'];
const placeName = (/** @type {string} */ p) => `${area(p).icon} ${area(p).name}`;
const today = () => new Date().toISOString().slice(0, 10);
const daysUntil = (/** @type {string} */ day) => Math.round((Date.parse(day) - Date.parse(today())) / 86400000);
const count = (/** @type {number} */ n, /** @type {string} */ unit) => `${Number(n.toFixed(2))}${unit ? ` ${n === 1 ? one(unit) : unit}` : ''}`;
const one = (/** @type {string} */ unit) => (unit === 'boxes' ? 'box' : unit.length > 2 ? unit.replace(/s$/, '') : unit);
/** "2 packs", "1 pack + 7 tablets" or "7 tablets". @param {StockItem} i @param {number} [n] */
function amount(i, n = i.quantity) {
  if (!i.packSize) return count(n, i.unit);
  const packs = Math.floor(n / i.packSize + 1e-9);
  const loose = Math.max(0, n - packs * i.packSize);
  return [packs ? count(packs, i.pack || 'packs') : '', loose > 1e-6 || !packs ? count(loose, i.unit || (packs ? '' : 'left')) : ''].filter(Boolean).join(' + ');
}
const isLow = (/** @type {StockItem} */ i) => i.quantity <= 0 || (i.min !== null && i.quantity <= i.min);
/** Enough to last: four or more (1 kg or litre of things kept by weight), and well above when to buy more. */
const isLoads = (/** @type {StockItem} */ i) => i.quantity >= (i.packSize ? 4 * i.packSize : measured(i.unit) ? 1000 : 4) && i.quantity >= 3 * (i.min || 0);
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
  /** What usually runs out or gets bought when. @type {{ itemId: string, name: string, text: string, due: string | null }[]} */
  let habits = [];
  /** @type {string} 'all' | 'out' | 'low' | 'expiring' | 'loads' | 'history' | an area */
  let view = 'all';
  let search = state.part; // something found by searching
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
      rows = data.items; locations = data.locations; summary = data.summary; habits = data.habits || [];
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

  /** What will probably be needed in the next couple of days, going by what usually happens. */
  function likely() {
    const soon = dayKey(addDays(new Date(), 2));
    const now = habits.filter((x) => x.due && x.due <= soon).slice(0, 3);
    return now.length ? h('div', { class: 'card' }, h('h3', null, '💡 You’ll probably need'), ...now.map((x) => h('div', { class: 'list-item' },
      h('span', { class: 'spacer-text' }, h('b', null, x.name), h('div', { class: 'muted small-text' }, x.text)),
      h('button', { onClick: async () => {
        try { await api.needStock(x.itemId, me()); toast(`${x.name} is on the shopping list`); await load(); } catch (e) { toast(/** @type {Error} */ (e).message); }
      } }, '🛒 Add to shopping')))) : '';
  }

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
      view === 'all' && !search ? likely() : '',
      ...(inArea ? [h('div', { class: 'choices' }, ...area(view).common.map((name) => h('button', { class: 'choice', onClick: () => paintForm(null, name) }, `+ ${name}`)),
        h('button', { class: 'choice', onClick: () => paintForm(null) }, '+ Something else'))] : []),
      ...(!shown.length ? [h('p', { class: 'muted' }, search ? `Nothing called “${search}”.` : inArea ? 'Nothing here yet. Tap something above to add it.' : rows.length ? 'Nothing here.' : 'Nothing yet. Tap + Add to start.')]
        : inArea || view === 'expiring' ? [grid(shown)]
          : locations.map((l) => ({ l, here: shown.filter((r) => r.item.location === l) })).filter((x) => x.here.length).flatMap(({ l, here }) => [h('h3', { class: 'group-head' }, placeName(l)), grid(here)])));
  }

  /** @param {{ item: StockItem, runsOut: string | null }} row */
  function card({ item, runsOut }) {
    const adjust = async (/** @type {number} */ change, /** @type {string} */ reason) => {
      try {
        const r = await api.adjustStock(item.id, change, reason, me());
        if (r.addedToShopping) toast(`${item.name}: ${r.item.quantity > 0 ? `only ${amount(r.item)} left` : 'run out'}. It’s on the shopping list.`);
        await load();
      } catch (e) { toast(/** @type {Error} */ (e).message); }
    };
    const step = item.packSize && measured(item.unit) ? Math.max(1, Math.round(item.packSize / 10)) : 1; // a tenth of a bottle
    const short = { day: /** @type {const} */ ('numeric'), month: /** @type {const} */ ('short') };
    const about = [item.min !== null ? `Buy more at ${amount(item, item.min)}` : '', runsOut && item.quantity > 0 ? `Lasts until about ${dateText(new Date(runsOut), short)}` : '',
      item.frozenOn ? `Frozen ${dateText(new Date(item.frozenOn), short)}` : ''].filter(Boolean);
    return h('div', { class: item.quantity <= 0 ? 'supply out' : isLow(item) ? 'supply low' : 'supply' },
      h('button', { class: 'supply-name', onClick: () => paintForm(item) },
        h('span', { class: 'supply-icon', 'aria-hidden': 'true' }, itemIcon(item)),
        h('span', { class: 'supply-words' }, h('b', null, item.name, ...people(item).map((m) => avatar(m))),
          item.quantity <= 0 ? h('span', { class: 'badge bad' }, 'Run out') : isLow(item) ? h('span', { class: 'badge busy' }, 'Running low') : '',
          about.length ? h('small', null, about.join(' · ')) : '', dateChip(item))),
      h('div', { class: 'supply-count' },
        h('button', { class: 'round', 'aria-label': `One less ${item.name}`, onClick: () => adjust(-Math.min(step, item.quantity || step), 'used'), disabled: item.quantity <= 0 }, '−'),
        item.packSize ? h('button', { class: 'supply-amount', onClick: () => usePack(item, adjust) }, item.quantity <= 0 ? 'None' : amount(item)) : h('span', null, item.quantity <= 0 ? 'None' : amount(item)),
        h('button', { class: 'round', 'aria-label': `One more ${item.name}`, onClick: () => adjust(step, item.packSize ? 'added' : 'bought') }, '+')));
  }

  const people = (/** @type {StockItem} */ item) => (state.status?.members || []).filter((m) => (item.people || []).includes(m.grevId));

  /** Some of a pack was used, or more were bought. @param {StockItem} item @param {(change: number, reason: string) => void} adjust */
  function usePack(item, adjust) {
    const size = item.packSize || 1;
    const open = item.quantity % size || Math.min(size, item.quantity);
    const unit = item.unit || '';
    const some = (measured(unit) ? [size / 20, size / 10, size / 4, size / 2] : [1, 2, 3, 4, 6, 8]).map((n) => Math.round(n)).filter((n, i, all) => n > 0 && n < item.quantity && all.indexOf(n) === i);
    const layer = h('div', { class: 'assistant-layer centre', onClick: (/** @type {Event} */ e) => { if (e.target === layer) layer.remove(); } });
    /** @param {string} label @param {number} change @param {string} reason */
    const pick = (label, change, reason) => h('button', { class: 'choice', onClick: () => { layer.remove(); adjust(change, reason); } }, label);
    layer.append(h('div', { class: 'sheet use-pack' }, h('h2', null, item.name), h('p', { class: 'muted' }, item.quantity > 0 ? `${amount(item)} left` : 'None left'),
      ...(item.quantity > 0 ? [h('label', null, 'Used'), h('div', { class: 'choices' }, ...some.map((n) => pick(count(n, unit), -n, 'used')),
        pick(open < item.quantity ? 'The rest of the open one' : 'All of it', -open, 'used'),
        h('button', { class: 'choice', onClick: () => { layer.remove(); openKeypad({ title: `How ${measured(unit) ? 'much' : 'many'} used?`, point: true, shown: (t) => `${t || '–'} ${unit}`, read: (t) => (Number(t) > 0 ? t : null), done: (v) => adjust(-Number(v), 'used') }); } }, '✏️ Other'))] : []),
      h('label', null, 'Bought'), h('div', { class: 'choices' }, ...[1, 2, 3].map((n) => pick(count(n, item.pack || 'packs'), n * size, 'bought'))),
      h('div', { class: 'row actions' }, h('span', { class: 'spacer' }), h('button', { class: 'ghost', onClick: () => layer.remove() }, 'Close'))));
    document.body.append(layer);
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
    return habits.length ? h('div', { class: 'supply-list' }, h('div', { class: 'card' }, h('h3', null, '💡 What usually happens'), ...habits.map((x) => h('div', { class: 'list-item' },
      h('span', { class: 'spacer-text' }, x.name), h('span', { class: 'muted' }, x.text)))), el) : el;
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

  /**
   * @param {StockItem | null} item the one to change @param {string} [start] what to add, which can be made into the one you have
   * @param {{ packSize: number | null, unit: string | null, barcode: string | null, pack?: string | null }} [scanned] what a barcode said
   */
  function paintForm(item, start = '', scanned) {
    const size = item ? item.packSize : null;
    const inPacks = !!size && !!item && (!item.min || item.min % size === 0);
    const fresh = () => ({
      name: item ? item.name : start, location: item ? item.location : locations.includes(view) ? view : 'fridge',
      // With a size, how many whole ones there are, and what's left of the open one.
      size, whole: size && item ? Math.floor(item.quantity / size + 1e-9) : item ? item.quantity : 1, open: size && item ? Math.round((item.quantity % size) * 100) / 100 : 0,
      pack: item ? (size ? item.pack || 'packs' : item.unit) : '', unit: size && item ? item.unit : '',
      // When to buy more, in whole ones or in what's in them.
      min: item && item.min !== null && inPacks && size ? item.min / size : item ? item.min : null, minInside: !!size && !inPacks,
      people: item && item.people ? item.people : /** @type {string[]} */ ([]),
      emoji: item ? item.emoji || null : null, barcode: item ? item.barcode : null,
      expires: item ? item.expires : null, expiryKind: item ? item.expiryKind : 'use-by', frozenOn: item ? item.frozenOn : null, notes: item ? item.notes : null,
    });
    let data = fresh();
    if (scanned) {
      data.barcode = scanned.barcode;
      // A weight, or with no unit how many are in it.
      if (scanned.packSize) data = { ...data, size: scanned.packSize, unit: scanned.unit || '', pack: scanned.pack || data.pack || 'packs' };
    }
    const members = state.status?.members || [];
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
        part('many', '🔢', 'How many', `${count(data.whole, data.pack)}${data.size ? ` of ${count(data.size, data.unit)}` : ''}${data.size && data.open ? `, and ${count(data.open, data.unit || 'left')}` : ''}`,
          numberField({ title: 'How many', value: data.whole, steps: data.size ? [-1, 1] : [-1, -0.5, 0.5, 1], decimals: !data.size, onChange: (n) => { data.whole = n || 0; draw(); } }),
          choices(...[...new Set(['', ...UNITS, data.pack])].map((u) => choice(u || 'Just a number', data.pack === u, () => { data.pack = u; })),
            h('button', { class: 'choice', onClick: () => openKeyboard({ title: 'Comes in', value: data.pack, maxLength: 15, onDone: (v) => { data.pack = v.trim(); draw(); } }) }, '✏️ Other')),
          h('label', null, `How many in each ${one(data.pack) || 'one'}?`),
          numberField({ title: 'How many in each?', value: data.size, none: 'Not counted', min: 1, steps: measured(data.unit) ? [-100, -10, 10, 100] : [-1, 1], decimals: true, onChange: (n) => {
            data.size = n;
            if (!n) { data.open = 0; data.minInside = false; }
            if (n && data.open >= n) data.open = 0;
            draw();
          } }),
          ...(data.size ? [
            choices(...[...new Set(['', ...INSIDE, data.unit])].map((u) => choice(u || 'Just a number', data.unit === u, () => { data.unit = u; })),
              h('button', { class: 'choice', onClick: () => openKeyboard({ title: 'What’s in it? e.g. sachets', value: data.unit, maxLength: 15, onDone: (v) => { data.unit = v.trim(); draw(); } }) }, '✏️ Other')),
            h('label', null, 'Left in one that’s already open'),
            numberField({ title: 'Left in the open one', value: data.open, max: data.size, steps: measured(data.unit) ? [-100, -10, 10, 100] : [-1, 1], decimals: true, onChange: (n) => { data.open = n || 0; draw(); } }),
          ] : [])),
        part('who', '👪', 'Who it’s for', members.filter((m) => data.people.includes(m.grevId)).map((m) => m.name).join(', ') || 'The house',
          choices(choice('🏠 The house', !data.people.length, () => { data.people = []; }),
            ...members.map((m) => choice(m.name, data.people.includes(m.grevId), () => { data.people = data.people.includes(m.grevId) ? data.people.filter((p) => p !== m.grevId) : [...data.people, m.grevId]; })))),
        part('picture', itemIcon(data), 'Picture', data.emoji ? 'Chosen' : 'Goes with its name',
          emojiChoices({ value: data.emoji, suggested: [...new Set([guessIcon(data), ...SUPPLY_PICTURES])], title: `A picture for ${data.name || 'it'}`, onPick: (e) => { data.emoji = e; draw(); } }),
          data.emoji ? h('button', { class: 'ghost', onClick: () => { data.emoji = null; draw(); } }, '↩ Go with its name') : ''),
        item ? part('where', '📍', 'Where', area(data.location).name, places()) : '',
        part('buy', '🛍️', 'Buy more', data.min === null ? 'When it runs out' : `When ${count(data.min, data.minInside ? data.unit : data.pack)} left`,
          h('p', { class: 'muted' }, 'It goes on the shopping list when it runs out. It can go on sooner:'),
          numberField({ title: 'When this many are left', value: data.min, none: 'When it runs out', decimals: true, steps: data.minInside && measured(data.unit) ? [-100, -10, 10, 100] : [-1, 1], onChange: (n) => { data.min = n; draw(); } }),
          ...(data.size ? [choices(choice(data.pack || 'Whole ones', !data.minInside, () => { if (data.minInside) data.min = null; data.minInside = false; }),
            choice(data.unit ? `${data.unit} left` : `Left in the last ${one(data.pack) || 'one'}`, data.minInside, () => { if (!data.minInside) data.min = null; data.minInside = true; }))] : [])),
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
      const { whole, open, size: each, pack, minInside, ...rest } = data;
      if (each && open > each) { toast('There’s more in the open one than fits.'); return; }
      const made = { ...rest, packSize: each, pack: each ? pack || 'packs' : null, unit: each ? data.unit : pack, quantity: each ? whole * each + open : whole,
        min: data.min !== null && each && !minInside ? data.min * each : data.min };
      const have = item ? null : rows.map((r) => r.item).find((i) => i.location === data.location && i.name.toLowerCase() === data.name.toLowerCase() 
        && (each ? i.packSize === each && i.unit === made.unit : !pack || pack === (i.packSize ? i.pack : i.unit)));
      const more = have && have.packSize && !each ? whole * have.packSize : made.quantity;
      const sent = { ...made, frozenOn: data.frozenOn || (!item && data.location === 'freezer' ? today() : null), memberId: me() };
      try {
        if (item) await api.saveStock(item.id, sent);
        else if (have) {
          await api.adjustStock(have.id, more, 'bought', me());
          if (data.expires) await api.saveStock(have.id, { ...have, quantity: have.quantity + more, expires: data.expires, expiryKind: data.expiryKind, memberId: me() });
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

  /** A barcode scanned, or typed in: what it is fills in a new item. */
  function scanBarcode() {
    photoImport({ kind: 'barcode', title: '📦 Scan a barcode', intro: 'Scan this, then take a close photo of the barcode. Grev Home looks up what it is (on Open Food Facts) and fills it in.',
      ready: (found, show, close) => {
        const item = (found.items || [])[0];
        close();
        // Already here: one more of it.
        const have = item && item.barcode ? rows.map((r) => r.item).find((i) => i.barcode === item.barcode) : null;
        if (have) {
          api.adjustStock(have.id, have.packSize || 1, 'bought', me()).then(() => { toast(`One more ${have.name}`); load(); }, (e) => toast(e.message));
          return;
        }
        if (!item || !item.name) toast('That barcode isn’t known. Type what it is.');
        paintForm(null, item ? item.name : '', item ? { packSize: item.packSize, unit: item.unit, barcode: item.barcode, pack: item.pack } : undefined);
      } });
  }

  /** A photo of a receipt: what was bought goes into supplies, and off the shopping list. */
  function fromReceipt() {
    photoImport({ kind: 'receipt', title: '🧾 Shopping from a receipt', intro: 'Scan this, then take a photo of the receipt. Grev Home reads what was bought for you to check.',
      ready: (found, show, close, again) => {
        const items = found.items || [];
        const footer = (/** @type {HTMLElement[]} */ ...more) => h('div', { class: 'row' }, h('span', { class: 'spacer' }), ...more);
        if (!items.length) {
          show(h('p', null, 'Nothing bought found on that receipt.'), footer(h('button', { onClick: close }, 'Close'), h('button', { class: 'primary', onClick: again }, 'Try another')));
          return;
        }
        const { list, button } = tickList(items, (i) => [h('strong', null, i.name), i.quantity > 1 ? h('span', { class: 'muted' }, `  × ${i.quantity}`) : ''],
          (n) => `Put ${n} away`, async (picked) => {
            try {
              const done = await api.shopped(picked.map((i) => ({ name: i.name, quantity: i.quantity })), me());
              toast(`${done.added} put away${done.ticked ? `, ${done.ticked} off the shopping list` : ''}`);
              close();
              await load();
            } catch (e) { toast(/** @type {Error} */ (e).message); button.removeAttribute('disabled'); }
          });
        show(h('p', { class: 'muted' }, 'Here’s what was bought. Untick anything that’s wrong or not kept at home, then put the rest away. It comes off the shopping list too.'),
          list, footer(h('button', { onClick: close }, 'Cancel'), button));
      } });
  }

  root.append(h('div', { class: 'screen' },
    h('div', { class: 'topbar supplies-bar' },
      h('span', { class: 'title' }, 'Home supplies'),
      h('span', { class: 'spacer' }),
      found,
      h('button', { onClick: scanBarcode, 'aria-label': 'Scan a barcode' }, '📦 Barcode'),
      h('button', { onClick: fromReceipt, 'aria-label': 'Add from a receipt' }, '🧾 Receipt'),
      h('button', { onClick: addSeveral }, '+ Several'),
      h('button', { class: 'primary', onClick: () => paintForm(null) }, '+ Add')),
    body));
  load();
}
