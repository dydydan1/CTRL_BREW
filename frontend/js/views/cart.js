import { h, fill } from '../dom.js';
import { peso } from '../format.js';
import { empty } from '../ui.js';
import { getUser } from '../api.js';
import { cartItems, cartSubtotal, lineTotal, setQuantity, clearCart, onCartChange, getTable } from '../cart.js';
import { tableBanner } from './guest.js';

let stop = null; // only the cart page on screen listens

export function cartView() {
  const root = h('div', null);
  const draw = () => {
    const items = cartItems();
    const head = h('div', { class: 'page-head' }, h('p', { class: 'eyebrow' }, 'Your order'), h('h1', null, 'Cart'));
    if (!items.length) {
      fill(root, head, empty('Your cart is empty', 'Pick something from the menu to get started.', h('a', { class: 'btn btn-primary', href: '#/menu' }, 'Browse the menu')));
      return;
    }
    const lines = items.map((item) => h('div', { class: 'card line' },
      h('div', { class: 'stack' },
        h('h3', null, item.name),
        item.selections.length > 0 && h('p', { class: 'opts' }, item.selections.map((g) => `${g.groupName}: ${g.choices.map((c) => c.name).join(', ')}`).join(' · ')),
        item.note && h('p', { class: 'note' }, `“${item.note}”`)),
      h('strong', { class: 'money' }, peso(lineTotal(item))),
      h('div', { class: 'line-actions' },
        h('div', { class: 'stepper', role: 'group', 'aria-label': `Quantity of ${item.name}` },
          h('button', { type: 'button', 'aria-label': 'One less', onclick: () => setQuantity(item.key, item.quantity - 1) }, '−'),
          h('output', null, item.quantity),
          h('button', { type: 'button', 'aria-label': 'One more', onclick: () => setQuantity(item.key, item.quantity + 1) }, '+')),
        h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => setQuantity(item.key, 0) }, 'Remove'))));
    fill(root, head, tableBanner(),
      h('div', { class: 'cart-layout' }, h('div', { class: 'list' }, lines),
      h('div', { class: 'card totals' },
        h('h2', null, 'Order summary'),
        h('div', { class: 'row' }, h('span', null, `Subtotal (${items.reduce((n, i) => n + i.quantity, 0)} ${items.reduce((n, i) => n + i.quantity, 0) === 1 ? 'item' : 'items'})`), h('strong', { class: 'money grand' }, peso(cartSubtotal()))),
        h('p', { class: 'muted' }, 'Discounts and the final price are confirmed at checkout.'),
        getUser() || getTable()
          ? h('a', { class: 'btn btn-primary btn-block', href: '#/checkout' }, 'Checkout')
          : h('a', { class: 'btn btn-primary btn-block', href: '#/login?next=%23%2Fcheckout' }, 'Sign in to checkout'),
        !getUser() && getTable() && h('a', { class: 'btn btn-light btn-block', href: '#/login?next=%23%2Fcheckout' }, 'Sign in to earn points'),
        h('button', { class: 'btn btn-ghost btn-block', type: 'button', onclick: clearCart }, 'Clear cart'))));
  };
  draw();
  stop?.();
  stop = onCartChange(draw);
  return root;
}
