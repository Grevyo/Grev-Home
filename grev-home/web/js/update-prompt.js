// @ts-check
// Says when a new Grevbian release is ready, and offers to install it now or every night from then on.
import { api } from './api.js';
import { h, toast } from './ui.js';
import { state, go } from './main.js';

const LATER = 'update-later';
let checked = 0;

/** Asks at most once a day, and not a child. */
export async function offerUpdate() {
  const busy = () => ['lock', 'setup', 'installer', 'loading'].includes(state.screen) || (state.member && state.member.role === 'child')
    || document.querySelector('body > .assistant-layer, body > .viewer, #overlay > *');
  const today = new Date().toDateString();
  if (busy() || localStorage.getItem(LATER) === today || Date.now() - checked < 30 * 60 * 1000) return;
  checked = Date.now();
  const info = await api.checkUpdates().catch(() => null);
  if (!info || !info.available || info.busy || info.auto) return;
  if (busy()) { checked = 0; return; }
  const layer = h('div', { class: 'assistant-layer centre' });
  let night = false;
  const auto = h('button', { class: 'choice', onClick: () => { night = !night; auto.className = night ? 'choice on' : 'choice'; auto.textContent = `${night ? '✓ ' : ''}Install updates at night from now on`; } }, 'Install updates at night from now on');
  const close = async () => {
    layer.remove();
    localStorage.setItem(LATER, today);
    if (night) await api.setAutoUpdate(true).then(() => toast('Updates will install at night')).catch((e) => toast(e.message));
  };
  layer.append(h('div', { class: 'sheet' }, h('h2', null, `Grevbian ${info.latest.version} is ready`),
    h('p', { class: 'muted' }, 'It takes a few minutes, and the screen restarts when it’s done.'),
    auto,
    h('div', { class: 'row actions' }, h('button', { onClick: close }, 'Later'), h('span', { class: 'spacer' }),
      h('button', { class: 'primary', onClick: async () => {
        await close();
        try { await api.installUpdate(); go('settings', 'updates'); } catch (e) { toast(/** @type {Error} */ (e).message); }
      } }, 'Update now'))));
  document.body.append(layer);
}
