import { h, icon, clear } from './dom.js';
import { getUser, get, logout } from './api.js';
import { go } from './router.js';
import { openSheet } from './ui.js';
import { cartCount, onCartChange } from './cart.js';
import { roleHome } from './format.js';

let current = null; // { name, root, main, ... }
let activeNav = null;
let shop = null;
let unread = 0;

function navItems(user) {
  const shop = [
    { key: 'queue', label: 'Queue', href: '#/staff', icon: 'queue' },
    { key: 'availability', label: 'Sold out', href: '#/staff/availability', icon: 'toggle' },
    { key: 'scan', label: 'Rewards', href: '#/staff/scan', icon: 'scan' },
    { key: 'account', label: 'Account', href: '#/account', icon: 'user' },
  ];
  if (user?.role === 'owner') return [{ key: 'home', label: 'Home', href: '#/owner', icon: 'home' }, { key: 'menu', label: 'Menu', href: '#/owner/menu', icon: 'menu' }, { key: 'business', label: 'Business', href: '#/owner/business', icon: 'store' }, shop[0], shop[3]];
  if (user?.role === 'staff') return shop;
  return [
    { key: 'menu', label: 'Menu', href: '#/menu', icon: 'menu' },
    { key: 'cart', label: 'Cart', href: '#/cart', icon: 'cart', badge: cartCount() },
    ...(user ? [{ key: 'orders', label: 'Orders', href: '#/orders', icon: 'receipt' }, { key: 'rewards', label: 'Rewards', href: '#/rewards', icon: 'gift' }] : []),
    { key: 'account', label: user ? 'Account' : 'Sign in', href: '#/account', icon: 'user' },
  ];
}

const link = (item) => h('a', { class: 'nav-link', href: item.href, 'aria-current': item.key === activeNav ? 'page' : null },
  icon(item.icon), item.label, item.badge ? h('span', { class: 'badge-count', 'aria-label': `${item.badge} items` }, item.badge) : null);

const pill = () => shop == null ? null
  : h('span', { class: 'open-pill', 'data-open': String(shop.isOpenNow) }, shop.isOpenNow ? 'Open now' : 'Closed now');

// Asks first, then uses the normal logout and returns to the menu.
function confirmSignOut() {
  const yes = h('button', { class: 'btn btn-primary', type: 'button' }, 'Sign out');
  const no = h('button', { class: 'btn btn-light', type: 'button' }, 'Stay signed in');
  const sheet = openSheet({ title: 'Sign out?', body: h('p', { class: 'muted' }, 'You will need to sign in again to order or manage the shop.'), footer: [no, yes] });
  no.addEventListener('click', sheet.close);
  yes.addEventListener('click', async () => { yes.disabled = true; sheet.close(); await logout(); go('#/menu'); });
}
const signOutButton = () => getUser()
  ? h('button', { class: 'signout', type: 'button', 'aria-label': 'Sign out', onclick: confirmSignOut }, icon('logout'), h('span', null, 'Sign out'))
  : null;

const bell = () => getUser()?.role === 'customer'
  ? h('a', { class: 'bell', href: '#/notifications', 'aria-label': unread ? `Notifications, ${unread} new` : 'Notifications', 'aria-current': activeNav === 'notifications' ? 'page' : null },
    icon('bell'), unread ? h('span', { class: 'badge-count' }, unread) : null)
  : null;

export function refreshNav() {
  if (current?.name !== 'shell') return;
  const items = navItems(getUser());
  clear(current.tabs).append(...items.map(link));
  clear(current.side).append(...items.map(link), ...(getUser()?.role === 'customer' ? [link({ key: 'notifications', label: 'Notifications', href: '#/notifications', icon: 'bell', badge: unread })] : []));
  clear(current.bell).append(bell() ?? '');
  clear(current.pillTop).append(pill() ?? '');
  clear(current.pillSide).append(pill() ?? '', signOutButton() ?? '');
  clear(current.outTop).append(signOutButton() ?? '');
}

export const getShop = () => shop;

// The unread count behind the bell. Only customers have notifications.
export async function loadUnread() {
  if (getUser()?.role !== 'customer') { unread = 0; return refreshNav(); }
  try { unread = (await get('/notifications', { query: { limit: 1, unreadOnly: 'true' } })).unreadCount; } catch { /* keep the last count */ }
  refreshNav();
}
export async function loadShop() {
  try { shop = await get('/business', { auth: false }); } catch { /* the pill just stays hidden */ }
  refreshNav();
  return shop;
}

function buildShell() {
  const user = getUser();
  const home = roleHome(user?.role);
  const brand = () => h('a', { class: 'wordmark', href: home, 'aria-label': 'CTRL BREW, Top G Fog and Brew' }, h('span', { class: 'wm-main' }, 'CTRL ', h('em', null, 'BREW')), h('small', null, 'Top G Fog and Brew'));
  const tabs = h('nav', { class: 'tabbar', 'aria-label': 'Main' });
  const side = h('nav', { 'aria-label': 'Main' });
  const pillTop = h('div');
  const bellHost = h('div', { class: 'appbar-end' });
  const outTop = h('div');
  const pillSide = h('div', { class: 'side-foot' });
  const main = h('main', { class: 'main', id: 'main', tabindex: '-1' });
  const root = h('div', { class: 'shell' },
    h('a', { class: 'sr-only', href: '#main' }, 'Skip to content'),
    h('header', { class: 'appbar' }, brand(), h('div', { class: 'appbar-right' }, pillTop, bellHost, outTop)),
    h('aside', { class: 'sidebar' }, brand(), side, pillSide),
    main, tabs);
  return { name: 'shell', root, main, tabs, side, pillTop, pillSide, outTop, bell: bellHost };
}

function buildAuth() {
  const main = h('main', { class: 'auth', id: 'main', tabindex: '-1' });
  return { name: 'auth', root: main, main };
}

// Called by the router before each page; keeps the shell in place between pages so the nav does not flicker.
export function mount(name, route) {
  const same = current?.name === name && (name === 'auth' || current.homeFor === getUser()?.role);
  if (!same) {
    current = name === 'shell' ? buildShell() : buildAuth();
    current.homeFor = getUser()?.role;
    document.getElementById('app').replaceChildren(current.root);
  }
  activeNav = route.nav ?? null;
  refreshNav();
  return current.main;
}

onCartChange(refreshNav);
setInterval(() => { loadShop(); loadUnread(); }, 60_000);
