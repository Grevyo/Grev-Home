// @ts-check
// Settings → Local AI: connect Grev Home to the family's own AI agent on the home network.
import { api } from '../api.js';
import { h, toast, textField } from '../ui.js';
import { adminApproval } from '../admin.js';
import { onServer } from './connections.js';
import { state, refreshStatus } from '../main.js';

/** @typedef {{ type: string, url: string, model: string | null, name: string | null, shareHousehold: boolean, allowActions: boolean }} AiConnection */

/** @typedef {{ app: string, type: string, url: string, needsKey: boolean, models: string[] }} AiFound */

const TYPES = [
  // Finds the app on the server, then connects as one of the types below.
  { id: 'server', label: 'ZimaOS or similar', help: 'For AI on your ZimaOS, CasaOS, Umbrel or other home server, in an app like Ollama or Open WebUI. Enter the address you open the server with.', example: '', examples: [], model: false },
  {
    id: 'openai', label: 'OpenAI-compatible',
    help: 'Ollama, LM Studio, llama.cpp, vLLM, LocalAI, Jan, Open WebUI, LiteLLM and most other local AI servers.',
    example: 'http://zimaos.local:11434/v1',
    examples: [['Ollama', 'http://zimaos.local:11434/v1'], ['LM Studio', 'http://pc.local:1234/v1'], ['llama.cpp / LocalAI', 'http://server.local:8080/v1'], ['Open WebUI', 'http://zimaos.local:3000/api']],
    model: true,
  },
  { id: 'ollama', label: 'Ollama', help: "Ollama's own API.", example: 'http://zimaos.local:11434', examples: [], model: true },
  {
    id: 'webhook', label: 'Any agent (web address)',
    help: 'For agents you run yourself (a ZimaOS app, n8n, Node-RED, a Python script). Grev Home POSTs {"message", "history", "household", "tools"} as JSON and shows the "reply" (or plain text) that comes back. The reply may include "actions" to use the household tools.',
    example: 'http://zimaos.local:8080/agent', examples: [['n8n webhook', 'http://zimaos.local:5678/webhook/grev'], ['Node-RED', 'http://zimaos.local:1880/grev']], model: false,
  },
  {
    id: 'homeassistant', label: 'Home Assistant Assist',
    help: "Home Assistant's conversation agents (including AI ones). Use a long-lived access token as the key; the agent id is optional.",
    example: 'http://homeassistant.local:8123', examples: [], model: true,
  },
];

/** @param {HTMLElement} card */
export async function aiSettings(card) {
  /** @type {{ connection: AiConnection | null, hasKey: boolean }} */
  let saved = { connection: null, hasKey: false };
  try { saved = await api.ai(); } catch (e) { toast(/** @type {Error} */ (e).message); }
  /** @type {AiConnection} */
  const data = saved.connection ? { ...saved.connection } : { type: 'openai', url: '', model: null, name: null, shareHousehold: true, allowActions: true };
  /** @type {string | null} null keeps the saved key */
  let key = null;
  /** @type {string[]} */
  let models = [];
  const result = h('div', { class: 'small-text' });
  let way = saved.connection ? data.type : 'server';
  let server = saved.connection ? '' : onServer.ai || '';
  /** @type {AiFound[]} */
  let found = [];
  let label = state.status ? state.status.aiButton : '';

  const paint = () => {
    const type = TYPES.find((t) => t.id === way) || TYPES[0];
    const picked = found.find((f) => f.url === data.url);
    const address = textField({ value: server, placeholder: 'e.g. 192.168.1.50 or zimaos.local', maxLength: 200, onChange: (v) => { server = v.trim(); } });
    const button = textField({ value: label, placeholder: 'Ask Local AI', maxLength: 24, onChange: (v) => { label = v; } });
    const url = textField({ value: data.url, placeholder: `Address, e.g. ${type.example}`, maxLength: 300, onChange: (v) => { data.url = v.trim(); } });
    const model = textField({ value: data.model || '', placeholder: data.type === 'homeassistant' ? 'Agent id (optional), e.g. conversation.ollama' : 'Model, e.g. llama3.2', maxLength: 120, onChange: (v) => { data.model = v.trim() || null; } });

    const keyField = textField({ value: '', password: true, placeholder: saved.hasKey ? 'Key saved (type to change)' : 'API key or token (if your agent needs one)', maxLength: 400, onChange: (v) => { key = v; } });
    const toggle = (/** @type {'shareHousehold' | 'allowActions'} */ field, /** @type {string} */ label) =>
      h('button', { class: data[field] ? 'choice on' : 'choice', onClick: () => { data[field] = !data[field]; paint(); } }, `${data[field] ? '✓' : '○'}  ${label}`);

    card.replaceChildren(
      h('h2', null, 'Local AI'),
      h('label', null, 'Button name'),
      h('div', { class: 'row' }, button.el, h('button', { onClick: rename }, 'Rename')),
      h('p', { class: 'muted' }, 'Your AI\'s name, or anything you like. The button sends your AI whatever Grev Home can\'t do itself. Household commands like "we\'ve run out of milk" always work, even without one.'),
      h('label', null, 'How to connect'),
      h('div', { class: 'choices' }, ...TYPES.map((t) => h('button', { class: way === t.id ? 'choice on' : 'choice', onClick: () => { way = t.id; if (way !== 'server') data.type = way; models = []; paint(); } }, t.label))),
      h('p', { class: 'muted small-text' }, type.help),
      h('label', null, 'Address'),
      way === 'server' ? h('div', { class: 'row' }, address.el, h('button', { class: 'primary', onClick: find }, 'Find my AI')) : url.el,
      way === 'server' && found.length ? h('div', { class: 'choices' }, ...found.map((f) => h('button', { class: f === picked ? 'choice on' : 'choice', onClick: () => { use(f); paint(); } }, `${f.app}${f.models.length ? ` · ${f.models.length} model${f.models.length === 1 ? '' : 's'}` : ''}`))) : '',
      type.examples.length ? h('div', { class: 'choices' }, ...type.examples.map(([label, ex]) => h('button', { class: 'choice', onClick: () => { data.url = ex; paint(); } }, `${label}: ${ex}`))) : '',
      type.model ? h('label', null, data.type === 'homeassistant' ? 'Assist agent' : 'Model') : '',
      type.model ? model.el : '',
      models.length ? h('div', { class: 'choices' }, ...models.map((m) => h('button', { class: data.model === m ? 'choice on' : 'choice', onClick: () => { data.model = m; paint(); } }, m))) : '',
      way !== 'server' || (picked && picked.needsKey) ? h('label', null, 'Key') : '',
      way !== 'server' || (picked && picked.needsKey) ? keyField.el : '',
      way === 'server' && picked && picked.needsKey ? h('p', { class: 'muted small-text' }, `Make an API key in ${picked.app}'s settings, under Account, and enter it here. Then tap Find my AI again.`) : '',
      h('label', null, 'What your AI may do'),
      h('div', { class: 'choices' }, toggle('shareHousehold', 'See the calendar, shopping list, home supplies and our meals'), toggle('allowActions', 'Use tools: play YouTube, find recipes, open pages, add to lists and the calendar')),
      result,
      h('div', { class: 'row' },
        way === 'server' ? null : h('button', { onClick: test }, 'Test connection'),
        way === 'server' && !picked ? null : h('button', { class: 'primary', onClick: save }, 'Save'),
        saved.connection ? h('button', { class: 'danger', onClick: remove }, 'Disconnect') : null));
  };

  async function rename() {
    try {
      label = (await api.renameAiButton(label)).text;
      await refreshStatus();
      toast(`The button now says “${label}”`);
      paint();
    } catch (e) { toast(/** @type {Error} */ (e).message); }
  }

  /** @param {AiFound} f */
  function use(f) {
    Object.assign(data, { type: f.type, url: f.url });
    models = f.models;
    if (!data.model || !models.includes(data.model)) data.model = models[0] || null;
  }

  async function find() {
    if (!server) { toast('Enter the address first.'); return; }
    result.textContent = 'Looking…';
    result.className = 'small-text muted';
    try {
      found = await api.findAi(server, key);
      result.textContent = found.length ? '' : '✗ No AI was found there. Check the app is running, or add its port, like 192.168.1.50:3000.';
      result.className = 'small-text error-text';
      if (found.length) use(found.find((f) => f.url === data.url) || found[0]);
      paint();
    } catch (e) { result.textContent = `✗ ${/** @type {Error} */ (e).message}`; result.className = 'small-text error-text'; }
  }

  async function test() {
    if (!data.url) { toast('Enter the address first.'); return; }
    result.textContent = 'Testing…';
    result.className = 'small-text muted';
    try {
      const r = await api.testAi(data, key);
      models = r.models || [];
      result.textContent = r.ok ? `✓ Connected.${models.length ? ` ${models.length} model${models.length === 1 ? '' : 's'} found: tap one to use it.` : ''}` : `✗ ${r.error}`;
      result.className = r.ok ? 'small-text ok-text' : 'small-text error-text';
      paint();
    } catch (e) { result.textContent = `✗ ${/** @type {Error} */ (e).message}`; result.className = 'small-text error-text'; }
  }

  async function save() {
    const approval = await adminApproval();
    if (!approval) return;
    try {
      saved = await api.saveAi({ connection: data, key, ...approval });
      key = null;
      toast(`Connected. Try “${label}” on the home screen.`);
      paint();
    } catch (e) { toast(/** @type {Error} */ (e).message); }
  }

  async function remove() {
    const approval = await adminApproval();
    if (!approval) return;
    try { saved = await api.removeAi(approval); toast('AI disconnected'); paint(); } catch (e) { toast(/** @type {Error} */ (e).message); }
  }

  paint();
  if (server) find();
}
