import { reviewSheet } from './help.js';
import { h, fill } from '../dom.js';
import { get, post, ApiError, getUser } from '../api.js';
import { peso, when, STATUS, paymentText, manilaInput, fromManilaInput } from '../format.js';
import { empty, toast, skeletons, alertBox } from '../ui.js';
import { forgetLastGuestOrder } from '../cart.js';

// A guest's order in one of these states will not change again, so tracking closes.
const CLOSED = { completed: 'Your order is complete. Thank you!', cancelled: 'This order was cancelled.', rejected: 'The shop could not take this order.' };
const LIVE = ['pending', 'confirmed', 'preparing', 'ready_for_pickup'];
const PAYABLE = ['confirmed', 'preparing', 'ready_for_pickup'];
const STEPS = ['pending', 'confirmed', 'preparing', 'ready_for_pickup', 'completed'];
const POLL_MS = 15_000;

// Orders whose online payment was opened in this browser, so coming back from GCash or Maya checks it straight away.
const PAY_KEY = 'cb.payments';
const startedPayments = () => { try { return JSON.parse(localStorage.getItem(PAY_KEY)) ?? []; } catch { return []; } };
const rememberPayment = (id) => localStorage.setItem(PAY_KEY, JSON.stringify([...new Set([...startedPayments(), id])]));
const forgetPayment = (id) => localStorage.setItem(PAY_KEY, JSON.stringify(startedPayments().filter((x) => x !== id)));

// A signed-in order is keyed by its id; a guest order by its secret token.
const payBase = (key) => (typeof key === 'number' ? `/payments/orders/${key}` : `/payments/guest/${key}`);

async function checkPayment(orderId) {
  try {
    const result = await post(`${payBase(orderId)}/online/check`);
    if (result.status !== 'pending') forgetPayment(orderId);
    return result;
  } catch (error) {
    if (error instanceof ApiError && error.code === 'NO_OPEN_PAYMENT') { forgetPayment(orderId); return null; }
    throw error;
  }
}

const statusChip = (status) => h('span', { class: 'status', 'data-status': status }, STATUS[status] ?? status);

// Re-runs `load` every few seconds while the page is on screen and the tab is visible.
function poll(root, load) {
  const timer = setInterval(() => {
    if (!root.isConnected) return clearInterval(timer);
    const typing = root.contains(document.activeElement) && document.activeElement.matches('input, textarea');
    if (document.visibilityState === 'visible' && !typing) load().catch(() => {});
  }, POLL_MS);
}

export function ordersView() {
  const root = h('div', null,
    h('div', { class: 'page-head' }, h('p', { class: 'eyebrow' }, 'History'), h('h1', null, 'Orders')));
  const list = h('div', { class: 'list' }, skeletons(3));
  root.append(list);

  const load = async () => {
    for (const id of startedPayments().filter((x) => typeof x === 'number')) await checkPayment(id).catch(() => {});
    const orders = await get('/orders');
    if (!orders.length) {
      fill(list, empty('No orders yet', 'Your orders show up here once you place one.', h('a', { class: 'btn btn-primary', href: '#/menu' }, 'Order now')));
      return;
    }
    const live = orders.filter((o) => LIVE.includes(o.status));
    const past = orders.filter((o) => !LIVE.includes(o.status));
    const card = (o) => h('a', { class: 'card order-card', href: `#/orders/${o.id}` },
      h('div', { class: 'row' }, h('strong', { class: 'order-no' }, `#${o.orderNumber}`), statusChip(o.status)),
      h('p', { class: 'muted' }, o.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')),
      h('div', { class: 'row' },
        h('span', { class: 'muted small' }, o.scheduledFor ? `For ${when(o.scheduledFor)}` : when(o.createdAt)),
        h('strong', { class: 'money' }, peso(o.totalCentavos))),
      o.timeProposal && h('p', { class: 'alert alert-info' }, 'The shop suggested a new time. Tap to answer.'));
    fill(list, 
      live.length > 0 && h('section', { class: 'stack' }, h('h2', { class: 'section-title' }, 'In progress'), h('div', { class: 'cards-grid' }, live.map(card))),
      past.length > 0 && h('section', { class: 'stack section' }, h('h2', { class: 'section-title' }, 'Past orders'), h('div', { class: 'cards-grid' }, past.map(card))));
  };
  load().catch((error) => fill(list, h('div', { class: 'alert alert-error', role: 'alert' }, error.message)));
  poll(root, load);
  return root;
}

function progress(status) {
  if (!STEPS.includes(status)) return null;
  const at = STEPS.indexOf(status);
  return h('ol', { class: 'progress', 'aria-label': 'Order progress' }, STEPS.map((s, i) => h('li', {
    'data-state': i < at ? 'done' : i === at ? 'now' : 'next', 'aria-current': i === at ? 'step' : null,
  }, STATUS[s])));
}

function paymentSection(order, refresh, key = order.id) {
  const alert = alertBox();
  if (order.paymentStatus !== 'unpaid') {
    return h('section', { class: 'card stack' }, h('h2', null, 'Payment'), h('p', null, paymentText(order.paymentStatus)));
  }
  if (order.status === 'pending') {
    return h('section', { class: 'card stack' }, h('h2', null, 'Payment'),
      h('p', { class: 'muted' }, 'You can pay once the shop confirms your order: cash at the counter, or GCash or Maya here.'));
  }
  if (!PAYABLE.includes(order.status)) return null;

  const pay = (method, label) => h('button', {
    class: 'btn btn-primary', type: 'button',
    async onclick(event) {
      const button = event.currentTarget;
      button.disabled = true;
      alert.hidden = true;
      try {
        const payment = await post(`${payBase(key)}/online`, { method });
        rememberPayment(key);
        if (payment.checkoutUrl) location.assign(payment.checkoutUrl);
        else { alert.textContent = 'Your payment is being set up. Try again in a moment.'; alert.hidden = false; }
      } catch (error) {
        alert.textContent = error.message;
        alert.hidden = false;
      } finally { button.disabled = false; }
    },
  }, label);

  const check = h('button', {
    class: 'btn btn-light', type: 'button',
    async onclick() {
      check.disabled = true;
      try {
        const result = await checkPayment(key);
        if (!result) toast('No online payment is waiting for this order.');
        else if (result.status === 'paid') toast('Payment received. Thank you!');
        else if (result.status === 'pending') toast('Not paid yet. Finish paying in GCash or Maya, then check again.');
        else toast('That payment did not go through. You can try again.');
        await refresh();
      } catch (error) { toast(error.message); } finally { check.disabled = false; }
    },
  }, 'I already paid, check now');

  return h('section', { class: 'card stack' }, h('h2', null, 'Payment'),
    h('p', { class: 'muted' }, 'Pay cash at the counter, or pay now online.'),
    h('div', { class: 'button-row' }, pay('gcash', 'Pay with GCash'), pay('maya', 'Pay with Maya')),
    check, alert);
}

function proposalSection(order, refresh) {
  const p = order.timeProposal;
  if (!p) return null;
  const alert = alertBox();
  const other = h('input', { class: 'input', type: 'datetime-local', id: 'other-time', min: manilaInput(new Date()) });
  const act = (path, body) => async (event) => {
    event.currentTarget.disabled = true;
    try { await post(`/orders/${order.id}/time-proposal/${path}`, body?.()); await refresh(); } catch (error) { alert.textContent = error.message; alert.hidden = false; event.currentTarget.disabled = false; }
  };
  return h('section', { class: 'card stack highlight' },
    h('h2', null, 'The shop suggested a new time'),
    h('p', { class: 'big' }, when(p.proposedFor)),
    p.note && h('p', { class: 'muted' }, `“${p.note}”`),
    h('div', { class: 'button-row' },
      h('button', { class: 'btn btn-primary', type: 'button', onclick: act('accept') }, 'Accept'),
      h('button', { class: 'btn btn-light', type: 'button', onclick: act('decline', () => (other.value ? { requestedFor: fromManilaInput(other.value) } : {})) }, 'Decline')),
    h('div', { class: 'field' }, h('label', { for: 'other-time' }, 'Ask for another time instead (optional)'), other),
    alert);
}

const itemsCard = (order) => h('section', { class: 'card totals' },
  order.items.map((i) => h('div', { class: 'stack-xs' },
    h('div', { class: 'row' }, h('span', null, `${i.quantity} × ${i.name}`), h('span', { class: 'money' }, peso(i.lineTotalCentavos))),
    i.options.length > 0 && h('p', { class: 'muted small' }, i.options.map((o) => o.choiceName).join(', ')),
    i.note && h('p', { class: 'small note' }, `“${i.note}”`))),
  h('hr', { class: 'rule' }),
  h('div', { class: 'row' }, h('span', null, 'Subtotal'), h('span', { class: 'money' }, peso(order.subtotalCentavos))),
  order.discountCentavos > 0 && h('div', { class: 'row discount' }, h('span', null, order.promotion?.title ?? 'Discount'), h('span', { class: 'money' }, `−${peso(order.discountCentavos)}`)),
  h('div', { class: 'row grand' }, h('span', null, 'Total'), h('span', { class: 'money' }, peso(order.totalCentavos))));

export function orderDetailView({ params }) {
  const id = Number(params.id);
  const root = h('div', null, skeletons(1));
  let loaded = false;
  let last = null;

  const refresh = async () => {
    if (startedPayments().includes(id)) await checkPayment(id).catch(() => {});
    const order = await get(`/orders/${id}`);
    const json = JSON.stringify(order);
    if (json === last) return;
    last = json;
    loaded = true;
    const cancel = order.status === 'pending' && h('button', {
      class: 'btn btn-ghost btn-block', type: 'button',
      async onclick(event) {
        event.currentTarget.disabled = true;
        try { await post(`/orders/${id}/cancel`); toast('Order cancelled'); await refresh(); } catch (error) { toast(error.message); event.currentTarget.disabled = false; }
      },
    }, 'Cancel order');

    fill(root, 
      h('div', { class: 'page-head' },
        h('a', { class: 'back', href: '#/orders' }, '← All orders'),
        h('p', { class: 'eyebrow' }, `Order #${order.orderNumber}`),
        h('h1', null, STATUS[order.status] ?? order.status)),
      h('div', { class: 'checkout' },
        h('div', { class: 'stack-lg' },
          progress(order.status),
          proposalSection(order, refresh),
          paymentSection(order, refresh),
          h('section', { class: 'card' }, h('dl', { class: 'kv' },
            h('dt', null, 'Type'), h('dd', null, order.orderType === 'dine_in' ? 'Dine in' : 'Takeout'),
            h('dt', null, 'Time'), h('dd', null, order.scheduledFor ? when(order.scheduledFor) : 'As soon as possible'),
            h('dt', null, 'Placed'), h('dd', null, when(order.createdAt)),
            h('dt', null, 'Payment'), h('dd', null, paymentText(order.paymentStatus))))),
        h('div', { class: 'stack-lg' },
          itemsCard(order),
          cancel,
          order.status === 'completed' && h('button', { class: 'btn btn-light btn-block', type: 'button', onclick: () => reviewSheet(id) }, 'Rate this order'))));
  };
  refresh().catch((error) => fill(root, h('div', { class: 'alert alert-error', role: 'alert' }, error.message)));
  poll(root, () => (loaded ? refresh() : Promise.resolve()));
  return root;
}

// The status page of a guest order. The token in the address is the only key to it.
export function trackView({ params }) {
  const { token } = params;
  const root = h('div', null, skeletons(1));
  let loaded = false;
  let closed = false;
  let last = null;
  const refresh = async () => {
    if (startedPayments().includes(token)) await checkPayment(token).catch(() => {});
    const order = await get(`/orders/guest/${encodeURIComponent(token)}`);
    const json = JSON.stringify(order);
    if (json === last) return;
    last = json;
    loaded = true;
    closed = Boolean(CLOSED[order.status]);
    // Drops the menu's "Track your last order" link too.
    if (closed) forgetLastGuestOrder(token);
    fill(root,
      h('div', { class: 'page-head' },
        h('p', { class: 'eyebrow' }, [`Order #${order.orderNumber}`, order.tableLabel].filter(Boolean).join(' · ')),
        h('h1', null, STATUS[order.status] ?? order.status),
        !closed && h('p', { class: 'muted' }, 'Save or bookmark this page to check your order later.')),
      h('div', { class: 'checkout' },
        h('div', { class: 'stack-lg' },
          closed ? h('div', { class: 'alert alert-info', role: 'status' }, h('strong', null, CLOSED[order.status]), ' Tracking for this order is now closed.') : progress(order.status),
          paymentSection(order, refresh, token),
          // Guests earn no points, so say what an account gets them from the next order on.
          !getUser() && h('section', { class: 'card stack' },
            h('h2', null, 'Earn rewards next time'),
            h('p', { class: 'muted small' }, 'This order does not earn points. With a free account, your next completed and paid orders do.'),
            h('a', { class: 'btn btn-light btn-block', href: '#/register' }, 'Create an account'))),
        h('div', { class: 'stack-lg' }, itemsCard(order),
          h('a', { class: 'btn btn-light btn-block', href: '#/menu' }, 'Back to the menu'))));
  };
  refresh().catch((error) => fill(root, h('div', { class: 'alert alert-error', role: 'alert' }, error.message)));
  poll(root, () => (loaded && !closed ? refresh() : Promise.resolve()));
  return root;
}
