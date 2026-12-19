import { h, fill } from '../dom.js';
import { get, logout } from '../api.js';
import { go } from '../router.js';
import { empty } from '../ui.js';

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
    h('button', { class: 'btn btn-light btn-block', type: 'button', async onclick() { await logout(); go('#/menu'); } }, 'Sign out')));
  get('/users/me').then(({ user: me }) => {
    fill(details, h('dl', { class: 'kv' },
      h('dt', null, 'Name'), h('dd', null, me.fullName),
      h('dt', null, 'Email'), h('dd', null, me.email),
      h('dt', null, 'Mobile'), h('dd', null, me.mobileNumber ?? '—'),
      h('dt', null, 'Language'), h('dd', null, me.preferredLanguage === 'fil' ? 'Filipino' : 'English'),
      me.customer && [h('dt', null, 'Points'), h('dd', { class: 'money' }, me.customer.pointsBalance)]));
  }).catch((error) => fill(details, h('p', { class: 'alert alert-error', role: 'alert' }, error.message)));
  return root;
}

export function staffHomeView({ user }) {
  return h('div', null,
    h('div', { class: 'page-head' }, h('p', { class: 'eyebrow' }, user.role === 'owner' ? 'Owner' : 'Staff'), h('h1', null, `Hello, ${user.fullName.split(' ')[0]}`)),
    empty('The dashboard is on the way', 'Menu, hours, staff, promotions and sales screens come next. Orders are in the Queue now.', h('a', { class: 'btn btn-primary', href: '#/staff' }, 'Open the queue')));
}
