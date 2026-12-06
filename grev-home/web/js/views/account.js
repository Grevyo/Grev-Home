// @ts-check
// Account settings, from the name in the top bar: your name, colour, birthday, PIN or password,
// and how long before the screen locks. The Family account has no PIN, so it only has the lock time.
import { api } from '../api.js';
import { h, toast, avatar, textField, askPin, choosePin, colourPicker } from '../ui.js';
import { state, refreshStatus, resetIdle } from '../main.js';
import { birthdaySheet, birthdayText } from './settings.js';
import { routinesCard } from './work.js';
import { grevDadCard } from './grevdad.js';
import { editSidePanel } from '../side-panel.js';
import { voiceCard } from './dots.js';

export const LOCK_TIMES = /** @type {[number, string][]} */ ([[1, '1 minute'], [2, '2 minutes'], [3, '3 minutes'], [5, '5 minutes'], [10, '10 minutes'], [15, '15 minutes'], [30, '30 minutes'], [60, '1 hour'], [120, '2 hours']]);

/** @param {HTMLElement} root */
export function renderAccount(root) {
  const body = h('div', { class: 'organiser-body' });
  const grevDad = h('div', { class: 'card' }, h('h2', null, 'grev.dad'), h('p', { class: 'muted' }, 'Loading…'));
  const stop = state.member ? grevDadCard(grevDad, state.member.grevId) : undefined;

  /** Runs a change, then shows the saved settings. @param {() => Promise<any>} change @param {string} done */
  async function save(change, done) {
    try {
      await change();
      const status = await refreshStatus();
      if (state.member && status) state.member = status.members.find((m) => m.grevId === state.member?.grevId) || null;
      resetIdle();
      toast(done);
    } catch (e) { toast(/** @type {Error} */ (e).message); }
    if (state.screen === 'account') paint();
  }

  /** @param {number} current @param {(minutes: number) => Promise<any>} set */
  const lockCard = (current, set) => h('div', { class: 'card' },
    h('h2', null, 'Lock the screen after'),
    h('p', { class: 'muted' }, state.member ? 'When nobody has touched it for this long, unless an app is open. If you lock it sooner, your picture opens without your PIN until then.' : 'When nobody has touched it for this long, unless an app is open.'),
    h('div', { class: 'choices' }, ...LOCK_TIMES.map(([minutes, label]) =>
      h('button', { class: minutes === current ? 'choice on' : 'choice', onClick: () => save(() => set(minutes), 'Saved') }, label))));

  const sideBar = () => h('div', { class: 'card' }, h('h2', null, 'Side bar'),
    h('p', { class: 'muted' }, 'Choose the pages, features and apps down the left. To change a page itself, tap Edit on it.'),
    h('div', { class: 'row' }, h('button', { onClick: editSidePanel }, 'Change')));

  function paint() {
    const me = state.member;
    const status = /** @type {NonNullable<typeof state.status>} */ (state.status);
    if (!me) {
      body.replaceChildren(
        h('div', { class: 'card' }, h('h2', null, 'Family account'),
          h('p', { class: 'muted' }, 'Everything the family adds shows here, except what someone has marked private. To change your own name or PIN, lock the screen and tap your picture.')),
        lockCard(status.familyAutoLock, (minutes) => api.setFamilyAutoLock(minutes)),
        sideBar());
      return;
    }

    /** @param {{ name?: string, colour?: string, autoLock?: number }} change */
    const profile = (change) => api.saveProfile(me.grevId, { name: me.name, colour: me.colour, autoLock: me.autoLock, ...change });

    /** The current PIN (null without one), or undefined when cancelled. */
    const current = async () => {
      if (!me.hasPin) return null;
      const pin = await askPin(me, me.pinKind === 'words' ? 'Your current password' : 'Your current PIN', async (p) => {
        try { await api.unlock(me.grevId, p); return null; } catch (e) { return /** @type {Error} */ (e).message; }
      });
      return pin === null ? undefined : pin;
    };
    const changePin = async () => {
      const old = await current();
      if (old === undefined) return;
      const pin = await choosePin();
      if (pin) await save(() => api.setPin(me.grevId, old, pin), pin.match(/^\d+$/) ? 'PIN saved' : 'Password saved');
    };
    const removePin = async () => {
      const old = await current();
      if (old !== undefined) await save(() => api.setPin(me.grevId, old, null), 'Removed. Anyone can now open your account.');
    };

    const name = textField({ value: me.name, placeholder: 'Name', maxLength: 40, onChange: (v) => { if (v.trim()) save(() => profile({ name: v }), 'Name saved'); else paint(); } });
    body.replaceChildren(
      h('div', { class: 'card' }, h('h2', null, 'Profile'),
        h('div', { class: 'row' }, avatar(me, true), h('div', { style: { flex: '1' } }, name.el)),
        colourPicker(me.colour, (c) => save(() => profile({ colour: c }), 'Colour saved')),
        h('div', { class: 'row' },
          h('button', { onClick: () => birthdaySheet(me, () => save(async () => {}, 'Saved')) }, me.birthday ? `🎂 ${birthdayText(me.birthday)}` : '🎂 Add birthday'))),
      h('div', { class: 'card' }, h('h2', null, 'PIN or password'),
        h('p', { class: 'muted' }, !me.hasPin ? 'Not set: anyone can tap your picture and see your private things.'
          : me.pinKind === 'words' ? 'You unlock with a password.' : me.pinKind ? `You unlock with ${me.pinKind} digits.` : 'You unlock with a PIN.'),
        h('div', { class: 'row' },
          h('button', { class: 'primary', onClick: changePin }, me.hasPin ? 'Change' : 'Set a PIN or password'),
          me.hasPin ? h('button', { class: 'danger', onClick: removePin }, 'Remove') : null)),
      voiceCard(me),
      routinesCard(me, (id, routine, times) => save(() => api.saveRoutine(id, routine, times), times ? 'Saved. It’s on the calendar.' : 'Removed from the calendar')),
      lockCard(me.autoLock, (minutes) => profile({ autoLock: minutes })),
      sideBar(),
      grevDad,
      h('div', { class: 'card' }, h('h2', null, 'Private things'),
        h('p', { class: 'muted' }, 'What you add is shared with the Family account. Mark an event, list, note or your own calendar link as private and only you see it, once you have unlocked.')));
  }

  root.append(h('div', { class: 'screen' },
    h('div', { class: 'topbar' },
      h('span', { class: 'title' }, 'Account settings')),
    body));
  paint();
  return stop;
}
