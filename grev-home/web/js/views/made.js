// @ts-check
// "We made this": asks what's left of everything in a recipe. What's used up goes on the shopping list.
import { api } from '../api.js';
import { h, toast } from '../ui.js';
import { state } from '../main.js';

/** @typedef {{ name: string, itemId: string | null, quantity: number, unit: string, left: number }} MadeIngredient */

/** @param {{ id: string, title: string }} recipe @param {{ day: string, slot: string }} [meal] the planned one it was @param {() => void} [saved] */
export async function openMade(recipe, meal, saved) {
  /** @type {MadeIngredient[]} */
  let things;
  try { things = await api.madeMeal(recipe.id); } catch (e) { toast(/** @type {Error} */ (e).message); return; }
  if (!things.length) { toast('Add the ingredients to this recipe first.'); return; }
  /** Things that aren't in home supplies, and are used up. @type {Set<string>} */
  const gone = new Set();
  const layer = h('div', { class: 'assistant-layer centre' });
  const close = () => layer.remove();
  const list = h('div', { class: 'made-list' });
  const paint = () => list.replaceChildren(...things.map((t) => {
    const out = t.itemId ? t.left <= 0 : gone.has(t.name);
    const step = t.unit === 'g' || t.unit === 'ml' ? 50 : 1;
    const change = (/** @type {number} */ by) => () => { t.left = Math.max(0, Math.round((t.left + by) * 100) / 100); paint(); };
    return h('div', { class: 'idea' },
      h('div', { class: 'idea-text' }, h('div', { class: 'medium' }, t.name),
        h('div', { class: 'muted' }, !t.itemId ? 'Not in Home supplies' : t.quantity > 0 ? `There was ${t.quantity}${t.unit ? ` ${t.unit}` : ''}` : 'There was none left')),
      ...(t.itemId ? [
        h('button', { class: 'round', 'aria-label': `Less ${t.name}`, disabled: t.left <= 0, onClick: change(-step) }, '−'),
        h('span', { class: 'qty' }, t.left),
        h('button', { class: 'round', 'aria-label': `More ${t.name}`, onClick: change(step) }, '+')] : []),
      h('button', { class: out ? 'choice on' : 'choice', onClick: () => {
        if (t.itemId) t.left = out ? t.quantity : 0;
        else if (out) gone.delete(t.name);
        else gone.add(t.name);
        paint();
      } }, out ? '🛒 Used up' : 'Used up?'));
  }));
  paint();
  layer.append(h('div', { class: 'sheet meal-sheet' },
    h('h2', null, `${recipe.title}: what's left?`),
    h('p', { class: 'muted' }, 'This is a guess from the recipe, so change what isn’t right. Anything used up goes on the shopping list.'),
    list,
    h('div', { class: 'row actions' },
      h('button', { class: 'ghost', onClick: close }, 'Cancel'),
      h('span', { class: 'spacer' }),
      h('button', { class: 'primary', onClick: async () => {
        try {
          const { added } = await api.saveMadeMeal({ left: things.filter((t) => t.itemId).map((t) => ({ itemId: t.itemId, left: t.left })), gone: [...gone], memberId: state.member ? state.member.grevId : null, day: meal?.day, slot: meal?.slot });
          close();
          if (saved) saved();
          toast(added.length ? `On the shopping list: ${added.join(', ')}` : 'Home supplies updated');
        } catch (e) { toast(/** @type {Error} */ (e).message); }
      } }, 'Save'))));
  document.body.append(layer);
}
