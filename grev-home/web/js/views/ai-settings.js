// @ts-check
// Settings → AI agent: connect Grev Home to the family's own AI agent on the home network.
import { api } from '../api.js';
import { h, toast, textField } from '../ui.js';
import { adminApproval } from '../admin.js';

/** @typedef {{ type: string, url: string, model: string | null, name: string | null, shareHousehold: boolean, allowActions: boolean }} AiConnection */

const TYPES = [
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
  const data = saved.connection ? { ...saved.connection } : { type: 'openai', url: '', model: null, name: 'My AI agent', shareHousehold: true, allowActions: true };
  /** @type {string | null} null keeps the saved key */
  let key = null;
  /** @type {string[]} */
  let models = [];
  const result = h('div', { class: 'small-text' });

  const paint = () => {
    const type = TYPES.find((t) => t.id === data.type) || TYPES[0];
    const url = textField({ value: data.url, placeholder: `Address, e.g. ${type.example}`, maxLength: 300, onChange: (v) => { data.url = v.trim(); } });
    const model = textField({ value: data.model || '', placeholder: data.type === 'homeassistant' ? 'Agent id (optional), e.g. conversation.ollama' : 'Model, e.g. llama3.2', maxLength: 120, onChange: (v) => { data.model = v.trim() || null; } });
    const name = textField({ value: data.name || '', placeholder: 'Name shown in Grev Home, e.g. ZimaOS agent', maxLength: 40, onChange: (v) => { data.name = v.trim() || null; } });
    const keyField = textField({ value: '', password: true, placeholder: saved.hasKey ? 'Key saved (type to change)' : 'API key or token (if your agent needs one)', maxLength: 400, onChange: (v) => { key = v; } });
    const toggle = (/** @type {'shareHousehold' | 'allowActions'} */ field, /** @type {string} */ label) =>
      h('button', { class: data[field] ? 'choice on' : 'choice', onClick: () => { data[field] = !data[field]; paint(); } }, `${data[field] ? '✓' : '○'}  ${label}`);

    card.replaceChildren(
      h('h2', null, 'AI agent'),
      h('p', { class: 'muted' }, 'Connect Grev Home to your own AI agent on the home network (for example on a ZimaOS box). The ✨ Ask Grev button then sends it anything Grev Home can\'t do itself. Household commands like "we\'ve run out of milk" always work, even without an agent.'),
      h('label', null, 'How to connect'),
      h('div', { class: 'choices' }, ...TYPES.map((t) => h('button', { class: data.type === t.id ? 'choice on' : 'choice', onClick: () => { data.type = t.id; models = []; paint(); } }, t.label))),
      h('p', { class: 'muted small-text' }, type.help),
      h('label', null, 'Address'), url.el,
      type.examples.length ? h('div', { class: 'choices' }, ...type.examples.map(([label, ex]) => h('button', { class: 'choice', onClick: () => { data.url = ex; paint(); } }, `${label}: ${ex}`))) : null,
      type.model ? h('label', null, data.type === 'homeassistant' ? 'Assist agent' : 'Model') : null,
      type.model ? model.el : null,
      models.length ? h('div', { class: 'choices' }, ...models.map((m) => h('button', { class: data.model === m ? 'choice on' : 'choice', onClick: () => { data.model = m; paint(); } }, m))) : null,
      h('label', null, 'Key'), keyField.el,
      h('label', null, 'Name'), name.el,
      h('label', null, 'What the agent may do'),
      h('div', { class: 'choices' }, toggle('shareHousehold', "See today's calendar, the shopping list and home supplies"), toggle('allowActions', 'Add to lists, update stock and add calendar events')),
      result,
      h('div', { class: 'row' },
        h('button', { onClick: test }, 'Test connection'),
        h('button', { class: 'primary', onClick: save }, 'Save'),
        saved.connection ? h('button', { class: 'danger', onClick: remove }, 'Disconnect') : null));
  };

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
      toast('AI agent saved. Try ✨ Ask Grev on the home screen.');
      paint();
    } catch (e) { toast(/** @type {Error} */ (e).message); }
  }

  async function remove() {
    const approval = await adminApproval();
    if (!approval) return;
    try { saved = await api.removeAi(approval); toast('AI agent disconnected'); paint(); } catch (e) { toast(/** @type {Error} */ (e).message); }
  }

  paint();
}
