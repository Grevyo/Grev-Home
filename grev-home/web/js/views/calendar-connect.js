// @ts-check
// Settings → Calendars: signing in to an account, so its events can be changed on this screen.
import { api } from '../api.js';
import { h, toast, textField } from '../ui.js';
import { state, go } from '../main.js';

/** On Google's page, which is an app's. */
let signingIn = false;

/**
 * @param {{ grevId: string, name: string, colour: string }[]} members
 * @param {() => void} done called when an account has been connected
 */
export function connectCalendar(members, done) {
  let memberId = state.member ? state.member.grevId : /** @type {string | null} */ (null);
  const account = { user: '', password: '' };
  const user = textField({ placeholder: 'Apple Account email', maxLength: 100, onChange: (v) => { account.user = v; } });
  const password = textField({ placeholder: 'App-specific password', maxLength: 40, password: true, onChange: (v) => { account.password = v; } });
  const who = h('div', { class: 'choices' });
  const progress = h('div');
  const signIns = h('div', { class: 'row' });
  const card = h('div', { class: 'card' }, h('h2', null, 'Connect an account'),
    h('p', { class: 'muted' }, 'Add, change and delete events here and they change on your phone too.'),
    h('label', null, 'Whose calendar?'), who, signIns, progress,
    h('label', null, 'iCloud'),
    h('p', { class: 'muted' }, 'Make the password at account.apple.com → Sign-In and Security → App-Specific Passwords.'),
    user.el, password.el,
    h('div', { class: 'row' }, h('span', { class: 'spacer' }), h('button', { class: 'primary', onClick: () => connect('icloud') }, 'Connect iCloud')));

  const paintWho = () => who.replaceChildren(
    h('button', { class: memberId === null ? 'choice on' : 'choice', onClick: () => { memberId = null; paintWho(); } }, 'Family'),
    ...members.map((m) => h('button', { class: memberId === m.grevId ? 'choice on' : 'choice', onClick: () => { memberId = m.grevId; paintWho(); } },
      h('span', { class: 'dot', style: { background: m.colour } }), m.name)));

  /** @param {{ state: string, message: string | null, code: string | null, url: string | null }} status */
  const show = (status) => {
    if (status.state === 'done') { toast(status.message || 'Connected'); done(); return; }
    progress.replaceChildren(status.state === 'failed' ? h('p', { class: 'error-text' }, status.message || 'Signing in didn’t work.')
      : status.code ? h('div', null, h('p', null, `On your phone, open ${status.url} and enter this code:`), h('h2', null, status.code))
        : h('p', { class: 'muted' }, 'Waiting for you to sign in…'));
    if (status.state === 'waiting') setTimeout(check, 3000);
  };

  const check = async () => {
    if (!card.isConnected) return; // another page is open
    try { show((await api.calendarAccounts()).status); } catch { setTimeout(check, 3000); }
  };

  /** @param {string} kind */
  const connect = async (kind) => {
    progress.replaceChildren(h('p', { class: 'muted' }, 'Connecting…'));
    try {
      const status = await api.connectCalendar(kind, { memberId, ...(kind === 'icloud' ? account : {}) });
      if (kind === 'google') { signingIn = true; go('app', 'sign-in'); } else show(status);
    }
    catch (e) { progress.replaceChildren(h('p', { class: 'error-text' }, /** @type {Error} */ (e).message)); }
  };

  if (signingIn) { signingIn = false; setTimeout(check); } // back from Google's page
  paintWho();
  api.calendarAccounts().then((/** @type {any} */ a) => {
    if (a.available.google) signIns.append(h('button', { onClick: () => connect('google') }, 'Sign in to Google'));
    if (a.available.outlook) signIns.append(h('button', { onClick: () => connect('outlook') }, 'Sign in to Outlook'));
  }, () => {});
  return card;
}
