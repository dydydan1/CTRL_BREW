const BASE = '/api/v1';
const REFRESH_KEY = 'cb.refresh';

export class ApiError extends Error {
  constructor(status, body) {
    const e = body?.error ?? {};
    super(e.message ?? 'Something went wrong. Please try again.');
    this.status = status;
    this.code = e.code ?? 'UNKNOWN';
    this.details = e.details ?? [];
  }
}

let accessToken = null;
let refreshing = null;
const listeners = new Set();
export const onSessionChange = (fn) => listeners.add(fn);
const emit = (user) => listeners.forEach((fn) => fn(user));

// shortcut: the refresh token lives in localStorage, so a script injected into the page could read it; the strict
// CSP (no inline scripts) is the defence. Move to an HttpOnly cookie if the app ever loads third-party scripts.
function store(session) {
  accessToken = session.accessToken;
  localStorage.setItem(REFRESH_KEY, session.refreshToken);
  emit(session.user);
}
function drop() {
  accessToken = null;
  localStorage.removeItem(REFRESH_KEY);
  emit(null);
}

async function send(method, path, { body, auth, query, raw } = {}) {
  const url = new URL(BASE + path, location.origin);
  for (const [k, v] of Object.entries(query ?? {})) if (v != null) url.searchParams.set(k, v);
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (raw) headers['Content-Type'] = raw.type;
  if (auth && accessToken) headers.Authorization = `Bearer ${accessToken}`;
  let res;
  try {
    res = await fetch(url, { method, headers, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  } catch {
    throw new ApiError(0, { error: { code: 'NETWORK', message: 'Cannot reach the server. Check your connection and try again.' } });
  }
  const json = res.status === 204 ? null : await res.json().catch(() => null);
  return { res, json };
}

async function refresh() {
  const token = localStorage.getItem(REFRESH_KEY);
  if (!token) throw new ApiError(401, { error: { code: 'NO_SESSION', message: 'Please sign in.' } });
  // One refresh at a time: the refresh token is single-use.
  refreshing ??= send('POST', '/auth/refresh', { body: { refreshToken: token } }).then(({ res, json }) => {
    if (!res.ok) { drop(); throw new ApiError(res.status, json); }
    store(json.data);
  }).finally(() => { refreshing = null; });
  return refreshing;
}

export async function api(method, path, options = {}) {
  const auth = options.auth ?? true;
  let { res, json } = await send(method, path, { ...options, auth });
  if (res.status === 401 && auth && localStorage.getItem(REFRESH_KEY) && json?.error?.code !== 'INVALID_CREDENTIALS') {
    await refresh();
    ({ res, json } = await send(method, path, { ...options, auth }));
  }
  if (!res.ok) throw new ApiError(res.status, json);
  return json?.data ?? null;
}

export const get = (path, options) => api('GET', path, options);
export const post = (path, body, options) => api('POST', path, { ...options, body });
// Saves a photo (File) on the server and returns its /uploads/... path.
export const uploadPhoto = (file) => api('POST', '/owner/uploads', { raw: file }).then((d) => d.url);
export const put = (path, body, options) => api('PUT', path, { ...options, body });

export async function login(email, password) {
  const session = await post('/auth/login', { email, password }, { auth: false });
  store(session);
  return session.user;
}

export async function logout() {
  const token = localStorage.getItem(REFRESH_KEY);
  if (token) await post('/auth/logout', { refreshToken: token }, { auth: false }).catch(() => {});
  drop();
}

// Called once at start: turns a saved refresh token back into a signed-in user.
export async function restoreSession() {
  if (!localStorage.getItem(REFRESH_KEY)) return null;
  try { await refresh(); } catch { return null; }
  return currentUser;
}
let currentUser = null;
onSessionChange((user) => { currentUser = user; });
export const getUser = () => currentUser;
