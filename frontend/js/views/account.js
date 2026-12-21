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
        h('a', { class: 'btn btn-light', href: '#/register' }, 'Create an account'),
        h('a', { class: 'btn btn-ghost', href: '#/help' }, 'News and help'))));
  }
  const root = h('div', null, h('div', { class: 'page-head' }, h('p', { class: 'eyebrow' }, 'Account'), h('h1', null, user.fullName ?? 'Account')));
  const details = h('div', { class: 'card' });
  const grid = h('div', { class: 'account-grid' },
    h('div', { class: 'stack-lg' },
      h('section', { class: 'stack' }, h('h2', null, 'Your details'), details),
      h('div', { class: 'actions-grid' },
        h('button', { class: 'btn btn-light', type: 'button', onclick: () => editProfile(details, load) }, 'Edit profile'),
        h('button', { class: 'btn btn-light', type: 'button', onclick: changePassword }, 'Change password'),
        h('a', { class: 'btn btn-light', href: '#/help' }, 'News and help'))));
  root.append(grid);
  if (user.role === 'customer') {
    const prefs = h('div', { class: 'card switch-list' });
    grid.append(h('section', { class: 'stack' }, h('h2', null, 'Notifications'), prefs, h('a', { class: 'btn btn-light', href: '#/notifications' }, 'See my notifications'), nearbyCard()));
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

const NEARBY_REASON = {
  OUTSIDE_GEOFENCE: 'You are not close enough to the shop yet.', SHOP_LOCATION_NOT_SET: 'The shop has not set its location yet.',
  SHOP_CLOSED: 'The shop is closed right now.', NO_PROMOTION: 'There is no nearby offer running right now.',
  ALREADY_NOTIFIED_TODAY: 'You already got a nearby offer today.',
};

// Lets a customer try the nearby offer from the browser. Tapping it is the consent to share the location once; the position is not saved.
function nearbyCard() {
  const button = h('button', { class: 'btn btn-light', type: 'button' }, 'Check nearby offers');
  button.addEventListener('click', () => {
    if (!navigator.geolocation) return toast('This browser cannot share its location.');
    button.disabled = true;
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      try {
        await api('PATCH', '/users/me/privacy', { body: { nearbyPromotionsOptIn: true, locationPermissionState: 'foreground' } });
        const result = await post('/geofence/events', { event: 'enter', latitude: coords.latitude, longitude: coords.longitude });
        toast(result.eligible ? `Offer sent: ${result.promotion.title}. Check your notifications.` : NEARBY_REASON[result.reason] ?? 'No offer right now.');
      } catch (error) { toast(error.message); } finally { button.disabled = false; }
    }, () => { toast('Could not get the location. Allow it in the browser and try again.'); button.disabled = false; }, { enableHighAccuracy: true, timeout: 10_000 });
  });
  return h('section', { class: 'card stack' }, h('h3', null, 'Nearby offers'),
    h('p', { class: 'muted small' }, 'Standing near the shop? Share your location once to get today’s nearby offer. It is not saved.'), button);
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
