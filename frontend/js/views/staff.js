import { h, fill } from '../dom.js';
import { get, post, put, ApiError } from '../api.js';
import { peso, when, STATUS, paymentText, manilaInput, fromManilaInput } from '../format.js';
import { empty, toast, skeletons, openSheet, alertBox } from '../ui.js';

const COLUMNS = ['pending', 'confirmed', 'preparing', 'ready_for_pickup'];
const COLUMN_TITLE = { pending: 'New', confirmed: 'Confirmed', preparing: 'Preparing', ready_for_pickup: 'Ready' };
// The main button on each card: the next step of the order.
const NEXT = {
  pending: ['confirmed', 'Confirm'],
  confirmed: ['preparing', 'Start preparing'],
  preparing: ['ready_for_pickup', 'Mark ready'],
  ready_for_pickup: ['completed', 'Complete'],
};
const STOP = { pending: ['rejected', 'Reject'], confirmed: ['cancelled', 'Cancel'], preparing: ['cancelled', 'Cancel'] };
const PAYABLE = ['confirmed', 'preparing', 'ready_for_pickup'];
const POLL_MS = 10_000;

const ago = (iso) => {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso)) / 60_000));
  return minutes < 1 ? 'just now' : minutes < 60 ? `${minutes} min ago` : when(iso);
};

async function changeStatus(order, status, note) {
  try {
    await post(`/queue/orders/${order.id}/status`, { expectedStatus: order.status, status, ...(note ? { note } : {}) });
    toast(`#${order.orderNumber}: ${STATUS[status]}`);
  } catch (error) {
    // Another staff member may have moved it first; the refresh shows where it is now.
    toast(error.message);
  }
}

function reasonSheet(order, status, label, done) {
  const note = h('textarea', { class: 'input', id: 'reason', maxlength: 255, required: true, placeholder: 'For example: out of oat milk' });
  const alert = alertBox();
  const button = h('button', { class: 'btn btn-primary', type: 'button' }, label);
  const sheet = openSheet({
    title: `${label} #${order.orderNumber}`,
    subtitle: 'The customer sees this reason.',
    body: [h('div', { class: 'field' }, h('label', { for: 'reason' }, 'Reason'), note), alert],
    footer: [button],
  });
  button.addEventListener('click', async () => {
    if (!note.value.trim()) { alert.textContent = 'Say why, so the customer knows.'; alert.hidden = false; return; }
    button.disabled = true;
    await changeStatus(order, status, note.value.trim());
    sheet.close();
    done();
  });
}

function proposeSheet(order, done) {
  const time = h('input', { class: 'input', id: 'proposed', type: 'datetime-local', min: manilaInput(new Date()) });
  const note = h('input', { class: 'input', id: 'proposal-note', maxlength: 255, placeholder: 'Optional message' });
  const alert = alertBox();
  const button = h('button', { class: 'btn btn-primary', type: 'button' }, 'Send to customer');
  const sheet = openSheet({
    title: `Suggest another time`,
    subtitle: `#${order.orderNumber} asked for ${when(order.scheduledFor)}`,
    body: [
      h('div', { class: 'field' }, h('label', { for: 'proposed' }, 'New time (Philippine time)'), time),
      h('div', { class: 'field' }, h('label', { for: 'proposal-note' }, 'Message'), note),
      alert],
    footer: [button],
  });
  button.addEventListener('click', async () => {
    if (!time.value) { alert.textContent = 'Pick a time.'; alert.hidden = false; return; }
    button.disabled = true;
    try {
      await post(`/queue/orders/${order.id}/propose-time`, { proposedFor: fromManilaInput(time.value), ...(note.value.trim() ? { note: note.value.trim() } : {}) });
      toast('Sent. The customer can accept or decline.');
      sheet.close();
      done();
    } catch (error) { alert.textContent = error.message; alert.hidden = false; button.disabled = false; }
  });
}

async function historySheet(order) {
  const full = await get(`/queue/orders/${order.id}`);
  openSheet({
    title: `Order #${full.orderNumber}`,
    subtitle: `${full.customerName} · ${peso(full.totalCentavos)} · ${paymentText(full.paymentStatus)}`,
    body: [
      h('section', { class: 'stack' }, h('h3', null, 'History'),
        h('ol', { class: 'timeline' }, full.history.map((x) => h('li', null,
          h('strong', null, STATUS[x.toStatus] ?? x.toStatus), ' ',
          h('span', { class: 'muted small' }, `${when(x.createdAt)} · ${x.actorRole}`),
          x.note && h('p', { class: 'small' }, `“${x.note}”`))))),
      full.payments.length > 0 && h('section', { class: 'stack' }, h('h3', null, 'Payments'),
        full.payments.map((p) => h('div', { class: 'row small' },
          h('span', null, `${p.method.toUpperCase()} · ${p.status}${p.verifiedBy ? ` · by ${p.verifiedBy.name}` : ''}`),
          h('span', { class: 'money' }, peso(p.amountCentavos))))),
    ],
  });
}

function orderCard(order, refresh) {
  const [next, nextLabel] = NEXT[order.status];
  const stop = STOP[order.status];
  const busy = (fn) => async (event) => { event.currentTarget.disabled = true; await fn(); await refresh(); };
  const unpaid = order.paymentStatus === 'unpaid';
  return h('article', { class: 'card ticket', 'data-status': order.status },
    h('div', { class: 'row' }, h('strong', { class: 'ticket-no' }, `#${order.orderNumber}`), h('span', { class: 'muted small' }, ago(order.createdAt))),
    h('div', { class: 'row small' },
      h('span', null, `${order.customerName} · ${order.orderType === 'dine_in' ? 'Dine in' : 'Takeout'}`),
      h('span', { class: unpaid ? 'pay-tag' : 'pay-tag paid' }, paymentText(order.paymentStatus))),
    order.scheduledFor && h('p', { class: 'sched' }, `For ${when(order.scheduledFor)}`),
    order.timeProposal && h('p', { class: 'alert alert-info small' }, `Waiting for the customer: ${when(order.timeProposal.proposedFor)}`),
    h('ul', { class: 'ticket-items' }, order.items.map((i) => h('li', null,
      h('span', { class: 'qty' }, `${i.quantity}×`), ' ', h('span', null, i.name),
      i.options.length > 0 && h('span', { class: 'muted small block' }, i.options.map((o) => o.choiceName).join(', ')),
      i.note && h('span', { class: 'small block note' }, `“${i.note}”`)))),
    h('div', { class: 'row' }, h('span', { class: 'muted small' }, 'Total'), h('strong', { class: 'money' }, peso(order.totalCentavos))),
    h('div', { class: 'ticket-actions' },
      h('button', {
        class: 'btn btn-primary', type: 'button', disabled: Boolean(order.timeProposal),
        // Completing an unpaid order would hand it over without payment; ask first.
        onclick: busy(async () => {
          if (next === 'completed' && unpaid && !window.confirm('This order is not paid yet. Complete it anyway?')) return;
          await changeStatus(order, next);
        }),
      }, nextLabel),
      unpaid && PAYABLE.includes(order.status) && h('button', {
        class: 'btn btn-light', type: 'button',
        onclick: busy(async () => {
          try { await post(`/payments/orders/${order.id}/cash`); toast(`#${order.orderNumber}: cash received`); } catch (error) { toast(error.message); }
        }),
      }, `Cash received ${peso(order.totalCentavos)}`),
      h('div', { class: 'ticket-more' },
        order.status === 'pending' && order.scheduledFor && !order.timeProposal && h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => proposeSheet(order, refresh) }, 'Suggest time'),
        stop && h('button', { class: 'btn btn-ghost danger', type: 'button', onclick: () => reasonSheet(order, stop[0], stop[1], refresh) }, stop[1]),
        h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => historySheet(order).catch((e) => toast(e.message)) }, 'Details'))));
}

export function queueView() {
  let filter = 'pending';
  let orders = null;
  const tabs = h('div', { class: 'segmented queue-tabs', role: 'radiogroup', 'aria-label': 'Show' });
  const board = h('div', { class: 'board' }, skeletons(4));
  const root = h('div', null,
    h('div', { class: 'page-head' }, h('p', { class: 'eyebrow' }, 'Live'), h('h1', null, 'Order queue'),
      h('p', null, 'Oldest first. Refreshes every 10 seconds.')),
    tabs, board);

  const draw = () => {
    const by = Object.fromEntries(COLUMNS.map((s) => [s, orders.filter((o) => o.status === s)]));
    const waiting = by.pending.length;
    document.title = waiting ? `(${waiting}) Queue · Top G` : 'Queue · Top G';
    fill(tabs, COLUMNS.map((s) => h('label', null,
      h('input', { type: 'radio', name: 'queue-filter', checked: s === filter, onchange: () => { filter = s; draw(); } }),
      h('span', null, `${COLUMN_TITLE[s]} ${by[s].length}`))));
    fill(board, COLUMNS.map((s) => h('section', { class: 'column', 'data-active': String(s === filter), 'aria-label': COLUMN_TITLE[s] },
      h('h2', { class: 'column-title' }, COLUMN_TITLE[s], h('span', { class: 'count' }, by[s].length)),
      by[s].length ? by[s].map((o) => orderCard(o, load)) : h('p', { class: 'muted small column-empty' }, 'Nothing here.'))));
  };
  const load = async () => {
    try { orders = await get('/queue/orders'); draw(); } catch (error) { fill(board, h('div', { class: 'alert alert-error', role: 'alert' }, error.message)); }
  };
  load();
  const timer = setInterval(() => {
    if (!root.isConnected) { clearInterval(timer); document.title = 'Top G Fog and Brew'; return; }
    // Do not redraw under an open dialog (reason or time sheet).
    if (document.visibilityState === 'visible' && !document.querySelector('dialog[open]')) load();
  }, POLL_MS);
  return root;
}

function toggleRow(label, sub, isOn, onChange) {
  const input = h('input', { type: 'checkbox', role: 'switch', checked: isOn, 'aria-label': `${label} available` });
  const state = h('span', { class: 'switch-state' }, isOn ? 'Available' : 'Sold out');
  input.addEventListener('change', async () => {
    input.disabled = true;
    try { await onChange(input.checked); state.textContent = input.checked ? 'Available' : 'Sold out'; toast(`${label}: ${input.checked ? 'available' : 'sold out'}`); } catch (error) { input.checked = !input.checked; toast(error.message); }
    input.disabled = false;
  });
  return h('label', { class: 'switch-row' }, h('span', { class: 'stack-xs' }, h('strong', null, label), sub && h('span', { class: 'muted small' }, sub)),
    state, h('span', { class: 'switch' }, input, h('span', { class: 'switch-track', 'aria-hidden': 'true' })));
}

const groupBy = (rows, key) => rows.reduce((m, r) => m.set(r[key], [...(m.get(r[key]) ?? []), r]), new Map());

export function availabilityView() {
  const body = h('div', null, skeletons(3));
  const root = h('div', null,
    h('div', { class: 'page-head' }, h('p', { class: 'eyebrow' }, 'Menu'), h('h1', null, 'Sold out'),
      h('p', null, 'Switch off anything you run out of. Customers see it as sold out right away.')), body);
  get('/catalog/availability').then(({ products, optionChoices }) => {
    if (!products.length) return fill(body, empty('No products yet', 'The owner adds the menu first.'));
    fill(body,
      [...groupBy(products, 'categoryName')].map(([category, rows]) => h('section', { class: 'section stack' },
        h('p', { class: 'eyebrow' }, category),
        h('div', { class: 'card switch-list' }, rows.map((p) => toggleRow(p.name, null, p.isAvailable, (on) => put(`/catalog/products/${p.id}/availability`, { isAvailable: on })))))),
      optionChoices.length > 0 && [...groupBy(optionChoices, 'optionGroupName')].map(([group, rows]) => h('section', { class: 'section stack' },
        h('p', { class: 'eyebrow' }, `Option · ${group}`),
        h('div', { class: 'card switch-list' }, rows.map((c) => toggleRow(c.name, null, c.isAvailable, (on) => put(`/catalog/option-choices/${c.id}/availability`, { isAvailable: on })))))));
  }).catch((error) => fill(body, h('div', { class: 'alert alert-error', role: 'alert' }, error.message)));
  return root;
}

export function scanView() {
  const result = h('div', { 'aria-live': 'polite' });
  const token = h('input', { class: 'input', id: 'token', autocomplete: 'off', placeholder: 'Paste the code from the customer' });
  const video = h('video', { class: 'scanner', muted: true, playsinline: true, hidden: true });
  const camButton = h('button', { class: 'btn btn-light btn-block', type: 'button' }, 'Scan with camera');
  let stream = null;
  let busy = false;

  const stop = () => { stream?.getTracks().forEach((t) => t.stop()); stream = null; video.hidden = true; camButton.hidden = false; };
  async function redeem(code) {
    if (busy || !code) return;
    busy = true;
    try {
      const r = await post('/redemptions/scan', { token: code.trim() });
      fill(result, h('div', { class: 'card highlight stack' },
        h('p', { class: 'eyebrow' }, 'Reward given'), h('p', { class: 'big' }, r.rewardName),
        h('p', null, `${r.customerName} · ${r.points} points used`)));
      token.value = '';
      stop();
    } catch (error) {
      fill(result, h('div', { class: 'alert alert-error', role: 'alert' }, error instanceof ApiError ? error.message : 'Could not read that code.'));
    } finally { busy = false; }
  }

  // The browser's own QR reader (Chrome and Edge on Android, and others). Where it is missing, staff paste the code.
  const canScan = 'BarcodeDetector' in window && navigator.mediaDevices?.getUserMedia;
  camButton.hidden = !canScan;
  camButton.addEventListener('click', async () => {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      video.srcObject = stream;
      video.hidden = false;
      camButton.hidden = true;
      await video.play();
      const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      const tick = async () => {
        if (!stream || !video.isConnected) return stop();
        const [code] = await detector.detect(video).catch(() => []);
        if (code) await redeem(code.rawValue);
        if (stream) requestAnimationFrame(tick);
      };
      tick();
    } catch { stop(); toast('Camera not available. Paste the code instead.'); }
  });

  return h('div', null,
    h('div', { class: 'page-head' }, h('p', { class: 'eyebrow' }, 'Loyalty'), h('h1', null, 'Redeem a reward'),
      h('p', null, 'Scan the QR code on the customer\'s phone. Points are taken only when you scan.')),
    h('div', { class: 'checkout' },
      h('div', { class: 'stack-lg' },
        h('section', { class: 'card stack' }, camButton, video,
          h('form', { class: 'stack', onsubmit: (e) => { e.preventDefault(); redeem(token.value); } },
            h('label', { for: 'token' }, 'Or enter the code'), h('div', { class: 'inline-form' }, token, h('button', { class: 'btn btn-primary', type: 'submit' }, 'Redeem'))))),
      result));
}
