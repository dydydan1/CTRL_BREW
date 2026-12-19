import { h, fill } from '../dom.js';
import { get, post, api, ApiError } from '../api.js';
import { peso, when, STATUS, paymentText } from '../format.js';
import { empty, toast, skeletons, openSheet, alertBox, field, submitWith } from '../ui.js';
import { formSheet, select, stat, bars } from './owner.js';

const err = (error) => h('p', { class: 'alert alert-error', role: 'alert' }, error.message);
const bad = (path, message) => { throw new ApiError(422, { error: { code: 'VALIDATION_ERROR', message, details: [{ path, message }] } }); };
const dayOf = (offset = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date(Date.now() + offset * 86_400_000));
const CUSTOMER_STATUS = { active: 'Active', deactivated: 'Deactivated', restricted: 'Restricted', deletion_requested: 'Deletion requested', anonymised: 'Removed' };
const ok = (s) => s === 'active';

// ---- Customers ----
export async function customersTab(body, redraw) {
  let query = { search: '', status: '' };
  const list = h('div', { class: 'section' });
  const search = h('input', { type: 'search', class: 'input', id: 'cu-search', placeholder: 'Search name, email or mobile', 'aria-label': 'Search customers' });
  const status = h('select', { class: 'input', 'aria-label': 'Filter by status' }, h('option', { value: '' }, 'All statuses'), ...Object.entries(CUSTOMER_STATUS).map(([v, t]) => h('option', { value: v }, t)));
  const form = h('form', { class: 'stack', onsubmit(e) { e.preventDefault(); query = { search: search.value.trim(), status: status.value }; load(); } }, search, status, h('button', { class: 'btn btn-light', type: 'submit' }, 'Search'));
  const requests = h('div', { class: 'section' });
  fill(body, requests, form, list);
  const load = async () => {
    fill(list, skeletons(3));
    try {
      const { items, total } = await get('/owner/customers', { query: { limit: 50, search: query.search || undefined, status: query.status || undefined } });
      fill(list, h('p', { class: 'muted small' }, `${total} customer${total === 1 ? '' : 's'}`), items.length
        ? h('div', { class: 'card rows' }, items.map((c) => h('button', { class: 'list-row', type: 'button', onclick: () => customerSheet(c.id, load) },
          h('span', { class: 'stack-xs' }, h('strong', null, c.fullName), h('span', { class: 'muted small' }, c.email)),
          h('span', { class: 'stack-xs' }, h('span', { class: 'money' }, `${c.pointsBalance} pts`), !ok(c.status) && h('span', { class: 'muted small' }, CUSTOMER_STATUS[c.status])))))
        : empty('No customers found'));
    } catch (error) { fill(list, err(error)); }
  };
  try {
    const pending = await get('/owner/deletion-requests', { query: { status: 'pending' } });
    if (pending.items.length) {
      fill(requests, h('p', { class: 'eyebrow' }, 'Account deletion requests'), pending.items.map((r) => h('div', { class: 'card stack' },
        h('strong', null, r.customer.fullName), h('span', { class: 'muted small' }, `${r.customer.email} · ${when(r.requestedAt)}`), r.reason && h('p', null, r.reason),
        h('p', { class: 'muted small' }, 'Approving removes their personal details but keeps order, payment and points records.'),
        h('div', { class: 'row' },
          h('button', { class: 'btn btn-light', type: 'button', onclick: () => decide(r, 'reject') }, 'Reject'),
          h('button', { class: 'btn btn-primary', type: 'button', onclick: () => decide(r, 'approve') }, 'Approve and remove')))));
    }
  } catch { /* the list below still works */ }
  async function decide(r, action) {
    if (action === 'approve' && !confirm(`Remove the personal details of ${r.customer.fullName}? This cannot be undone.`)) return;
    try { await post(`/owner/deletion-requests/${r.id}/${action}`, {}); toast(action === 'approve' ? 'Account removed' : 'Request rejected'); redraw(); } catch (error) { toast(error.message); }
  }
  await load();
}

async function customerSheet(id, reload) {
  const [c, orders] = await Promise.all([get(`/owner/customers/${id}`), get(`/owner/customers/${id}/orders`, { query: { limit: 10 } })]);
  const refresh = () => { sheet.close(); customerSheet(id, reload); reload(); };
  const reasonAction = (label, title, path, danger) => h('button', { class: `btn ${danger ? 'btn-light' : 'btn-primary'} btn-block`, type: 'button', onclick() {
    const reason = field({ id: 'ca-reason', label: 'Reason (kept in the audit log)', required: path !== 'reactivate' });
    formSheet({ title, rows: [reason], fields: { reason }, submit: label, async save() {
      await post(`/owner/customers/${id}/${path}`, reason.input.value.trim() ? { reason: reason.input.value.trim() } : {}); toast('Done'); refresh();
    } });
  } }, label);
  const adjust = h('button', { class: 'btn btn-light btn-block', type: 'button', onclick() {
    const points = field({ id: 'pa-points', label: 'Points (negative removes)', inputmode: 'numeric' });
    const reason = field({ id: 'pa-reason', label: 'Reason', maxlength: 200 });
    formSheet({ title: 'Change points', subtitle: `Balance now ${c.pointsBalance}`, rows: [points, reason], fields: { points, reason }, async save() {
      const n = Number(points.input.value);
      if (!Number.isInteger(n) || n === 0) bad('points', 'Enter a whole number, not 0.');
      await post(`/owner/customers/${id}/points`, { points: n, reason: reason.input.value.trim() }); toast('Points updated'); refresh();
    } });
  } }, 'Add or remove points');
  const body = h('div', { class: 'stack-lg' },
    h('dl', { class: 'kv' },
      h('dt', null, 'Status'), h('dd', null, CUSTOMER_STATUS[c.status] ?? c.status),
      h('dt', null, 'Mobile'), h('dd', null, c.mobileNumber ?? '—'),
      h('dt', null, 'Points'), h('dd', { class: 'money' }, c.pointsBalance),
      h('dt', null, 'Orders'), h('dd', null, `${c.stats.completedOrdersCount} completed of ${c.stats.ordersCount}`),
      h('dt', null, 'Spent'), h('dd', { class: 'money' }, peso(c.stats.completedSalesCentavos)),
      h('dt', null, 'Joined'), h('dd', null, when(c.createdAt))),
    h('section', { class: 'stack' }, h('p', { class: 'eyebrow' }, 'Recent orders'),
      orders.length ? orders.map((o) => {
        const refundable = ['paid', 'partially_refunded'].includes(o.paymentStatus);
        return h('div', { class: 'row' },
          h('span', { class: 'stack-xs' }, h('strong', null, `#${o.orderNumber}`), h('span', { class: 'muted small' }, `${STATUS[o.status] ?? o.status} · ${paymentText(o.paymentStatus)} · ${when(o.createdAt)}`)),
          h('span', { class: 'row' }, h('span', { class: 'money' }, peso(o.totalCentavos)), refundable && h('button', { class: 'btn btn-ghost', type: 'button', async onclick() {
            try {
              const full = await get(`/queue/orders/${o.id}`);
              const payment = (full.order ?? full).payments.find((p) => p.status === 'paid');
              if (!payment) return toast('There is no paid payment to refund.');
              refundSheet(payment, o, refresh);
            } catch (error) { toast(error.message); }
          } }, 'Refund')));
      }) : h('p', { class: 'muted' }, 'No orders yet.')),
    c.status === 'anonymised' ? h('p', { class: 'muted' }, 'This account was removed.') : h('div', { class: 'stack' }, adjust,
      ok(c.status) ? [reasonAction('Deactivate account', 'Deactivate account', 'deactivate', true), reasonAction('Restrict account', 'Restrict account', 'restrict', true)]
        : c.status === 'deletion_requested' ? null : reasonAction('Reactivate account', 'Reactivate account', 'reactivate', false)));
  const sheet = openSheet({ title: c.fullName, subtitle: c.email, body });
}

function refundSheet(payment, order, done) {
  const amount = field({ id: 'rf-amount', label: `Amount (₱), empty for all of ${peso(payment.amountCentavos)}`, required: false, inputmode: 'decimal' });
  const reason = select('rf-reason', 'Reason', [['requested_by_customer', 'Customer asked'], ['cancellation', 'Order cancelled'], ['duplicate', 'Charged twice'], ['other', 'Other']], 'requested_by_customer');
  const note = field({ id: 'rf-note', label: 'Note (optional)', required: false, maxlength: 255 });
  formSheet({
    title: `Refund #${order.orderNumber}`, subtitle: `Paid by ${payment.method}`, rows: [amount, reason, note], fields: { amountCentavos: amount, note },
    submit: 'Create refund',
    async save() {
      const text = amount.input.value.trim();
      const cents = text === '' ? undefined : Math.round(Number(text.replace(/[₱,\s]/g, '')) * 100);
      if (cents !== undefined && (!Number.isFinite(cents) || cents < 1)) bad('amountCentavos', 'Enter an amount like 50 or 120.50.');
      await post('/payments/refunds', { paymentId: payment.id, ...(cents ? { amountCentavos: cents } : {}), reason: reason.input.value, ...(note.input.value.trim() ? { note: note.input.value.trim() } : {}) });
      toast('Refund created. Finish it under Refunds.'); done();
    },
  });
}

// ---- Refunds ----
const REFUND = { pending_refund: 'Waiting', processing: 'Sending', refunded: 'Refunded', failed: 'Failed' };
const REASON = { requested_by_customer: 'Customer asked', cancellation: 'Order cancelled', duplicate: 'Charged twice', other: 'Other' };
export async function refundsTab(body, redraw) {
  const refunds = await get('/payments/refunds');
  fill(body, refunds.length ? h('div', { class: 'card rows' }, refunds.map((r) => h('button', { class: 'list-row', type: 'button', onclick: () => refundDetail(r, redraw) },
    h('span', { class: 'stack-xs' }, h('strong', null, `Refund ${peso(r.amountCentavos)}`), h('span', { class: 'muted small' }, `${REASON[r.reason] ?? r.reason} · ${when(r.createdAt)}`)),
    h('span', { class: 'status', 'data-status': r.status === 'refunded' ? 'completed' : r.status === 'failed' ? 'cancelled' : 'confirmed' }, REFUND[r.status]))))
    : empty('No refunds', 'Refunds you create from a customer’s order show here.'));
}
async function refundDetail(r, redraw) {
  let method = null;
  try { const o = await get(`/queue/orders/${r.orderId}`); const order = o.order ?? o; method = order.payments.find((p) => p.id === r.paymentId)?.method; } catch { /* buttons still show */ }
  const act = (label, path, primary) => h('button', { class: `btn ${primary ? 'btn-primary' : 'btn-light'} btn-block`, type: 'button', async onclick(e) {
    e.currentTarget.disabled = true;
    try { await post(`/payments/refunds/${r.id}/${path}`); toast('Done'); sheet.close(); redraw(); } catch (error) { toast(error.message); e.currentTarget.disabled = false; }
  } }, label);
  const canAct = r.status === 'pending_refund' || r.status === 'failed';
  const sheet = openSheet({
    title: `Refund ${peso(r.amountCentavos)}`, subtitle: `${REFUND[r.status]}${method ? ` · ${method}` : ''}`,
    body: h('div', { class: 'stack' },
      h('dl', { class: 'kv' }, h('dt', null, 'Reason'), h('dd', null, REASON[r.reason] ?? r.reason), r.note && [h('dt', null, 'Note'), h('dd', null, r.note)], h('dt', null, 'Created'), h('dd', null, when(r.createdAt)),
        r.failureCode && [h('dt', null, 'Failed'), h('dd', null, r.failureCode)]),
      canAct && (method === 'cash' ? act('I gave the cash back', 'complete-cash', true) : act('Send the refund', 'process', true)),
      canAct && !method && act('I gave the cash back', 'complete-cash', false)),
  });
}

// ---- Audit log ----
export async function auditTab(body) {
  const actions = await get('/owner/audit-logs/actions');
  const action = select('au-action', 'Action', [['', 'All actions'], ...actions.map((a) => [a, a.replace(/[._]/g, ' ')])], '');
  const role = select('au-role', 'Who', [['', 'Anyone'], ['owner', 'Owner'], ['staff', 'Staff'], ['customer', 'Customers'], ['system', 'System']], '');
  const list = h('div', { class: 'stack' });
  const more = h('button', { class: 'btn btn-light btn-block', type: 'button' }, 'Show more');
  let offset = 0;
  const load = async (reset) => {
    if (reset) { offset = 0; fill(list, skeletons(2)); }
    const q = { limit: 50, offset, action: action.input.value || undefined, actorRole: role.input.value || undefined };
    try {
      const { items, total } = await get('/owner/audit-logs', { query: q });
      if (reset) fill(list); 
      list.append(...(items.length || !reset ? items.map((a) => h('div', { class: 'card stack' },
        h('div', { class: 'row' }, h('strong', null, a.action.replace(/[._]/g, ' ')), h('span', { class: 'muted small nowrap' }, when(a.createdAt))),
        h('span', { class: 'muted small' }, `${a.actor?.name ?? a.actor?.role ?? 'System'} (${a.actor?.role ?? 'system'}) · ${a.entityType}${a.entityId ? ` ${a.entityId}` : ''}`))) : [empty('Nothing recorded')]));
      offset += items.length; more.hidden = offset >= total;
    } catch (error) { fill(list, err(error)); more.hidden = true; }
  };
  action.input.addEventListener('change', () => load(true)); role.input.addEventListener('change', () => load(true)); more.addEventListener('click', () => load(false));
  fill(body, h('div', { class: 'stack' }, action.el, role.el), list, more);
  await load(true);
}

// ---- Reports ----
export function reportsView() {
  const root = h('div', null, h('div', { class: 'page-head' }, h('a', { class: 'back', href: '#/owner' }, '← Home'), h('p', { class: 'eyebrow' }, 'Owner'), h('h1', null, 'Sales and reports')));
  let preset = 30;
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Period' });
  const body = h('div', { class: 'stack-lg' });
  root.append(chips, body);
  const draw = () => {
    fill(chips, [[7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days']].map(([n, text]) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(preset === n), onclick() { preset = n; draw(); } }, text)));
    fill(body, skeletons(3));
    const range = { from: dayOf(-(preset - 1)), to: dayOf() };
    const interval = preset > 30 ? 'week' : 'day';
    Promise.all(['revenue', 'orders', 'payments', 'products', 'customers', 'loyalty', 'promotions'].map((k) => get(`/owner/analytics/${k}`, { query: k === 'revenue' ? { ...range, interval } : range })))
      .then(([rev, ord, pay, prod, cust, loy, promo]) => {
        const t = rev.totals;
        const table = (rows, head) => h('div', { class: 'card rows' }, rows.length ? rows.map((r) => h('div', { class: 'list-row' }, ...r.map((cell, i) => h(i ? 'span' : 'strong', { class: i ? 'muted small nowrap' : null }, cell)))) : [h('p', { class: 'muted' }, head)]);
        fill(body,
          h('div', { class: 'stats' }, stat('Net revenue', peso(t.netRevenueCentavos)), stat('Completed orders', t.completedOrders), stat('Gross sales', peso(t.grossSalesCentavos)), stat('Discounts and refunds', peso(t.discountsCentavos + t.refundsCentavos))),
          h('section', { class: 'card' }, h('p', { class: 'eyebrow' }, `Net revenue per ${interval}`), bars(rev.series)),
          section('Orders', h('div', { class: 'card rows' }, [...Object.entries(ord.byStatus).map(([s, n]) => h('div', { class: 'list-row' }, h('strong', null, STATUS[s] ?? s), h('span', { class: 'muted small' }, n))),
            ...Object.entries(ord.byType).map(([k, v]) => h('div', { class: 'list-row' }, h('strong', null, k === 'dine_in' ? 'Dine in' : 'Takeout'), h('span', { class: 'muted small' }, `${v.orders} orders, ${v.completed} completed`)))])),
          section('Payments by method', table(pay.methods.map((m) => [m.method, `${m.paymentsCount} paid · ${peso(m.paidCentavos)} · refunded ${peso(m.refundedCentavos)}`]), 'No payments in this period.')),
          section('Best sellers', table(prod.bestSelling.map((p) => [p.name, `${p.quantitySold} sold · ${peso(p.salesCentavos)}`]), 'No sales.')),
          section('Slowest sellers', table(prod.leastSelling.map((p) => [p.name, `${p.quantitySold} sold`]), 'Nothing to show.')),
          section('Customers', h('div', { class: 'stats' }, stat('New', cust.newCustomers), stat('Active', cust.activeCustomers), stat('Total', cust.totalCustomers))),
          section('Loyalty', h('div', { class: 'stack' }, h('div', { class: 'stats' }, stat('Points earned', loy.pointsEarned), stat('Points redeemed', loy.pointsRedeemed), stat('Points adjusted', loy.pointsAdjusted)),
            table(loy.rewards.map((r) => [r.name, `${r.redeemed} redeemed of ${r.requested} asked`]), 'No rewards yet.'))),
          section('Promotions', table(promo.promotions.map((p) => [p.title, `${p.completedOrders} orders · ${peso(p.discountCentavos)} given`]), 'No promotions yet.')));
      }).catch((error) => fill(body, err(error)));
  };
  draw();
  return root;
}
const section = (title, content) => h('section', { class: 'stack' }, h('p', { class: 'eyebrow' }, title), content);
