// @ts-check
// Lock screen: big clock, date, weather, and the family members to unlock as.
import { api } from '../api.js';
import { h, avatar, openPinPad, formatTime, formatDate } from '../ui.js';
import { state, unlockAs } from '../main.js';

/** @param {HTMLElement} root */
export function renderLock(root) {
  const status = /** @type {NonNullable<typeof state.status>} */ (state.status);
  const time = h('div', { class: 'time' });
  const date = h('div', { class: 'date' });
  const weather = h('div', { class: 'weather-line' });

  const tick = () => {
    const now = new Date();
    time.textContent = formatTime(now, status.timeFormat);
    date.textContent = formatDate(now);
  };
  const loadWeather = async () => {
    try {
      const report = await api.weather();
      weather.textContent = report ? `${report.now.icon}  ${Math.round(report.now.temperature)}°  ${report.now.summary}` : '';
    } catch { weather.textContent = ''; }
  };

  /** @param {any} member */
  const tryUnlock = async (member) => {
    if (!member.hasPin) { unlockAs(member); return; }
    const pin = await openPinPad({
      title: `Hi ${member.name}`,
      check: async (p) => {
        try { await api.unlock(member.grevId, p); return null; }
        catch (e) { return /** @type {Error} */ (e).message; }
      },
    });
    if (pin) unlockAs(member);
  };

  tick();
  loadWeather();
  const clock = setInterval(tick, 1000);
  const weatherTimer = setInterval(loadWeather, 10 * 60 * 1000);

  root.append(h('div', { class: 'screen lock center' },
    h('div', { class: 'muted', style: { fontSize: '24px' } }, status.household || 'Grev Home'),
    h('div', null, time, date, h('div', { style: { height: '18px' } }), weather),
    h('div', { style: { display: 'flex', flexDirection: 'column', gap: '20px', alignItems: 'center' } },
      h('div', { class: 'members' },
        ...status.members.map((m) => h('button', { class: 'member', onClick: () => tryUnlock(m) }, avatar(m, true), m.name)),
        h('button', { class: 'member', onClick: () => unlockAs(null) },
          h('span', { class: 'avatar big', style: { background: 'linear-gradient(135deg,#2fc7ff,#8b5cf6)' } }, '🏠'), 'Family')),
      h('div', { class: 'hint' }, 'Tap your picture to unlock'))));

  return () => { clearInterval(clock); clearInterval(weatherTimer); };
}
