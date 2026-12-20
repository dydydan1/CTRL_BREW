import { h, fill } from '../dom.js';
import { get, post, put, api, getUser, uploadPhoto, ApiError } from '../api.js';
import { peso } from '../format.js';
import { empty, toast, skeletons, openSheet, alertBox, field, submitWith, thumb, badge } from '../ui.js';
import { promosTab, rewardsTab } from './owner-promos.js';

const manilaDay = (offset = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date(Date.now() + offset * 86_400_000));
const err = (error) => h('p', { class: 'alert alert-error', role: 'alert' }, error.message);

// ---- small form helpers shared by the owner screens ----
export const check = (id, label, checked) => {
  const input = h('input', { type: 'checkbox', id, checked });
  return { input, el: h('label', { class: 'check', for: id }, input, label) };
};
export const select = (id, label, options, value) => {
  const input = h('select', { id, class: 'input' }, options.map(([v, text]) => h('option', { value: String(v), selected: String(v) === String(value) }, text)));
  return { input, el: h('div', { class: 'field' }, h('label', { for: id }, label), input) };
};
const area = (id, label, value) => {
  const input = h('textarea', { id, class: 'input', rows: 3 }, value ?? '');
  return { input, el: h('div', { class: 'field' }, h('label', { for: id }, label), input) };
};
// A sheet with a form: `rows` are {el}; `fields` map server field names to field objects; `save` does the work.
// An image field: paste an https link or pick a photo to upload. Same shape as field(), plus a preview.
export function photoField({ id, value }) {
  const f = field({ id, label: 'Photo (optional)', value, required: false, inputmode: 'url' });
  const pick = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', hidden: true, id: `${id}-file` });
  const preview = h('img', { class: 'photo-preview', alt: 'Photo preview', hidden: true });
  const status = h('p', { class: 'hint' }, 'Paste an https link, or upload a JPEG, PNG or WebP photo up to 2 MB.');
  const show = () => { const v = f.input.value.trim(); preview.hidden = !v; if (v) preview.src = v; };
  const button = h('button', { type: 'button', class: 'btn btn-secondary' }, 'Upload a photo');
  button.addEventListener('click', () => pick.click());
  pick.addEventListener('change', async () => {
    const file = pick.files[0];
    pick.value = '';
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { status.textContent = 'That photo is over 2 MB. Choose a smaller one.'; return; }
    button.disabled = true; status.textContent = 'Uploading…';
    try { f.input.value = await uploadPhoto(file); status.textContent = 'Photo uploaded. Save to keep it.'; show(); }
    catch (error) { status.textContent = error.message; }
    finally { button.disabled = false; }
  });
  f.input.addEventListener('input', show);
  show();
  return { ...f, el: h('div', { class: 'stack' }, f.el, h('div', { class: 'field' }, h('div', { class: 'row' }, button, pick), status), preview) };
}

export function formSheet({ title, subtitle, rows, fields = {}, submit = 'Save', extra, save }) {
  const alert = alertBox();
  const button = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, submit);
  const form = h('form', { class: 'stack', novalidate: true }, alert, ...rows.map((r) => r.el), button, extra);
  const sheet = openSheet({ title, subtitle, body: form });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    submitWith({ button, alertBox: alert, fields }, async () => { await save(); sheet.close(); });
  });
  return sheet;
}
const toCentavos = (text) => {
  const n = Number(String(text).replace(/[₱,\s]/g, ''));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : NaN;
};
const pesoText = (centavos) => (centavos / 100).toFixed(2);
const bad = (path, message) => { throw new ApiError(400, { error: { code: 'VALIDATION_ERROR', message, details: [{ path, message }] } }); };

// ---- Owner home ----
export function ownerHomeView() {
  const root = h('div', null, h('div', { class: 'page-head' }, h('p', { class: 'eyebrow' }, 'Owner'), h('h1', null, `Hello, ${getUser().fullName.split(' ')[0]}`)));
  const body = h('div', { class: 'stack-lg' }, skeletons(3));
  root.append(body);
  const today = manilaDay();
  const week = { from: manilaDay(-6), to: today };
  Promise.all([
    get('/owner/analytics/revenue', { query: { ...week, interval: 'day' } }),
    get('/owner/analytics/orders', { query: { from: today, to: today } }),
    get('/owner/analytics/products', { query: { ...week, limit: 5 } }),
  ]).then(([revenue, orders, products]) => {
    const open = ['pending', 'confirmed', 'preparing', 'ready_for_pickup'].reduce((sum, s) => sum + (orders.byStatus[s] ?? 0), 0);
    fill(body,
      h('div', { class: 'stats' },
        stat('Net sales, 7 days', peso(revenue.totals.netRevenueCentavos)),
        stat('Completed orders, 7 days', revenue.totals.completedOrders),
        stat('Orders today', orders.totalOrders),
        stat('Being handled now', open)),
      h('div', { class: 'dash-split' },
        h('section', { class: 'card' }, h('h2', null, 'Net sales per day'), bars(revenue.series)),
        h('section', { class: 'card' }, h('h2', null, 'Best sellers'),
          products.bestSelling.length
            ? h('ol', { class: 'ranked' }, products.bestSelling.map((p, i) => h('li', null, h('span', { class: 'rank' }, i + 1), h('strong', { class: 'grow' }, p.name), h('span', { class: 'sold' }, h('span', { class: 'money' }, peso(p.salesCentavos)), h('span', { class: 'muted small' }, `${p.quantitySold} sold`)))))
            : h('p', { class: 'muted' }, 'No sales in the last 7 days yet.'))),
      h('section', null, h('h2', { class: 'section-title' }, 'Quick actions'),
        h('div', { class: 'tiles' }, [['Sales and reports', '#/owner/reports'], ['Customers and refunds', '#/owner/business'], ['Menu and offers', '#/owner/menu'], ['Order queue', '#/staff'], ['Sold-out switches', '#/staff/availability'], ['Scan a reward', '#/staff/scan']]
          .map(([text, href]) => h('a', { class: 'tile', href }, text)))));
  }).catch((error) => fill(body, err(error)));
  return root;
}
export const stat = (label, value) => h('div', { class: 'card stat' }, h('p', { class: 'stat-label' }, label), h('p', { class: 'stat-value money' }, value));

const SVG = 'http://www.w3.org/2000/svg';
export function bars(series) {
  const max = Math.max(...series.map((s) => s.netRevenueCentavos));
  if (!series.length || max <= 0) return h('p', { class: 'muted chart-empty' }, 'No sales in this period yet. Completed orders will appear here.');
  const w = 100 / series.length;
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 100 40'); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('class', 'bars'); svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `Net sales per day: ${series.map((s) => `${s.period} ${peso(s.netRevenueCentavos)}`).join(', ')}`);
  [10, 20, 30].forEach((y) => { const line = document.createElementNS(SVG, 'line'); line.setAttribute('x1', '0'); line.setAttribute('x2', '100'); line.setAttribute('y1', String(y)); line.setAttribute('y2', String(y)); line.setAttribute('class', 'grid-line'); svg.append(line); });
  series.forEach((s, i) => {
    const rect = document.createElementNS(SVG, 'rect');
    const height = Math.max(0.6, (s.netRevenueCentavos / max) * 38);
    rect.setAttribute('x', String(i * w + w * 0.18)); rect.setAttribute('width', String(w * 0.64)); rect.setAttribute('rx', '1');
    rect.setAttribute('y', String(40 - height)); rect.setAttribute('height', String(height)); rect.setAttribute('class', 'bar');
    svg.append(rect);
  });
  const day = (period) => new Date(`${period}T12:00:00+08:00`).toLocaleDateString('en-PH', { weekday: 'short', timeZone: 'Asia/Manila' });
  const labels = h('div', { class: 'bar-labels' },
    series.map((s) => h('span', null, h('strong', null, day(s.period)), h('span', { class: 'money' }, s.netRevenueCentavos ? peso(s.netRevenueCentavos).replace(/\.00$/, '') : '—'))));
  labels.style.gridTemplateColumns = `repeat(${series.length}, minmax(0, 1fr))`; // CSSOM, allowed by the CSP
  return h('div', null, svg, labels);
}

// ---- Menu management ----
export function menuAdminView() {
  const root = h('div', null, h('div', { class: 'page-head' }, h('p', { class: 'eyebrow' }, 'Owner'), h('h1', null, 'Menu and offers')));
  let tab = 'products';
  const tabs = h('div', { class: 'chips', role: 'group', 'aria-label': 'Menu section' });
  const body = h('div', { class: 'section' });
  root.append(tabs, body);
  const draw = () => {
    fill(tabs, [['products', 'Products'], ['categories', 'Categories'], ['options', 'Options'], ['promos', 'Promotions'], ['rewards', 'Rewards']].map(([key, text]) =>
      h('button', { class: 'chip', type: 'button', 'aria-pressed': String(tab === key), onclick() { tab = key; draw(); } }, text)));
    fill(body, skeletons(3));
    ({ products: productsTab, categories: categoriesTab, options: optionsTab, promos: promosTab, rewards: rewardsTab })[tab](body, draw).catch((error) => fill(body, err(error)));
  };
  draw();
  return root;
}

async function productsTab(body, redraw) {
  const [{ categories }, { products }, { optionGroups }] = await Promise.all([get('/catalog/categories'), get('/catalog/products', { query: { includeArchived: 'true' } }), get('/catalog/option-groups')]);
  const add = h('button', { class: 'btn btn-primary', type: 'button', disabled: categories.length === 0, onclick: () => productSheet(null, categories, optionGroups, redraw) }, 'Add a product');
  fill(body, add, categories.length === 0 && h('p', { class: 'muted' }, 'Add a category first.'),
    categories.map((c) => {
      const rows = products.filter((p) => p.categoryId === c.id);
      return rows.length && h('section', { class: 'stack' }, h('h2', { class: 'section-title' }, c.name, h('span', { class: 'muted small' }, ` ${rows.length}`)),
        h('div', { class: 'card rows cols' }, rows.map((p) => h('button', { class: 'list-row', type: 'button', onclick: () => productSheet(p.id, categories, optionGroups, redraw) },
          thumb(p.imageUrl, 'thumb thumb-sm'),
          h('span', { class: 'stack-xs grow' }, h('strong', { class: 'item-name' }, p.name), p.isArchived ? badge('Archived', 'off') : p.isAvailable ? badge('On the menu', 'ok') : badge('Sold out', 'warn')),
          h('span', { class: 'money item-price' }, peso(p.basePriceCentavos))))));
    }));
}

async function productSheet(id, categories, groups, redraw) {
  const p = id ? (await get(`/catalog/products/${id}`)).product : null;
  const name = field({ id: 'pr-name', label: 'Name', value: p?.name ?? '', maxlength: 100 });
  const price = field({ id: 'pr-price', label: 'Price (₱)', value: p ? pesoText(p.basePriceCentavos) : '', inputmode: 'decimal' });
  const category = select('pr-cat', 'Category', categories.map((c) => [c.id, c.name]), p?.categoryId ?? categories[0].id);
  const desc = area('pr-desc', 'Description (optional)', p?.description);
  const image = photoField({ id: 'pr-img', value: p?.imageUrl ?? '' });
  const avail = check('pr-avail', 'Available to order', p?.isAvailable ?? true);
  const attached = new Set((p?.optionGroups ?? []).map((g) => g.id));
  const boxes = groups.map((g) => ({ g, ...check(`pr-g${g.id}`, `${g.name} (${g.choices.length})`, attached.has(g.id)) }));
  const archive = p && h('button', { class: 'btn btn-light btn-block', type: 'button', async onclick() {
    try { await post(`/catalog/products/${p.id}/${p.isArchived ? 'restore' : 'archive'}`); toast(p.isArchived ? 'Restored' : 'Archived'); sheet.close(); redraw(); } catch (error) { toast(error.message); }
  } }, p.isArchived ? 'Restore to the menu' : 'Archive (hide from the menu)');
  const sheet = formSheet({
    title: p ? 'Edit product' : 'Add a product',
    rows: [name, price, category, desc, image, avail, boxes.length && { el: h('fieldset', { class: 'stack' }, h('legend', { class: 'eyebrow' }, 'Options customers can choose'), ...boxes.map((b) => b.el)) }].filter(Boolean),
    fields: { name, basePriceCentavos: price, imageUrl: image },
    extra: archive,
    async save() {
      const cents = toCentavos(price.input.value);
      if (Number.isNaN(cents)) bad('basePriceCentavos', 'Enter a price like 120 or 120.50.');
      const body = { name: name.input.value, categoryId: Number(category.input.value), description: desc.input.value, basePriceCentavos: cents, imageUrl: image.input.value.trim() || null, isAvailable: avail.input.checked };
      const saved = p ? (await api('PATCH', `/catalog/products/${p.id}`, { body })).product : (await post('/catalog/products', body)).product;
      await put(`/catalog/products/${saved.id}/option-groups`, { optionGroupIds: boxes.filter((b) => b.input.checked).map((b) => b.g.id) });
      toast('Saved'); redraw();
    },
  });
}

async function categoriesTab(body, redraw) {
  const { categories } = await get('/catalog/categories');
  fill(body, h('button', { class: 'btn btn-primary btn-block', type: 'button', onclick: () => categorySheet(null, redraw) }, 'Add a category'),
    categories.length ? h('div', { class: 'card rows' }, categories.map((c) => h('button', { class: 'list-row', type: 'button', onclick: () => categorySheet(c, redraw) },
      h('span', { class: 'stack-xs' }, h('strong', null, c.name), h('span', { class: 'muted small' }, c.isActive ? 'Shown on the menu' : 'Hidden')),
      h('span', { class: 'muted small' }, `Order ${c.sortOrder}`)))) : empty('No categories yet', 'Coffee, Pastries, Non-coffee… add your first one.'));
}
function categorySheet(c, redraw) {
  const name = field({ id: 'c-name', label: 'Name', value: c?.name ?? '', maxlength: 60 });
  const order = field({ id: 'c-order', label: 'Position (smaller shows first)', value: String(c?.sortOrder ?? 0), inputmode: 'numeric' });
  const active = check('c-active', 'Show on the menu', c?.isActive ?? true);
  formSheet({
    title: c ? 'Edit category' : 'Add a category', rows: [name, order, active], fields: { name, sortOrder: order },
    async save() {
      const sortOrder = Number(order.input.value);
      if (!Number.isInteger(sortOrder) || sortOrder < 0) bad('sortOrder', 'Enter a whole number, 0 or more.');
      const body = { name: name.input.value, sortOrder, isActive: active.input.checked };
      if (c) await api('PATCH', `/catalog/categories/${c.id}`, { body }); else await post('/catalog/categories', body);
      toast('Saved'); redraw();
    },
  });
}

async function optionsTab(body, redraw) {
  const { optionGroups } = await get('/catalog/option-groups');
  fill(body, h('button', { class: 'btn btn-primary btn-block', type: 'button', onclick: () => groupSheet(null, redraw) }, 'Add an option group'),
    optionGroups.length ? optionGroups.map((g) => h('section', { class: 'card stack' },
      h('div', { class: 'row' }, h('strong', null, g.name), h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => groupSheet(g, redraw) }, 'Edit')),
      h('p', { class: 'muted small' }, `${g.selectionType === 'single' ? 'Pick one' : 'Pick several'}${g.isRequired ? ' · required' : ' · optional'}`),
      h('div', { class: 'rows' }, g.choices.map((c) => h('button', { class: 'list-row', type: 'button', onclick: () => choiceSheet(g, c, redraw) },
        h('span', { class: 'stack-xs' }, h('strong', null, c.name), !c.isAvailable && h('span', { class: 'muted small' }, 'Sold out')),
        h('span', { class: 'money' }, c.priceDeltaCentavos ? `+${peso(c.priceDeltaCentavos)}` : 'Free')))),
      h('button', { class: 'btn btn-light', type: 'button', onclick: () => choiceSheet(g, null, redraw) }, 'Add a choice')))
      : empty('No option groups yet', 'Sizes, milk, extras… add a group, then attach it to products.'));
}
function groupSheet(g, redraw) {
  const name = field({ id: 'g-name', label: 'Name', value: g?.name ?? '', maxlength: 60 });
  const type = select('g-type', 'How many can be picked?', [['single', 'Only one'], ['multiple', 'Several']], g?.selectionType ?? 'single');
  const required = check('g-req', 'Customers must choose', g?.isRequired ?? false);
  const min = field({ id: 'g-min', label: 'At least', value: String(g?.minSelect ?? 0), inputmode: 'numeric' });
  const max = field({ id: 'g-max', label: 'At most (empty = no limit)', value: g?.maxSelect == null ? '' : String(g.maxSelect), inputmode: 'numeric', required: false });
  formSheet({
    title: g ? 'Edit option group' : 'Add an option group', rows: [name, type, required, min, max], fields: { name, minSelect: min, maxSelect: max },
    async save() {
      const minSelect = Number(min.input.value);
      const maxSelect = max.input.value.trim() === '' ? null : Number(max.input.value);
      if (!Number.isInteger(minSelect) || minSelect < 0) bad('minSelect', 'Enter a whole number, 0 or more.');
      if (maxSelect !== null && (!Number.isInteger(maxSelect) || maxSelect < 1)) bad('maxSelect', 'Enter a whole number, 1 or more, or leave empty.');
      const body = { name: name.input.value, selectionType: type.input.value, isRequired: required.input.checked, minSelect, maxSelect };
      if (g) await api('PATCH', `/catalog/option-groups/${g.id}`, { body }); else await post('/catalog/option-groups', body);
      toast('Saved'); redraw();
    },
  });
}
function choiceSheet(g, c, redraw) {
  const name = field({ id: 'ch-name', label: 'Name', value: c?.name ?? '', maxlength: 60 });
  const price = field({ id: 'ch-price', label: 'Extra charge (₱, 0 for free)', value: pesoText(c?.priceDeltaCentavos ?? 0), inputmode: 'decimal' });
  const avail = check('ch-avail', 'Available', c?.isAvailable ?? true);
  formSheet({
    title: c ? `Edit choice in ${g.name}` : `Add a choice to ${g.name}`, rows: [name, price, avail], fields: { name, priceDeltaCentavos: price },
    async save() {
      const cents = toCentavos(price.input.value);
      if (Number.isNaN(cents)) bad('priceDeltaCentavos', 'Enter an amount like 0 or 15.50.');
      const body = { name: name.input.value, priceDeltaCentavos: cents, isAvailable: avail.input.checked };
      if (c) await api('PATCH', `/catalog/option-choices/${c.id}`, { body }); else await post(`/catalog/option-groups/${g.id}/choices`, body);
      toast('Saved'); redraw();
    },
  });
}
