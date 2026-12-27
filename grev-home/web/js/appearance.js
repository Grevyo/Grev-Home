// @ts-check
// Applies Settings → Display → Appearance: theme, size, reduced motion and accent colour.

/** @typedef {{ theme: string, textSize: string, reduceMotion: boolean, accent: string, nightStart: string, nightEnd: string, photoFrame: boolean, size?: number | null }} Appearance */

/** @type {Appearance} */
export const DEFAULT_APPEARANCE = { theme: 'dark', textSize: 'normal', reduceMotion: false, accent: '#2FC7FF', nightStart: '22:00', nightEnd: '06:30', photoFrame: true };

/** How big everything is, in per cent of the usual for this screen. Text size is how it was chosen before. @param {Appearance} look */
export const sizeOf = (look) => look.size || (look.textSize === 'xlarge' ? 120 : look.textSize === 'large' ? 110 : 100);

/** @param {Appearance | null | undefined} a */
export function applyAppearance(a) {
  const look = a || DEFAULT_APPEARANCE;
  const root = document.documentElement;
  root.classList.remove('theme-light', 'theme-contrast', 'reduce-motion');
  if (look.theme !== 'dark') root.classList.add(`theme-${look.theme}`);
  root.style.setProperty('--size', String(sizeOf(look) / 100));
  if (look.reduceMotion) root.classList.add('reduce-motion');
  if (look.theme === 'contrast') root.style.removeProperty('--accent');
  else root.style.setProperty('--accent', look.accent);
}

/** Is it night (dim the lock screen)? Night hours may cross midnight. @param {Date} d @param {Appearance | null | undefined} a */
export function isNightTime(d, a) {
  const look = a || DEFAULT_APPEARANCE;
  const mins = (/** @type {string} */ t) => { const [hh, mm] = t.split(':').map(Number); return hh * 60 + mm; };
  const now = d.getHours() * 60 + d.getMinutes();
  const start = mins(look.nightStart);
  const end = mins(look.nightEnd);
  return start === end ? false : start < end ? now >= start && now < end : now >= start || now < end;
}
