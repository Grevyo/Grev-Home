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
 * @returns {Promise<any>}
 */
async function request(method, path, body) {
  /** @type {Record<string, string>} */
  const headers = { 'X-GrevOS-Token': token };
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

export const api = {
  status: () => request('GET', '/api/status'),
  system: () => request('GET', '/api/system'),
  /** @param {object} body */
  setup: (body) => request('POST', '/api/setup', body),
  /** @param {object} body */
  addMember: (body) => request('POST', '/api/members', body),
  /** @param {string} id @param {object} body */
  removeMember: (id, body) => request('POST', `/api/members/${encodeURIComponent(id)}/remove`, body),
  /** @param {string} id @param {string | null} pin */
  unlock: (id, pin) => request('POST', `/api/members/${encodeURIComponent(id)}/unlock`, { pin }),
  brightness: () => request('GET', '/api/display/brightness'),
  /** @param {number} percent */
  setBrightness: (percent) => request('PUT', '/api/display/brightness', { percent }),
  wifiStatus: () => request('GET', '/api/wifi/status'),
  wifiNetworks: () => request('GET', '/api/wifi/networks'),
  /** @param {string} ssid @param {string | null} password */
  wifiConnect: (ssid, password) => request('POST', '/api/wifi/connect', { ssid, password }),
  weather: () => request('GET', '/api/weather'),
  /** @param {string} q */
  places: (q) => request('GET', `/api/places?q=${encodeURIComponent(q)}`),
  /** @param {object} place */
  setLocation: (place) => request('PUT', '/api/settings/location', place),
  /** @param {'12h' | '24h'} format */
  setTimeFormat: (format) => request('PUT', '/api/settings/time-format', { format }),
  /** @param {string} from @param {string} to */
  calendarEvents: (from, to) => request('GET', `/api/calendar/events?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
  /** @param {string} id */
  calendarEvent: (id) => request('GET', `/api/calendar/events/${encodeURIComponent(id)}`),
  /** @param {object} body */
  addCalendarEvent: (body) => request('POST', '/api/calendar/events', body),
  /** @param {string} id @param {object} body */
  updateCalendarEvent: (id, body) => request('PUT', `/api/calendar/events/${encodeURIComponent(id)}`, body),
  /** @param {string} id */
  deleteCalendarEvent: (id) => request('DELETE', `/api/calendar/events/${encodeURIComponent(id)}`),
  calendarSources: () => request('GET', '/api/calendar/sources'),
  /** @param {{ name: string, url: string, memberId: string | null }} body */
  addCalendarSource: (body) => request('POST', '/api/calendar/sources', body),
  /** @param {string} id */
  syncCalendarSource: (id) => request('POST', `/api/calendar/sources/${encodeURIComponent(id)}/sync`),
  /** @param {string} id */
  removeCalendarSource: (id) => request('DELETE', `/api/calendar/sources/${encodeURIComponent(id)}`),
};
