// @ts-check
// Around an open app (YouTube, Firefox…) this same page shows only its bars, with the app where a screen would be:
// /?bars. The kiosk's app-bars program shows it behind the app and does what the buttons ask. Imports nothing, so
// anything can ask whether it's in an app.

/** @typedef {{ who: string, kind: string, app: string, notifications: { icon: string, title: string, detail: string | null, when: string }[] }} AroundApp who: a member's id in small letters, "family", or "" for no one's (the terminal, a sign-in page) */

export const inApp = new URLSearchParams(location.search).has('bars');

/** Tells app-bars. @param {string} what a button ("home", "back", "side:calendar"…), or "raise" and "lower" for something over the app @param {object} [more] */
export function tell(what, more) {
  /** @type {any} */ (window).webkit?.messageHandlers?.grevos?.postMessage(JSON.stringify({ what, ...more }));
}

/** @returns {AroundApp} */
export const around = () => /** @type {any} */ (window).grevosApp || { who: 'family', kind: 'web', app: '', notifications: [] };
