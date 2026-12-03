// @ts-check
// Linking to a grev.dad account: the whole screen (Settings → grev.dad), or one person (their account settings).
import { api } from '../api.js';
import { h, toast } from '../ui.js';
import { adminApproval } from '../admin.js';

/** Fills a card, and returns what stops it checking. @param {HTMLElement} card @param {string} [member] whose own link it is */
export function grevDadCard(card, member) {
  let timer = 0;
  let stopped = false;
  /** @param {() => Promise<any>} change @param {string} [done] */
  const run = async (change, done) => {
    try { paint(await change()); if (done) toast(done); } catch (e) { toast(/** @type {Error} */ (e).message); }
  };
  /** @param {any} info */
  const paint = (info) => {
    clearTimeout(timer);
    if (stopped) return;
    const message = info.message ? h('p', { class: 'error-text' }, info.message) : '';
    if (info.linked) {
      const who = info.displayName ? `${info.displayName}${info.username ? ` (@${info.username})` : ''}` : 'a grev.dad account';
      card.replaceChildren(h('h2', null, 'grev.dad'),
        h('div', { class: 'kv' },
          h('span', null, 'Linked to'), h('span', null, who),
          h('span', null, 'Last checked'), h('span', null, info.lastSync ? new Date(info.lastSync).toLocaleString() : 'Not yet')),
        h('p', { class: 'muted small-text' }, 'On your phone, grev.dad/grevos has the family’s shared lists, to add to and tick off while you’re out, and sends cooking videos to the YouTube Kitchen. It all gets here within a minute. Private lists stay on this screen.'),
        h('div', { class: 'row' },
          h('button', { onClick: async () => {
            try { const r = await api.syncGrevdad(member); paint(r.info); toast(r.added ? `${r.added} new video${r.added === 1 ? '' : 's'} added.` : 'Up to date.'); }
            catch (e) { toast(/** @type {Error} */ (e).message); }
          } }, 'Check now'),
          h('span', { class: 'spacer' }),
          h('button', { class: 'danger', onClick: async () => {
            const approval = member ? {} : await adminApproval();
            if (approval) await run(() => api.removeGrevdad(approval, member), 'No longer linked.');
          } }, 'Remove link')));
      return;
    }
    if (info.pending) {
      const p = info.pending;
      card.replaceChildren(h('h2', null, member ? 'Link your grev.dad account' : 'Link this screen'),
        h('p', null, 'On your phone or computer, go to'),
        h('p', { class: 'link-url' }, p.verificationUri.replace(/^https?:\/\//, '')),
        h('p', null, 'sign in, and enter this code:'),
        h('p', { class: 'link-code' }, p.userCode),
        h('p', { class: 'muted small-text' }, `Waiting for you to approve it… The code works until ${new Date(p.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`),
        h('div', { class: 'row' }, h('button', { onClick: () => run(() => api.cancelGrevdadLink(member)) }, 'Cancel')));
      timer = setTimeout(async () => {
        if (stopped) return;
        try {
          const next = await api.grevdad(member);
          if (next.linked && !stopped) toast('Linked to grev.dad.');
          paint(next);
        } catch { paint(info); }
      }, 3000);
      return;
    }
    card.replaceChildren(h('h2', null, 'grev.dad'),
      h('p', null, member
        ? 'Link your own grev.dad account. Then your phone has the family’s shared lists while you’re out, and can send cooking videos here.'
        : 'Link this screen to your family’s grev.dad account. Then your phone has your shared lists while you’re out, and can send cooking videos to the YouTube Kitchen. Everyone can also link their own account: tap your name at the top right of the home screen.'),
      message,
      h('div', { class: 'row' }, h('button', { class: 'primary', onClick: async () => {
        const approval = await adminApproval();
        if (approval) await run(() => api.linkGrevdad(approval, member));
      } }, member ? 'Link my account' : 'Link this screen')));
  };
  api.grevdad(member).then(paint).catch((e) => card.replaceChildren(h('h2', null, 'grev.dad'), h('p', { class: 'muted' }, e.message)));
  return () => { stopped = true; clearTimeout(timer); };
}
