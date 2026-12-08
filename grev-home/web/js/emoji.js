// @ts-check
// Picking an emoji: a few that suit what's being added, and More for hundreds more, sorted into kinds.
import { h } from './ui.js';

/** @type {[string, string, string][]} [icon, name, emoji separated by spaces] */
const KINDS = [
  ['😀', 'Faces', '😀 😃 😄 😁 😆 😅 🤣 😂 🙂 🙃 😉 😊 😇 🥰 😍 🤩 😘 😗 😚 😋 😛 😜 🤪 😝 🤑 🤗 🤭 🤫 🤔 🤐 🤨 😐 😑 😶 😏 😒 🙄 😬 😌 😔 😪 🤤 😴 😷 🤒 🤕 🤢 🤮 🤧 🥵 🥶 🥴 😵 🤯 🤠 🥳 😎 🤓 🧐 😕 😟 🙁 😮 😯 😲 😳 🥺 😦 😧 😨 😰 😥 😢 😭 😱 😖 😣 😞 😓 😩 😫 🥱 😤 😡 😠 🤬 😈 👿 💀 👻 👽 🤖 💩 🤡 👹 👺 😺 😸 😹 😻 😼 😽 🙀 😿 😾 🙈 🙉 🙊'],
  ['👍', 'People', '👋 🤚 ✋ 🖖 👌 🤌 🤏 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ 👍 👎 ✊ 👊 🤛 🤜 👏 🙌 👐 🤲 🤝 🙏 ✍️ 💅 💪 🦵 🦶 👂 👃 🧠 🦷 👀 👁️ 👅 👄 👶 🧒 👦 👧 🧑 👱 👨 🧔 👩 🧓 👴 👵 🙍 🙎 🙅 🙆 💁 🙋 🧏 🙇 🤦 🤷 👮 🕵️ 💂 👷 🤴 👸 👳 👲 🧕 🤵 👰 🤰 🤱 👼 🎅 🤶 🦸 🦹 🧙 🧚 🧛 🧜 🧝 🧞 🧟 💆 💇 🚶 🧍 🧎 🏃 💃 🕺 👯 🧖 🧗 🤺 🏇 ⛷️ 🏂 🏌️ 🏄 🚣 🏊 ⛹️ 🏋️ 🚴 🚵 🤸 🤼 🤽 🤾 🤹 🧘 🛀 🛌 👭 👫 👬 💏 💑 👪 👨‍👩‍👧 👨‍👩‍👧‍👦 👩‍👧 👨‍👦 🗣️ 👤 👥 👣'],
  ['🐶', 'Animals & nature', '🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🐔 🐧 🐦 🐤 🦆 🦅 🦉 🦇 🐺 🐗 🐴 🦄 🐝 🐛 🦋 🐌 🐞 🐜 🦗 🕷️ 🦂 🐢 🐍 🦎 🦖 🦕 🐙 🦑 🦐 🦞 🦀 🐡 🐠 🐟 🐬 🐳 🐋 🦈 🐊 🐅 🐆 🦓 🦍 🐘 🦛 🦏 🐪 🐫 🦒 🦘 🐃 🐂 🐄 🐎 🐖 🐏 🐑 🦙 🐐 🦌 🐕 🐩 🦮 🐈 🐓 🦃 🦚 🦜 🦢 🦩 🕊️ 🐇 🦝 🦨 🦡 🦦 🦥 🐁 🐀 🐿️ 🦔 🐾 🐉 🌵 🎄 🌲 🌳 🌴 🌱 🌿 ☘️ 🍀 🎍 🎋 🍃 🍂 🍁 🍄 🐚 🌾 💐 🌷 🌹 🥀 🌺 🌸 🌼 🌻 🪴 🌞 🌝 🌛 🌜 🌚 🌕 🌙 🌎 🪐 💫 ⭐ 🌟 ✨ ⚡ ☄️ 💥 🔥 🌪️ 🌈 ☀️ 🌤️ ⛅ 🌥️ ☁️ 🌦️ 🌧️ ⛈️ 🌩️ 🌨️ ❄️ ☃️ ⛄ 🌬️ 💨 💧 💦 ☔ 🌊 🌫️'],
  ['🍕', 'Food & drink', '🍏 🍎 🍐 🍊 🍋 🍌 🍉 🍇 🍓 🫐 🍈 🍒 🍑 🥭 🍍 🥥 🥝 🍅 🍆 🥑 🥦 🥬 🥒 🌶️ 🫑 🌽 🥕 🧄 🧅 🥔 🍠 🥐 🥯 🍞 🥖 🥨 🧀 🥚 🍳 🧈 🥞 🧇 🥓 🥩 🍗 🍖 🌭 🍔 🍟 🍕 🥪 🥙 🧆 🌮 🌯 🥗 🥘 🫕 🥫 🍝 🍜 🍲 🍛 🍣 🍱 🥟 🍤 🍙 🍚 🍘 🍥 🥠 🍢 🍡 🍧 🍨 🍦 🥧 🧁 🍰 🎂 🍮 🍭 🍬 🍫 🍿 🍩 🍪 🌰 🥜 🍯 🥛 🍼 ☕ 🫖 🍵 🧃 🥤 🧋 🍶 🍺 🍻 🥂 🍷 🥃 🍸 🍹 🧉 🍾 🧊 🥄 🍴 🍽️ 🥣 🥡 🥢 🧂'],
  ['⚽', 'Sport & play', '⚽ 🏀 🏈 ⚾ 🥎 🎾 🏐 🏉 🥏 🎱 🪀 🏓 🏸 🏒 🏑 🥍 🏏 🪃 🥅 ⛳ 🪁 🏹 🎣 🤿 🥊 🥋 🎽 🛹 🛼 🛷 ⛸️ 🥌 🎿 🏆 🥇 🥈 🥉 🏅 🎖️ 🏵️ 🎗️ 🎫 🎟️ 🎪 🤹 🎭 🩰 🎨 🎬 🎤 🎧 🎼 🎹 🥁 🎷 🎺 🎸 🪕 🎻 🎲 ♟️ 🎯 🎳 🎮 🕹️ 🎰 🧩 🧸 🪅 🪆 🛝 🎠 🎡 🎢 🃏 🀄 🎴 📺 📷 📸 📹 🎥 📽️ 📚 📖 🖍️ ✏️ 🖌️ 🧶 🧵 🪡'],
  ['🏠', 'Home & things', '🏠 🏡 🛋️ 🪑 🛏️ 🚪 🪟 🛁 🚿 🚽 🪠 🧻 🧼 🪥 🧽 🧴 🧹 🧺 🪣 🧯 🛒 🧸 🖼️ 🪞 🕯️ 💡 🔦 🏮 🪔 🔌 🔋 💻 🖥️ 🖨️ ⌨️ 🖱️ 📱 ☎️ 📞 📟 📠 📺 📻 🎙️ ⏰ ⏱️ ⏲️ 🕰️ ⌛ ⏳ 📡 🔑 🗝️ 🔒 🔓 🔨 🪓 ⛏️ 🔧 🔩 🪛 ⚙️ 🧰 🧲 🪜 🧪 🌡️ 💊 💉 🩹 🩺 🩼 🧬 🦠 🧫 🧹 🗑️ 🧺 🪤 🧷 🧹 👕 👖 🧥 🥼 🦺 👗 👘 🩱 🩳 👙 👚 👛 👜 👝 🎒 🧳 👞 👟 🥾 🥿 👠 👡 🩴 👢 👑 👒 🎩 🎓 🧢 ⛑️ 💄 💍 💼 🌂 ☂️ 👓 🕶️ 🥽 🧣 🧤 🧦'],
  ['🚗', 'Travel & places', '🚗 🚕 🚙 🚌 🚎 🏎️ 🚓 🚑 🚒 🚐 🛻 🚚 🚛 🚜 🛵 🏍️ 🛺 🚲 🛴 🚨 🚔 🚍 🚘 🚖 🚡 🚠 🚟 🚃 🚋 🚞 🚝 🚄 🚅 🚈 🚂 🚆 🚇 🚊 🚉 ✈️ 🛫 🛬 🛩️ 💺 🛰️ 🚀 🛸 🚁 🛶 ⛵ 🚤 🛥️ 🛳️ ⛴️ 🚢 ⚓ ⛽ 🚧 🚦 🚥 🚏 🗺️ 🗿 🗽 🗼 🏰 🏯 🏟️ 🎡 🎢 🎠 ⛲ ⛱️ 🏖️ 🏝️ 🏜️ 🌋 ⛰️ 🏔️ 🗻 🏕️ ⛺ 🏠 🏡 🏘️ 🏚️ 🏗️ 🏭 🏢 🏬 🏣 🏤 🏥 🏦 🏨 🏪 🏫 🏩 💒 🏛️ ⛪ 🕌 🕍 🛕 🕋 ⛩️ 🌁 🌃 🏙️ 🌄 🌅 🌆 🌇 🌉 🎑 🏞️ 🧭 🎫'],
  ['🎉', 'Celebrations', '🎉 🎊 🎈 🎁 🎀 🎂 🍰 🧁 🥳 🎄 🎃 🎆 🎇 🧨 ✨ 🎍 🎎 🎏 🎐 🎑 🧧 🪔 🕎 🎗️ 🎟️ 🎫 💝 💖 💗 💓 💞 💕 💌 💐 🌹 💍 💒 👰 🤵 🎓 🏆 🥇 🍾 🥂 🎤 🪅 🎠 🎡 🐣 🐰 🥚 🌷 🎅 🤶 🦌 ⛄ ❄️ 🔔 🕯️ 🧦'],
  ['📚', 'School & work', '📚 📖 📕 📗 📘 📙 📓 📒 📔 📝 ✏️ ✒️ 🖊️ 🖋️ 🖍️ 🖌️ 📏 📐 ✂️ 📎 🖇️ 📌 📍 🗂️ 📁 📂 🗃️ 🗄️ 📋 📅 📆 🗓️ 📇 📈 📉 📊 🧮 🔬 🔭 🧪 🧫 🧬 🌍 🗺️ 🎒 🏫 🎓 🧑‍🏫 🧑‍🎓 👩‍💻 👨‍💻 💼 🖥️ 💻 ⌨️ 🖨️ 📧 📨 📩 📤 📥 📦 📮 🏷️ 💷 💶 💵 💳 🪙 💰 🧾 💹 🏦 ⚖️ 🔑 🗝️ 🔐 ☎️ 📞 📱 ⏰ ⌛'],
  ['❤️', 'Symbols', '❤️ 🧡 💛 💚 💙 💜 🤎 🖤 🤍 💔 ❣️ 💕 💯 ✅ ☑️ ✔️ ❌ ❎ ➕ ➖ ➗ ✖️ ❓ ❔ ❗ ❕ ‼️ ⁉️ ⭕ 🚫 ⛔ 📛 🔞 ♻️ ⚠️ 🚸 🔰 🔱 ⚜️ ✳️ ❇️ ✴️ 💠 🔆 🔅 〽️ 🆗 🆕 🆒 🆓 🆙 🆘 ℹ️ 🅿️ 🚾 ♿ 🚻 🚼 🚮 🔤 🔢 #️⃣ 0️⃣ 1️⃣ 2️⃣ 3️⃣ 4️⃣ 5️⃣ 6️⃣ 7️⃣ 8️⃣ 9️⃣ 🔟 ▶️ ⏸️ ⏹️ ⏺️ ⏭️ ⏮️ 🔀 🔁 🔂 ◀️ 🔼 🔽 ➡️ ⬅️ ⬆️ ⬇️ ↗️ ↘️ ↙️ ↖️ ↕️ ↔️ 🔄 🔃 🎵 🎶 💲 ™️ ©️ ®️ 🔔 🔕 📣 📢 💬 💭 🗯️ ♠️ ♣️ ♥️ ♦️ 🔴 🟠 🟡 🟢 🔵 🟣 🟤 ⚫ ⚪ 🟥 🟧 🟨 🟩 🟦 🟪 🟫 ⬛ ⬜ 🔶 🔷 🔸 🔹 🔺 🔻 💤 🏁 🚩 🎌 🏴 🏳️ 🏳️‍🌈 🇬🇧 🏴󠁧󠁢󠁥󠁮󠁧󠁿 🏴󠁧󠁢󠁳󠁣󠁴󠁿 🏴󠁧󠁢󠁷󠁬󠁳󠁿 🇮🇪 🇪🇺 🇺🇸 🇫🇷 🇪🇸 🇮🇹 🇩🇪 🇵🇹 🇬🇷 🇵🇱'],
];

/** Every emoji there is to pick, each once. */
export const ALL_EMOJI = [...new Set(KINDS.flatMap(([, , list]) => list.split(' ')))];

/**
 * A row of emoji that suit what's being added, the chosen one first if it isn't among them, and More for all the rest.
 * @param {{ value: string | null | undefined, suggested: string[], onPick: (emoji: string) => void, title?: string }} options
 */
export function emojiChoices({ value, suggested, onPick, title = 'Pick a picture' }) {
  const box = h('div', { class: 'choices emoji-choices' });
  const paint = (/** @type {string | null | undefined} */ chosen) => {
    const shown = chosen && !suggested.includes(chosen) ? [chosen, ...suggested] : suggested;
    box.replaceChildren(
      ...shown.map((e) => h('button', { class: e === chosen ? 'choice on' : 'choice', 'aria-label': e, onClick: () => { onPick(e); paint(e); } }, e)),
      h('button', { class: 'choice more', onClick: () => openEmojiSheet(title, chosen, (e) => { onPick(e); paint(e); }) }, '➕ More'));
  };
  paint(value);
  return box;
}

/** An emoji at the start of a title ("🦷 Dentist"), which is how events and chores keep their picture. */
const LEADING = /^((?:\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier}|[\u{E0020}-\u{E007F}]+|\u200D\p{Extended_Pictographic}\uFE0F?)*))\s*/u;
/** The picture at the start of a title, or ''. @param {string} title */
export const pictureOf = (title) => (LEADING.exec(title || '') || ['', ''])[1];
/** The title with its picture changed (or taken off, with ''). @param {string} title @param {string} emoji */
export const withPicture = (title, emoji) => {
  const words = (title || '').replace(LEADING, '');
  return emoji ? `${emoji} ${words}` : words;
};

/** All the emoji, a kind at a time, over everything. @param {string} title @param {string | null | undefined} chosen @param {(emoji: string) => void} pick */
export function openEmojiSheet(title, chosen, pick) {
  let kind = Math.max(0, KINDS.findIndex(([, , list]) => !!chosen && list.split(' ').includes(chosen)));
  const layer = h('div', { class: 'assistant-layer centre emoji-layer' });
  const tabs = h('div', { class: 'emoji-tabs', role: 'tablist' });
  const grid = h('div', { class: 'emoji-grid' });
  const paint = () => {
    tabs.replaceChildren(...KINDS.map(([icon, name], i) => h('button', { class: i === kind ? 'choice on' : 'choice', role: 'tab', 'aria-selected': String(i === kind), 'aria-label': name,
      onClick: () => { kind = i; paint(); grid.scrollTop = 0; } }, icon, h('span', null, name))));
    grid.replaceChildren(...[...new Set(KINDS[kind][2].split(' '))].map((e) => h('button', { class: e === chosen ? 'on' : '', 'aria-label': e,
      onClick: () => { layer.remove(); pick(e); } }, e)));
  };
  layer.addEventListener('click', (e) => { if (e.target === layer) layer.remove(); });
  paint();
  layer.append(h('div', { class: 'sheet emoji-sheet' },
    h('div', { class: 'row' }, h('h2', { style: { flex: '1' } }, title), h('button', { class: 'ghost', onClick: () => layer.remove() }, 'Cancel')),
    tabs, grid));
  document.body.append(layer);
}
