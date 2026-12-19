import { h, fill } from '../dom.js';
import { get, post, api, logout } from '../api.js';
import { go } from '../router.js';
import { empty, field, submitWith, alertBox, openSheet, toggleRow, toast } from '../ui.js';

export function accountView({ user }) {
  if (!user) {
    return h('div', null,
      h('div', { class: 'page-head' }, h('p', { class: 'eyebrow' }, 'Account'), h('h1', null, 'Sign in')),
      empty('Sign in to order', 'Save your orders and collect loyalty points.', h('div', { class: 'stack' },
        h('a', { class: 'btn btn-primary', href: '#/login?next=%23%2Fmenu' }, 'Sign in'),
        h('a', { class: 'btn btn-light', href: '#/register' }, 'Create an account'))));
  }
  const root = h('div', null, h('div', { class: 'page-head' }, h('p', { class: 'eyebrow' }, 'Account'), h('h1', null, user.fullName ?? 'Account')));
  const details = h('div', { class: 'card' });
  root.append(details, h('div', { class: 'section' },
    h('div', { class: 'stack' },
      h('button', { class: 'btn btn-light btn-block', type: 'button', onclick: () => editProfile(details, load) }, 'Edit name and language'),
      h('button', { class: 'btn btn-light btn-block', type: 'button', onclick: changePassword }, 'Change password'),
      h('button', { class: 'btn btn-ghost btn-block', type: 'button', async onclick() { await logout(); go('#/menu'); } }, 'Sign out'))));
  if (user.role === 'customer') {
    const prefs = h('div', { class: 'card switch-list' });
    root.append(h('div', { class: 'section' }, h('h2', null, 'Notifications'), prefs, h('a', { class: 'btn btn-light btn-block', href: '#/notifications' }, 'See my notifications')));
    loadPrefs(prefs);
  }
  const load = () => get('/users/me').then(({ user: me }) => {
    fill(details, h('dl', { class: 'kv' },
      h('dt', null, 'Name'), h('dd', null, me.fullName),
      h('dt', null, 'Email'), h('dd', null, me.email),
      h('dt', null, 'Mobile'), h('dd', null, me.mobileNumber ?? '—'),
      h('dt', null, 'Language'), h('dd', null, me.preferredLanguage === 'fil' ? 'Filipino' : 'English'),
      me.customer && [h('dt', null, 'Points'), h('dd', { class: 'money' }, me.customer.pointsBalance)]));
  }).catch((error) => fill(details, h('p', { class: 'alert alert-error', role: 'alert' }, error.message)));
  load();
  return root;
}

const PREF_NAMES = { orders: 'Order updates', payments: 'Payments', loyalty: 'Points earned', rewards: 'Rewards', promotions: 'Promotions', geofence: 'Nearby shop alerts' };

async function loadPrefs(host) {
  try {
    const res = await get('/notifications/preferences');
    const prefs = res.preferences ?? res;
    const keys = Object.keys(prefs).filter((k) => typeof prefs[k] === 'boolean');
    fill(host, keys.map((k) => toggleRow(PREF_NAMES[k] ?? k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()), null, prefs[k],
      (on) => api('PATCH', '/notifications/preferences', { body: { [k]: on } }), { on: 'On', off: 'Off', aria: PREF_NAMES[k] ?? k })));
  } catch (error) { fill(host, h('p', { class: 'alert alert-error', role: 'alert' }, error.message)); }
}

function editProfile(details, reload) {
  const alert = alertBox();
  const name = field({ id: 'p-name', label: 'Full name', autocomplete: 'name' });
  const lang = h('select', { id: 'p-lang' }, h('option', { value: 'en' }, 'English'), h('option', { value: 'fil' }, 'Filipino'));
  const save = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Save');
  const form = h('form', { class: 'stack', novalidate: true }, alert, name.el, h('label', { for: 'p-lang' }, 'Language'), lang, save);
  const sheet = openSheet({ title: 'Edit profile', body: form });
  get('/users/me').then(({ user: me }) => { name.input.value = me.fullName; lang.value = me.preferredLanguage ?? 'en'; });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    submitWith({ button: save, alertBox: alert, fields: { fullName: name } }, async () => {
      await api('PATCH', '/users/me', { body: { fullName: name.input.value.trim(), preferredLanguage: lang.value } });
      sheet.close(); toast('Saved'); await reload();
    });
  });
}

function changePassword() {
  const alert = alertBox();
  const cur = field({ id: 'pw-cur', label: 'Current password', type: 'password', autocomplete: 'current-password' });
  const next = field({ id: 'pw-new', label: 'New password', type: 'password', autocomplete: 'new-password', hint: 'At least 12 characters.' });
  const conf = field({ id: 'pw-conf', label: 'Repeat new password', type: 'password', autocomplete: 'new-password' });
  const save = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Change password');
  const form = h('form', { class: 'stack', novalidate: true }, alert, cur.el, next.el, conf.el, save);
  const sheet = openSheet({ title: 'Change password', subtitle: 'You will be signed out everywhere and sign in again.', body: form });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    submitWith({ button: save, alertBox: alert, fields: { currentPassword: cur, newPassword: next, confirmPassword: conf } }, async () => {
      await post('/users/me/change-password', { currentPassword: cur.input.value, newPassword: next.input.value, confirmPassword: conf.input.value });
      sheet.close(); await logout(); toast('Password changed. Sign in again.'); go('#/login');
    });
  });
}

export function staffHomeView({ user }) {
  return h('div', null,
    h('div', { class: 'page-head' }, h('p', { class: 'eyebrow' }, user.role === 'owner' ? 'Owner' : 'Staff'), h('h1', null, `Hello, ${user.fullName.split(' ')[0]}`)),
    empty('The dashboard is on the way', 'Menu, hours, staff, promotions and sales screens come next. Orders are in the Queue now.', h('a', { class: 'btn btn-primary', href: '#/staff' }, 'Open the queue')));
}
