import { h, clear } from './dom.js';
import { getUser } from './api.js';
import { roleHome } from './format.js';

const routes = [];
// Each route: { path: '/menu', view, layout: 'shell' | 'auth', access: 'any' | 'guest' | 'login' | role[] }.
export const defineRoutes = (list) => routes.push(...list);

function match(path) {
  for (const route of routes) {
    const names = [];
    const pattern = new RegExp(`^${route.path.replace(/:(\w+)/g, (_, n) => { names.push(n); return '([^/]+)'; })}$`);
    const m = pattern.exec(path);
    if (m) return { route, params: Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(m[i + 1])])) };
  }
  return null;
}

export const go = (hash) => { location.hash = hash; };

let hooks = { mount: () => {}, layoutChanged: () => {} };
export const configureRouter = (h2) => { hooks = h2; };

let token = 0;
export async function render() {
  const raw = location.hash.slice(1) || '/menu';
  const [path, qs = ''] = raw.split('?');
  const found = match(path) ?? match('/menu');
  const user = getUser();
  const { route, params } = found;

  if (route.access === 'guest' && user) return go(roleHome(user.role));
  if (route.access === 'login' && !user) return go(`#/login?next=${encodeURIComponent(`#${raw}`)}`);
  if (Array.isArray(route.access) && !(user && route.access.includes(user.role))) return go(user ? roleHome(user.role) : '#/login');

  const mine = ++token;
  const main = hooks.mount(route.layout ?? 'shell', route);
  clear(main);
  const query = Object.fromEntries(new URLSearchParams(qs));
  try {
    const node = await route.view({ params, query, user });
    if (mine === token) { clear(main); main.append(node); window.scrollTo(0, 0); if (document.activeElement?.id !== 'menu-search') main.focus({ preventScroll: true }); }
  } catch (error) {
    if (mine === token) main.append(h('div', { class: 'alert alert-error', role: 'alert' }, error.message || 'Something went wrong.'));
  }
}

export function start() {
  window.addEventListener('hashchange', render);
  return render();
}
