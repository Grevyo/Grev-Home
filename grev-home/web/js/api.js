// @ts-check
// Talks to the GrevOS Agent. The agent writes a per-start token into the page; every API call sends it.

const tokenMeta = /** @type {HTMLMetaElement | null} */ (document.querySelector('meta[name="grevos-token"]'));
const token = tokenMeta ? tokenMeta.content : '';

export class ApiError extends Error {
  /** @param {string} message @param {number} status */
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

/**
 * @param {string} method
 * @param {string} path
 * @param {unknown} [body]
 * @param {Record<string, string>} [extra] more headers
 * @returns {Promise<any>}
 */
function request(method, path, body, extra) {
  if (method !== 'GET') return send(method, path, body, extra);
  // The same thing asked for twice at once (two tiles that both want the weather) goes once, and each gets its own copy.
  const key = `${memberSession}|${JSON.stringify(extra || {})}|${path}`;
  let pending = inFlight.get(key);
  if (!pending) {
    pending = send(method, path, body, extra).finally(() => inFlight.delete(key));
    inFlight.set(key, pending);
  }
  return pending.then((data) => (data && typeof data === 'object' ? structuredClone(data) : data));
}
/** GETs on their way, by who's asking and what. @type {Map<string, Promise<any>>} */
const inFlight = new Map();

/** @param {string} method @param {string} path @param {unknown} [body] @param {Record<string, string>} [extra] */
async function send(method, path, body, extra) {
  /** @type {Record<string, string>} */
  const headers = { 'X-GrevOS-Token': token, ...(memberSession ? { 'X-GrevOS-Member': memberSession } : {}), ...(extra || {}) };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let response;
  try {
    response = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError('Cannot reach the GrevOS Agent.', 0);
  }
  if (response.status === 204) return null;
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) throw new ApiError((data && data.error) || `Request failed (${response.status}).`, response.status);
  return data;
}

/** Whoever unlocked the screen: their private things come back with it. Empty for the Family account. */
let memberSession = '';
/** Whether the lock screen is showing (so a Dot knows nothing can open on it). */
let screenLocked = true;
/** @param {string} session @param {boolean} [locked] the lock screen is showing */
export function setMemberSession(session, locked = false) { memberSession = session; screenLocked = locked; reportScreen(); }
/** Tells Grev Home who's unlocked on the screen (no one on the lock screen), so a Dot knows who's asking. */
export function reportScreen() { request('POST', '/api/screen', { locked: screenLocked }).catch(() => {}); }

/** Unlock for bills and medicines, from an admin's PIN (kept in memory only, for ten minutes). */
let unlock = { token: '', until: 0 };
export const unlocked = () => unlock.token !== '' && Date.now() < unlock.until;
export function forgetUnlock() { unlock = { token: '', until: 0 }; }
const unlockHeader = () => (unlocked() ? { 'X-GrevOS-Unlock': unlock.token } : undefined);

/** @param {string} [member] */
const grevdadPath = (member) => (member ? `/api/members/${member}/grevdad` : '/api/grevdad');

let weatherAt = 0;
/** The last weather there was, so a new page starts with it. @type {any} */
export let lastWeather = null;

export const api = {
  status: () => request('GET', '/api/status'),
  system: () => request('GET', '/api/system'),
  /** Battery wear, temperatures, storage, memory and how it last stopped. */
  deviceHealth: () => request('GET', '/api/system/health'),
  updates: () => request('GET', '/api/updates'),
  checkUpdates: () => request('POST', '/api/updates/check'),
  installUpdate: () => request('POST', '/api/updates/install'),
  /** @param {boolean} on install new releases at night */
  setAutoUpdate: (on) => request('PUT', '/api/updates/auto', { on }),
  // grev.dad: the whole screen's link, or with a member, their own.
  /** @param {string} [member] */
  grevdad: (member) => request('GET', grevdadPath(member)),
  installer: () => request('GET', '/api/installer'),
  /** @param {string} disk @param {string | null} password */
  startInstall: (disk, password) => request('POST', '/api/installer/start', { disk, password }),
  /** @param {boolean} restart */
  installerPower: (restart) => request('POST', restart ? '/api/installer/restart' : '/api/installer/poweroff', {}),
  /** @param {{ adminGrevId: string, adminPin: string | null }} approval @param {string} [member] */
  linkGrevdad: (approval, member) => request('POST', `${grevdadPath(member)}/link`, approval),
  /** @param {string} [member] */
  cancelGrevdadLink: (member) => request('POST', `${grevdadPath(member)}/cancel`, {}),
  /** @param {string} [member] */
  syncGrevdad: (member) => request('POST', `${grevdadPath(member)}/sync`, {}),
  /** @param {{ adminGrevId?: string, adminPin?: string | null }} approval @param {string} [member] */
  removeGrevdad: (approval, member) => request('POST', `${grevdadPath(member)}/remove`, approval),
  videos: () => request('GET', '/api/videos'),
  /** @param {string} link */
  addVideo: (link) => request('POST', '/api/videos', { link }),
  /** @param {string} id */
  removeVideo: (id) => request('DELETE', `/api/videos/${encodeURIComponent(id)}`),
  /** @param {object} body */
  setup: (body) => request('POST', '/api/setup', body),
  /** @param {object} body */
  addMember: (body) => request('POST', '/api/members', body),
  /** @param {string} id @param {object} body */
  removeMember: (id, body) => request('POST', `/api/members/${encodeURIComponent(id)}/remove`, body),
  /** @param {string} id @param {string | null} pin @param {string} [session] from before locking, instead of a PIN */
  unlock: (id, pin, session) => request('POST', `/api/members/${encodeURIComponent(id)}/unlock`, { pin }, session ? { 'X-GrevOS-Member': session } : undefined),
  /** @param {string} session */
  lockMember: (session) => request('POST', '/api/members/lock', {}, { 'X-GrevOS-Member': session }),
  /** @param {string} id @param {{ name: string, colour: string, autoLock: number }} profile */
  saveProfile: (id, profile) => request('PUT', `/api/members/${encodeURIComponent(id)}/profile`, profile),
  /** @param {string} id @param {'work' | 'school'} routine @param {import('./views/work.js').Work | null} times null removes it */
  saveRoutine: (id, routine, times) => request(times ? 'PUT' : 'DELETE', `/api/members/${encodeURIComponent(id)}/${routine}`, times || undefined),
  /** For an admin. @param {string} id @param {{ name: string, colour: string, role: string, pin: string | null, adminGrevId: string, adminPin: string | null }} member without a pin theirs stays, and '' removes it */
  editMember: (id, member) => request('PUT', `/api/members/${encodeURIComponent(id)}`, member),
  /** @param {string} id @param {string | null} current @param {string | null} pin null removes it */
  setPin: (id, current, pin) => request('PUT', `/api/members/${encodeURIComponent(id)}/pin`, { current, pin }),
  /** @param {number} minutes */
  setFamilyAutoLock: (minutes) => request('PUT', '/api/settings/family-auto-lock', { minutes }),
  /** @param {string} id @param {number} minutes */
  setAutoLock: (id, minutes) => request('PUT', `/api/members/${encodeURIComponent(id)}/auto-lock`, { minutes }),
  brightness: () => request('GET', '/api/display/brightness'),
  sleepDisplay: () => request('POST', '/api/display/sleep', {}),
  wakeDisplay: () => request('POST', '/api/display/wake', {}),
  /** The change feed (changes.js): waits for any count to pass the last ones seen. @param {{ show: number, presses: number, sound: { presses: number }, data: number } | null} seen */
  changes: (seen) => request('GET', seen ? `/api/changes?show=${seen.show}&presses=${seen.presses}&sound=${seen.sound.presses}&data=${seen.data}` : '/api/changes'),
  /** @param {number} percent */
  setBrightness: (percent) => request('PUT', '/api/display/brightness', { percent }),
  cooling: () => request('GET', '/api/device/cooling'),
  /** @param {'normal' | 'cool' | 'fast'} mode */
  setCooling: (mode) => request('PUT', '/api/device/cooling', { mode }),
  heat: () => request('GET', '/api/device/heat'),
  /** @param {boolean} on */
  setHeat: (on) => request('PUT', '/api/device/heat', { on }),
  tasks: () => request('GET', '/api/device/tasks'),
  /** @param {string} id @param {string} day yyyy-MM-dd @param {boolean} off */
  setDayOff: (id, day, off) => request('PUT', `/api/members/${encodeURIComponent(id)}/day-off`, { day, off }),
  /** @returns {Promise<import('./views/device-settings.js').ScreenInfo>} */
  screen: () => request('GET', '/api/screen'),
  /** Shows a mode, which goes back by itself unless kept. @param {import('./views/device-settings.js').ScreenMode} mode */
  tryScreen: (mode) => request('PUT', '/api/screen', mode),
  keepScreen: () => request('POST', '/api/screen/keep'),
  screenBack: () => request('POST', '/api/screen/back'),
  /** With `after`, waits (up to 25 s) for a volume button. @param {number} [after] */
  sound: (after) => request('GET', after === undefined ? '/api/sound' : `/api/sound?after=${after}`),
  battery: () => request('GET', '/api/battery'),
  /** @param {number} volume @param {boolean} muted */
  setSound: (volume, muted) => request('PUT', '/api/sound', { volume, muted }),
  /** Where the tablet's sound comes out. @returns {Promise<import('./views/device-settings.js').SoundOut>} */
  soundOut: () => request('GET', '/api/sound/out'),
  /** @param {string | null} dot a Dot, or null for the tablet's own speaker */
  setSoundOut: (dot) => request('PUT', '/api/sound/out', { dot }),
  bluetooth: () => request('GET', '/api/bluetooth'),
  /** @param {string} action on, off, scan, connect, disconnect or forget @param {string | null} address */
  bluetoothAction: (action, address) => request('POST', `/api/bluetooth/${action}`, { address }),
  /** @param {'restart' | 'off'} action */
  power: (action) => request('POST', `/api/power/${action}`, {}),
  wifiStatus: () => request('GET', '/api/wifi/status'),
  wifiNetworks: () => request('GET', '/api/wifi/networks'),
  wifiDisconnect: () => request('POST', '/api/wifi/disconnect', {}),
  /** @param {string} ssid */
  wifiForget: (ssid) => request('POST', '/api/wifi/forget', { ssid }),
  /** @param {string} ssid @param {string | null} password */
  wifiConnect: (ssid, password) => request('POST', '/api/wifi/connect', { ssid, password }),
  /** Kept for five minutes: the forecast doesn't change faster, and every tile and page asks for it. */
  weather: async () => {
    if (lastWeather && Date.now() - weatherAt < 5 * 60 * 1000) return structuredClone(lastWeather);
    lastWeather = await request('GET', '/api/weather');
    weatherAt = Date.now();
    return lastWeather;
  },
  /** @param {string} q */
  places: (q) => request('GET', `/api/places?q=${encodeURIComponent(q)}`),
  /** @param {object} place */
  setLocation: (place) => { weatherAt = 0; return request('PUT', '/api/settings/location', place); },
  /** @param {'12h' | '24h'} format */
  setTimeFormat: (format) => request('PUT', '/api/settings/time-format', { format }),
  /** @param {string} format */
  setDateFormat: (format) => request('PUT', '/api/settings/date-format', { format }),
  /** @param {string} from @param {string} to */
  calendarEvents: (from, to) => request('GET', `/api/calendar/events?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
  calendarPeople: () => request('GET', '/api/calendar/people'),
  /** @param {{ name: string, colour: string, group: string }} person @param {string | null} was the name of the person to change */
  savePerson: (person, was) => request('PUT', '/api/calendar/people', { ...person, was }),
  /** @param {string} name */
  removePerson: (name) => request('DELETE', `/api/calendar/people?name=${encodeURIComponent(name)}`),
  /** @param {string} eventId one day of it @param {string} start @param {string | null} memberId @param {string | null} why */
  setAbsence: (eventId, start, memberId, why) => request('PUT', '/api/calendar/absences', { eventId, start, memberId, why }),
  /** Marks several work and school days at once; no reason clears leave and bank holidays.
   * @param {{ from: string, to: string, people: string[], why: string | null, bankDays: string[] }} body @returns {Promise<{ changed: number }>} */
  timeOff: (body) => request('PUT', '/api/calendar/time-off', body),
  /** @returns {Promise<import('./views/timeoff.js').Leave[]>} */
  leave: () => request('GET', '/api/calendar/leave'),
  /** @param {string} id @param {{ days: number | null, month?: number, bank?: boolean }} body */
  setLeave: (id, body) => request('PUT', `/api/calendar/leave/${encodeURIComponent(id)}`, body),
  /** @returns {Promise<{ nation: string, days: Record<string, string> }>} */
  bankHolidays: () => request('GET', '/api/calendar/bank-holidays'),
  /** @param {string} nation */
  setNation: (nation) => request('PUT', '/api/calendar/bank-holidays', { nation }),
  /** @param {string} id */
  calendarEvent: (id) => request('GET', `/api/calendar/events/${encodeURIComponent(id)}`),
  /** @param {object} body */
  addCalendarEvent: (body) => request('POST', '/api/calendar/events', body),
  /** Starts reading something from a photo: a code for the camera's photo, and an address for a phone (if it can reach here). @param {'events' | 'receipt' | 'barcode' | 'menu'} kind @returns {Promise<{ code: string, url: string | null, expires: string }>} */
  startPhotoImport: (kind) => request('POST', `/api/import/photo?kind=${kind}`),
  /** What a receipt said was bought, checked: into home supplies and off the shopping list. @param {{ name: string, quantity: number }[]} items @param {string | null} memberId */
  shopped: (items, memberId) => request('POST', '/api/inventory/shopped', { items, memberId }),
  /** Food to use up soon. @returns {Promise<{ name: string, expires: string, recipe: string | null }[]>} */
  useUp: () => request('GET', '/api/meals/use-up'),
  /** One camera frame to look for a barcode on: what it is, or null while there isn't one. @param {Blob} frame @returns {Promise<any>} */
  scanBarcode: async (frame) => {
    const response = await fetch('/api/barcode/scan', { method: 'POST', headers: { 'X-GrevOS-Token': token, 'Content-Type': frame.type }, body: frame });
    return response.status === 200 ? response.json() : null;
  },
  /** The photo taken with the tablet's camera, to read. @param {string} code @param {Blob} photo */
  sendPhoto: async (code, photo) => {
    const response = await fetch(`/api/import/photo/${encodeURIComponent(code)}`, { method: 'POST', headers: { 'X-GrevOS-Token': token, 'Content-Type': photo.type }, body: photo });
    if (!response.ok) throw new Error((await response.text()) || 'Couldn’t send the photo.');
  },
  /** Anything in Grev Home by the words in it. @param {string} words @returns {Promise<{ group: string, icon: string, title: string, detail: string | null, go: string, memberId: string | null }[]>} */
  search: (words) => request('GET', `/api/search?q=${encodeURIComponent(words)}`),
  /** A drawing or a recording, for a note. @param {Blob} file @returns {Promise<{ id: string }>} */
  sendNoteMedia: async (file) => {
    const response = await fetch('/api/notes/media', { method: 'POST', headers: { 'X-GrevOS-Token': token, 'Content-Type': file.type }, body: file });
    if (!response.ok) throw new Error('Couldn’t save that. Try again.');
    return response.json();
  },
  /** @param {string} id */
  noteMediaSrc: (id) => `/api/notes/media/${encodeURIComponent(id)}?t=${token}`,
  /** The whiteboard. @returns {Promise<{ strokes: { c: string, w: number, p: number[] }[] }>} */
  board: () => request('GET', '/api/board'),
  /** @param {{ strokes: { c: string, w: number, p: number[] }[] }} board */
  saveBoard: (board) => request('PUT', '/api/board', board),
  /** Who's said how they feel today, and what whoever's signed in may see. @param {number} days */
  feelings: (days) => request('GET', `/api/feelings?days=${days}`),
  /** @param {string} memberId @param {string} mood @param {string} [note] */
  sayFeeling: (memberId, mood, note) => request('POST', '/api/feelings', { memberId, mood, note }),
  /** Whether children are asked after school. @param {boolean} on */
  askFeelings: (on) => request('PUT', '/api/feelings/ask', { on }),
  /** School's lunch menu, some days of it; no food clears a day. @param {{ date: string, food: string | null }[]} days */
  setSchoolMenu: (days) => request('PUT', '/api/school/menu', { days }),
  /** What a barcode is, read by the browser itself. @param {string} code */
  lookUpBarcode: (code) => request('GET', `/api/barcode/${encodeURIComponent(code)}`),
  /** @param {string} code */
  photoImport: (code) => request('GET', `/api/import/photo/${encodeURIComponent(code)}`),
  /** Puts back an event deleted in the last day. @param {string} id */
  restoreCalendarEvent: (id) => request('POST', `/api/calendar/events/${encodeURIComponent(id)}/restore`),
  /** People in two places, and children nobody's free to take. @param {string} from @param {string} to @returns {Promise<{ eventId: string, kind: string, text: string }[]>} */
  calendarClashes: (from, to) => request('GET', `/api/calendar/clashes?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
  /** @param {string} eventId @param {string} start */
  clashIsFine: (eventId, start) => request('POST', '/api/calendar/clashes/fine', { eventId, start }),
  /** Who's taking them to an event, that day or always. @param {string} eventId @param {string} start @param {string | null} memberId @param {boolean} always */
  setTaking: (eventId, start, memberId, always) => request('PUT', '/api/calendar/taking', { eventId, start, memberId, always }),
  /** @param {string} id @param {object} body */
  updateCalendarEvent: (id, body) => request('PUT', `/api/calendar/events/${encodeURIComponent(id)}`, body),
  /** @param {string} id */
  deleteCalendarEvent: (id) => request('DELETE', `/api/calendar/events/${encodeURIComponent(id)}`),
  lists: () => request('GET', '/api/lists'),
  /** @param {string} name @param {string} icon @param {boolean} isPrivate */
  addList: (name, icon, isPrivate) => request('POST', '/api/lists', { name, icon, private: isPrivate }),
  /** @param {string} id */
  shareList: (id) => request('POST', `/api/lists/${encodeURIComponent(id)}/share`),
  /** @param {string} id */
  removeList: (id) => request('DELETE', `/api/lists/${encodeURIComponent(id)}`),
  /** @param {string} id */
  listItems: (id) => request('GET', `/api/lists/${encodeURIComponent(id)}/items`),
  /** What usually goes on a list and isn't on it now. @param {string} id */
  listUsual: (id) => request('GET', `/api/lists/${encodeURIComponent(id)}/usual`),
  /** @param {string} id @param {string} text @param {string | null} memberId */
  addListItem: (id, text, memberId) => request('POST', `/api/lists/${encodeURIComponent(id)}/items`, { text, memberId }),
  /** @param {string} id @param {string} itemId @param {string | null} memberId */
  toggleListItem: (id, itemId, memberId) => request('POST', `/api/lists/${encodeURIComponent(id)}/items/${encodeURIComponent(itemId)}/toggle`, { memberId }),
  /** @param {string} id @param {string} itemId */
  removeListItem: (id, itemId) => request('DELETE', `/api/lists/${encodeURIComponent(id)}/items/${encodeURIComponent(itemId)}`),
  /** Changes what an item says. @param {string} id @param {string} itemId @param {string} text */
  renameListItem: (id, itemId, text) => request('PUT', `/api/lists/${encodeURIComponent(id)}/items/${encodeURIComponent(itemId)}`, { text }),
  /** An address a phone can open the list with for a day; none when the tablet isn't on the home Wi-Fi. @param {string} id @returns {Promise<{ url: string | null }>} */
  listOnPhone: (id) => request('POST', `/api/lists/${encodeURIComponent(id)}/phone`),
  /** @param {string} id */
  clearListDone: (id) => request('POST', `/api/lists/${encodeURIComponent(id)}/clear-done`),
  /** @param {string} day */
  chores: (day) => request('GET', `/api/chores?day=${day}`),
  /** @param {string} day @param {string} period day, week, month, year, all or two days with .. between */
  chorePoints: (day, period) => request('GET', `/api/chores/points?day=${day}&period=${period}`),
  /** What someone's points are for, newest first. @param {string} memberId @param {string} day @param {string} period */
  choreEarned: (memberId, day, period) => request('GET', `/api/chores/points?day=${day}&period=${period}&memberId=${encodeURIComponent(memberId)}`),
  /** @param {string} id @param {string} day @param {string} memberId */
  removeEarned: (id, day, memberId) => request('DELETE', `/api/chores/${encodeURIComponent(id)}/points?day=${day}&memberId=${encodeURIComponent(memberId)}`),
  routines: () => request('GET', '/api/routines'),
  /** @param {string | null} id null for a new one @param {object} body */
  keepRoutine: (id, body) => request(id ? 'PUT' : 'POST', id ? `/api/routines/${encodeURIComponent(id)}` : '/api/routines', body),
  /** Chores made before, newest first. */
  choresMade: () => request('GET', '/api/chores/made'),
  /** Stops offering one. @param {string} id */
  forgetMade: (id) => request('DELETE', `/api/chores/made/${encodeURIComponent(id)}`),
  /** @param {string} id @param {string} day @param {string} memberId */
  pickChore: (id, day, memberId) => request('POST', `/api/chores/${encodeURIComponent(id)}/pick`, { day, memberId }),
  /** @param {string} id @param {object} body */
  changeChore: (id, body) => request('PUT', `/api/chores/${encodeURIComponent(id)}`, body),
  /** @param {object} body */
  addChore: (body) => request('POST', '/api/chores', body),
  /** @param {string} id @param {boolean} keepPoints the ones it earned */
  removeChore: (id, keepPoints) => request('DELETE', `/api/chores/${encodeURIComponent(id)}?keepPoints=${keepPoints}`),
  /** @param {string} id @param {string} day @param {string[]} members everyone who did it @param {number[] | null} points what each gets, when they choose */
  toggleChore: (id, day, members, points) => request('POST', `/api/chores/${encodeURIComponent(id)}/toggle`, { day, members, points }),
  /** @param {string} from @param {number} days */
  meals: (from, days) => request('GET', `/api/meals?from=${from}&days=${days}`),
  /** @param {string} day @param {string} slot @param {string} text */
  setMeal: (day, slot, text) => request('PUT', '/api/meals', { day, slot, text }),
  /** The meals planned from a day, with what each needs. @param {string} from @param {number} days */
  mealPlan: (from, days) => request('GET', `/api/meals/plan?from=${from}&days=${days}`),
  /** What there is of some ingredients. @param {string[]} lines */
  checkMeal: (lines) => request('POST', '/api/meals/check', { lines }),
  /** Puts ingredients on the shopping list. @param {string[]} lines @param {string | null} memberId */
  needMeal: (lines, memberId) => request('POST', '/api/meals/need', { lines, memberId }),
  /** Puts ingredients in home supplies. @param {string[]} lines @param {string | null} memberId */
  gotMeal: (lines, memberId) => request('POST', '/api/meals/got', { lines, memberId }),
  /** @param {string} words */
  findRecipes: (words) => request('GET', `/api/recipes/search?q=${encodeURIComponent(words)}`),
  /** @param {string} link */
  readRecipe: (link) => request('GET', `/api/recipes/read?url=${encodeURIComponent(link)}`),
  mealIdeas: () => request('GET', '/api/meals/ideas'),
  /** Dinner ideas for tomorrow, from what's in the house. */
  tomorrowMeals: () => request('GET', '/api/meals/tomorrow'),
  /** Starts looking for them. @param {string} [like] what they fancy */
  findTomorrowMeals: (like) => request('POST', '/api/meals/tomorrow', { like }),
  /** When the screen does it by itself. @param {{ on: boolean, time: string, announce: boolean }} body */
  setMealIdeasTime: (body) => request('PUT', '/api/meals/tomorrow/time', body),
  /** @param {string} from @param {string} slot */
  fillMeals: (from, slot) => request('POST', '/api/meals/fill', { from, slot }),
  /** @param {string} id @param {string | null} memberId */
  putAway: (id, memberId) => request('POST', `/api/lists/${encodeURIComponent(id)}/put-away`, { memberId }),
  calendarSources: () => request('GET', '/api/calendar/sources'),
  calendarAccounts: () => request('GET', '/api/calendar/accounts'),
  /** @param {string} kind @param {{ memberId: string | null, user?: string, password?: string }} body */
  connectCalendar: (kind, body) => request('POST', `/api/calendar/accounts/${kind}`, body),
  /** @param {string} source @param {object} body */
  addSourceEvent: (source, body) => request('POST', `/api/calendar/sources/${encodeURIComponent(source)}/events`, body),
  /** @param {string} source @param {string} uid @param {object} body */
  updateSourceEvent: (source, uid, body) => request('PUT', `/api/calendar/sources/${encodeURIComponent(source)}/events?uid=${encodeURIComponent(uid)}`, body),
  /** @param {string} source @param {string} uid */
  deleteSourceEvent: (source, uid) => request('DELETE', `/api/calendar/sources/${encodeURIComponent(source)}/events?uid=${encodeURIComponent(uid)}`),
  /** @param {{ name: string, url: string, memberId: string | null }} body */
  addCalendarSource: (body) => request('POST', '/api/calendar/sources', body),
  /** @param {string} id @param {string | null} colour null: the colour of whoever it belongs to */
  setCalendarColour: (id, colour) => request('PUT', `/api/calendar/sources/${encodeURIComponent(id)}/colour`, { colour }),
  /** Calendar files on USB sticks. */
  calendarFiles: () => request('GET', '/api/calendar/files'),
  /** @param {{ root: string, path: string, memberId: string | null }} body */
  importCalendarFile: (body) => request('POST', '/api/calendar/files', body),
  /** What a recipe used, and what's probably left. @param {string} recipe */
  madeMeal: (recipe) => request('GET', `/api/meals/made/${encodeURIComponent(recipe)}`),
  /** @param {object} body */
  saveMadeMeal: (body) => request('POST', '/api/meals/made', body),
  /** @param {string} text "Milk, 6 eggs, bread" @param {string | null} location @param {string | null} memberId */
  addSeveralStock: (text, location, memberId) => request('POST', '/api/inventory/several', { text, location, memberId }),
  /** @param {string} id */
  syncCalendarSource: (id) => request('POST', `/api/calendar/sources/${encodeURIComponent(id)}/sync`),
  /** @param {string} id @param {boolean} isPrivate */
  setCalendarPrivate: (id, isPrivate) => request('PUT', `/api/calendar/sources/${encodeURIComponent(id)}/private`, { private: isPrivate }),
  /** @param {string} id */
  removeCalendarSource: (id) => request('DELETE', `/api/calendar/sources/${encodeURIComponent(id)}`),
  store: () => request('GET', '/api/store'),
  /** Apps on Flathub. @param {string} words @param {string} category @param {number} page */
  findApps: (words, category, page) => request('GET', `/api/store/find?${new URLSearchParams({ q: words, category, page: String(page) })}`),
  /** @param {string} id */
  findApp: (id) => request('GET', `/api/store/find/${encodeURIComponent(id)}`),
  remote: () => request('GET', '/api/remote'),
  /** @param {boolean} on @param {{ adminGrevId: string, adminPin: string | null }} approval */
  setRemote: (on, approval) => request('POST', '/api/remote', { on, ...approval }),
  /** @param {string} id @param {{ adminGrevId: string, adminPin: string | null }} approval */
  installApp: (id, approval) => request('POST', `/api/store/${encodeURIComponent(id)}/install`, approval),
  /** @param {string} id @param {{ adminGrevId: string, adminPin: string | null }} approval */
  removeApp: (id, approval) => request('POST', `/api/store/${encodeURIComponent(id)}/remove`, approval),
  /** @param {string} id @param {{ adminGrevId: string, adminPin: string | null }} approval */
  setDefaultBrowser: (id, approval) => request('POST', `/api/store/${encodeURIComponent(id)}/default-browser`, approval),
  /** Opens an app with one member's sign-ins (null: the family's shared ones). @param {string} id @param {string | null} memberId
   * @param {{ id: string, icon: string, name: string, active: boolean }[]} side the side bar, which the app has too
   * @param {string} [link] a page on the app's own site to open it at @param {boolean} [asked] asked for by name, not tapped */
  openApp: (id, memberId, side, link, asked = false) => request('POST', `/api/apps/${encodeURIComponent(id)}/open`, { memberId, side, link, asked }),
  /** @param {string} id */
  closeApp: (id) => request('POST', `/api/apps/${id}/close`, {}),
  /** @param {{ adminGrevId: string, adminPin: string | null }} approval */
  openTerminal: (approval) => request('POST', '/api/apps/terminal', approval),
  /** What apps show in their notifications. @param {{ icon: string, title: string, detail: string, when: string }[]} list */
  shareNotifications: (list) => request('PUT', '/api/apps/notifications', list),
  appSession: () => request('GET', '/api/apps/session'),
  /** @param {string} [location] */
  inventory: (location) => request('GET', location ? `/api/inventory?location=${encodeURIComponent(location)}` : '/api/inventory'),
  /** @param {object} body */
  addStock: (body) => request('POST', '/api/inventory', body),
  /** @param {string} id @param {object} body */
  saveStock: (id, body) => request('PUT', `/api/inventory/${encodeURIComponent(id)}`, body),
  /** @param {string} id */
  removeStock: (id) => request('DELETE', `/api/inventory/${encodeURIComponent(id)}`),
  /** @param {string} id @param {number} change @param {string} reason @param {string | null} memberId */
  adjustStock: (id, change, reason, memberId) => request('POST', `/api/inventory/${encodeURIComponent(id)}/adjust`, { change, reason, memberId }),
  /** On the shopping list before it runs out. @param {string} id @param {string | null} memberId */
  needStock: (id, memberId) => request('POST', `/api/inventory/${encodeURIComponent(id)}/need${memberId ? `?memberId=${encodeURIComponent(memberId)}` : ''}`),
  /** @param {string} [itemId] */
  stockHistory: (itemId) => request('GET', itemId ? `/api/inventory/history?itemId=${encodeURIComponent(itemId)}` : '/api/inventory/history'),
  ai: () => request('GET', '/api/ai'),
  /** @param {string} text */
  renameAiButton: (text) => request('PUT', '/api/ai/button', { text }),
  /** @param {string} address @param {string | null} key */
  findAi: (address, key) => request('POST', '/api/ai/find', { address, key }),
  /** @param {object} body */
  saveAi: (body) => request('PUT', '/api/ai', body),
  /** @param {{ adminGrevId: string, adminPin: string | null }} approval */
  removeAi: (approval) => request('POST', '/api/ai/remove', approval),
  /** @param {object} connection @param {string | null} key */
  testAi: (connection, key) => request('POST', '/api/ai/test', { connection, key }),
  /** @param {string} message @param {{ role: string, content: string }[]} history @param {string | null} memberId @returns {Promise<{ reply: string, source: string, changes: string[], show?: { screen: any, part: string, title: string } | null }>} */
  askAi: (message, history, memberId) => request('POST', '/api/ai/ask', { message, history, memberId }),
  /** Who's home, from the phones on the Wi-Fi. @returns {Promise<{ people: { grevId: string, mac: string | null, home: boolean, lastSeen: string | null }[], actions: { allOut: string | null, firstHome: string | null } }>} */
  presence: () => request('GET', '/api/presence'),
  /** Devices on the Wi-Fi, to pick someone's phone from. @param {boolean} [scan] look again first @returns {Promise<{ mac: string, ip: string, firstSeen: string, lastSeen: string, whose: string | null }[]>} */
  presenceDevices: (scan) => request('GET', `/api/presence/devices${scan ? '?scan=true' : ''}`),
  /** @param {string} grevId @param {string | null} mac */
  linkPhone: (grevId, mac) => request('PUT', '/api/presence/phone', { grevId, mac }),
  /** @param {{ allOut: string | null, firstHome: string | null }} actions */
  setPresenceActions: (actions) => request('PUT', '/api/presence/actions', actions),
  /** Leave-by alerts: whether they're on, and the drive to a place. @param {string} [to] @returns {Promise<{ on: boolean, home: boolean, time: { to: string, minutes: number, kilometres: number } | null }>} */
  travel: (to) => request('GET', to ? `/api/travel?to=${encodeURIComponent(to)}` : '/api/travel'),
  /** @param {boolean} on */
  setTravel: (on) => request('PUT', '/api/travel', { on }),
  /** Holiday mode on (away, from, to, note) or off. @param {{ away: boolean, from?: string, to?: string, note?: string }} body */
  setHoliday: (body) => request('PUT', '/api/holiday', body),
  /** @returns {Promise<{ id: string, name: string }[]>} */
  packingLists: () => request('POST', '/api/holiday/packing', {}),
  /** @param {{ on: boolean, time?: string, dim?: boolean, announce?: boolean }} body */
  setBedtime: (body) => request('PUT', '/api/bedtime', body),
  // ---- GrevDots ----
  dots: () => request('GET', '/api/dots'),
  /** @param {{ code: string, name: string, room: string, adminGrevId: string, adminPin: string | null }} body */
  pairDot: (body) => request('POST', '/api/dots/pair', body),
  /** @param {string} id @param {object} settings */
  saveDot: (id, settings) => request('PUT', `/api/dots/${encodeURIComponent(id)}`, settings),
  /** @param {string} id @param {{ adminGrevId: string, adminPin: string | null }} approval */
  removeDot: (id, approval) => request('POST', `/api/dots/${encodeURIComponent(id)}/remove`, approval),
  /** @param {string} id @param {'flash' | 'chime' | 'say'} kind @param {string} [text] */
  testDot: (id, kind, text) => request('POST', `/api/dots/${encodeURIComponent(id)}/test`, { kind, text: text || null }),
  /** What a Dot heard and why it answered, newest first. @param {string} id @returns {Promise<{ n: number, at: string, wake: string | null, score: number | null, heard: string, why: string, said: string | null, private: boolean }[]>} */
  dotHeard: (id) => request('GET', `/api/dots/heard?dot=${encodeURIComponent(id)}`),
  /** @param {string} id */
  clearDotHeard: (id) => request('POST', '/api/dots/heard/clear', { dot: id }),
  /** Says something on the Dots: all of them, or those chosen. @param {string} text @param {string[]} dots @returns {Promise<{ to: string[] }>} */
  announce: (text, dots) => request('POST', '/api/dots/announce', { text, dots }),
  /** How the Dots sound: GrevMind's voices, and which is in use. */
  dotSpeech: () => request('GET', '/api/dots/speech'),
  /** @param {'try' | 'use' | 'get'} what @param {string} id @param {string} [text] */
  dotSpeechDo: (what, id, text) => request('POST', `/api/dots/speech/${what}`, { id, text }),
  /** How many sentences each person has taught a Dot, by GrevID. */
  voices: () => request('GET', '/api/voices'),
  /** @param {string} dotId @param {string} grevId */
  learnVoice: (dotId, grevId) => request('POST', `/api/dots/${encodeURIComponent(dotId)}/learn-voice`, { grevId }),
  /** @param {string} grevId */
  forgetVoice: (grevId) => request('POST', '/api/voices/forget', { grevId }),
  // ---- household records (message board, countdowns, contacts, rewards, plants, parcels, bills, medicines) ----
  /** @param {string} kind */
  records: (kind) => request('GET', `/api/records/${kind}`, undefined, unlockHeader()),
  /** @param {string} kind @param {any} record */
  addRecord: (kind, record) => request('POST', `/api/records/${kind}`, record, unlockHeader()),
  /** @param {string} id @param {any} record */
  saveRecord: (id, record) => request('PUT', `/api/records/item/${id}`, record, unlockHeader()),
  /** @param {string} id */
  removeRecord: (id) => request('DELETE', `/api/records/item/${id}`, undefined, unlockHeader()),
  /** @param {string} id */
  completeRecord: (id) => request('POST', `/api/records/item/${id}/done`, {}, unlockHeader()),
  /** @param {{ adminGrevId: string, adminPin: string | null }} approval */
  unlockRecords: async (approval) => {
    const result = await request('POST', '/api/records/unlock', approval);
    unlock = { token: result.token, until: Date.now() + 9.5 * 60 * 1000 };
    return result;
  },
  lockRecords: async () => { const header = unlockHeader(); forgetUnlock(); if (header) await request('POST', '/api/records/lock', {}, header); },
  /** The week ahead in a few lines. @returns {Promise<{ from: string, to: string, items: any[], spoken: string }>} */
  weekSummary: () => request('GET', '/api/briefing/week'),
  /** @param {{ on: boolean, day: number, time: string, announce: boolean }} body */
  setWeekSummary: (body) => request('PUT', '/api/briefing/week', body),
  /** Today's doses of medicines with reminders: who for and when, never what. @returns {Promise<{ id: string, memberId: string | null, time: string, taken: boolean }[]>} */
  doses: () => request('GET', '/api/medicines/doses'),
  /** @param {string} id @param {string} time @param {boolean} taken */
  takeDose: (id, time, taken) => request('POST', `/api/medicines/${id}/taken`, { time, taken }),
  /** Newest first. @returns {Promise<{ id: string, at: string, bytes: number, byHand: boolean }[]>} */
  backups: () => request('GET', '/api/backups'),
  makeBackup: () => request('POST', '/api/backups'),
  /** The agent restarts with it in place. @param {string} id @param {{ adminGrevId: string, adminPin: string | null }} approval */
  restoreBackup: (id, approval) => request('POST', `/api/backups/${encodeURIComponent(id)}/restore`, approval),
  /** @param {number} [days] */
  comingUp: (days) => request('GET', `/api/coming-up?days=${days || 7}`, undefined, unlockHeader()),
  /** Rewards still to be given. */
  owedRewards: () => request('GET', '/api/rewards/owed'),
  /** @param {string} memberId @param {string} reward */
  gaveReward: (memberId, reward) => request('POST', '/api/rewards/given', { memberId, reward }),
  /** @param {string} memberId @param {string} reward @param {string | null} fromId */
  rewardFrom: (memberId, reward, fromId) => request('PUT', '/api/rewards/from', { memberId, reward, fromId }),
  /** @param {string} id @param {string} memberId @param {{ adminGrevId: string, adminPin: string | null }} approval */
  redeem: (id, memberId, approval) => request('POST', `/api/rewards/${id}/redeem`, { memberId, ...approval }),
  /** @param {string} id @param {{ adminGrevId: string, adminPin: string | null }} approval */
  undoRedeem: (id, approval) => request('POST', `/api/rewards/redemptions/${id}/undo`, approval),
  // ---- connections (ZimaOS) ----
  server: () => request('GET', '/api/server'),
  /** @param {{ url: string, username: string, password: string }} signIn @param {{ adminGrevId: string, adminPin: string | null }} approval */
  connectServer: (signIn, approval) => request('PUT', '/api/server', { ...signIn, ...approval }),
  /** @param {{ adminGrevId: string, adminPin: string | null }} approval */
  removeServer: (approval) => request('POST', '/api/server/remove', approval),
  // ---- smart home (Home Assistant) ----
  smartHome: () => request('GET', '/api/smarthome'),
  /** @param {{ url: string, token?: string, username?: string, password?: string }} change @param {{ adminGrevId: string, adminPin: string | null }} approval */
  saveSmartHome: (change, approval) => request('PUT', '/api/smarthome', { ...change, ...approval }),
  /** @param {{ adminGrevId: string, adminPin: string | null }} approval */
  removeSmartHome: (approval) => request('POST', '/api/smarthome/remove', approval),
  smartHomeDevices: () => request('GET', '/api/smarthome/devices'),
  /** @param {string[]} entityIds */
  smartHomeFavourites: (entityIds) => request('PUT', '/api/smarthome/favourites', { entityIds }),
  /** @param {string} entityId @param {string} action @param {number | null} value @param {{ adminGrevId: string, adminPin: string | null } | null} approval */
  smartHomeAction: (entityId, action, value, approval) => request('POST', `/api/smarthome/devices/${entityId}/action`, { action, value, ...(approval || {}) }),
  // ---- appearance and photos ----
  /** @param {import('./appearance.js').Appearance} appearance */
  saveAppearance: (appearance) => request('PUT', '/api/settings/appearance', appearance),
  /** Copies of the chosen photos and videos on this device. @returns {Promise<{ on: boolean, kept: number, of: number, bytes: number, full: boolean, doing: string | null }>} */
  keptPhotos: () => request('GET', '/api/photos/kept'),
  /** @param {boolean} on */
  keepPhotos: (on) => request('PUT', '/api/photos/kept', { on }),
  photoSettings: () => request('GET', '/api/photos/settings'),
  /** @param {string} url @param {string | null} key @param {string | null} album @param {{ adminGrevId: string, adminPin: string | null }} approval */
  savePhotos: (url, key, album, approval) => request('PUT', '/api/photos/settings', { url, key, album, ...approval }),
  /** @param {{ adminGrevId: string, adminPin: string | null }} approval */
  removePhotos: (approval) => request('POST', '/api/photos/remove', approval),
  /** @param {string} url @param {string | null} key */
  testPhotos: (url, key) => request('POST', '/api/photos/test', { url, key }),
  /** A photo from Immich, as an address an <img> can use. @param {string} id */
  immichImageSrc: (id) => `/api/photos/${encodeURIComponent(id)}?t=${token}`,
  /** A video from Immich, streamed through the agent. @param {string} id */
  immichVideoSrc: (id) => `/api/photos/${encodeURIComponent(id)}/video?t=${token}`,
  photoAlbums: () => request('GET', '/api/photos/albums'),
  /** @param {string | null} id null: a random selection */
  photoAlbum: (id) => request('GET', `/api/photos/album${id ? `?id=${encodeURIComponent(id)}` : ''}`),
  // ---- photos on the photo tile and the lock screen ----
  /** @param {string} id what was chosen, or 'all' */
  pictures: (id) => request('GET', `/api/media/pictures/${id}`),
  /** @param {{ from: 'local' | 'immich' | 'server', root: string | null, album: string | null, photo: string | null }} choice */
  choosePictures: (choice) => request('POST', '/api/media/pictures', choice, unlockHeader()),
  /** A chosen photo on the family's server. @param {string} id what was chosen, and its path */
  serverMediaSrc: (id) => `/api/media/pictures/${id.slice(0, id.indexOf('/'))}/file?path=${encodeURIComponent(id.slice(id.indexOf('/') + 1))}&t=${token}`,
  /** How the lock screen looks. */
  lockScreen: () => request('GET', '/api/lock-screen'),
  /** @param {Record<string, string>} look */
  saveLockScreen: (look) => request('PUT', '/api/lock-screen', look),
  nextBins: () => request('GET', '/api/bins/next'),
  polls: () => request('GET', '/api/polls'),
  /** @param {{ question: string, emoji: string, options: string[], memberId: string | null }} poll */
  addPoll: (poll) => request('POST', '/api/polls', poll),
  /** @param {string} id @param {string} memberId @param {number} option */
  vote: (id, memberId, option) => request('POST', `/api/polls/${encodeURIComponent(id)}/vote`, { memberId, option }),
  /** @param {string} id */
  closePoll: (id) => request('POST', `/api/polls/${encodeURIComponent(id)}/close`),
  /** @param {string} id */
  removePoll: (id) => request('DELETE', `/api/polls/${encodeURIComponent(id)}`),
  money: () => request('GET', '/api/money'),
  /** @param {string} memberId */
  moneyHistory: (memberId) => request('GET', `/api/money/${encodeURIComponent(memberId)}/history`),
  /** @param {string} memberId @param {any} body amount in pence, kind, note and an admin's approval */
  moneyChange: (memberId, body) => request('POST', `/api/money/${encodeURIComponent(memberId)}/change`, body),
  /** @param {string} memberId @param {any} body weekly (pence), payDay (0 Sunday) and an admin's approval */
  setPocketMoney: (memberId, body) => request('PUT', `/api/money/${encodeURIComponent(memberId)}/pocket-money`, body),
  /** @param {{ memberId: string, title: string, emoji: string, target: number }} goal */
  addGoal: (goal) => request('POST', '/api/money/goals', goal),
  /** @param {string} id @param {number} amount pence; negative takes money out */
  moveToGoal: (id, amount) => request('POST', `/api/money/goals/${encodeURIComponent(id)}/move`, { amount }),
  /** @param {string} id @param {any} approval */
  goalReached: (id, approval) => request('POST', `/api/money/goals/${encodeURIComponent(id)}/reached`, approval),
  /** @param {string} id */
  removeGoal: (id) => request('DELETE', `/api/money/goals/${encodeURIComponent(id)}`),
  /** @param {string} grevId @param {string | null} birthday */
  setBirthday: (grevId, birthday) => request('PUT', `/api/members/${encodeURIComponent(grevId)}/birthday`, { birthday }),
  onThisDay: () => request('GET', '/api/photos/on-this-day'),
  school: () => request('GET', '/api/school'),
  /** @param {any} homework */
  addHomework: (homework) => request('POST', '/api/school/homework', homework),
  /** @param {string} id @param {boolean} done */
  homeworkDone: (id, done) => request('POST', `/api/school/homework/${encodeURIComponent(id)}/done`, { done }),
  /** @param {string} id */
  removeHomework: (id) => request('DELETE', `/api/school/homework/${encodeURIComponent(id)}`),
  /** @param {string} memberId @param {number} day @param {string | null} lunch */
  setLunch: (memberId, day, lunch) => request('PUT', `/api/school/lunches/${encodeURIComponent(memberId)}/${day}`, { lunch }),
  /** @param {any} b */
  addBreak: (b) => request('POST', '/api/school/breaks', b),
  /** @param {string} id */
  removeBreak: (id) => request('DELETE', `/api/school/breaks/${encodeURIComponent(id)}`),
  guest: () => request('GET', '/api/guest'),
  /** @param {any} guest */
  setGuest: (guest) => request('PUT', '/api/guest', guest),
  /** @param {string} query */
  briefing: (query) => request('GET', `/api/briefing${query ? `?${query}` : ''}`),
  /** Your own news: the latest day's, week's or month's, or an earlier one. @param {string} [id] @param {string} [kind] */
  news: (id, kind = 'day') => request('GET', `/api/news?${id ? `id=${encodeURIComponent(id)}` : `kind=${kind}`}`),
  /** @param {any} settings */
  saveNews: (settings) => request('PUT', '/api/news/settings', settings),
  /** @param {string} [kind] day, week or month */
  runNews: (kind = 'day') => request('POST', '/api/news/run', { kind }),
  /** A story's picture. @param {string} id */
  newsPictureSrc: (id) => `/api/news/picture/${encodeURIComponent(id)}?t=${token}`,
  /** @param {{ edition: string, page: number, story: number | null, part: number, full?: boolean }} what */
  speakNews: (what) => request('POST', '/api/news/speak', what),
  /** The article or video behind a story in your own news. @param {{ edition: string, page: number, story: number, source: number, side: any[] }} what @returns {Promise<{ request: string }>} */
  openNews: (what) => request('POST', '/api/news/open', what),
  mediaLibrary: () => request('GET', '/api/media/library'),
  /** A photo or video in the family's Photos or Videos folder. @param {string} path */
  localMediaSrc: (path) => `/api/media/local?path=${encodeURIComponent(path)}&t=${token}`,
  // ---- family files (admins: unlocked with unlockRecords) ----
  fileRoots: () => request('GET', '/api/files/roots', undefined, unlockHeader()),
  /** @param {string} root @param {string} path */
  listFiles: (root, path) => request('GET', `/api/files/list?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}`, undefined, unlockHeader()),
  /** @param {string} root @param {string} path */
  fileSrc: (root, path, small = false) => `/api/files/raw?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}${small ? '&small=true' : ''}&t=${token}&u=${unlocked() ? unlock.token : ''}`,
  /** @param {'folder' | 'rename' | 'delete' | 'move' | 'copy'} action @param {{ root?: string, path: string, name?: string, to?: string }} body */
  fileAction: (action, body) => request('POST', `/api/files/${action}`, body, unlockHeader()),
  /** @param {string[]} ids @param {string} to */
  saveFromImmich: (ids, to) => request('POST', '/api/files/from-immich', { ids, to }, unlockHeader()),
  // ---- what's on a page ('home', 'side' for the side bar, or a category), for 'family' or a member's GrevID ----
  /** @param {string} page @param {string} owner */
  layout: (page, owner) => request('GET', `/api/${page}/layout/${encodeURIComponent(owner)}`),
  /** @param {string} page @param {string} owner @param {string[]} shown ids, in order @param {string[]} hidden the ones taken off
   * @param {Record<string, string>} [sizes] columns and rows, such as "4x2"
   * @param {Record<string, Record<string, string>>} [looks] each restyled tile's look */
  saveLayout: (page, owner, shown, hidden, sizes, looks) => request('PUT', `/api/${page}/layout/${encodeURIComponent(owner)}`, { shown, hidden, sizes, looks }),
  /** @param {string} page @param {string} owner */
  resetLayout: (page, owner) => request('DELETE', `/api/${page}/layout/${encodeURIComponent(owner)}`),
  // ---- radio ----
  /** @param {Record<string, string | number>} search */
  radioSearch: (search) => request('GET', `/api/radio/search?${new URLSearchParams(Object.entries(search).filter(([, v]) => v).map(([k, v]) => [k, String(v)]))}`),
  /** The countries and languages with stations. */
  radioPlaces: () => request('GET', '/api/radio/places'),
  radioFavourites: () => request('GET', '/api/radio/favourites'),
  /** @param {any[]} stations */
  saveRadioFavourites: (stations) => request('PUT', '/api/radio/favourites', stations),
  tv: () => request('GET', '/api/tv'),
  /** @param {string[]} ids */
  saveTvFavourites: (ids) => request('PUT', '/api/tv/favourites', ids),
  /** A live stream, through the agent. @param {string} url */
  streamSrc: (url) => `/api/stream?t=${token}&u=${encodeURIComponent(url)}`,
};
