// @ts-check
// Files, for admins: the family's own files on this device (Photos, Videos, Documents, Music) and any USB stick
// that is plugged in, and the drives of the family's ZimaOS server. Copy photos and videos off a stick into Photos or Videos and the lock screen shows them in
// standby. Unlocked with an admin's PIN for ten minutes, like bills and medicines.
import { api, unlocked, forgetUnlock } from '../api.js';
import { h, toast, openKeyboard, dateText } from '../ui.js';
import { state } from '../main.js';
import { adminApproval } from '../admin.js';

/**
 * @typedef {{ id: string, name: string, removable: boolean, freeBytes: number | null }} FileRoot
 * @typedef {{ name: string, path: string, kind: 'folder' | 'image' | 'video' | 'audio' | 'document' | 'other', size: number, modified: string }} FileEntry
 */

const ICONS = /** @type {Record<string, string>} */ ({ folder: '📁', image: '🖼️', video: '🎬', audio: '🎵', document: '📄', other: '📦' });
const FOLDER_ICONS = /** @type {Record<string, string>} */ ({ Photos: '🖼️', Videos: '🎬', Documents: '📄', Music: '🎵' });

/** @param {number} bytes */
export function sizeText(bytes) {
  if (bytes < 1024) return `${bytes} bytes`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

const parentOf = (/** @type {string} */ path) => path.split('/').slice(0, -1).join('/');

/** @param {HTMLElement} root */
export function renderFiles(root) {
  /** @type {FileRoot[]} */
  let roots = [];
  let rootId = state.part || 'family';
  let path = '';
  /** @type {FileEntry[]} */
  let entries = [];
  let stopped = false;

  const rootBar = h('div', { class: 'segmented files-roots' });
  const crumbs = h('div', { class: 'row files-crumbs' });
  const tools = h('div', { class: 'row files-tools' });
  const body = h('div', { class: 'files-body' });
  const lockButton = h('button', { onClick: () => { forgetUnlock(); api.lockRecords().catch(() => {}); paintLocked(); } }, '🔒 Lock');

  async function unlockNow() {
    const approval = await adminApproval();
    if (!approval) return;
    try { await api.unlockRecords(approval); await load(); } catch (e) { toast(/** @type {Error} */ (e).message); }
  }

  function paintLocked() {
    rootBar.replaceChildren(); crumbs.replaceChildren(); tools.replaceChildren();
    lockButton.style.display = 'none';
    body.replaceChildren(h('div', { class: 'card files-locked' },
      h('div', { class: 'big-icon' }, '🗂️'),
      h('h2', null, 'Files are for admins'),
      h('p', { class: 'muted' }, 'Photos, videos and documents kept on this screen, and USB sticks. An admin unlocks them with their PIN for ten minutes.'),
      h('button', { class: 'primary', onClick: unlockNow }, '🔓 Unlock with an admin PIN')));
  }

  async function load() {
    if (!unlocked()) { paintLocked(); return; }
    try {
      roots = await api.fileRoots();
      if (!roots.some((r) => r.id === rootId)) { rootId = 'family'; path = ''; }
      const data = await api.listFiles(rootId, path);
      entries = data.entries;
    } catch (e) {
      const err = /** @type {import('../api.js').ApiError} */ (e);
      if (err.status === 403) { forgetUnlock(); paintLocked(); return; }
      if (err.status === 404 && path) { path = ''; await load(); return; }
      toast(err.message);
    }
    if (!stopped) paint();
  }

  const current = () => roots.find((r) => r.id === rootId);
  const inFamily = () => rootId === 'family';
  const onServer = (/** @type {string} */ id) => id.startsWith('server:');

  function paint() {
    lockButton.style.display = '';
    rootBar.replaceChildren(...roots.map((r) => h('button', {
      class: r.id === rootId ? 'active' : '',
      onClick: () => { rootId = r.id; path = ''; load(); },
    }, `${r.removable ? '💾' : onServer(r.id) ? '🖥️' : '🏠'} ${r.name}`)));
    const parts = path ? path.split('/') : [];
    crumbs.replaceChildren(
      h('button', { class: 'ghost', onClick: () => { path = ''; load(); } }, current() ? current()?.name || '' : ''),
      ...parts.flatMap((p, i) => [h('span', { class: 'muted' }, '›'), h('button', { class: 'ghost', onClick: () => { path = parts.slice(0, i + 1).join('/'); load(); } }, p)]));
    const r = current();
    tools.replaceChildren(...[
      path ? h('button', { onClick: () => { path = parentOf(path); load(); } }, '⬆ Up') : null,
      inFamily() ? h('button', { onClick: newFolder }, '➕ New folder') : null,
      !inFamily() ? h('span', { class: 'muted' }, onServer(rootId) ? 'On your server. Nothing there can be changed from here, but you can copy things to this screen.' : 'USB sticks are read-only here: copy things into the family files to keep them.') : null,
      h('span', { class: 'spacer' }),
      r && r.freeBytes !== null ? h('span', { class: 'muted' }, `${sizeText(r.freeBytes)} free`) : null,
    ].filter((x) => x !== null));
    if (!entries.length) {
      body.replaceChildren(h('p', { class: 'muted files-empty' }, path === '' && !inFamily() ? onServer(rootId) ? 'Nothing here.' : 'This stick is empty.' : 'Nothing in this folder yet.'));
      return;
    }
    body.replaceChildren(h('div', { class: 'files-grid' }, ...entries.map(entryCard)));
  }

  /** @param {FileEntry} e */
  function entryCard(e) {
    const thumb = e.kind === 'image'
      ? h('img', { class: 'files-thumb', src: api.fileSrc(rootId, e.path, onServer(rootId)), alt: '', loading: 'lazy' })
      : h('span', { class: 'files-icon' }, e.kind === 'folder' && !path && inFamily() ? FOLDER_ICONS[e.name] || ICONS.folder : ICONS[e.kind]);
    return h('div', { class: 'files-card' },
      h('button', { class: 'files-open', onClick: () => open(e) }, thumb,
        h('div', { class: 'files-name' }, e.name),
        h('div', { class: 'small muted' }, e.kind === 'folder' ? 'Folder' : sizeText(e.size))),
      h('button', { class: 'ghost files-more', onClick: () => actions(e) }, '⋯'));
  }

  /** @param {FileEntry} e */
  function open(e) {
    if (e.kind === 'folder') { path = e.path; load(); return; }
    if (e.kind === 'image' || e.kind === 'video' || e.kind === 'audio') { preview(e); return; }
    actions(e);
  }

  /** Full screen photo, video or song, with next and previous. @param {FileEntry} e */
  function preview(e) {
    const media = entries.filter((x) => x.kind === 'image' || x.kind === 'video' || x.kind === 'audio');
    let index = media.indexOf(e);
    const stage = h('div', { class: 'viewer-stage' });
    const caption = h('div', { class: 'viewer-caption' });
    const layer = h('div', { class: 'viewer' });
    const show = () => {
      const item = media[index];
      const src = api.fileSrc(rootId, item.path);
      stage.replaceChildren(item.kind === 'image'
        ? h('img', { src, alt: item.name })
        : h(item.kind === 'video' ? 'video' : 'audio', { src, controls: true, autoplay: true, playsinline: true }));
      caption.textContent = `${item.name} · ${index + 1} of ${media.length}`;
    };
    const close = () => { stage.replaceChildren(); layer.remove(); };
    layer.append(stage, caption,
      h('button', { class: 'viewer-close', onClick: close }, '✕'),
      media.length > 1 ? h('button', { class: 'viewer-prev', onClick: () => { index = (index - 1 + media.length) % media.length; show(); } }, '‹') : '',
      media.length > 1 ? h('button', { class: 'viewer-next', onClick: () => { index = (index + 1) % media.length; show(); } }, '›') : '');
    swipe(stage, (dir) => { index = (index + dir + media.length) % media.length; show(); });
    show();
    document.body.append(layer);
  }

  /** @param {FileEntry} e */
  function actions(e) {
    const layer = h('div', { class: 'assistant-layer centre' });
    const close = () => layer.remove();
    const run = async (/** @type {() => Promise<void>} */ f) => { close(); try { await f(); } catch (err) { toast(/** @type {Error} */ (err).message); } await load(); };
    const buttons = [];
    if (e.kind === 'folder') buttons.push(h('button', { onClick: () => { close(); open(e); } }, '📂 Open'));
    else if (e.kind !== 'document' && e.kind !== 'other') buttons.push(h('button', { onClick: () => { close(); preview(e); } }, '▶ Open'));
    if (inFamily()) {
      buttons.push(h('button', { onClick: () => { close(); openKeyboard({ title: `Rename ${e.name}`, value: e.name, maxLength: 120, onDone: (name) => { if (name.trim() && name !== e.name) run(() => api.fileAction('rename', { path: e.path, name })); } }); } }, '✏️ Rename'));
      buttons.push(h('button', { onClick: () => { close(); pickFolder(`Move ${e.name} to…`, (to) => run(() => api.fileAction('move', { path: e.path, to }))); } }, '📦 Move to…'));
    }
    buttons.push(h('button', { onClick: () => { close(); pickFolder(`Copy ${e.name} to…`, (to) => run(async () => {
      const r = await api.fileAction('copy', { root: rootId, path: e.path, to });
      toast(r.copied === 1 ? 'Copied' : `Copied ${r.copied} files`);
    }), e.kind === 'video' ? 'Videos' : e.kind === 'image' || e.kind === 'folder' ? 'Photos' : 'Documents'); } }, inFamily() ? '📑 Copy to…' : '📥 Copy to this screen…'));
    if (inFamily()) {
      buttons.push(h('button', { class: 'danger', onClick: () => {
        close();
        confirmSheet(`Delete ${e.name}?`, e.kind === 'folder' ? 'Everything in the folder is deleted too. This can\'t be undone.' : 'This can\'t be undone.', 'Delete', () => run(() => api.fileAction('delete', { path: e.path })));
      } }, '🗑️ Delete'));
    }
    layer.append(h('div', { class: 'sheet files-sheet' },
      h('h2', null, `${ICONS[e.kind]} ${e.name}`),
      h('p', { class: 'muted' }, e.kind === 'folder' ? 'Folder' : `${sizeText(e.size)} · changed ${dateText(new Date(e.modified), { day: 'numeric', month: 'short', year: 'numeric' })}`),
      h('div', { class: 'files-sheet-actions' }, ...buttons),
      h('button', { class: 'ghost', onClick: close }, 'Cancel')));
    layer.addEventListener('pointerdown', (ev) => { if (ev.target === layer) close(); });
    document.body.append(layer);
  }

  function newFolder() {
    openKeyboard({ title: 'New folder name', maxLength: 120, onDone: async (name) => {
      if (!name.trim()) return;
      try { await api.fileAction('folder', { path, name }); } catch (e) { toast(/** @type {Error} */ (e).message); }
      await load();
    } });
  }

  /**
   * Choose a folder in the family files.
   * @param {string} title @param {(path: string) => void} done @param {string} [start]
   */
  function pickFolder(title, done, start) {
    let at = start || '';
    const layer = h('div', { class: 'assistant-layer centre' });
    const list = h('div', { class: 'files-picker' });
    const where = h('div', { class: 'muted' });
    const close = () => layer.remove();
    const paintPicker = async () => {
      where.textContent = `Family files${at ? ` › ${at.split('/').join(' › ')}` : ''}`;
      list.replaceChildren(h('p', { class: 'muted' }, 'Loading…'));
      try {
        const data = await api.listFiles('family', at);
        const folders = /** @type {FileEntry[]} */ (data.entries).filter((x) => x.kind === 'folder');
        list.replaceChildren(
          ...(at ? [h('button', { class: 'ghost', onClick: () => { at = parentOf(at); paintPicker(); } }, '⬆ Up')] : []),
          ...folders.map((f) => h('button', { onClick: () => { at = f.path; paintPicker(); } }, `📁 ${f.name}`)),
          ...(folders.length ? [] : [h('p', { class: 'muted' }, 'No folders inside this one.')]));
      } catch (e) {
        at = '';
        list.replaceChildren(h('p', { class: 'error-text' }, /** @type {Error} */ (e).message));
      }
    };
    layer.append(h('div', { class: 'sheet files-sheet' },
      h('h2', null, title), where, list,
      h('div', { class: 'row actions' },
        h('button', { class: 'primary', onClick: () => { close(); done(at); } }, 'Put it here'),
        h('button', { class: 'ghost', onClick: close }, 'Cancel'))));
    document.body.append(layer);
    paintPicker();
  }

  root.append(h('div', { class: 'screen' },
    h('div', { class: 'topbar' },
      h('span', { class: 'title' }, 'Files'),
      h('span', { class: 'spacer' }),
      lockButton),
    rootBar, crumbs, tools, body));
  load();
  // Notice a USB stick going in or out while Files is open.
  const timer = setInterval(async () => {
    if (!unlocked()) return;
    try {
      /** @type {FileRoot[]} */
      const now = await api.fileRoots();
      if (now.map((r) => r.id).join() !== roots.map((r) => r.id).join()) {
        const added = now.find((r) => r.removable && !roots.some((o) => o.id === r.id));
        if (added) { toast(`${added.name} plugged in`); rootId = added.id; path = ''; }
        await load();
      }
    } catch { /* locked again, or the agent is restarting */ }
  }, 3000);
  return () => { stopped = true; clearInterval(timer); };
}

/** Asks before doing something that can't be undone. @param {string} title @param {string} text @param {string} label @param {() => void} yes */
export function confirmSheet(title, text, label, yes) {
  const layer = h('div', { class: 'assistant-layer centre' });
  const close = () => layer.remove();
  layer.append(h('div', { class: 'sheet' }, h('h2', null, title), h('p', { class: 'muted' }, text),
    h('div', { class: 'row actions' }, h('button', { class: 'danger', onClick: () => { close(); yes(); } }, label), h('button', { class: 'ghost', onClick: close }, 'Cancel'))));
  document.body.append(layer);
}

/** Calls back with -1 or 1 when a finger swipes right or left across the element. @param {HTMLElement} el @param {(dir: number) => void} moved */
export function swipe(el, moved) {
  let x = 0;
  let y = 0;
  el.addEventListener('pointerdown', (e) => { x = e.clientX; y = e.clientY; });
  el.addEventListener('pointerup', (e) => {
    const dx = e.clientX - x;
    if (Math.abs(dx) > 80 && Math.abs(dx) > Math.abs(e.clientY - y) * 1.5) moved(dx < 0 ? 1 : -1);
  });
}
