// @ts-check
// First-run setup: welcome, Wi-Fi, household, first member (admin), location.
import { api } from '../api.js';
import { h, toast, textField, openPinPad, colours, avatar } from '../ui.js';
import { refreshStatus, go } from '../main.js';
import { wifiCard } from './wifi.js';

/** @param {HTMLElement} root */
export function renderSetup(root) {
  const data = { household: '', name: '', colour: colours[0], pin: /** @type {string | null} */ (null), location: /** @type {any} */ (null) };
  const steps = ['welcome', 'wifi', 'household', 'member', 'location'];
  let index = 0;
  /** @type {(() => void) | null} */
  let stepCleanup = null;

  const screen = h('div', { class: 'screen setup' });
  root.append(screen);

  const show = () => {
    if (stepCleanup) { stepCleanup(); stepCleanup = null; }
    const progress = h('div', { class: 'steps' }, ...steps.map((_, i) => h('i', { class: i <= index ? 'on' : '' })));
    const body = renderStep(steps[index]);
    screen.replaceChildren(progress, body);
  };
  const next = () => { index = Math.min(index + 1, steps.length - 1); show(); };
  const back = () => { index = Math.max(index - 1, 0); show(); };
  /** @param {...HTMLElement} buttons */
  const nav = (...buttons) => h('div', { class: 'row', style: { justifyContent: 'space-between', marginTop: '12px' } },
    index > 0 ? h('button', { class: 'ghost', onClick: back }, '← Back') : h('span'), h('div', { class: 'row' }, ...buttons));

  /** @param {string} step @returns {HTMLElement} */
  function renderStep(step) {
    switch (step) {
      case 'welcome':
        return h('div', { class: 'card', style: { alignItems: 'center', textAlign: 'center', gap: '26px' } },
          h('img', { class: 'logo', src: 'assets/grev-home-wordmark.png', alt: 'Grev Home' }),
          h('h1', null, 'Welcome to Grev Home'),
          h('p', { class: 'muted' }, "Let's set up your family's screen. It takes about two minutes."),
          h('button', { class: 'primary', onClick: next }, 'Get started'));

      case 'wifi': {
        const card = wifiCard();
        stepCleanup = card.cleanup;
        return h('div', { class: 'card' },
          h('h2', null, 'Connect to Wi-Fi'),
          h('p', { class: 'muted' }, 'Wi-Fi is needed for weather, calendars and grev.dad. You can skip this and connect later in Settings.'),
          card.el,
          nav(h('button', { class: 'ghost', onClick: next }, 'Skip'), h('button', { class: 'primary', onClick: next }, 'Next')));
      }

      case 'household': {
        const field = textField({ value: data.household, placeholder: 'e.g. The Grevs', maxLength: 40, onChange: (v) => { data.household = v; } });
        return h('div', { class: 'card' },
          h('h2', null, 'Name your household'),
          h('p', { class: 'muted' }, 'This shows on the lock screen.'),
          field.el,
          nav(h('button', { class: 'primary', onClick: () => data.household.trim() ? next() : toast('Give your household a name.') }, 'Next')));
      }

      case 'member': {
        const preview = h('div');
        const paint = () => preview.replaceChildren(avatar({ name: data.name || '?', colour: data.colour }, true));
        const field = textField({ value: data.name, placeholder: 'Your name', maxLength: 40, onChange: (v) => { data.name = v; paint(); } });
        const swatches = h('div', { class: 'colours' });
        const paintSwatches = () => swatches.replaceChildren(...colours.map((c) =>
          h('button', { class: c === data.colour ? 'selected' : '', style: { background: c }, 'aria-label': c, onClick: () => { data.colour = c; paint(); paintSwatches(); } })));
        const pinLabel = h('span', { class: 'muted' }, data.pin ? 'PIN set' : 'No PIN');
        paint(); paintSwatches();
        return h('div', { class: 'card' },
          h('h2', null, "Who's setting this up?"),
          h('p', { class: 'muted' }, 'You will be the admin. Family members can be added afterwards in Settings.'),
          h('div', { class: 'row' }, preview, h('div', { style: { flex: '1' } }, field.el)),
          swatches,
          h('div', { class: 'row' },
            h('button', { onClick: async () => {
              const pin = await openPinPad({ title: 'Choose an admin PIN' });
              if (!pin) return;
              const confirm = await openPinPad({ title: 'Enter it again', check: async (p) => p === pin ? null : 'Those PINs do not match.' });
              if (confirm) { data.pin = pin; pinLabel.textContent = 'PIN set'; }
            } }, data.pin ? 'Change PIN' : 'Set a PIN'),
            pinLabel,
            h('span', { class: 'muted', style: { fontSize: '18px' } }, 'A PIN protects settings and your own things.')),
          nav(h('button', { class: 'primary', onClick: () => data.name.trim() ? next() : toast('Enter your name.') }, 'Next')));
      }

      case 'location': {
        const results = h('div');
        const chosen = h('p', { class: 'muted' }, data.location ? `Chosen: ${data.location.name}` : 'Used for the weather.');
        const field = textField({ placeholder: 'Search for your town', maxLength: 60, onChange: async (q) => {
          results.replaceChildren(h('p', { class: 'muted' }, 'Searching…'));
          try {
            const places = await api.places(q);
            results.replaceChildren(...(places.length ? places.map((/** @type {any} */ p) => h('div', { class: 'list-item' },
              h('span', { style: { flex: '1' } }, p.name),
              h('button', { onClick: () => { data.location = p; chosen.textContent = `Chosen: ${p.name}`; results.replaceChildren(); } }, 'Choose'))) : [h('p', { class: 'muted' }, 'No places found.')]));
          } catch (e) {
            results.replaceChildren(h('p', { class: 'muted' }, /** @type {Error} */ (e).message));
          }
        } });
        const finish = async (/** @type {HTMLButtonElement} */ button) => {
          button.disabled = true;
          try {
            await api.setup({ householdName: data.household, memberName: data.name, colour: data.colour, pin: data.pin, location: data.location });
            await refreshStatus();
            toast('All set. Welcome to Grev Home!');
            go('lock');
          } catch (e) {
            toast(/** @type {Error} */ (e).message);
            button.disabled = false;
          }
        };
        return h('div', { class: 'card' },
          h('h2', null, 'Where are you?'),
          chosen, field.el, results,
          nav(h('button', { class: 'ghost', onClick: (/** @type {Event} */ e) => finish(/** @type {HTMLButtonElement} */ (e.currentTarget)) }, 'Skip'),
              h('button', { class: 'primary', onClick: (/** @type {Event} */ e) => finish(/** @type {HTMLButtonElement} */ (e.currentTarget)) }, 'Finish')));
      }
      default:
        return h('div');
    }
  }

  show();
  return () => { if (stepCleanup) stepCleanup(); };
}
