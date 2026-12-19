import { h, fill } from '../dom.js';
import { get, post, api, ApiError } from '../api.js';
import { peso, manilaInput, fromManilaInput } from '../format.js';
import { empty, toast, field } from '../ui.js';
import { formSheet, select, check } from './owner.js';

const bad = (path, message) => { throw new ApiError(422, { error: { code: 'VALIDATION_ERROR', message, details: [{ path, message }] } }); };
const toCentavos = (text) => { const n = Number(String(text).replace(/[₱,\s]/g, '')); return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : NaN; };
const pesoText = (centavos) => (centavos / 100).toFixed(2);
const STATUS = { active: 'Running now', scheduled: 'Scheduled', paused: 'Paused', expired: 'Ended' };
const OFFER = { percentage: 'Percent off', fixed_amount: 'Peso amount off', free_item: 'Free item' };
const stamp = (iso) => iso && manilaInput(new Date(iso));
const dateField = (id, label, value) => {
  const input = h('input', { type: 'datetime-local', id, class: 'input', value, required: true });
  return { input, el: h('div', { class: 'field' }, h('label', { for: id }, label), input) };
};

// ---- Promotions ----
export async function promosTab(body, redraw) {
  const [promos, perf, { products }] = await Promise.all([get('/owner/promotions'), get('/owner/promotions/performance'), get('/catalog/products')]);
  const stats = new Map(perf.map((p) => [p.promotionId, p]));
  fill(body, h('button', { class: 'btn btn-primary btn-block', type: 'button', onclick: () => promoSheet(null, products, redraw) }, 'Add a promotion'),
    promos.length ? h('div', { class: 'card rows' }, promos.map((p) => {
      const s = stats.get(p.id);
      return h('button', { class: 'list-row', type: 'button', onclick: () => promoSheet(p, products, redraw) },
        h('span', { class: 'stack-xs' }, h('strong', null, p.title),
          h('span', { class: 'muted small' }, `${OFFER[p.offerType]} · ${p.redemptionMethod === 'code' ? `code ${p.code}` : 'automatic'}`),
          s && h('span', { class: 'muted small' }, `${s.ordersCount} orders · ${peso(s.discountCentavos)} given`)),
        h('span', { class: 'status', 'data-status': p.status === 'active' ? 'confirmed' : 'cancelled' }, STATUS[p.status]));
    })) : empty('No promotions yet', 'Percent off, peso off or a free item, automatic or with a code.'));
}

function promoSheet(p, products, redraw) {
  const title = field({ id: 'pm-title', label: 'Title', value: p?.title ?? '', maxlength: 100 });
  const desc = field({ id: 'pm-desc', label: 'Description (optional)', value: p?.description ?? '', required: false, maxlength: 1000 });
  const offer = select('pm-offer', 'Offer', Object.entries(OFFER), p?.offerType ?? 'percentage');
  const percent = field({ id: 'pm-percent', label: 'Percent off (1–100)', value: p?.percentOff == null ? '' : String(p.percentOff), inputmode: 'numeric', required: false });
  const amount = field({ id: 'pm-amount', label: 'Amount off (₱)', value: p?.amountOffCentavos == null ? '' : pesoText(p.amountOffCentavos), inputmode: 'decimal', required: false });
  const free = select('pm-free', 'Free item', products.map((x) => [x.id, x.name]), p?.freeProductId ?? products[0]?.id);
  const method = select('pm-method', 'How customers get it', [['automatic', 'Applied automatically'], ['code', 'They type a code']], p?.redemptionMethod ?? 'automatic');
  const code = field({ id: 'pm-code', label: 'Promo code', value: p?.code ?? '', required: false, maxlength: 30, cls: 'upper' });
  const min = field({ id: 'pm-min', label: 'Minimum order (₱, 0 for none)', value: pesoText(p?.minPurchaseCentavos ?? 0), inputmode: 'decimal' });
  const audience = select('pm-aud', 'Who can use it', [['all', 'Everyone'], ['new', 'New customers'], ['returning', 'Returning customers'], ['loyal', 'Loyal customers']], p?.audience ?? 'all');
  const loyal = field({ id: 'pm-loyal', label: 'Completed orders needed', value: p?.loyalMinOrders == null ? '' : String(p.loyalMinOrders), inputmode: 'numeric', required: false });
  const visibility = select('pm-vis', 'Where it shows', [['general', 'Everywhere'], ['nearby', 'Only to customers near the shop']], p?.visibility ?? 'general');
  const starts = dateField('pm-start', 'Starts (Manila time)', stamp(p?.startsAt) ?? manilaInput(new Date()));
  const ends = dateField('pm-end', 'Ends (Manila time)', stamp(p?.endsAt) ?? manilaInput(new Date(Date.now() + 7 * 86_400_000)));
  const active = check('pm-active', 'Switched on', p?.isActive ?? true);
  const show = () => {
    percent.el.hidden = offer.input.value !== 'percentage';
    amount.el.hidden = offer.input.value !== 'fixed_amount';
    free.el.hidden = offer.input.value !== 'free_item';
    code.el.hidden = method.input.value !== 'code';
    loyal.el.hidden = audience.input.value !== 'loyal';
  };
  [offer, method, audience].forEach((x) => x.input.addEventListener('change', show)); show();
  formSheet({
    title: p ? 'Edit promotion' : 'Add a promotion',
    rows: [title, desc, offer, percent, amount, free, method, code, min, audience, loyal, visibility, starts, ends, active],
    fields: { title, description: desc, percentOff: percent, amountOffCentavos: amount, code, minPurchaseCentavos: min, loyalMinOrders: loyal },
    async save() {
      const type = offer.input.value;
      const num = (f, key, label) => { const n = Number(f.input.value); if (!Number.isInteger(n) || n < 1) bad(key, `Enter a whole number for ${label}.`); return n; };
      const cents = toCentavos(min.input.value);
      if (Number.isNaN(cents)) bad('minPurchaseCentavos', 'Enter an amount like 0 or 250.');
      let amountOff = null;
      if (type === 'fixed_amount') { amountOff = toCentavos(amount.input.value); if (Number.isNaN(amountOff) || amountOff < 1) bad('amountOffCentavos', 'Enter an amount like 20 or 50.50.'); }
      const body = {
        title: title.input.value.trim(), description: desc.input.value.trim(), offerType: type,
        percentOff: type === 'percentage' ? num(percent, 'percentOff', 'the percent') : null,
        amountOffCentavos: amountOff,
        freeProductId: type === 'free_item' ? Number(free.input.value) : null,
        redemptionMethod: method.input.value, code: method.input.value === 'code' ? code.input.value.trim() : null,
        minPurchaseCentavos: cents, audience: audience.input.value,
        loyalMinOrders: audience.input.value === 'loyal' ? num(loyal, 'loyalMinOrders', 'completed orders') : null,
        visibility: visibility.input.value,
        startsAt: fromManilaInput(starts.input.value), endsAt: fromManilaInput(ends.input.value), isActive: active.input.checked,
      };
      if (p) await api('PATCH', `/owner/promotions/${p.id}`, { body }); else await post('/owner/promotions', body);
      toast('Saved'); redraw();
    },
  });
}

// ---- Rewards ----
export async function rewardsTab(body, redraw) {
  const rewards = await get('/owner/rewards');
  fill(body, h('button', { class: 'btn btn-primary btn-block', type: 'button', onclick: () => rewardSheet(null, redraw) }, 'Add a reward'),
    rewards.length ? h('div', { class: 'card rows' }, rewards.map((r) => h('button', { class: 'list-row', type: 'button', onclick: () => rewardSheet(r, redraw) },
      h('span', { class: 'stack-xs' }, h('strong', null, r.name), h('span', { class: 'muted small' }, r.isAvailable ? 'Customers can redeem it' : 'Hidden from customers')),
      h('span', { class: 'money' }, `${r.requiredPoints} pts`))))
      : empty('No rewards yet', 'Add a reward and the points it costs.'));
}
function rewardSheet(r, redraw) {
  const name = field({ id: 'rw-name', label: 'Name', value: r?.name ?? '', maxlength: 100 });
  const desc = field({ id: 'rw-desc', label: 'Description (optional)', value: r?.description ?? '', required: false, maxlength: 1000 });
  const points = field({ id: 'rw-points', label: 'Points needed', value: r ? String(r.requiredPoints) : '', inputmode: 'numeric' });
  const avail = check('rw-avail', 'Customers can redeem it', r?.isAvailable ?? true);
  formSheet({
    title: r ? 'Edit reward' : 'Add a reward', rows: [name, desc, points, avail], fields: { name, description: desc, requiredPoints: points },
    async save() {
      const requiredPoints = Number(points.input.value);
      if (!Number.isInteger(requiredPoints) || requiredPoints < 1) bad('requiredPoints', 'Enter a whole number of points, 1 or more.');
      const body = { name: name.input.value.trim(), description: desc.input.value.trim(), requiredPoints, isAvailable: avail.input.checked };
      if (r) await api('PATCH', `/owner/rewards/${r.id}`, { body }); else await post('/owner/rewards', body);
      toast('Saved'); redraw();
    },
  });
}
