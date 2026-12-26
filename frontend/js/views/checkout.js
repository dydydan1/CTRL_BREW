import { h, fill } from '../dom.js';
import { get, post, getUser, ApiError } from '../api.js';
import { peso, manilaInput, fromManilaInput } from '../format.js';
import { empty, alertBox, toast, field } from '../ui.js';
import { cartItems, clearCart, newId, getTable, setTable, setLastGuestOrder } from '../cart.js';
import { go } from '../router.js';

// The cart in the shape the API takes. Names and prices are not sent: the server prices everything.
const orderItems = () => cartItems().map((i) => ({
  productId: i.productId,
  quantity: i.quantity,
  selections: i.selections.map((g) => ({ optionGroupId: g.optionGroupId, choiceIds: g.choices.map((c) => c.id) })),
  ...(i.note ? { note: i.note } : {}),
}));

function segmented(name, options, value, onChange) {
  return h('div', { class: 'segmented', role: 'radiogroup' }, options.map(([v, label]) => h('label', null,
    h('input', { type: 'radio', name, value: v, checked: v === value, onchange: () => onChange(v) }), h('span', null, label))));
}

export function checkoutView() {
  if (!cartItems().length) {
    return empty('Your cart is empty', 'Add something from the menu first.', h('a', { class: 'btn btn-primary', href: '#/menu' }, 'Browse the menu'));
  }
  const user = getUser();
  const table = getTable();
  // No account: only someone who scanned a table or counter code may order.
  const guest = !user;
  if (guest && !table) {
    return empty('Sign in to checkout', 'Or scan the QR code on your table to order as a guest.', h('a', { class: 'btn btn-primary', href: '#/login?next=%23%2Fcheckout' }, 'Sign in'));
  }
  if (user && user.role !== 'customer') return empty('Customers only', 'Staff and owner accounts cannot place orders.');
  const name = guest && field({ id: 'guest-name', label: 'Your name', autocomplete: 'name' });
  const phone = guest && field({ id: 'guest-phone', label: 'Mobile number', type: 'tel', autocomplete: 'tel', placeholder: '09171234567' });
  const state = { orderType: table?.kind === 'table' ? 'dine_in' : 'takeout', timing: 'now', scheduled: '', promoCode: '' };
  // One id per checkout visit: tapping Place order twice, or retrying after a dropped connection, creates one order.
  const clientRequestId = newId();
  let quote = null;

  const summary = h('div', { class: 'card totals', 'aria-live': 'polite' }, h('p', { class: 'muted' }, 'Pricing your order…'));
  const alert = alertBox();
  const placeButton = h('button', { class: 'btn btn-primary btn-block', type: 'button', disabled: true }, 'Place order');
  const promoInput = h('input', { class: 'input upper', id: 'promo', autocomplete: 'off', maxlength: 30, placeholder: 'Promo code' });
  const promoMsg = h('p', { class: 'hint' });
  const timeInput = h('input', { class: 'input', id: 'when', type: 'datetime-local', hidden: true });
  const timeHint = h('p', { class: 'hint', hidden: true }, 'Philippine time. The shop confirms scheduled orders.');

  const body = () => ({
    orderType: state.orderType,
    items: orderItems(),
    ...(state.timing === 'later' && state.scheduled ? { scheduledFor: fromManilaInput(state.scheduled) } : {}),
    ...(state.promoCode ? { promoCode: state.promoCode } : {}),
  });

  let pricing = 0;
  async function price() {
    const mine = ++pricing;
    alert.hidden = true;
    placeButton.disabled = true;
    if (state.timing === 'later' && !state.scheduled) {
      fill(summary, h('p', { class: 'muted' }, 'Pick a time to see your total.'));
      return;
    }
    try {
      const result = await post('/orders/quote', body());
      if (mine !== pricing) return;
      quote = result;
      fill(summary, 
        ...result.items.map((i) => h('div', { class: 'row' },
          h('span', null, `${i.quantity} × ${i.name}`), h('span', { class: 'money' }, peso(i.lineTotalCentavos)))),
        h('hr', { class: 'rule' }),
        h('div', { class: 'row' }, h('span', null, 'Subtotal'), h('span', { class: 'money' }, peso(result.subtotalCentavos))),
        result.discountCentavos > 0 && h('div', { class: 'row discount' },
          h('span', null, result.promotion?.title ?? 'Discount'), h('span', { class: 'money' }, `−${peso(result.discountCentavos)}`)),
        h('div', { class: 'row grand' }, h('span', null, 'Total'), h('span', { class: 'money' }, peso(result.totalCentavos))),
        result.requiresReview && h('p', { class: 'muted' }, 'Scheduled orders are checked by the shop before they are confirmed.'));
      if (state.promoCode) promoMsg.textContent = result.discountCentavos > 0 ? 'Promo applied.' : 'This code gives no discount on this order.';
      placeButton.disabled = false;
    } catch (error) {
      if (mine !== pricing || !(error instanceof ApiError)) throw error;
      quote = null;
      fill(summary, h('p', { class: 'muted' }, 'We could not price this order yet.'));
      // A refused promo code should not block the order: price again without it and show why next to the code.
      if (state.promoCode) {
        promoMsg.textContent = error.message;
        state.promoCode = '';
        return price();
      }
      const line = error.details.find((d) => d.itemIndex !== undefined);
      alert.textContent = line ? `${cartItems()[line.itemIndex]?.name ?? 'An item'}: ${error.message}` : error.message;
      alert.hidden = false;
    }
  }

  placeButton.addEventListener('click', async () => {
    if (!quote) return;
    placeButton.disabled = true;
    placeButton.textContent = 'Placing your order…';
    try {
      const request = { ...body(), clientRequestId, ...(table ? { servicePointToken: table.token } : {}) };
      const order = guest
        ? await post('/orders/guest', { ...request, guestName: name.input.value.trim(), guestPhone: phone.input.value.replace(/[\s-]/g, '') })
        : await post('/orders', request);
      if (guest) setLastGuestOrder(order.guestToken);
      setTable(null);
      clearCart();
      toast(`Order ${order.orderNumber} placed`);
      go(guest ? `#/track/${order.guestToken}` : `#/orders/${order.id}`);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      alert.textContent = error.details[0]?.message ?? error.message;
      alert.hidden = false;
      placeButton.disabled = false;
      placeButton.textContent = 'Place order';
    }
  });

  const root = h('div', null,
    h('div', { class: 'page-head' }, h('p', { class: 'eyebrow' }, 'Checkout'), h('h1', null, 'Review and order')),
    h('div', { class: 'checkout' },
      h('div', { class: 'stack-lg' },
        guest && h('section', { class: 'card stack' }, h('h2', null, `Your details (${table.label})`), name.el, phone.el,
          h('p', { class: 'muted small' }, 'Staff use these to call out your order.')),
        h('section', { class: 'card stack' }, h('h2', null, 'How'),
          segmented('orderType', [['takeout', 'Takeout'], ['dine_in', 'Dine in']], state.orderType, (v) => { state.orderType = v; price(); })),
        !guest && h('section', { class: 'card stack' }, h('h2', null, 'When'),
          segmented('timing', [['now', 'As soon as possible'], ['later', 'Schedule']], state.timing, (v) => {
            state.timing = v;
            timeInput.hidden = timeHint.hidden = v !== 'later';
            if (v === 'later') timeInput.focus();
            price();
          }),
          h('label', { for: 'when', class: 'sr-only' }, 'Pickup time'), timeInput, timeHint),
        !guest && h('section', { class: 'card stack' }, h('h2', null, 'Promo code'),
          h('label', { for: 'promo', class: 'sr-only' }, 'Promo code'),
          h('div', { class: 'inline-form' }, promoInput,
            h('button', { class: 'btn btn-light', type: 'button', onclick: () => { state.promoCode = promoInput.value.trim(); promoMsg.textContent = ''; price(); } }, 'Apply')),
          promoMsg)),
      h('div', { class: 'stack-lg' },
        h('section', { class: 'stack' }, h('h2', null, 'Summary'), summary),
        alert,
        placeButton,
        h('p', { class: 'muted small' }, 'Pay at the counter in cash, or online with GCash or Maya once the shop confirms your order.'))));

  timeInput.addEventListener('change', () => { state.scheduled = timeInput.value; price(); });
  get('/business', { auth: false }).then((shop) => {
    const now = Date.now();
    timeInput.min = manilaInput(new Date(now + shop.minLeadMinutes * 60_000));
    timeInput.max = manilaInput(new Date(now + shop.maxDaysAhead * 86_400_000));
  }).catch(() => {});
  price().catch((error) => toast(error.message));
  return root;
}
